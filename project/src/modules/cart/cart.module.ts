import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CategoryEntity } from '../categories/entities/categories.entities';
import { DeliveryModule } from '../delivery/delivery.module';
import { InsurancePolicyEntity } from '../insurance/entities/insurance.entities';
import { ProductEntity, ProductVariantEntity } from '../products/entities/products.entities';
import { TechnicianFeeSettingEntity } from '../technicians/entities/technicians.entities';
import { PackageEntity, PackageItemEntity } from '../packages/entities/packages.entities';
import { UnitEntity } from '../units/entities/units.entities';
import { AddressEntity, UserEntity } from '../users/entities/users.entities';
import { CartController } from './controllers/cart.controller';
import { CartService } from './services/cart.service';
import {
  CartEntity,
  CartLineEntity,
  CartLineItemEntity,
} from './entities/cart.entities';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      CartEntity,
      CartLineEntity,
      CartLineItemEntity,
      PackageEntity,
      PackageItemEntity,
      UnitEntity,
      ProductVariantEntity,
      ProductEntity,
      CategoryEntity,
      InsurancePolicyEntity,
      AddressEntity,
      UserEntity,
      TechnicianFeeSettingEntity,
    ]),
    DeliveryModule,
  ],
  controllers: [CartController],
  providers: [CartService],
})
export class CartModule {}
