import {
  ConflictException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import * as bcrypt from 'bcrypt';
import {
  DataSource,
  QueryFailedError,
  Repository,
} from 'typeorm';
import {
  CursorQueryDto,
  cursorPage,
  cursorPredicate,
  parseCursor,
} from '../../common/pagination/cursor-pagination';
import { AuthService } from '../auth/auth.service';
import { RoleEntity, UserRoleEntity } from '../auth/entities/auth.entities';
import { UserEntity } from '../users/entities/users.entities';
import {
  CreateAdminAccountDto,
  SetAdminAccountStatusDto,
  UpdateAdminAccountDto,
} from './dto/admin-account.dto';

export interface AdminAccountRow {
  id: string;
  fullName: string;
  phone: string;
  status: string;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
}

@Injectable()
export class AdminAccountsService {
  constructor(
    @InjectRepository(UserEntity) private readonly users: Repository<UserEntity>,
    @InjectRepository(RoleEntity) private readonly roles: Repository<RoleEntity>,
    private readonly dataSource: DataSource,
    private readonly auth: AuthService,
  ) {}

  async list(query: CursorQueryDto) {
    const cursor = parseCursor(query.cursor);
    const builder = this.users.createQueryBuilder('user')
      .innerJoin(UserRoleEntity, 'userRole', 'userRole.user_id = user.id')
      .innerJoin(RoleEntity, 'role', 'role.id = userRole.role_id')
      .where('role.name = :roleName', { roleName: 'ADMIN' })
      .select([
        'user.id',
        'user.fullName',
        'user.phone',
        'user.status',
        'user.createdAt',
        'user.updatedAt',
        'user.deletedAt',
      ])
      .orderBy('user.createdAt', 'DESC')
      .addOrderBy('user.id', 'DESC')
      .take(query.pageSize + 1);
    if (cursor) {
      builder.andWhere(cursorPredicate('user'), {
        cursorCreatedAt: cursor.createdAt,
        cursorId: cursor.id,
      });
    }
    const page = cursorPage(await builder.getMany(), query.pageSize);
    return {
      items: page.items,
      nextCursor: page.nextCursor,
    };
  }

  async create(input: CreateAdminAccountDto) {
    const role = await this.roles.findOne({ where: { name: 'ADMIN' } });
    if (!role) throw new ServiceUnavailableException('ROLE_CONFIGURATION_MISSING');
    const now = new Date();
    const user = this.users.create({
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
    });

    try {
      const created = await this.dataSource.transaction(async (manager) => {
        const savedUser = await manager.getRepository(UserEntity).save(user);
        await manager.getRepository(UserRoleEntity).save({
          userId: savedUser.id,
          roleId: role.id,
        });
        return savedUser;
      });
      const verification = await this.auth.sendAccountVerificationOtp(created.id);
      return {
        id: created.id,
        fullName: created.fullName,
        phone: created.phone,
        status: created.status,
        phoneVerified: false,
        verification,
      };
    } catch (error) {
      if (this.isUniqueViolation(error)) {
        throw new ConflictException('PHONE_ALREADY_EXISTS');
      }
      throw error;
    }
  }

  async get(adminId: string) {
    const admin = await this.findAdmin(adminId);
    return this.toResponse(admin);
  }

  async update(adminId: string, input: UpdateAdminAccountDto) {
    const admin = await this.findAdmin(adminId);
    this.ensureNotDeleted(admin);
    admin.fullName = input.fullName.trim();
    admin.updatedAt = new Date();
    return this.toResponse(await this.users.save(admin));
  }

  async setStatus(adminId: string, input: SetAdminAccountStatusDto) {
    const admin = await this.findAdmin(adminId);
    this.ensureNotDeleted(admin);
    if (input.status === 'ACTIVE' && !admin.phoneVerifiedAt) {
      throw new ConflictException('PHONE_NOT_VERIFIED');
    }
    admin.status = input.status;
    admin.updatedAt = new Date();
    const saved = await this.users.save(admin);
    if (input.status === 'SUSPENDED') {
      await this.auth.revokeUserSessions(saved.id);
    }
    return this.toResponse(saved);
  }

  async remove(adminId: string) {
    const admin = await this.findAdmin(adminId);
    this.ensureNotDeleted(admin);
    const now = new Date();
    admin.status = 'DELETED';
    admin.deletedAt = now;
    admin.updatedAt = now;
    await this.users.save(admin);
    await this.auth.revokeUserSessions(admin.id);
    return { deleted: true };
  }

  private async findAdmin(adminId: string): Promise<UserEntity> {
    const admin = await this.users.createQueryBuilder('user')
      .innerJoin(UserRoleEntity, 'userRole', 'userRole.user_id = user.id')
      .innerJoin(RoleEntity, 'role', 'role.id = userRole.role_id')
      .where('user.id = :adminId', { adminId })
      .andWhere('role.name = :roleName', { roleName: 'ADMIN' })
      .getOne();
    if (!admin) throw new NotFoundException('ADMIN_NOT_FOUND');
    return admin;
  }

  private ensureNotDeleted(admin: UserEntity): void {
    if (admin.status === 'DELETED' || admin.deletedAt) {
      throw new ConflictException('ADMIN_ALREADY_DELETED');
    }
  }

  private toResponse(admin: UserEntity): AdminAccountRow {
    return {
      id: admin.id,
      fullName: admin.fullName,
      phone: admin.phone,
      status: admin.status,
      createdAt: admin.createdAt,
      updatedAt: admin.updatedAt,
      deletedAt: admin.deletedAt,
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
