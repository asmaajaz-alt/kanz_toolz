
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import {
  RefreshTokenEntity,
  RoleEntity,
  UserRoleEntity,
} from '../auth/entities/auth.entities';
import { UserEntity } from '../users/entities/users.entities';
import { EmployeeEntity } from '../employees/entities/employee.entity';
import { AdminAccountsController } from './admin-accounts/controllers/admin-accounts.controller';
import { AdminAccountsService } from './admin-accounts/services/admin-accounts.service';
import { AdminController } from './management/controllers/admin.controller';
import { AdminService } from './management/services/admin.service';

@Module({
  imports: [
    AuthModule,
    TypeOrmModule.forFeature([
      UserEntity,
      EmployeeEntity,
      RefreshTokenEntity,
      RoleEntity,
      UserRoleEntity,
    ]),
  ],
  controllers: [AdminAccountsController, AdminController],
  providers: [AdminAccountsService, AdminService],
})
export class AdminModule {}
