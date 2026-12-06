import { promises as fs } from 'fs';
import path from 'path';
import sharp, { type Metadata, type Sharp } from 'sharp';
import { MediaSettings } from './media.settings';

const acceptedFormats = new Set(['jpeg', 'png', 'webp']);

export class ImageRejected extends Error {
  constructor(readonly code: 'UNSUPPORTED_IMAGE' | 'INVALID_IMAGE' | 'IMAGE_DIMENSIONS_EXCEEDED') {
    super(code);
  }
}

export interface ProcessedImage {
  width: number;
  height: number;
  size: number;
}

export async function processUploadedImage(
  inputPath: string,
  outputPath: string,
  settings: MediaSettings,
): Promise<ProcessedImage> {
  const source = sharp(inputPath, {
    failOn: 'error',
    animated: false,
    sequentialRead: true,
    limitInputPixels: settings.maxInputDimension * settings.maxInputDimension,
  });
  try {
    return await writeProcessedImage(source, outputPath, settings);
  } finally {
    source.destroy();
  }
}

async function writeProcessedImage(
  source: Sharp,
  outputPath: string,
  settings: MediaSettings,
): Promise<ProcessedImage> {
  let metadata: Metadata;
  try {
    metadata = await source.metadata();
  } catch {
    throw new ImageRejected('INVALID_IMAGE');
  }
  if (!metadata.format || !acceptedFormats.has(metadata.format) || (metadata.pages ?? 1) > 1) {
    throw new ImageRejected('UNSUPPORTED_IMAGE');
  }
  if (
    !metadata.width ||
    !metadata.height ||
    metadata.width > settings.maxInputDimension ||
    metadata.height > settings.maxInputDimension
  ) {
    throw new ImageRejected('IMAGE_DIMENSIONS_EXCEEDED');
  }

  await fs.mkdir(path.dirname(outputPath), { recursive: true });
  try {
    const result = await source
      .rotate()
      .resize({
        width: settings.maxWidth,
        height: settings.maxHeight,
        fit: 'inside',
        withoutEnlargement: true,
      })
      .webp({ quality: settings.webpQuality })
      .toFile(outputPath);
    return { width: result.width, height: result.height, size: result.size };
  } catch (error) {
    await fs.rm(outputPath, { force: true });
    if (error instanceof ImageRejected) throw error;
    throw new ImageRejected('INVALID_IMAGE');
  }
}
