import { ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  AssignedTaskGuard,
  ProviderCapabilityGuard,
  RolesGuard,
  PermissionsGuard,
  ResourceOwnershipGuard,
} from './auth.guards';

function context(user: Record<string, unknown>, params: Record<string, string> = {}, handler = jest.fn()) {
  return {
    getHandler: () => handler,
    getClass: () => class {},
    switchToHttp: () => ({
      getRequest: () => ({ user, params }),
    }),
  } as never;
}

describe('Authorization guards', () => {
  it('CLIENT cannot access ADMIN-only functionality', () => {
    const guard = new RolesGuard(new Reflector());
    jest.spyOn(Reflector.prototype, 'getAllAndOverride').mockReturnValue(['ADMIN']);
    expect(() => guard.canActivate(context({
      sub: 'client-1',
      roles: ['CLIENT'],
    }))).toThrow(ForbiddenException);
  });

  it('EMPLOYEE cannot access an unassigned task', async () => {
    const employees = { findOne: jest.fn().mockResolvedValue({ id: 'employee-1', isActive: true }) };
    const tasks = { findOne: jest.fn().mockResolvedValue({ id: 'task-1', assignedEmployeeId: 'employee-2' }) };
    const guard = new AssignedTaskGuard(employees as never, tasks as never);
    await expect(guard.canActivate(context(
      { sub: 'employee-1', roles: ['EMPLOYEE'], employeeId: 'employee-1' },
      { taskId: 'task-1' },
    ))).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('a user cannot access another user address', async () => {
    const addresses = { findOne: jest.fn().mockResolvedValue({ id: 'address-1', userId: 'owner-1' }) };
    const reflector = new Reflector();
    jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue('addressId');
    const guard = new ResourceOwnershipGuard(reflector, addresses as never);
    await expect(guard.canActivate(context(
      { sub: 'other-user', roles: ['CLIENT'] },
      { addressId: 'address-1' },
    ))).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('rejects Provider capability when no verified provider profile exists', async () => {
    const providers = { findOne: jest.fn().mockResolvedValue({ id: 'provider-1', isVerified: false }) };
    const guard = new ProviderCapabilityGuard(providers as never);
    await expect(guard.canActivate(context({
      sub: 'user-1',
      roles: ['CLIENT'],
      provider: true,
    }))).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('permission checks cannot be bypassed', () => {
    const guard = new PermissionsGuard(new Reflector());
    jest.spyOn(Reflector.prototype, 'getAllAndOverride').mockReturnValue(['admin.users.manage']);
    expect(() => guard.canActivate(context({
      sub: 'employee-1',
      roles: ['EMPLOYEE'],
      permissions: ['employee.task.read'],
    }))).toThrow(ForbiddenException);
  });
});
