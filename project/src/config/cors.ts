import { INestApplication } from '@nestjs/common';

export function parseCorsOrigins(value: string): string[] {
  if (!value.trim()) return [];
  return value.split(',').map((entry) => {
    const origin = entry.trim();
    try {
      const url = new URL(origin);
      if (!origin.includes('*') && ['http:', 'https:'].includes(url.protocol) && url.origin === origin) return origin;
    } catch {
      // Return a configuration error without echoing the supplied value.
    }
    throw new Error('CORS_ORIGINS must contain explicit HTTP(S) origins without paths or wildcards');
  });
}

export function configureCors(app: INestApplication, origins: string, maxAge: number): void {
  const allowed = new Set(parseCorsOrigins(origins));
  app.enableCors({
    origin: (origin: string | undefined, done: (error: Error | null, allowed: boolean) => void) =>
      done(null, !!origin && allowed.has(origin)),
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'Accept', 'Idempotency-Key'],
    credentials: false,
    maxAge,
  });
}
