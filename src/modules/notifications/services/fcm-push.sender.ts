import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createSign } from 'node:crypto';

export type PushResult = 'sent' | 'invalid' | 'failed' | 'disabled';

interface FirebaseCredentials {
  projectId: string;
  clientEmail: string;
  privateKey: string;
}

@Injectable()
export class FcmPushSender {
  private readonly logger = new Logger(FcmPushSender.name);
  private accessToken: { value: string; expiresAt: number } | null = null;

  constructor(private readonly config: ConfigService) {}

  async send(token: string, title: string, body: string, data: Record<string, string>): Promise<PushResult> {
    const credentials = this.credentials();
    if (!credentials) return 'disabled';
    const accessToken = await this.accessTokenFor(credentials);
    if (!accessToken) return 'failed';
    const result = await this.providerRequest('FCM', 'FIREBASE_FCM_TIMEOUT_MS', async (signal) => {
      const response = await fetch(
        `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(credentials.projectId)}/messages:send`,
        {
          method: 'POST',
          signal,
          headers: {
            authorization: `Bearer ${accessToken}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify({
            message: {
              token,
              notification: { title, body },
              data,
              webpush: { notification: { title, body } },
            },
          }),
        },
      );
      if (response.ok) return 'sent';
      const payload = await response.json().catch(() => ({})) as {
        error?: { status?: string; details?: Array<{ errorCode?: string }> };
      };
      const status = payload.error?.status ?? '';
      const errorCode = payload.error?.details?.find((detail) => detail.errorCode)?.errorCode ?? '';
      if (
        status === 'NOT_FOUND'
        || status === 'INVALID_ARGUMENT'
        || errorCode === 'UNREGISTERED'
        || errorCode === 'INVALID_ARGUMENT'
      ) {
        return 'invalid';
      }
      throw new Error('FCM rejected the request');
    });
    return result ?? 'failed';
  }

  private credentials(): FirebaseCredentials | null {
    const projectId = this.config.get<string>('FIREBASE_PROJECT_ID')?.trim();
    const clientEmail = this.config.get<string>('FIREBASE_CLIENT_EMAIL')?.trim();
    const privateKey = this.config.get<string>('FIREBASE_PRIVATE_KEY')?.replace(/\\n/g, '\n').trim();
    if (!projectId || !clientEmail || !privateKey) return null;
    return { projectId, clientEmail, privateKey };
  }

  private async accessTokenFor(credentials: FirebaseCredentials): Promise<string | undefined> {
    if (this.accessToken && this.accessToken.expiresAt > Date.now() + 60_000) return this.accessToken.value;
    return this.providerRequest('OAuth', 'FIREBASE_OAUTH_TIMEOUT_MS', async (signal) =>
      this.acquireAccessToken(credentials, signal),
    );
  }

  private async acquireAccessToken(credentials: FirebaseCredentials, signal: AbortSignal): Promise<string> {
    const issuedAt = Math.floor(Date.now() / 1000);
    const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
    const payload = Buffer.from(JSON.stringify({
      iss: credentials.clientEmail,
      scope: 'https://www.googleapis.com/auth/firebase.messaging',
      aud: 'https://oauth2.googleapis.com/token',
      iat: issuedAt,
      exp: issuedAt + 3600,
    })).toString('base64url');
    const signer = createSign('RSA-SHA256');
    signer.update(`${header}.${payload}`);
    signer.end();
    const assertion = `${header}.${payload}.${signer.sign(credentials.privateKey).toString('base64url')}`;
    const response = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      signal,
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion,
      }),
    });
    if (!response.ok) throw new Error(`FCM auth failed (${response.status})`);
    const json = await response.json() as { access_token?: string; expires_in?: number };
    if (!json.access_token) throw new Error('FCM auth token missing');
    this.accessToken = {
      value: json.access_token,
      expiresAt: Date.now() + (json.expires_in ?? 3600) * 1000,
    };
    return json.access_token;
  }

  private async providerRequest<T>(
    operation: 'OAuth' | 'FCM',
    timeoutKey: 'FIREBASE_OAUTH_TIMEOUT_MS' | 'FIREBASE_FCM_TIMEOUT_MS',
    request: (signal: AbortSignal) => Promise<T>,
  ): Promise<T | undefined> {
    const started = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.config.getOrThrow<number>(timeoutKey));
    try {
      const result = await request(controller.signal);
      this.logger.debug(`${operation} ${result === 'invalid' ? 'invalid token' : 'success'} (${Date.now() - started}ms)`);
      return result;
    } catch {
      this.logger.warn(`${operation} ${controller.signal.aborted ? 'timeout' : 'failure'} (${Date.now() - started}ms)`);
      return undefined;
    } finally {
      clearTimeout(timer);
    }
  }
}
