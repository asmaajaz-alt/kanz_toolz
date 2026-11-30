import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { UserEntity } from '../users/entities/users.entities';
import { EmployeeEntity } from '../employees/entities/employee.entity';
import { RefreshTokenEntity, RoleEntity, UserRoleEntity } from '../auth/entities/auth.entities';
import { AdminController } from './admin.controller';
import { AdminService } from './admin.service';

@Module({
  imports: [TypeOrmModule.forFeature([UserEntity, EmployeeEntity, RefreshTokenEntity, RoleEntity, UserRoleEntity])],
  controllers: [AdminController],
  providers: [AdminService],
})
export class AdminModule {}