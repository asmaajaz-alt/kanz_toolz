import { ApiProperty } from '@nestjs/swagger';
import { IsDefined, IsIn, IsObject, IsUUID, ValidateIf, ValidateNested } from 'class-validator';

import { Type } from 'class-transformer';
import { ReturnInspectionDto } from '../../../condition-reports/dto/condition-report.dto';

export class ReturnUnitDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  unitId!: string;

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  companyLocationId!: string;
}

export class ReturnPickupDto extends ReturnUnitDto {
  @ApiProperty({ enum: ['PICKED_UP', 'MISSING'] })
  @IsIn(['PICKED_UP', 'MISSING'])
  outcome!: 'PICKED_UP' | 'MISSING';

  @ApiProperty({ type: ReturnInspectionDto, required: false, description: 'Required for PICKED_UP and forbidden for MISSING.' })
  @ValidateIf((input: ReturnPickupDto) => input.outcome === 'PICKED_UP')
  @IsDefined()
  @IsObject()
  @ValidateNested()
  @Type(() => ReturnInspectionDto)
  inspection?: ReturnInspectionDto;
}

export class ReturnUnitEvidenceDto {
  @ApiProperty({ format: 'uuid' })
  taskId!: string;

  @ApiProperty({ format: 'uuid' })
  orderId!: string;

  @ApiProperty({ format: 'uuid' })
  unitId!: string;

  @ApiProperty({ format: 'uuid' })
  employeeId!: string;

  @ApiProperty({ format: 'uuid' })
  companyLocationId!: string;

  @ApiProperty({ enum: ['PICKED_UP', 'MISSING', 'EMPLOYEE_RECEIVED'] })
  eventType!: 'PICKED_UP' | 'MISSING' | 'EMPLOYEE_RECEIVED';

  @ApiProperty({ format: 'uuid' })
  actorUserId!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  occurredAt!: Date;
}
