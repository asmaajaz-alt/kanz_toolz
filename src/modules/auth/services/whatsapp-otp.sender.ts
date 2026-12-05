import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export type OtpPurpose = 'REGISTRATION' | 'PASSWORD_RESET';

@Injectable()
export class WhatsAppOtpSender {
  constructor(private readonly config: ConfigService) {}

  async sendOtp(phone: string, otp: string, purpose: OtpPurpose): Promise<void> {
    if (!/^\+[1-9]\d{7,14}$/.test(phone)) {
      throw new ServiceUnavailableException({
        code: 'OTP_DELIVERY_FAILED',
        message: 'OTP could not be sent. Check the phone number and try again.',
      });
    }

    const baseUrl = this.config.getOrThrow<string>('GREEN_API_URL').replace(/\/+$/, '');
    const instanceId = this.config.getOrThrow<string>('GREEN_API_ID');
    const token = this.config.getOrThrow<string>('GREEN_API_TOKEN');
    const message = purpose === 'PASSWORD_RESET'
      ? `Your Kanz Tools password reset code is ${otp}. It expires in 5 minutes. Do not share this code.`
      : `Your Kanz Tools verification code is ${otp}. It expires in 5 minutes. Do not share this code.`;

    let response: Response;
    try {
      response = await fetch(
        `${baseUrl}/waInstance${encodeURIComponent(instanceId)}/sendMessage/${encodeURIComponent(token)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chatId: `${phone.slice(1)}@c.us`,
            message,
          }),
          signal: AbortSignal.timeout(10000),
        },
      );
    } catch {
      throw new ServiceUnavailableException({
        code: 'OTP_DELIVERY_FAILED',
        message: 'WhatsApp OTP delivery is temporarily unavailable. Please try again.',
      });
    }

    if (!response.ok) {
      throw new ServiceUnavailableException({
        code: 'OTP_DELIVERY_FAILED',
        message: 'WhatsApp OTP delivery failed. Please try again.',
      });
    }

    let result: unknown;
    try {
      result = await response.json();
    } catch {
      throw new ServiceUnavailableException({
        code: 'OTP_DELIVERY_FAILED',
        message: 'WhatsApp OTP delivery could not be confirmed. Please try again.',
      });
    }

    if (
      typeof result !== 'object' ||
      result === null ||
      !('idMessage' in result) ||
      typeof result.idMessage !== 'string' ||
      result.idMessage.length === 0
    ) {
      throw new ServiceUnavailableException({
        code: 'OTP_DELIVERY_FAILED',
        message: 'WhatsApp OTP delivery could not be confirmed. Please try again.',
      });
    }
  }
}
