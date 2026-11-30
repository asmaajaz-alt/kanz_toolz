import { BadRequestException } from '@nestjs/common';
import { isUUID } from 'class-validator';

export function decodeManagementCursor(cursor: string | undefined, scope: string): string | undefined {
  if (cursor === undefined) return;
  const decoded = Buffer.from(cursor, 'base64url');
  const [version, cursorScope, id, ...extra] = decoded.toString('utf8').split(':');
  if (decoded.toString('base64url') !== cursor || version !== '1' || cursorScope !== scope
    || !id || !isUUID(id) || extra.length) {
    throw new BadRequestException('INVALID_CURSOR');
  }
  return id;
}

export function managementPage<T extends { id: string }>(rows: T[], limit: number, scope: string) {
  const items = rows.slice(0, limit);
  const nextCursor = rows.length > limit
    ? Buffer.from(`1:${scope}:${items[items.length - 1].id}`).toString('base64url')
    : null;
  return { items, nextCursor };
}

export function literalSearch(value: string): string {
  return '%' + value.replace(/[!%_]/g, '!$&') + '%';
}