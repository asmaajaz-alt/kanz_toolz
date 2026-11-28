import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ProviderEntity } from './entities/provider.entity';
import { ProvidersController } from './providers.controller';
import { AuthModule } from '../auth/auth.module';

@Module({
  imports: [TypeOrmModule.forFeature([ProviderEntity]), AuthModule],
  controllers: [ProvidersController],
})
export class ProvidersModule {}
