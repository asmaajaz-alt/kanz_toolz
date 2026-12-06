import { promises as fs } from 'fs';
import os from 'os';
import path from 'path';
import sharp from 'sharp';
import { ImageRejected, processUploadedImage } from './image-processing';
import { MediaSettings } from './media.settings';

const settings: MediaSettings = {
  uploadDir: '',
  maxBytes: 10 * 1024 * 1024,
  maxWidth: 8,
  maxHeight: 8,
  webpQuality: 82,
  maxInputDimension: 20,
};

describe('processUploadedImage', () => {
  beforeAll(() => {
    sharp.cache(false);
  });
  let directory: string;

  beforeEach(async () => {
    directory = await fs.mkdtemp(path.join(os.tmpdir(), 'kanz-image-'));
  });

  afterEach(async () => {
    await fs.rm(directory, { recursive: true, force: true });
  });

  async function writeInput(name: string, contents: Buffer): Promise<string> {
    const input = path.join(directory, name);
    await fs.writeFile(input, contents);
    return input;
  }

  it.each(['jpeg', 'png', 'webp'] as const)(
    'converts a valid %s to webp without enlargement',
    async (format) => {
    const image = sharp({
      create: { width: 4, height: 4, channels: 3, background: { r: 20, g: 40, b: 60 } },
    });
    const encoded = format === 'jpeg' ? image.jpeg() : format === 'png' ? image.png() : image.webp();
    const input = await writeInput('small', await encoded.toBuffer());
    const output = path.join(directory, 'out.webp');
    const processed = await processUploadedImage(input, output, {
      ...settings,
      maxWidth: 1600,
      maxHeight: 1600,
    });
    const outputImage = sharp(output);
    const metadata = await outputImage.metadata();
    outputImage.destroy();
    expect(metadata.format).toBe('webp');
    expect(processed).toEqual(expect.objectContaining({ width: 4, height: 4 }));
    expect(metadata.exif).toBeUndefined();
  });

  it('resizes images that exceed the configured output and keeps the aspect ratio', async () => {
    const input = await writeInput('wide.jpg', await sharp({
      create: { width: 20, height: 10, channels: 3, background: 'red' },
    }).jpeg().toBuffer());
    const output = path.join(directory, 'resized.webp');
    const processed = await processUploadedImage(input, output, settings);
    expect(processed.width).toBeLessThanOrEqual(8);
    expect(processed.height).toBeLessThanOrEqual(8);
    expect(processed.width / processed.height).toBeCloseTo(2, 1);
  });

  it('applies EXIF orientation before saving', async () => {
    const input = await writeInput('oriented.jpg', await sharp({
      create: { width: 12, height: 6, channels: 3, background: 'blue' },
    }).jpeg().withMetadata({ orientation: 6 }).toBuffer());
    const output = path.join(directory, 'oriented.webp');
    const processed = await processUploadedImage(input, output, {
      ...settings,
      maxWidth: 1600,
      maxHeight: 1600,
    });
    expect(processed.width).toBe(6);
    expect(processed.height).toBe(12);
  });

  it('rejects a non-image payload', async () => {
    const input = await writeInput('fake.jpg', Buffer.from('not an image'));
    const output = path.join(directory, 'fake.webp');
    await expect(processUploadedImage(input, output, settings)).rejects.toBeInstanceOf(ImageRejected);
    await expect(fs.access(output)).rejects.toThrow();
  });

  it('rejects a corrupted image', async () => {
    const input = await writeInput('corrupt.jpg', Buffer.from([0xff, 0xd8, 0xff, 0x00, 0x11]));
    await expect(processUploadedImage(input, path.join(directory, 'corrupt.webp'), settings))
      .rejects.toMatchObject({ code: 'INVALID_IMAGE' });
  });

  it('rejects an unsupported gif', async () => {
    const input = await writeInput('image.gif', await sharp({
      create: { width: 4, height: 4, channels: 3, background: 'red' },
    }).gif().toBuffer());
    await expect(processUploadedImage(input, path.join(directory, 'image.webp'), settings))
      .rejects.toMatchObject({ code: 'UNSUPPORTED_IMAGE' });
  });

  it('rejects excessive dimensions and leaves no output', async () => {
    const input = await writeInput('huge.png', await sharp({
      create: { width: 21, height: 4, channels: 3, background: 'red' },
    }).png().toBuffer());
    const output = path.join(directory, 'huge.webp');
    await expect(processUploadedImage(input, output, settings))
      .rejects.toMatchObject({ code: 'IMAGE_DIMENSIONS_EXCEEDED' });
    await expect(fs.access(output)).rejects.toThrow();
  });
});
