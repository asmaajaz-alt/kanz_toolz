import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';
import { taskStatuses, taskTypes } from '../../../database/enums';

@Entity({ name: 'delivery_zones' })
export class DeliveryZoneEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'varchar', length: 150 })
  name!: string;

  @Column({ type: 'varchar', length: 100 })
  city!: string;

  @Column({ name: 'delivery_fee', type: 'numeric', precision: 12, scale: 2 })
  deliveryFee!: string;

  @Column({ name: 'is_active', type: 'boolean' })
  isActive!: boolean;

  @Column({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @Column({ name: 'updated_at', type: 'timestamptz' })
  updatedAt!: Date;
}

@Entity({ name: 'delivery_zone_areas' })
export class DeliveryZoneAreaEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'delivery_zone_id', type: 'uuid' })
  deliveryZoneId!: string;

  @Column({ type: 'varchar', length: 100 })
  city!: string;

  @Column({ type: 'varchar', length: 150 })
  area!: string;

  @Column({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;
}

@Entity({ name: 'company_locations' })
export class CompanyLocationEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'varchar', length: 150 })
  name!: string;

  @Column({ type: 'varchar', length: 100 })
  city!: string;

  @Column({ type: 'varchar', length: 150 })
  area!: string;

  @Column({ type: 'varchar', length: 200 })
  street!: string;

  @Column({ name: 'is_active', type: 'boolean' })
  isActive!: boolean;

  @Column({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @Column({ name: 'updated_at', type: 'timestamptz' })
  updatedAt!: Date;
}

@Entity({ name: 'order_tasks' })
export class OrderTaskEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'order_item_id', type: 'uuid' })
  orderItemId!: string;

  @Column({ name: 'assigned_employee_id', type: 'uuid', nullable: true })
  assignedEmployeeId!: string | null;

  @Column({ name: 'assigned_by', type: 'uuid', nullable: true })
  assignedBy!: string | null;

  @Column({ name: 'assigned_at', type: 'timestamptz', nullable: true })
  assignedAt!: Date | null;

  @Column({ name: 'task_type', type: 'enum', enum: taskTypes, enumName: 'task_type' })
  taskType!: (typeof taskTypes)[number];

  @Column({ type: 'enum', enum: taskStatuses, enumName: 'task_status' })
  status!: (typeof taskStatuses)[number];

  @Column({ name: 'company_location_id', type: 'uuid', nullable: true })
  companyLocationId!: string | null;

  @Column({ name: 'client_address_id', type: 'uuid', nullable: true })
  clientAddressId!: string | null;

  @Column({ name: 'origin_label', type: 'varchar', length: 200, nullable: true })
  originLabel!: string | null;

  @Column({ name: 'origin_city', type: 'varchar', length: 100, nullable: true })
  originCity!: string | null;

  @Column({ name: 'origin_area', type: 'varchar', length: 150, nullable: true })
  originArea!: string | null;

  @Column({ name: 'origin_line', type: 'text', nullable: true })
  originLine!: string | null;

  @Column({ name: 'destination_label', type: 'varchar', length: 200, nullable: true })
  destinationLabel!: string | null;

  @Column({ name: 'destination_city', type: 'varchar', length: 100, nullable: true })
  destinationCity!: string | null;

  @Column({ name: 'destination_area', type: 'varchar', length: 150, nullable: true })
  destinationArea!: string | null;

  @Column({ name: 'destination_line', type: 'text', nullable: true })
  destinationLine!: string | null;

  @Column({ name: 'scheduled_at', type: 'timestamptz', nullable: true })
  scheduledAt!: Date | null;

  @Column({ name: 'started_at', type: 'timestamptz', nullable: true })
  startedAt!: Date | null;

  @Column({ name: 'completed_at', type: 'timestamptz', nullable: true })
  completedAt!: Date | null;

  @Column({ type: 'text', nullable: true })
  notes!: string | null;

  @Column({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @Column({ name: 'updated_at', type: 'timestamptz' })
  updatedAt!: Date;
}
