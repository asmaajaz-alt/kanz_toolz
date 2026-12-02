import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { MediaController, OptionalJwtAuthGuard } from './media.controller';
import { MediaEntity } from './entities/media.entity';
import { MediaService } from './media.service';

@Module({
  imports: [TypeOrmModule.forFeature([MediaEntity])],
  controllers: [MediaController],
  providers: [MediaService, OptionalJwtAuthGuard],
})
export class MediaModule {}
