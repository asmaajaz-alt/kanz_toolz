import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  OnModuleInit,
  PayloadTooLargeException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { randomUUID } from 'crypto';
import { promises as fs } from 'fs';
import path from 'path';
import { DataSource, Repository } from 'typeorm';
import { AccessTokenPayload } from '../../auth/interfaces';
import { ImageRejected, processUploadedImage } from '../image-processing';
import { MediaEntity } from '../entities/media.entity';
import { mediaSettings, MediaSettings } from '../media.settings';

export interface UploadedImageFile {
  path: string;
  size: number;
}

export interface StoredMedia {
  id: string;
  url: string;
  mimeType: 'image/webp';
  fileSize: string;
  width: number;
  height: number;
}

export interface OpenedMedia {
  absolutePath: string;
  cacheControl: string;
  size: number;
}

const publicMediaSql = `
  SELECT 1
  FROM unit_media link
  JOIN units unit ON unit.id = link.unit_id
  JOIN product_variants variant ON variant.id = unit.variant_id AND variant.is_active
  JOIN products product ON product.id = variant.product_id AND product.is_active
  JOIN categories category ON category.id = product.category_id AND category.is_active
  WHERE link.media_id = $1
    AND unit.approval_status = 'APPROVED'
    AND unit.operational_status = 'ACTIVE'
    AND unit.shipment_status = 'RECEIVED'
  LIMIT 1
`;

@Injectable()
export class MediaService implements OnModuleInit {
  constructor(
    private readonly config: ConfigService,
    private readonly dataSource: DataSource,
    @InjectRepository(MediaEntity) private readonly media: Repository<MediaEntity>,
  ) {}

  async onModuleInit(): Promise<void> {
    const settings = this.settings();
    await fs.mkdir(path.join(settings.uploadDir, 'tmp'), { recursive: true });
    await fs.mkdir(path.join(settings.uploadDir, 'media'), { recursive: true });
  }

  async upload(userId: string, file?: UploadedImageFile): Promise<StoredMedia> {
    if (!file?.path) throw new BadRequestException('IMAGE_FILE_REQUIRED');
    const settings = this.settings();
    if (file.size > settings.maxBytes) {
      await fs.rm(file.path, { force: true });
      throw new PayloadTooLargeException('IMAGE_TOO_LARGE');
    }
    const now = new Date();
    const relative = path.posix.join(
      'media',
      String(now.getUTCFullYear()),
      String(now.getUTCMonth() + 1).padStart(2, '0'),
      `${randomUUID()}.webp`,
    );
    const output = this.resolveInside(settings.uploadDir, relative);
    try {
      const processed = await this.process(file.path, output, settings);
      try {
        const saved = await this.media.save(this.media.create({
          uploadedBy: userId,
          fileUrl: relative,
          fileType: 'webp',
          mimeType: 'image/webp',
          fileSize: String(processed.size),
          createdAt: now,
        }));
        return {
          id: saved.id,
          url: `/api/v1/media/${saved.id}`,
          mimeType: 'image/webp',
          fileSize: String(processed.size),
          width: processed.width,
          height: processed.height,
        };
      } catch (error) {
        await fs.rm(output, { force: true });
        throw error;
      }
    } finally {
      await fs.rm(file.path, { force: true });
    }
  }

  async open(mediaId: string, user?: AccessTokenPayload): Promise<OpenedMedia> {
    const record = await this.media.findOne({ where: { id: mediaId } });
    if (!record) throw new NotFoundException('MEDIA_NOT_FOUND');
    const [publicLink] = await this.dataSource.query<Array<{ '?column?'?: number }>>(publicMediaSql, [mediaId]);
    const isPublic = Boolean(publicLink);
    if (!isPublic) {
      const admin = user?.roles.some((role) => role === 'ADMIN' || role === 'SUPER_ADMIN') ?? false;
      if (!user) throw new NotFoundException('MEDIA_NOT_FOUND');
      if (!admin && record.uploadedBy !== user.sub) throw new ForbiddenException('FORBIDDEN');
    }
    const absolutePath = this.resolveInside(this.settings().uploadDir, record.fileUrl);
    let size = 0;
    try {
      size = (await fs.stat(absolutePath)).size;
    } catch {
      throw new NotFoundException('MEDIA_FILE_NOT_FOUND');
    }
    return {
      absolutePath,
      size,
      cacheControl: isPublic
        ? 'public, max-age=31536000, immutable'
        : 'private, no-store',
    };
  }

  private async process(inputPath: string, outputPath: string, settings: MediaSettings) {
    try {
      return await processUploadedImage(inputPath, outputPath, settings);
    } catch (error) {
      if (error instanceof ImageRejected) throw new BadRequestException(error.code);
      throw error;
    }
  }

  private settings(): MediaSettings {
    return mediaSettings(this.config);
  }

  private resolveInside(root: string, relativePath: string): string {
    if (!relativePath || relativePath.includes('\0') || path.isAbsolute(relativePath)) {
      throw new NotFoundException('MEDIA_NOT_FOUND');
    }
    const rootPath = path.resolve(root);
    const target = path.resolve(rootPath, relativePath);
    if (target !== rootPath && !target.startsWith(rootPath + path.sep)) {
      throw new NotFoundException('MEDIA_NOT_FOUND');
    }
    return target;
  }
}
