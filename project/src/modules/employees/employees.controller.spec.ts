import { PATH_METADATA } from '@nestjs/common/constants';
import { Reflector } from '@nestjs/core';
import { ROLES_KEY } from '../auth/auth.decorators';
import { AdminController } from '../admin/management/controllers/admin.controller';
import { EmployeesController } from './controllers/employees.controller';

describe('Employee route ownership', () => {
  const reflector = new Reflector();

  it('keeps account management separate from linking an existing user', () => {
    expect(Reflect.getMetadata(PATH_METADATA, AdminController)).toBe('admin');
    expect(Reflect.getMetadata(PATH_METADATA, EmployeesController)).toBe('admin/employee-accounts');
    expect(reflector.get<string[]>(ROLES_KEY, EmployeesController)).toEqual(['ADMIN']);
  });
});
