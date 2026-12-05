import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsUUID } from 'class-validator';
import { CursorQueryDto } from '../../../../common/pagination/cursor-pagination';
import { taskStatuses, taskTypes } from '../../../../database/enums';

export class DeliveryTaskQuery extends CursorQueryDto {
  @ApiPropertyOptional({ enum: [...taskTypes] })
  @IsOptional()
  @IsIn(taskTypes)
  taskType?: (typeof taskTypes)[number];

  @ApiPropertyOptional({ enum: [...taskStatuses] })
  @IsOptional()
  @IsIn(taskStatuses)
  status?: (typeof taskStatuses)[number];
}

export class AdminDeliveryTaskQuery extends DeliveryTaskQuery {
  @ApiPropertyOptional({ enum: ['assigned', 'unassigned'] })
  @IsOptional()
  @IsIn(['assigned', 'unassigned'])
  assignment?: 'assigned' | 'unassigned';
}

export class AssignDeliveryEmployeeDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  employeeId!: string;
}
