import { Column, Entity, PrimaryColumn, PrimaryGeneratedColumn } from 'typeorm';
import {
  approvalStatuses,
  conditionGrades,
  operationalStatuses,
} from '../../../database/enums';

@Entity({ name: 'units' })
export class UnitEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'owner_user_id', type: 'uuid', nullable: true })
  ownerUserId!: string | null;

  @Column({ name: 'ownership_type', type: 'varchar', length: 20 })
  ownershipType!: 'COMPANY_OWNED' | 'PROVIDER_OWNED';

  @Column({ name: 'variant_id', type: 'uuid' })
  variantId!: string;

  @Column({ type: 'varchar', length: 200, nullable: true })
  title!: string | null;

  @Column({ type: 'text', nullable: true })
  description!: string | null;

  @Column({ name: 'rental_price', type: 'numeric', precision: 12, scale: 2 })
  rentalPrice!: string;

  @Column({
    name: 'approval_status',
    type: 'enum',
    enum: approvalStatuses,
    enumName: 'approval_status',
  })
  approvalStatus!: (typeof approvalStatuses)[number];

  @Column({
    name: 'condition_grade',
    type: 'enum',
    enum: conditionGrades,
    enumName: 'condition_grade',
    nullable: true,
  })
  conditionGrade!: (typeof conditionGrades)[number] | null;

  @Column({
    name: 'operational_status',
    type: 'enum',
    enum: operationalStatuses,
    enumName: 'operational_status',
  })
  operationalStatus!: (typeof operationalStatuses)[number];

  @Column({ name: 'rejection_reason', type: 'text', nullable: true })
  rejectionReason!: string | null;

  @Column({ name: 'reviewed_by', type: 'uuid', nullable: true })
  reviewedBy!: string | null;

  @Column({ name: 'reviewed_at', type: 'timestamptz', nullable: true })
  reviewedAt!: Date | null;

  @Column({ name: 'shipment_status', type: 'varchar', length: 24 })
  shipmentStatus!: 'NOT_APPROVED' | 'PENDING_SHIPMENT' | 'IN_TRANSIT' | 'RECEIVED';

  @Column({ name: 'company_received_at', type: 'timestamptz', nullable: true })
  companyReceivedAt!: Date | null;

  @Column({ name: 'company_received_by', type: 'uuid', nullable: true })
  companyReceivedBy!: string | null;

  @Column({ name: 'shipment_updated_by', type: 'uuid', nullable: true })
  shipmentUpdatedBy!: string | null;

  @Column({ name: 'shipment_updated_at', type: 'timestamptz', nullable: true })
  shipmentUpdatedAt!: Date | null;

  @Column({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @Column({ name: 'updated_at', type: 'timestamptz' })
  updatedAt!: Date;
}

@Entity({ name: 'unit_media' })
export class UnitMediaEntity {
  @PrimaryColumn({ name: 'unit_id', type: 'uuid' })
  unitId!: string;

  @PrimaryColumn({ name: 'media_id', type: 'uuid' })
  mediaId!: string;

  @Column({ name: 'sort_order', type: 'int' })
  sortOrder!: number;
}

@Entity({ name: 'unit_price_history' })
export class UnitPriceHistoryEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'unit_id', type: 'uuid' })
  unitId!: string;

  @Column({ name: 'old_price', type: 'numeric', precision: 12, scale: 2, nullable: true })
  oldPrice!: string | null;

  @Column({ name: 'new_price', type: 'numeric', precision: 12, scale: 2 })
  newPrice!: string;

  @Column({ name: 'changed_by', type: 'uuid', nullable: true })
  changedBy!: string | null;

  @Column({ name: 'effective_at', type: 'timestamptz' })
  effectiveAt!: Date;

  @Column({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;
}

@Entity({ name: 'price_review_requests' })
export class PriceReviewRequestEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'unit_id', type: 'uuid' })
  unitId!: string;

  @Column({ name: 'requested_by', type: 'uuid' })
  requestedBy!: string;

  @Column({ name: 'reviewed_by', type: 'uuid', nullable: true })
  reviewedBy!: string | null;

  @Column({ name: 'current_price', type: 'numeric', precision: 12, scale: 2, nullable: true })
  currentPrice!: string | null;

  @Column({ name: 'requested_price', type: 'numeric', precision: 12, scale: 2 })
  requestedPrice!: string;

  @Column({
    type: 'enum',
    enum: approvalStatuses,
    enumName: 'approval_status',
  })
  status!: (typeof approvalStatuses)[number];

  @Column({ name: 'rejection_reason', type: 'text', nullable: true })
  rejectionReason!: string | null;

  @Column({ name: 'reviewed_at', type: 'timestamptz', nullable: true })
  reviewedAt!: Date | null;

  @Column({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;
}
