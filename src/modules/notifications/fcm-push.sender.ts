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
    try {
      const accessToken = await this.accessTokenFor(credentials);
      const response = await fetch(
        `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(credentials.projectId)}/messages:send`,
        {
          method: 'POST',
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
      this.logger.warn(`FCM delivery failed: ${status || response.status}`);
      return 'failed';
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'unknown';
      this.logger.warn(`FCM delivery failed: ${reason}`);
      return 'failed';
    }
  }

  private credentials(): FirebaseCredentials | null {
    const projectId = this.config.get<string>('FIREBASE_PROJECT_ID')?.trim();
    const clientEmail = this.config.get<string>('FIREBASE_CLIENT_EMAIL')?.trim();
    const privateKey = this.config.get<string>('FIREBASE_PRIVATE_KEY')?.replace(/\\n/g, '\n').trim();
    if (!projectId || !clientEmail || !privateKey) return null;
    return { projectId, clientEmail, privateKey };
  }

  private async accessTokenFor(credentials: FirebaseCredentials): Promise<string> {
    if (this.accessToken && this.accessToken.expiresAt > Date.now() + 60_000) return this.accessToken.value;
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
}
