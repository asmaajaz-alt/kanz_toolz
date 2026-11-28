import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  SetMetadata,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthGuard } from '@nestjs/passport';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ProviderEntity } from '../providers/entities/provider.entity';
import { EmployeeEntity } from '../employees/entities/employee.entity';
import { AddressEntity } from '../users/entities/users.entities';
import { OrderTaskEntity } from '../delivery/entities/delivery.entities';
import { PERMISSIONS_KEY, PUBLIC_KEY, ROLES_KEY } from './auth.decorators';
import { AccessTokenPayload } from './interfaces';

@Injectable()
export class JwtAuthGuard extends AuthGuard('jwt') {
  constructor(private readonly reflector: Reflector) {
    super();
  }

  override canActivate(context: ExecutionContext) {
    if (this.reflector.getAllAndOverride<boolean>(PUBLIC_KEY, [context.getHandler(), context.getClass()])) {
      return true;
    }
    return super.canActivate(context);
  }

  override handleRequest<TUser = AccessTokenPayload>(
    err: unknown,
    user: TUser,
  ): TUser {
    if (err || !user) {
      throw err instanceof Error ? err : new UnauthorizedException('UNAUTHENTICATED');
    }
    return user;
  }
}

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}
  canActivate(context: ExecutionContext): boolean {
    const required = this.reflector.getAllAndOverride<string[]>(ROLES_KEY, [context.getHandler(), context.getClass()]);
    if (!required?.length) return true;
    const user = context.switchToHttp().getRequest<{ user: AccessTokenPayload }>().user;
    if (!required.some((role) => user?.roles?.includes(role))) {
      throw new ForbiddenException('FORBIDDEN');
    }
    return true;
  }
}

@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}
  canActivate(context: ExecutionContext): boolean {
    const required = this.reflector.getAllAndOverride<string[]>(PERMISSIONS_KEY, [context.getHandler(), context.getClass()]);
    if (!required?.length) return true;
    const user = context.switchToHttp().getRequest<{ user: AccessTokenPayload }>().user;
    if (!required.every((permission) => user?.permissions?.includes(permission))) {
      throw new ForbiddenException('FORBIDDEN');
    }
    return true;
  }
}

export const RESOURCE_PARAM_KEY = 'resourceParam';
export const ResourceParam = (param: string) => SetMetadata(RESOURCE_PARAM_KEY, param);

@Injectable()
export class ResourceOwnershipGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    @InjectRepository(AddressEntity) private readonly addresses: Repository<AddressEntity>,
  ) {}
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const param = this.reflector.getAllAndOverride<string>(RESOURCE_PARAM_KEY, [context.getHandler(), context.getClass()]);
    if (!param) return true;
    const request = context.switchToHttp().getRequest<{
      params: Record<string, string>;
      user: AccessTokenPayload;
    }>();
    const resourceId = request.params[param];
    if (param === 'addressId') {
      const address = await this.addresses.findOne({ where: { id: resourceId } });
      if (!address || address.userId !== request.user.sub) throw new ForbiddenException('FORBIDDEN');
    }
    return true;
  }
}

@Injectable()
export class ProviderCapabilityGuard implements CanActivate {
  constructor(
    @InjectRepository(ProviderEntity) private readonly providers: Repository<ProviderEntity>,
  ) {}
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const user = context.switchToHttp().getRequest<{ user: AccessTokenPayload }>().user;
    if (!user?.provider) throw new ForbiddenException('PROVIDER_CAPABILITY_REQUIRED');
    const provider = await this.providers.findOne({ where: { userId: user.sub } });
    if (!provider?.isVerified) throw new ForbiddenException('PROVIDER_NOT_VERIFIED');
    return true;
  }
}

@Injectable()
export class AssignedTaskGuard implements CanActivate {
  constructor(
    @InjectRepository(EmployeeEntity) private readonly employees: Repository<EmployeeEntity>,
    @InjectRepository(OrderTaskEntity) private readonly tasks: Repository<OrderTaskEntity>,
  ) {}
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<{
      params: Record<string, string>;
      user: AccessTokenPayload;
    }>();
    if (!request.params.taskId) return true;
    const employee = await this.employees.findOne({ where: { userId: request.user.sub, isActive: true } });
    if (!employee) throw new ForbiddenException('EMPLOYEE_PROFILE_REQUIRED');
    const task = await this.tasks.findOne({ where: { id: request.params.taskId } });
    if (!task || task.assignedEmployeeId !== employee.id) throw new ForbiddenException('TASK_NOT_ASSIGNED');
    return true;
  }
}
