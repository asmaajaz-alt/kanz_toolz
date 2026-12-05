import { BadRequestException, ForbiddenException, NotFoundException, PayloadTooLargeException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { promises as fs } from 'fs';
import os from 'os';
import path from 'path';
import sharp from 'sharp';
import { MediaService } from './services/media.service';
import { MediaEntity } from './entities/media.entity';

const USER_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OTHER_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const MEDIA_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

describe('MediaService', () => {
  beforeAll(() => {
    sharp.cache(false);
  });
  let directory: string;
  let service: MediaService;
  let save: jest.Mock;
  let findOne: jest.Mock;
  let query: jest.Mock;

  beforeEach(async () => {
    directory = await fs.mkdtemp(path.join(os.tmpdir(), 'kanz-media-'));
    save = jest.fn(async (value: MediaEntity) => ({ ...value, id: MEDIA_ID }));
    findOne = jest.fn();
    query = jest.fn();
    const config = {
      get: (key: string) => ({
        MEDIA_UPLOAD_DIR: directory,
        MEDIA_MAX_BYTES: 1024,
        MEDIA_MAX_WIDTH: 1600,
        MEDIA_MAX_HEIGHT: 1600,
        MEDIA_WEBP_QUALITY: 82,
        MEDIA_MAX_INPUT_DIMENSION: 8000,
      })[key],
    } as ConfigService;
    service = new MediaService(
      config,
      { query } as never,
      { create: (value: MediaEntity) => value, save, findOne } as never,
    );
  });

  afterEach(async () => {
    await fs.rm(directory, { recursive: true, force: true });
  });

  async function imageFile(format: 'jpeg' | 'png' | 'webp'): Promise<{ path: string; size: number }> {
    const filePath = path.join(directory, `input.${format}`);
    const image = sharp({
      create: { width: 6, height: 4, channels: 3, background: { r: 1, g: 2, b: 3 } },
    });
    const encoded = format === 'jpeg' ? image.jpeg() : format === 'png' ? image.png() : image.webp();
    await fs.writeFile(filePath, await encoded.toBuffer());
    return { path: filePath, size: (await fs.stat(filePath)).size };
  }

  it.each(['jpeg', 'png', 'webp'] as const)('stores one webp for a valid %s upload', async (format) => {
    const file = await imageFile(format);
    const stored = await service.upload(USER_ID, file);
    const saved = save.mock.calls[0][0] as MediaEntity;
    const output = path.join(directory, saved.fileUrl);
    const image = sharp(output);
    const metadata = await image.metadata();
    image.destroy();
    expect(stored).toEqual(expect.objectContaining({
      id: MEDIA_ID,
      url: `/api/v1/media/${MEDIA_ID}`,
      mimeType: 'image/webp',
      width: 6,
      height: 4,
    }));
    expect(saved.fileUrl.endsWith('.webp')).toBe(true);
    expect(saved.fileUrl).not.toContain(directory);
    expect(metadata.format).toBe('webp');
    await expect(fs.access(file.path)).rejects.toThrow();
  });

  it('rejects an oversized file before processing', async () => {
    const file = await imageFile('png');
    await expect(service.upload(USER_ID, { ...file, size: 2048 })).rejects.toBeInstanceOf(PayloadTooLargeException);
    expect(save).not.toHaveBeenCalled();
    await expect(fs.access(file.path)).rejects.toThrow();
  });

  it('rejects invalid image content', async () => {
    const filePath = path.join(directory, 'fake.jpg');
    await fs.writeFile(filePath, Buffer.from('not-an-image'));
    await expect(service.upload(USER_ID, { path: filePath, size: 12 })).rejects.toBeInstanceOf(BadRequestException);
    expect(save).not.toHaveBeenCalled();
    expect(await fs.readdir(directory)).not.toEqual(expect.arrayContaining([expect.stringMatching(/\.webp$/)]));
  });

  it('removes the processed file when the database save fails', async () => {
    save.mockRejectedValue(new Error('db down'));
    const file = await imageFile('jpeg');
    await expect(service.upload(USER_ID, file)).rejects.toThrow('db down');
    const files = await fs.readdir(directory, { recursive: true });
    expect(files.some((entry) => String(entry).endsWith('.webp'))).toBe(false);
  });

  it('serves a publicly listed image without authentication', async () => {
    const relative = path.join('media', 'public.webp');
    await fs.mkdir(path.dirname(path.join(directory, relative)), { recursive: true });
    await fs.writeFile(path.join(directory, relative), 'webp');
    findOne.mockResolvedValue({ id: MEDIA_ID, fileUrl: relative.replaceAll('\\', '/'), uploadedBy: USER_ID });
    query.mockResolvedValue([{ ok: 1 }]);
    const opened = await service.open(MEDIA_ID);
    expect(opened.cacheControl).toBe('public, max-age=31536000, immutable');
    expect(query).toHaveBeenCalledWith(expect.stringContaining("unit.shipment_status = 'RECEIVED'"), [MEDIA_ID]);
    expect(query.mock.calls[0][0]).toContain("unit.approval_status = 'APPROVED'");
  });

  it('hides a private image from anonymous users and other accounts', async () => {
    findOne.mockResolvedValue({ id: MEDIA_ID, fileUrl: 'media/private.webp', uploadedBy: USER_ID });
    query.mockResolvedValue([]);
    await expect(service.open(MEDIA_ID)).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.open(MEDIA_ID, { sub: OTHER_ID, roles: ['CLIENT'], permissions: [], employeeId: null }))
      .rejects.toBeInstanceOf(ForbiddenException);
  });

  it('allows the uploader and an admin to read a private image without public caching', async () => {
    const relative = 'media/private.webp';
    await fs.mkdir(path.join(directory, 'media'), { recursive: true });
    await fs.writeFile(path.join(directory, relative), 'webp');
    findOne.mockResolvedValue({ id: MEDIA_ID, fileUrl: relative, uploadedBy: USER_ID });
    query.mockResolvedValue([]);
    const owner = await service.open(MEDIA_ID, {
      sub: USER_ID, roles: ['CLIENT'], permissions: [], employeeId: null,
    });
    const admin = await service.open(MEDIA_ID, {
      sub: OTHER_ID, roles: ['SUPER_ADMIN'], permissions: [], employeeId: null,
    });
    expect(owner.cacheControl).toBe('private, no-store');
    expect(admin.cacheControl).toBe('private, no-store');
  });

  it('reports a missing record and a missing file without exposing the path', async () => {
    findOne.mockResolvedValueOnce(null);
    await expect(service.open(MEDIA_ID)).rejects.toMatchObject({ message: 'MEDIA_NOT_FOUND' });
    findOne.mockResolvedValue({ id: MEDIA_ID, fileUrl: 'media/missing.webp', uploadedBy: USER_ID });
    query.mockResolvedValue([{ ok: 1 }]);
    await expect(service.open(MEDIA_ID)).rejects.toMatchObject({ message: 'MEDIA_FILE_NOT_FOUND' });
  });

  it('rejects a stored path that escapes the upload directory', async () => {
    findOne.mockResolvedValue({ id: MEDIA_ID, fileUrl: '../secret.webp', uploadedBy: USER_ID });
    query.mockResolvedValue([{ ok: 1 }]);
    await expect(service.open(MEDIA_ID)).rejects.toMatchObject({ message: 'MEDIA_NOT_FOUND' });
  });
});
