import { BadRequestException } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, Max, Min } from 'class-validator';

export class CursorQueryDto {
  @IsOptional()
  @IsString()
  cursor?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize = 25;
}

export interface CursorPosition {
  createdAt: Date;
  id: string;
}

export function parseCursor(cursor?: string): CursorPosition | undefined {
  if (!cursor) return undefined;
  try {
    const parsed: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    if (
      typeof parsed !== 'object' ||
      parsed === null ||
      !('createdAt' in parsed) ||
      !('id' in parsed) ||
      typeof parsed.createdAt !== 'string' ||
      typeof parsed.id !== 'string'
    ) {
      throw new Error('Invalid cursor shape');
    }
    const createdAt = new Date(parsed.createdAt);
    if (
      Number.isNaN(createdAt.getTime()) ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(parsed.id)
    ) {
      throw new Error('Invalid cursor values');
    }
    return { createdAt, id: parsed.id };
  } catch {
    throw new BadRequestException({
      code: 'INVALID_CURSOR',
      message: 'The pagination cursor is invalid.',
    });
  }
}

export function encodeCursor(item: { createdAt: Date; id: string }): string {
  return Buffer.from(
    JSON.stringify({ createdAt: item.createdAt.toISOString(), id: item.id }),
  ).toString('base64url');
}

export function cursorPredicate(alias: string): string {
  return `(${alias}.createdAt < :cursorCreatedAt OR (${alias}.createdAt = :cursorCreatedAt AND ${alias}.id < :cursorId))`;
}

export function cursorPage<T extends { createdAt: Date; id: string }>(
  records: T[],
  pageSize: number,
): { items: T[]; nextCursor: string | null } {
  const hasMore = records.length > pageSize;
  const items = hasMore ? records.slice(0, pageSize) : records;
  return {
    items,
    nextCursor: hasMore && items.length
      ? encodeCursor(items[items.length - 1])
      : null,
  };
}
