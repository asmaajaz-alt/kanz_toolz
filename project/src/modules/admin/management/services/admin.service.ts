import { ConflictException, ForbiddenException, Injectable, NotFoundException, ServiceUnavailableException, UnprocessableEntityException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import * as bcrypt from 'bcrypt';
import { createHash } from 'crypto';
import { EntityManager, IsNull, QueryFailedError, Repository } from 'typeorm';
import { RefreshTokenEntity, RoleEntity, UserRoleEntity } from '../../../auth/entities/auth.entities';
import { EmployeeEntity } from '../../../employees/entities/employee.entity';
import { UserEntity } from '../../../users/entities/users.entities';
import { AdminListQuery, CreateAdminRequest, CreateEmployeeRequest, EmployeeListQuery, UpdateAdminRequest, UpdateEmployeeRequest } from '../dto/admin.dto';
import { decodeManagementCursor, literalSearch, managementPage } from '../admin-pagination';

@Injectable()
export class AdminService {
  constructor(
    @InjectRepository(UserEntity) private readonly users: Repository<UserEntity>,
    @InjectRepository(EmployeeEntity) private readonly employees: Repository<EmployeeEntity>,
  ) {}

  private adminQuery() {
    return this.users.createQueryBuilder('u')
      .innerJoin(UserRoleEntity, 'ur', 'ur.user_id = u.id')
      .innerJoin(RoleEntity, 'r', 'r.id = ur.role_id AND r.name = :role', { role: 'ADMIN' })
      .where("u.status <> 'DELETED'")
      .andWhere(`NOT EXISTS (
        SELECT 1 FROM user_roles AS privileged
        JOIN roles AS role ON role.id = privileged.role_id
        WHERE privileged.user_id = u.id AND role.name = 'SUPER_ADMIN'
      )`);
  }

  async listAdmins(input: AdminListQuery) {
    const { limit, search, status } = input;
    const scope = this.cursorScope(['admins', search, status]);
    const after = decodeManagementCursor(input.cursor, scope);
    const query = this.adminQuery();
    if (after) query.andWhere('u.id > :after', { after });
    if (status) query.andWhere('u.status = :status', { status });
    if (search) query.andWhere("(u.full_name ILIKE :search ESCAPE '!' OR u.phone ILIKE :search ESCAPE '!')", {
      search: literalSearch(search),
    });
    const users = await query.orderBy('u.id', 'ASC').limit(limit + 1).getMany();
    return managementPage(users.map((user) => this.adminView(user)), limit, scope);
  }

  async getAdmin(id: string) {
    const user = await this.adminQuery().andWhere('u.id = :id', { id }).getOne();
    if (!user) throw new NotFoundException('ADMIN_NOT_FOUND');
    return this.adminView(user);
  }

  async createAdmin(input: CreateAdminRequest) {
    if (Buffer.byteLength(input.password, 'utf8') > 72) {
      throw new UnprocessableEntityException('PASSWORD_TOO_LONG');
    }
    const passwordHash = await bcrypt.hash(input.password, 12);
    return this.withConflictMapping(() => this.users.manager.transaction(async (manager) => {
      const now = new Date();
      const users = manager.getRepository(UserEntity);
      const user = await users.save(users.create({
        fullName: input.fullName, phone: input.phone, passwordHash, phoneVerifiedAt: now,
        status: 'ACTIVE', createdAt: now, updatedAt: now,
      }));
      await this.addRole(manager, user.id, 'ADMIN');
      await this.addRole(manager, user.id, 'CLIENT');
      return this.adminView(user);
    }));
  }

  async updateAdmin(id: string, input: Omit<UpdateAdminRequest, 'status'> & { status?: UserEntity['status'] }) {
    return this.users.manager.transaction(async (manager) => {
      const user = await this.lockUser(manager, id);
      const roles = await this.rolesFor(manager, id);
      if (!roles.includes('ADMIN') || roles.includes('SUPER_ADMIN')) throw new NotFoundException('ADMIN_NOT_FOUND');

      const now = new Date();
      if (input.status && input.status !== 'ACTIVE' && input.status !== user.status) user.authVersion += 1;
      user.fullName = input.fullName ?? user.fullName;
      user.status = input.status ?? user.status;
      user.updatedAt = now;
      await manager.getRepository(UserEntity).update(id, {
        fullName: user.fullName, status: user.status, authVersion: user.authVersion, updatedAt: now,
      });
      if (user.status !== 'ACTIVE') {
        await manager.getRepository(RefreshTokenEntity)
          .update({ userId: id, revokedAt: IsNull() }, { revokedAt: now });
      }
      return this.adminView(user);
    });
  }

  private employeeQuery() {
    return this.employees.createQueryBuilder('e').where(`NOT EXISTS (
      SELECT 1 FROM user_roles AS privileged
      JOIN roles AS role ON role.id = privileged.role_id
      WHERE privileged.user_id = e.user_id AND role.name IN ('ADMIN', 'SUPER_ADMIN')
    )`);
  }

  async listEmployees(input: EmployeeListQuery) {
    const { limit, search, isActive, jobTitle } = input;
    const scope = this.cursorScope(['employees', search, isActive, jobTitle]);
    const after = decodeManagementCursor(input.cursor, scope);
    const query = this.employeeQuery();
    if (after) query.andWhere('e.id > :after', { after });
    if (isActive !== undefined) query.andWhere('e.is_active = :isActive', { isActive });
    if (jobTitle) query.andWhere('lower(e.job_title) = lower(:jobTitle)', { jobTitle });
    if (search) query.andWhere("(e.employee_code ILIKE :search ESCAPE '!' OR e.job_title ILIKE :search ESCAPE '!')", {
      search: literalSearch(search),
    });
    return managementPage(await query.orderBy('e.id', 'ASC').limit(limit + 1).getMany(), limit, scope);
  }

  async getEmployee(id: string) {
    const employee = await this.employeeQuery().andWhere('e.id = :id', { id }).getOne();
    if (!employee) throw new NotFoundException('EMPLOYEE_NOT_FOUND');
    return employee;
  }

  async createEmployee(input: CreateEmployeeRequest) {
    return this.withConflictMapping(() => this.users.manager.transaction(async (manager) => {
      await this.lockUser(manager, input.userId);
      await this.assertEmployeeTarget(manager, input.userId);
      const employees = manager.getRepository(EmployeeEntity);
      const now = new Date();
      const employee = await employees.save(employees.create({
        userId: input.userId, employeeCode: input.employeeCode, jobTitle: input.jobTitle ?? null,
        isActive: input.isActive ?? true, createdAt: now, updatedAt: now,
      }));
      await this.addRole(manager, employee.userId, 'EMPLOYEE');
      return employee;
    }));
  }

  async updateEmployee(id: string, input: UpdateEmployeeRequest) {
    const candidate = await this.getEmployee(id);
    return this.withConflictMapping(() => this.users.manager.transaction(async (manager) => {
      await this.lockUser(manager, candidate.userId);
      await this.assertEmployeeTarget(manager, candidate.userId);
      const employees = manager.getRepository(EmployeeEntity);
      const employee = await employees.findOneBy({ id, userId: candidate.userId });
      if (!employee) throw new NotFoundException('EMPLOYEE_NOT_FOUND');

      employee.employeeCode = input.employeeCode ?? employee.employeeCode;
      if (input.jobTitle !== undefined) employee.jobTitle = input.jobTitle;
      employee.isActive = input.isActive ?? employee.isActive;
      employee.updatedAt = new Date();
      if (employee.isActive) await this.addRole(manager, employee.userId, 'EMPLOYEE');
      return employees.save(employee);
    }));
  }

  private adminView(user: UserEntity) {
    return {
      id: user.id, phone: user.phone, fullName: user.fullName, status: user.status,
      phoneVerifiedAt: user.phoneVerifiedAt,
    };
  }

  private cursorScope(filters: (string | boolean | undefined)[]): string {
    return createHash('sha256').update(JSON.stringify(filters)).digest('base64url');
  }

  private async lockUser(manager: EntityManager, id: string): Promise<UserEntity> {
    const user = await manager.getRepository(UserEntity).findOne({
      where: { id }, lock: { mode: 'pessimistic_write' },
    });
    if (!user || user.status === 'DELETED') throw new NotFoundException('USER_NOT_FOUND');
    return user;
  }

  private async rolesFor(manager: EntityManager, userId: string): Promise<string[]> {
    const roles = await manager.getRepository(RoleEntity).createQueryBuilder('r')
      .innerJoin(UserRoleEntity, 'ur', 'ur.role_id = r.id AND ur.user_id = :userId', { userId })
      .getMany();
    return roles.map(({ name }) => name);
  }

  private async assertEmployeeTarget(manager: EntityManager, userId: string): Promise<void> {
    const roles = await this.rolesFor(manager, userId);
    if (roles.includes('ADMIN') || roles.includes('SUPER_ADMIN')) {
      throw new ForbiddenException('EMPLOYEE_TARGET_PRIVILEGED');
    }
  }

  private async addRole(manager: EntityManager, userId: string, name: 'CLIENT' | 'ADMIN' | 'EMPLOYEE') {
    const role = await manager.getRepository(RoleEntity).findOneBy({ name });
    if (!role) throw new ServiceUnavailableException('ROLE_CONFIGURATION_MISSING');
    await manager.getRepository(UserRoleEntity).createQueryBuilder()
      .insert().values({ userId, roleId: role.id }).orIgnore().execute();
  }

  private async withConflictMapping<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch (error) {
      if (error instanceof QueryFailedError && (error.driverError as { code?: string }).code === '23505') {
        throw new ConflictException('ACCOUNT_OR_EMPLOYEE_ALREADY_EXISTS');
      }
      throw error;
    }
  }
}
