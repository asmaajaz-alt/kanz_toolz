import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CursorQueryDto } from '../../../common/pagination/cursor-pagination';
import { Permissions, Roles } from '../../auth/auth.decorators';
import {
  CreateEmployeeDto,
  SetEmployeeStatusDto,
  UpdateEmployeeDto,
} from '../dto/employee.dto';
import { EmployeesService } from '../services/employees.service';

@ApiTags('Admin / Employees')
@ApiBearerAuth()
@Controller({ path: 'admin/employee-accounts', version: '1' })
@Roles('ADMIN')
export class EmployeesController {
  constructor(private readonly employees: EmployeesService) {}

  @Get()
  list(@Query() query: CursorQueryDto) {
    return this.employees.list(query);
  }

  @Post()
  @Permissions('admin.employees.manage')
  @ApiOperation({ summary: 'Provision an active Employee account without registration OTP',
    description: 'Requires ADMIN and admin.employees.manage.' })
  create(@Body() input: CreateEmployeeDto) {
    return this.employees.create(input);
  }

  @Get(':employeeId')
  get(@Param('employeeId', ParseUUIDPipe) employeeId: string) {
    return this.employees.get(employeeId);
  }

  @Patch(':employeeId')
  update(
    @Param('employeeId', ParseUUIDPipe) employeeId: string,
    @Body() input: UpdateEmployeeDto,
  ) {
    return this.employees.update(employeeId, input);
  }

  @Patch(':employeeId/status')
  setStatus(
    @Param('employeeId', ParseUUIDPipe) employeeId: string,
    @Body() input: SetEmployeeStatusDto,
  ) {
    return this.employees.setStatus(employeeId, input);
  }

  @Delete(':employeeId')
  remove(@Param('employeeId', ParseUUIDPipe) employeeId: string) {
    return this.employees.remove(employeeId);
  }
}
