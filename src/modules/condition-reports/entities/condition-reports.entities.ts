import { Column, Entity, PrimaryColumn, PrimaryGeneratedColumn } from 'typeorm';
import { conditionGrades, inspectionStages } from '../../../database/enums';

@Entity({ name: 'condition_reports' })
export class ConditionReportEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'order_item_id', type: 'uuid' })
  orderItemId!: string;

  @Column({ name: 'employee_id', type: 'uuid' })
  employeeId!: string;

  @Column({
    type: 'enum',
    enum: inspectionStages,
    enumName: 'inspection_stage',
  })
  stage!: (typeof inspectionStages)[number];

  @Column({
    name: 'condition_grade',
    type: 'enum',
    enum: conditionGrades,
    enumName: 'condition_grade',
  })
  conditionGrade!: (typeof conditionGrades)[number];

  @Column({ type: 'text', nullable: true })
  notes!: string | null;

  @Column({ name: 'inspected_at', type: 'timestamptz' })
  inspectedAt!: Date;

  @Column({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;
}

@Entity({ name: 'condition_report_media' })
export class ConditionReportMediaEntity {
  @PrimaryColumn({ name: 'report_id', type: 'uuid' })
  reportId!: string;

  @PrimaryColumn({ name: 'media_id', type: 'uuid' })
  mediaId!: string;
}
