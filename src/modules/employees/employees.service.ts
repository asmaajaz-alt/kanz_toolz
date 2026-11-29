import {
  ConflictException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import * as bcrypt from 'bcrypt';
import { DataSource, QueryFailedError, Repository } from 'typeorm';
import {
  CursorQueryDto,
  cursorPage,
  cursorPredicate,
  parseCursor,
} from '../../common/pagination/cursor-pagination';
import { AuthService } from '../auth/auth.service';
import { RoleEntity, UserRoleEntity } from '../auth/entities/auth.entities';
import { UserEntity } from '../users/entities/users.entities';
import { EmployeeEntity } from './entities/employee.entity';
import {
  CreateEmployeeDto,
  SetEmployeeStatusDto,
  UpdateEmployeeDto,
} from './dto/employee.dto';

export interface EmployeeAccount {
  id: string;
  userId: string;
  fullName: string;
  phone: string;
  status: string;
  phoneVerifiedAt: Date | null;
  employeeCode: string;
  jobTitle: string | null;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
}

@Injectable()
export class EmployeesService {
  constructor(
    @InjectRepository(EmployeeEntity) private readonly employees: Repository<EmployeeEntity>,
    @InjectRepository(UserEntity) private readonly users: Repository<UserEntity>,
    @InjectRepository(RoleEntity) private readonly roles: Repository<RoleEntity>,
    private readonly dataSource: DataSource,
    private readonly auth: AuthService,
  ) {}

  async list(query: CursorQueryDto) {
    const cursor = parseCursor(query.cursor);
    const builder = this.employees.createQueryBuilder('employee')
      .innerJoin(UserEntity, 'user', 'user.id = employee.user_id')
      .select([
        'employee.id AS id',
        'employee.user_id AS "userId"',
        'user.full_name AS "fullName"',
        'user.phone AS phone',
        'user.status AS status',
        'user.phone_verified_at AS "phoneVerifiedAt"',
        'employee.employee_code AS "employeeCode"',
        'employee.job_title AS "jobTitle"',
        'employee.is_active AS "isActive"',
        'employee.created_at AS "createdAt"',
        'employee.updated_at AS "updatedAt"',
        'employee.deleted_at AS "deletedAt"',
      ])
      .orderBy('employee.createdAt', 'DESC')
      .addOrderBy('employee.id', 'DESC')
      .take(query.pageSize + 1);
    if (cursor) {
      builder.andWhere(cursorPredicate('employee'), {
        cursorCreatedAt: cursor.createdAt,
        cursorId: cursor.id,
      });
    }
    const page = cursorPage(await builder.getRawMany<EmployeeAccount>(), query.pageSize);
    return { items: page.items, nextCursor: page.nextCursor };
  }

  async create(input: CreateEmployeeDto) {
    const role = await this.roles.findOne({ where: { name: 'EMPLOYEE' } });
    if (!role) throw new ServiceUnavailableException('ROLE_CONFIGURATION_MISSING');
    const now = new Date();
    try {
      const created = await this.dataSource.transaction(async (manager) => {
        const users = manager.getRepository(UserEntity);
        const user = await users.save(users.create({
          fullName: input.fullName.trim(),
          email: null,
          phone: input.phone,
          passwordHash: await bcrypt.hash(input.initialPassword, 12),
          status: 'ACTIVE',
          phoneVerifiedAt: null,
          businessName: null,
          businessDescription: null,
          businessCity: null,
          businessArea: null,
          businessStreet: null,
          bankName: null,
          bankAccountHolder: null,
          bankAccountNumber: null,
          ownerVerified: false,
          deletedAt: null,
          createdAt: now,
          updatedAt: now,
        }));
        await manager.getRepository(UserRoleEntity).save({
          userId: user.id,
          roleId: role.id,
        });
        const employees = manager.getRepository(EmployeeEntity);
        const employee = await employees.save(employees.create({
          userId: user.id,
          employeeCode: input.employeeCode.trim(),
          jobTitle: input.jobTitle?.trim() || null,
          isActive: true,
          deletedAt: null,
          createdAt: now,
          updatedAt: now,
        }));
        return { user, employee };
      });
      const verification = await this.auth.sendAccountVerificationOtp(created.user.id);
      return {
        ...this.toResponse(created.employee, created.user),
        verification,
      };
    } catch (error) {
      if (this.isUniqueViolation(error)) {
        throw new ConflictException('PHONE_OR_EMPLOYEE_CODE_ALREADY_EXISTS');
      }
      throw error;
    }
  }

  async get(employeeId: string) {
    const { employee, user } = await this.findEmployee(employeeId);
    return this.toResponse(employee, user);
  }

  async update(employeeId: string, input: UpdateEmployeeDto) {
    if (Object.keys(input).length === 0) {
      throw new UnprocessableEntityException('EMPTY_EMPLOYEE_UPDATE');
    }
    const { employee, user } = await this.findEmployee(employeeId);
    this.ensureNotDeleted(employee, user);
    const phoneChanged = input.phone !== undefined && input.phone !== user.phone;
    if (phoneChanged && input.phone !== undefined) {
      const existing = await this.users.findOne({ where: { phone: input.phone } });
      if (existing) throw new ConflictException('PHONE_ALREADY_EXISTS');
      user.phone = input.phone;
      user.phoneVerifiedAt = null;
    }
    if (input.fullName !== undefined) user.fullName = input.fullName.trim();
    if (input.employeeCode !== undefined) employee.employeeCode = input.employeeCode.trim();
    if (input.jobTitle !== undefined) employee.jobTitle = input.jobTitle?.trim() || null;
    const now = new Date();
    user.updatedAt = now;
    employee.updatedAt = now;
    try {
      await this.dataSource.transaction(async (manager) => {
        await manager.getRepository(UserEntity).save(user);
        await manager.getRepository(EmployeeEntity).save(employee);
      });
      if (phoneChanged) await this.auth.revokeUserSessions(user.id);
      const verification = phoneChanged
        ? await this.auth.sendAccountVerificationOtp(user.id)
        : undefined;
      return {
        ...this.toResponse(employee, user),
        ...(verification ? { verification } : {}),
      };
    } catch (error) {
      if (this.isUniqueViolation(error)) {
        throw new ConflictException('EMPLOYEE_CODE_ALREADY_EXISTS');
      }
      throw error;
    }
  }

  async setStatus(employeeId: string, input: SetEmployeeStatusDto) {
    const { employee, user } = await this.findEmployee(employeeId);
    this.ensureNotDeleted(employee, user);
    if (input.status === 'ACTIVE' && !user.phoneVerifiedAt) {
      throw new ConflictException('PHONE_NOT_VERIFIED');
    }
    user.status = input.status;
    employee.isActive = input.status === 'ACTIVE';
    const now = new Date();
    user.updatedAt = now;
    employee.updatedAt = now;
    await this.dataSource.transaction(async (manager) => {
      await manager.getRepository(UserEntity).save(user);
      await manager.getRepository(EmployeeEntity).save(employee);
    });
    await this.auth.revokeUserSessions(user.id);
    return this.toResponse(employee, user);
  }

  async remove(employeeId: string) {
    const { employee, user } = await this.findEmployee(employeeId);
    this.ensureNotDeleted(employee, user);
    const now = new Date();
    user.status = 'DELETED';
    user.deletedAt = now;
    user.updatedAt = now;
    employee.isActive = false;
    employee.deletedAt = now;
    employee.updatedAt = now;
    await this.dataSource.transaction(async (manager) => {
      await manager.getRepository(UserEntity).save(user);
      await manager.getRepository(EmployeeEntity).save(employee);
    });
    await this.auth.revokeUserSessions(user.id);
    return { deleted: true };
  }

  private async findEmployee(employeeId: string) {
    const employee = await this.employees.findOne({ where: { id: employeeId } });
    if (!employee) throw new NotFoundException('EMPLOYEE_NOT_FOUND');
    const user = await this.users.findOne({ where: { id: employee.userId } });
    if (!user) throw new NotFoundException('EMPLOYEE_NOT_FOUND');
    return { employee, user };
  }

  private ensureNotDeleted(employee: EmployeeEntity, user: UserEntity): void {
    if (employee.deletedAt || user.deletedAt || user.status === 'DELETED') {
      throw new ConflictException('EMPLOYEE_ALREADY_DELETED');
    }
  }

  private toResponse(employee: EmployeeEntity, user: UserEntity) {
    return {
      id: employee.id,
      userId: user.id,
      fullName: user.fullName,
      phone: user.phone,
      status: user.status,
      phoneVerified: Boolean(user.phoneVerifiedAt),
      employeeCode: employee.employeeCode,
      jobTitle: employee.jobTitle,
      isActive: employee.isActive,
      createdAt: employee.createdAt,
      updatedAt: employee.updatedAt,
      deletedAt: employee.deletedAt,
    };
  }

  private isUniqueViolation(error: unknown): boolean {
    return error instanceof QueryFailedError &&
      typeof error.driverError === 'object' &&
      error.driverError !== null &&
      'code' in error.driverError &&
      error.driverError.code === '23505';
  }
}
