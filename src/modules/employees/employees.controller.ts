import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CursorQueryDto } from '../../common/pagination/cursor-pagination';
import { Roles } from '../auth/auth.decorators';
import {
  CreateEmployeeDto,
  SetEmployeeStatusDto,
  UpdateEmployeeDto,
} from './dto/employee.dto';
import { EmployeesService } from './employees.service';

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
  create(@Body() input: CreateEmployeeDto) {
    return this.employees.create(input);
  }

  @Get(':employeeId')
  get(@Param('employeeId') employeeId: string) {
    return this.employees.get(employeeId);
  }

  @Patch(':employeeId')
  update(
    @Param('employeeId') employeeId: string,
    @Body() input: UpdateEmployeeDto,
  ) {
    return this.employees.update(employeeId, input);
  }

  @Patch(':employeeId/status')
  setStatus(
    @Param('employeeId') employeeId: string,
    @Body() input: SetEmployeeStatusDto,
  ) {
    return this.employees.setStatus(employeeId, input);
  }

  @Delete(':employeeId')
  remove(@Param('employeeId') employeeId: string) {
    return this.employees.remove(employeeId);
  }
}
