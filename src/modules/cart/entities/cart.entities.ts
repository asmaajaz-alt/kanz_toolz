import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';
import { cartStatuses } from '../../../database/enums';

@Entity({ name: 'carts' })
export class CartEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'user_id', type: 'uuid' })
  userId!: string;

  @Column({ type: 'enum', enum: cartStatuses, enumName: 'cart_status' })
  status!: (typeof cartStatuses)[number];

  @Column({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @Column({ name: 'updated_at', type: 'timestamptz' })
  updatedAt!: Date;
}

@Entity({ name: 'cart_lines' })
export class CartLineEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'cart_id', type: 'uuid' })
  cartId!: string;

  @Column({ name: 'package_id', type: 'uuid', nullable: true })
  packageId!: string | null;

  @Column({ name: 'line_name', type: 'varchar', length: 200, nullable: true })
  lineName!: string | null;

  @Column({ name: 'rental_start', type: 'timestamptz', nullable: true })
  rentalStart!: Date | null;

  @Column({ name: 'rental_end', type: 'timestamptz', nullable: true })
  rentalEnd!: Date | null;

  @Column({ name: 'delivery_address_id', type: 'uuid', nullable: true })
  deliveryAddressId!: string | null;

  @Column({ name: 'technician_requested', type: 'boolean' })
  technicianRequested!: boolean;

  @Column({ name: 'technician_start', type: 'timestamptz', nullable: true })
  technicianStart!: Date | null;

  @Column({ name: 'technician_end', type: 'timestamptz', nullable: true })
  technicianEnd!: Date | null;

  @Column({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;
}

@Entity({ name: 'cart_line_items' })
export class CartLineItemEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'cart_line_id', type: 'uuid' })
  cartLineId!: string;

  @Column({ name: 'variant_id', type: 'uuid' })
  variantId!: string;

  @Column({ name: 'unit_id', type: 'uuid', nullable: true })
  unitId!: string | null;

  @Column({ type: 'int' })
  quantity!: number;

  @Column({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;
}
