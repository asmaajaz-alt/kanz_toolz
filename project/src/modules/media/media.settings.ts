import { ConfigService } from '@nestjs/config';
import path from 'path';

export interface MediaSettings {
  uploadDir: string;
  maxBytes: number;
  maxWidth: number;
  maxHeight: number;
  webpQuality: number;
  maxInputDimension: number;
}

export function mediaSettings(config: ConfigService): MediaSettings {
  return {
    uploadDir: path.resolve(config.get<string>('MEDIA_UPLOAD_DIR') || 'storage/uploads'),
    maxBytes: config.get<number>('MEDIA_MAX_BYTES') ?? 10 * 1024 * 1024,
    maxWidth: config.get<number>('MEDIA_MAX_WIDTH') ?? 1600,
    maxHeight: config.get<number>('MEDIA_MAX_HEIGHT') ?? 1600,
    webpQuality: config.get<number>('MEDIA_WEBP_QUALITY') ?? 82,
    maxInputDimension: config.get<number>('MEDIA_MAX_INPUT_DIMENSION') ?? 8000,
  };
}
