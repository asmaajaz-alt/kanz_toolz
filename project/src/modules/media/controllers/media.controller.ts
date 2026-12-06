import {
  Controller,
  ExecutionContext,
  Get,
  Injectable,
  Param,
  ParseUUIDPipe,
  Post,
  Res,
  StreamableFile,
  UnauthorizedException,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProduces,
  ApiTags,
} from '@nestjs/swagger';
import { createReadStream } from 'fs';
import { diskStorage } from 'multer';
import path from 'path';
import { promises as fs } from 'fs';
import { randomUUID } from 'crypto';
import { Response } from 'express';
import { Public, Roles } from '../../auth/auth.decorators';
import { CurrentUser } from '../../auth/current-user.decorator';
import { AccessTokenPayload } from '../../auth/interfaces';
import { MediaService, UploadedImageFile } from '../services/media.service';

@Injectable()
export class OptionalJwtAuthGuard extends AuthGuard('jwt') {
  override canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<{ headers: { authorization?: string } }>();
    if (!request.headers.authorization) return true;
    return super.canActivate(context);
  }

  override handleRequest<TUser = AccessTokenPayload>(err: unknown, user: TUser): TUser {
    if (err || !user) {
      throw err instanceof Error ? err : new UnauthorizedException('UNAUTHENTICATED');
    }
    return user;
  }
}

function uploadRoot(): string {
  return path.resolve(process.env.MEDIA_UPLOAD_DIR || 'storage/uploads');
}

@ApiTags('Media')
@Controller({ path: 'media', version: '1' })
export class MediaController {
  constructor(private readonly media: MediaService) {}

  @Post()
  @Roles('CLIENT', 'ADMIN', 'SUPER_ADMIN')
  @ApiBearerAuth()
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file'],
      properties: {
        file: {
          type: 'string',
          format: 'binary',
          description: 'JPEG, PNG, or WebP. Content is validated and stored once as WebP. Default limit is 10 MB.',
        },
      },
    },
  })
  @ApiCreatedResponse({
    description: 'Processed WebP image. Width and height are returned from processing and are not stored as separate columns.',
  })
  @ApiOperation({
    summary: 'Upload a unit image',
    description: 'Accepts JPEG, PNG, or WebP. Sharp corrects orientation, limits the image to the configured dimensions without enlargement, strips metadata, and stores one WebP file on local disk.',
  })
  @UseInterceptors(FileInterceptor('file', {
    storage: diskStorage({
      destination: (req, file, callback) => {
        const directory = path.join(uploadRoot(), 'tmp');
        fs.mkdir(directory, { recursive: true })
          .then(() => callback(null, directory))
          .catch((error: Error) => callback(error, directory));
      },
      filename: (req, file, callback) => callback(null, randomUUID()),
    }),
    limits: {
      files: 1,
      // The service applies the configured MEDIA_MAX_BYTES limit. This cap only
      // stops a request before the validated configuration has been loaded.
      fileSize: 20 * 1024 * 1024,
    },
  }))
  upload(
    @CurrentUser() user: AccessTokenPayload,
    @UploadedFile() file?: UploadedImageFile,
  ) {
    return this.media.upload(user.sub, file);
  }

  @Get(':mediaId')
  @Public()
  @UseGuards(OptionalJwtAuthGuard)
  @ApiProduces('image/webp')
  @ApiOkResponse({ description: 'Optimized WebP file. Public only when linked to a publicly listed unit.' })
  @ApiOperation({
    summary: 'Retrieve a stored unit image',
    description: 'Images linked to an approved, active, received unit with an active catalog are public. Other images are available only to their uploader or an admin.',
  })
  async open(
    @Param('mediaId', ParseUUIDPipe) mediaId: string,
    @CurrentUser() user: AccessTokenPayload | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StreamableFile> {
    const opened = await this.media.open(mediaId, user);
    response.setHeader('Content-Type', 'image/webp');
    response.setHeader('Cache-Control', opened.cacheControl);
    return new StreamableFile(createReadStream(opened.absolutePath), {
      type: 'image/webp',
      length: opened.size,
    });
  }
}
