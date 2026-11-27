import { Column, Entity, PrimaryColumn, PrimaryGeneratedColumn } from 'typeorm';
import { insuranceDecisions, paymentMethods } from '../../../database/enums';

@Entity({ name: 'insurance_policies' })
export class InsurancePolicyEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'variant_id', type: 'uuid' })
  variantId!: string;

  @Column({ name: 'insurance_amount', type: 'numeric', precision: 12, scale: 2 })
  insuranceAmount!: string;

  @Column({ name: 'is_active', type: 'boolean' })
  isActive!: boolean;

  @Column({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @Column({ name: 'updated_at', type: 'timestamptz' })
  updatedAt!: Date;
}

@Entity({ name: 'insurance_decisions' })
export class InsuranceDecisionEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'order_item_id', type: 'uuid' })
  orderItemId!: string;

  @Column({ name: 'pre_delivery_report_id', type: 'uuid' })
  preDeliveryReportId!: string;

  @Column({ name: 'return_report_id', type: 'uuid' })
  returnReportId!: string;

  @Column({ name: 'employee_id', type: 'uuid' })
  employeeId!: string;

  @Column({
    type: 'enum',
    enum: insuranceDecisions,
    enumName: 'insurance_decision',
  })
  decision!: (typeof insuranceDecisions)[number];

  @Column({ name: 'decision_reason', type: 'text' })
  decisionReason!: string;

  @Column({ name: 'decided_at', type: 'timestamptz' })
  decidedAt!: Date;

  @Column({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;
}

@Entity({ name: 'insurance_decision_media' })
export class InsuranceDecisionMediaEntity {
  @PrimaryColumn({ name: 'decision_id', type: 'uuid' })
  decisionId!: string;

  @PrimaryColumn({ name: 'media_id', type: 'uuid' })
  mediaId!: string;
}

@Entity({ name: 'insurance_settlements' })
export class InsuranceSettlementEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'order_item_id', type: 'uuid' })
  orderItemId!: string;

  @Column({ name: 'insurance_decision_id', type: 'uuid' })
  insuranceDecisionId!: string;

  @Column({ name: 'employee_id', type: 'uuid' })
  employeeId!: string;

  @Column({
    type: 'enum',
    enum: insuranceDecisions,
    enumName: 'insurance_decision',
  })
  decision!: (typeof insuranceDecisions)[number];

  @Column({ type: 'numeric', precision: 12, scale: 2 })
  amount!: string;

  @Column({
    name: 'refund_method',
    type: 'enum',
    enum: paymentMethods,
    enumName: 'payment_method',
    nullable: true,
  })
  refundMethod!: (typeof paymentMethods)[number] | null;

  @Column({ name: 'settled_at', type: 'timestamptz' })
  settledAt!: Date;

  @Column({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;
}
