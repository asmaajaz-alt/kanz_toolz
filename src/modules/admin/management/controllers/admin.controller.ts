import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiExtraModels, ApiTags } from '@nestjs/swagger';
import { AdminAccountView, EmployeeView, ManagementOperation } from '../admin.swagger';
import { AdminService } from '../services/admin.service';
import { AdminListQuery, CreateAdminRequest, CreateEmployeeRequest, EmployeeListQuery, UpdateAdminRequest, UpdateEmployeeRequest } from '../dto/admin.dto';

@ApiTags('Administration')
@ApiBearerAuth()
@ApiExtraModels(AdminAccountView, EmployeeView)
@Controller({ path: 'admin', version: '1' })
export class AdminController {
  constructor(private readonly admin: AdminService) {}

  @Get('admins')
  @ManagementOperation('admin', 'List Admin accounts', 200, AdminAccountView, [], true)
  listAdmins(@Query() query: AdminListQuery) {
    return this.admin.listAdmins(query);
  }

  @Post('admins')
  @ManagementOperation('admin', 'Provision an active Admin account without registration OTP', 201, AdminAccountView, [409, 422, 503])
  createAdmin(@Body() input: CreateAdminRequest) {
    return this.admin.createAdmin(input);
  }

  @Get('admins/:id')
  @ManagementOperation('admin', 'Read an Admin account', 200, AdminAccountView, [404])
  getAdmin(@Param('id', ParseUUIDPipe) id: string) {
    return this.admin.getAdmin(id);
  }

  @Patch('admins/:id')
  @ManagementOperation('admin', 'Update an Admin account', 200, AdminAccountView, [404])
  updateAdmin(@Param('id', ParseUUIDPipe) id: string, @Body() input: UpdateAdminRequest) {
    return this.admin.updateAdmin(id, input);
  }

  @Delete('admins/:id')
  @HttpCode(204)
  @ManagementOperation('admin', 'Soft-delete an Admin account', 204, AdminAccountView, [404])
  async deleteAdmin(@Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.admin.updateAdmin(id, { status: 'DELETED' });
  }

  @Get('employees')
  @ManagementOperation('employee', 'List employees', 200, EmployeeView, [], true)
  listEmployees(@Query() query: EmployeeListQuery) {
    return this.admin.listEmployees(query);
  }

  @Post('employees')
  @ManagementOperation('employee', 'Link a user as an employee', 201, EmployeeView, [404, 409, 503])
  createEmployee(@Body() input: CreateEmployeeRequest) {
    return this.admin.createEmployee(input);
  }

  @Get('employees/:id')
  @ManagementOperation('employee', 'Read an employee', 200, EmployeeView, [404])
  getEmployee(@Param('id', ParseUUIDPipe) id: string) {
    return this.admin.getEmployee(id);
  }

  @Patch('employees/:id')
  @ManagementOperation('employee', 'Update an employee', 200, EmployeeView, [404, 409, 503])
  updateEmployee(@Param('id', ParseUUIDPipe) id: string, @Body() input: UpdateEmployeeRequest) {
    return this.admin.updateEmployee(id, input);
  }

  @Delete('employees/:id')
  @HttpCode(204)
  @ManagementOperation('employee', 'Deactivate an employee', 204, EmployeeView, [404])
  async deactivateEmployee(@Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.admin.updateEmployee(id, { isActive: false });
  }
}
