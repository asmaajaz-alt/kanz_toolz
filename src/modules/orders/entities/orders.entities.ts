import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';
import {
  insuranceStatuses,
  orderItemStatuses,
  orderStatuses,
  packageTypes,
  quoteStatuses,
} from '../../../database/enums';

export interface DeliveryAddressSnapshot {
  id: string;
  label: string | null;
  recipientName: string | null;
  recipientPhone: string | null;
  country: string | null;
  city: string;
  area: string;
  street: string | null;
  building: string | null;
  floor: string | null;
  apartment: string | null;
  latitude: string | null;
  longitude: string | null;
  additionalDirections: string | null;
}

@Entity({ name: 'checkout_quotes' })
export class CheckoutQuoteEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'user_id', type: 'uuid' })
  userId!: string;

  @Column({ name: 'cart_id', type: 'uuid' })
  cartId!: string;

  @Column({ name: 'quote_token', type: 'varchar', length: 255 })
  quoteToken!: string;

  @Column({ name: 'rental_total', type: 'numeric', precision: 12, scale: 2 })
  rentalTotal!: string;

  @Column({ name: 'insurance_total', type: 'numeric', precision: 12, scale: 2 })
  insuranceTotal!: string;

  @Column({ name: 'delivery_zone_id', type: 'uuid' })
  deliveryZoneId!: string;

  @Column({ name: 'delivery_fee', type: 'numeric', precision: 12, scale: 2 })
  deliveryFee!: string;

  @Column({ name: 'technician_requested', type: 'boolean' })
  technicianRequested!: boolean;

  @Column({ name: 'technician_start', type: 'timestamptz', nullable: true })
  technicianStart!: Date | null;

  @Column({ name: 'technician_end', type: 'timestamptz', nullable: true })
  technicianEnd!: Date | null;

  @Column({ name: 'technician_fee', type: 'numeric', precision: 12, scale: 2 })
  technicianFee!: string;

  @Column({ name: 'total_amount', type: 'numeric', precision: 12, scale: 2 })
  totalAmount!: string;

  @Column({ type: 'varchar', length: 3 })
  currency!: string;

  @Column({ type: 'enum', enum: quoteStatuses, enumName: 'quote_status' })
  status!: (typeof quoteStatuses)[number];

  @Column({ name: 'expires_at', type: 'timestamptz', nullable: true })
  expiresAt!: Date | null;

  @Column({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;
}

@Entity({ name: 'quote_items' })
export class QuoteItemEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'quote_id', type: 'uuid' })
  quoteId!: string;

  @Column({ name: 'cart_line_id', type: 'uuid' })
  cartLineId!: string;

  @Column({ name: 'rental_start', type: 'timestamptz', nullable: true })
  rentalStart!: Date | null;

  @Column({ name: 'rental_end', type: 'timestamptz', nullable: true })
  rentalEnd!: Date | null;

  @Column({ name: 'package_id_snapshot', type: 'uuid', nullable: true })
  packageIdSnapshot!: string | null;

  @Column({ name: 'package_type_snapshot', type: 'enum', enum: packageTypes, enumName: 'package_type', nullable: true })
  packageTypeSnapshot!: (typeof packageTypes)[number] | null;

  @Column({ name: 'line_name_snapshot', type: 'varchar', length: 200, nullable: true })
  lineNameSnapshot!: string | null;

  @Column({ name: 'delivery_address_snapshot', type: 'jsonb', nullable: true })
  deliveryAddressSnapshot!: DeliveryAddressSnapshot | null;

  @Column({ name: 'variant_id', type: 'uuid' })
  variantId!: string;

  @Column({ name: 'unit_id', type: 'uuid' })
  unitId!: string;

  @Column({ name: 'owner_user_id', type: 'uuid', nullable: true })
  ownerUserId!: string | null;

  @Column({ name: 'rental_price', type: 'numeric', precision: 12, scale: 2 })
  rentalPrice!: string;

  @Column({ name: 'insurance_amount', type: 'numeric', precision: 12, scale: 2 })
  insuranceAmount!: string;

  @Column({ name: 'commission_rate', type: 'numeric', precision: 5, scale: 2 })
  commissionRate!: string;

  @Column({ name: 'owner_amount', type: 'numeric', precision: 12, scale: 2 })
  ownerAmount!: string;

  @Column({ name: 'platform_commission', type: 'numeric', precision: 12, scale: 2 })
  platformCommission!: string;
}

@Entity({ name: 'orders' })
export class OrderEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'order_number', type: 'varchar', length: 50 })
  orderNumber!: string;

  @Column({ name: 'user_id', type: 'uuid' })
  userId!: string;

  @Column({ name: 'quote_id', type: 'uuid', nullable: true })
  quoteId!: string | null;

  @Column({ type: 'enum', enum: orderStatuses, enumName: 'order_status' })
  status!: (typeof orderStatuses)[number];

  @Column({ name: 'rental_total', type: 'numeric', precision: 12, scale: 2 })
  rentalTotal!: string;

  @Column({ name: 'insurance_total', type: 'numeric', precision: 12, scale: 2 })
  insuranceTotal!: string;

  @Column({ name: 'delivery_zone_id', type: 'uuid' })
  deliveryZoneId!: string;

  @Column({ name: 'delivery_fee', type: 'numeric', precision: 12, scale: 2 })
  deliveryFee!: string;

  @Column({ name: 'technician_requested', type: 'boolean' })
  technicianRequested!: boolean;

  @Column({ name: 'technician_fee', type: 'numeric', precision: 12, scale: 2 })
  technicianFee!: string;

  @Column({ name: 'total_amount', type: 'numeric', precision: 12, scale: 2 })
  totalAmount!: string;

  @Column({ type: 'varchar', length: 3 })
  currency!: string;

  @Column({ name: 'confirmed_at', type: 'timestamptz', nullable: true })
  confirmedAt!: Date | null;

  @Column({ name: 'completed_at', type: 'timestamptz', nullable: true })
  completedAt!: Date | null;

  @Column({ name: 'cancelled_at', type: 'timestamptz', nullable: true })
  cancelledAt!: Date | null;

  @Column({ name: 'cancellation_reason', type: 'text', nullable: true })
  cancellationReason!: string | null;

  @Column({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @Column({ name: 'updated_at', type: 'timestamptz' })
  updatedAt!: Date;
}

@Entity({ name: 'order_status_history' })
export class OrderStatusHistoryEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'order_id', type: 'uuid' })
  orderId!: string;

  @Column({
    name: 'from_status',
    type: 'enum',
    enum: orderStatuses,
    enumName: 'order_status',
    nullable: true,
  })
  fromStatus!: (typeof orderStatuses)[number] | null;

  @Column({
    name: 'to_status',
    type: 'enum',
    enum: orderStatuses,
    enumName: 'order_status',
  })
  toStatus!: (typeof orderStatuses)[number];

  @Column({ name: 'changed_by', type: 'uuid', nullable: true })
  changedBy!: string | null;

  @Column({ type: 'text', nullable: true })
  reason!: string | null;

  @Column({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;
}

@Entity({ name: 'order_lines' })
export class OrderLineEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'order_id', type: 'uuid' })
  orderId!: string;

  @Column({ name: 'package_id', type: 'uuid', nullable: true })
  packageId!: string | null;

  @Column({ name: 'line_name', type: 'varchar', length: 200, nullable: true })
  lineName!: string | null;

  @Column({
    name: 'package_type',
    type: 'enum',
    enum: packageTypes,
    enumName: 'package_type',
  })
  packageType!: (typeof packageTypes)[number];

  @Column({ name: 'rental_start', type: 'timestamptz' })
  rentalStart!: Date;

  @Column({ name: 'rental_end', type: 'timestamptz' })
  rentalEnd!: Date;

  @Column({ name: 'delivery_address_id', type: 'uuid', nullable: true })
  deliveryAddressId!: string | null;

  @Column({ name: 'delivery_address_snapshot', type: 'jsonb', nullable: true })
  deliveryAddressSnapshot!: DeliveryAddressSnapshot | null;

  @Column({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;
}

@Entity({ name: 'order_items' })
export class OrderItemEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'order_line_id', type: 'uuid' })
  orderLineId!: string;

  @Column({ name: 'unit_id', type: 'uuid' })
  unitId!: string;

  @Column({ name: 'owner_user_id', type: 'uuid', nullable: true })
  ownerUserId!: string | null;

  @Column({ name: 'variant_id', type: 'uuid' })
  variantId!: string;

  @Column({
    type: 'enum',
    enum: orderItemStatuses,
    enumName: 'order_item_status',
  })
  status!: (typeof orderItemStatuses)[number];

  @Column({ name: 'rental_start', type: 'timestamptz' })
  rentalStart!: Date;

  @Column({ name: 'rental_end', type: 'timestamptz' })
  rentalEnd!: Date;

  @Column({ name: 'rental_price', type: 'numeric', precision: 12, scale: 2 })
  rentalPrice!: string;

  @Column({ name: 'commission_rate', type: 'numeric', precision: 5, scale: 2 })
  commissionRate!: string;

  @Column({ name: 'platform_commission', type: 'numeric', precision: 12, scale: 2 })
  platformCommission!: string;

  @Column({ name: 'owner_amount', type: 'numeric', precision: 12, scale: 2 })
  ownerAmount!: string;

  @Column({ name: 'insurance_amount', type: 'numeric', precision: 12, scale: 2 })
  insuranceAmount!: string;

  @Column({
    name: 'insurance_status',
    type: 'enum',
    enum: insuranceStatuses,
    enumName: 'insurance_status',
  })
  insuranceStatus!: (typeof insuranceStatuses)[number];

  @Column({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @Column({ name: 'updated_at', type: 'timestamptz' })
  updatedAt!: Date;
}
