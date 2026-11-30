import { createHmac } from 'crypto';

export function otpDigest(secret: string, userId: string, phone: string, purpose: string, otp: string): string {
  return createHmac('sha256', Buffer.from(secret, 'hex'))
    .update(JSON.stringify([userId, phone, purpose, otp]))
    .digest('hex');
}