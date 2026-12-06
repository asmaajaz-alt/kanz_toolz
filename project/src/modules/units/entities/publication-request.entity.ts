import { Column, Entity, PrimaryColumn, PrimaryGeneratedColumn } from 'typeorm';
import { conditionGrades } from '../../../database/enums';

export const publicationRequestStatuses = ['PENDING', 'APPROVED', 'REJECTED'] as const;
export type PublicationRequestStatus = (typeof publicationRequestStatuses)[number];

@Entity({ name: 'publication_requests' })
export class PublicationRequestEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'requested_by', type: 'uuid' })
  requestedBy!: string;

  @Column({ type: 'varchar', length: 200 })
  title!: string;

  @Column({ type: 'text', nullable: true })
  description!: string | null;

  @Column({
    name: 'condition_grade',
    type: 'enum',
    enum: conditionGrades,
    enumName: 'condition_grade',
    nullable: true,
  })
  conditionGrade!: (typeof conditionGrades)[number] | null;

  @Column({ type: 'jsonb', nullable: true })
  specifications!: Record<string, unknown> | null;

  @Column({ name: 'rental_price', type: 'numeric', precision: 12, scale: 2 })
  rentalPrice!: string;

  @Column({ type: 'varchar', length: 20 })
  status!: PublicationRequestStatus;

  @Column({ name: 'reviewed_by', type: 'uuid', nullable: true })
  reviewedBy!: string | null;

  @Column({ name: 'reviewed_at', type: 'timestamptz', nullable: true })
  reviewedAt!: Date | null;

  @Column({ name: 'rejection_reason', type: 'text', nullable: true })
  rejectionReason!: string | null;

  @Column({ name: 'unit_id', type: 'uuid', nullable: true })
  unitId!: string | null;

  @Column({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @Column({ name: 'updated_at', type: 'timestamptz' })
  updatedAt!: Date;
}

@Entity({ name: 'publication_request_media' })
export class PublicationRequestMediaEntity {
  @PrimaryColumn({ name: 'request_id', type: 'uuid' })
  requestId!: string;

  @PrimaryColumn({ name: 'media_id', type: 'uuid' })
  mediaId!: string;

  @Column({ name: 'sort_order', type: 'int' })
  sortOrder!: number;
}
