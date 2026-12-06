import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import { RoleEntity } from '../auth/entities/auth.entities';
import { UserEntity } from '../users/entities/users.entities';
import { EmployeesController } from './controllers/employees.controller';
import { EmployeeEntity } from './entities/employee.entity';
import { EmployeesService } from './services/employees.service';

@Module({
  imports: [
    AuthModule,
    TypeOrmModule.forFeature([EmployeeEntity, UserEntity, RoleEntity]),
  ],
  controllers: [EmployeesController],
  providers: [EmployeesService],
})
export class EmployeesModule {}
