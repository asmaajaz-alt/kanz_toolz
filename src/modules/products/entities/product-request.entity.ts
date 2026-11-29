import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';

export const productRequestStatuses = ['PENDING', 'APPROVED', 'REJECTED'] as const;
export type ProductRequestStatus = (typeof productRequestStatuses)[number];

@Entity({ name: 'product_requests' })
export class ProductRequestEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'requested_by', type: 'uuid' })
  requestedBy!: string;

  @Column({ name: 'reviewed_by', type: 'uuid', nullable: true })
  reviewedBy!: string | null;

  @Column({ name: 'category_id', type: 'uuid' })
  categoryId!: string;

  @Column({ type: 'varchar', length: 200 })
  name!: string;

  @Column({ type: 'text', nullable: true })
  description!: string | null;

  @Column({ type: 'varchar', length: 100, nullable: true })
  brand!: string | null;

  @Column({ name: 'safety_instructions', type: 'text', nullable: true })
  safetyInstructions!: string | null;

  @Column({ name: 'variant_name', type: 'varchar', length: 200 })
  variantName!: string;

  @Column({ type: 'jsonb', nullable: true })
  specifications!: Record<string, unknown> | null;

  @Column({ type: 'varchar', length: 20 })
  status!: ProductRequestStatus;

  @Column({ name: 'rejection_reason', type: 'text', nullable: true })
  rejectionReason!: string | null;

  @Column({ name: 'approved_product_id', type: 'uuid', nullable: true })
  approvedProductId!: string | null;

  @Column({ name: 'approved_variant_id', type: 'uuid', nullable: true })
  approvedVariantId!: string | null;

  @Column({ name: 'reviewed_at', type: 'timestamptz', nullable: true })
  reviewedAt!: Date | null;

  @Column({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;
}
