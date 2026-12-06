import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AddressEntity, UserEntity } from './entities/users.entities';

@Module({
  imports: [TypeOrmModule.forFeature([UserEntity, AddressEntity])],
})
export class UsersModule {}
