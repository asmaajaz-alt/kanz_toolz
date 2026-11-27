import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

@Entity({ name: 'unit_blocks' })
@Index('unit_blocks_one_per_order_item', ['orderItemId'], {
  unique: true,
  where: 'order_item_id IS NOT NULL',
})
export class UnitBlockEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'unit_id', type: 'uuid' })
  unitId!: string;

  @Column({ name: 'order_item_id', type: 'uuid', nullable: true })
  orderItemId!: string | null;

  @Column({ name: 'blocked_period', type: 'tstzrange' })
  blockedPeriod!: string;

  @Column({ type: 'varchar', length: 50, nullable: true })
  reason!: string | null;

  @Column({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;
}
