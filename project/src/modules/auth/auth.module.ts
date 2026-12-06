import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { TypeOrmModule } from '@nestjs/typeorm';
import {
  OtpChallengeEntity,
  PasswordResetGrantEntity,
  PermissionEntity,
  RefreshTokenEntity,
  RoleEntity,
  RolePermissionEntity,
  UserRoleEntity,
} from './entities/auth.entities';
import { UserEntity, AddressEntity } from '../users/entities/users.entities';
import { EmployeeEntity } from '../employees/entities/employee.entity';
import { OrderTaskEntity } from '../delivery/entities/delivery.entities';
import { OutboxEventEntity } from '../../database/entities/outbox-event.entity';
import { AccountController, AuthController } from './controllers/auth.controller';
import { AuthService } from './services/auth.service';
import { WhatsAppOtpSender } from './services/whatsapp-otp.sender';
import { OtpOutboxService } from './services/otp-outbox.service';
import { JwtStrategy } from './auth.strategy';
import {
  AssignedTaskGuard,
  JwtAuthGuard,
  PermissionsGuard,
  ResourceOwnershipGuard,
  RolesGuard,
} from './auth.guards';

@Module({
  imports: [
    PassportModule.register({ defaultStrategy: 'jwt' }),
    JwtModule.register({}),
    TypeOrmModule.forFeature([
      RoleEntity,
      PermissionEntity,
      UserRoleEntity,
      RolePermissionEntity,
      OtpChallengeEntity,
      PasswordResetGrantEntity,
      RefreshTokenEntity,
      UserEntity,
      AddressEntity,
      EmployeeEntity,
      OrderTaskEntity,
      OutboxEventEntity,
    ]),
  ],
  controllers: [AuthController, AccountController],
  providers: [
    AuthService,
    WhatsAppOtpSender,
    OtpOutboxService,
    JwtStrategy,
    JwtAuthGuard,
    RolesGuard,
    PermissionsGuard,
    ResourceOwnershipGuard,
    AssignedTaskGuard,
  ],
  exports: [
    AuthService,
    JwtAuthGuard,
    RolesGuard,
    PermissionsGuard,
    ResourceOwnershipGuard,
    AssignedTaskGuard,
  ],
})
export class AuthModule {}
