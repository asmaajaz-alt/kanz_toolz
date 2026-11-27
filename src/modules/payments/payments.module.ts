import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import {
  CashRemittanceEntity,
  IdempotencyKeyEntity,
  PaymentEntity,
} from './entities/payments.entities';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      PaymentEntity,
      CashRemittanceEntity,
      IdempotencyKeyEntity,
    ]),
  ],
})
export class PaymentsModule {}
