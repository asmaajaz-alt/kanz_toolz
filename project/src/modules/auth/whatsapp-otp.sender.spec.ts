import { ServiceUnavailableException } from '@nestjs/common';
import { WhatsAppOtpSender } from './services/whatsapp-otp.sender';

describe('WhatsAppOtpSender', () => {
  const config = {
    getOrThrow: jest.fn((key: string) => ({
      GREEN_API_URL: 'https://api.green-api.com/',
      GREEN_API_ID: 'instance-id',
      GREEN_API_TOKEN: 'instance-token',
    })[key]),
  };
  let sender: WhatsAppOtpSender;
  let fetchSpy: jest.SpyInstance;

  beforeEach(() => {
    sender = new WhatsAppOtpSender(config as never);
    fetchSpy = jest.spyOn(global, 'fetch');
  });

  afterEach(() => {
    fetchSpy.mockRestore();
    jest.clearAllMocks();
  });

  it('sends an OTP to the GREEN-API sendMessage endpoint', async () => {
    fetchSpy.mockResolvedValue(new Response(
      JSON.stringify({ idMessage: 'message-id' }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    ));

    await sender.sendOtp('+963912345678', '123456', 'REGISTRATION');

    expect(fetchSpy).toHaveBeenCalledWith(
      'https://api.green-api.com/waInstanceinstance-id/sendMessage/instance-token',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          chatId: '963912345678@c.us',
          message: 'Your Kanz Tools verification code is 123456. It expires in 5 minutes. Do not share this code.',
        }),
      }),
    );
  });

  it('rejects invalid phone numbers before making a provider request', async () => {
    await expect(sender.sendOtp('963912345678', '123456', 'REGISTRATION'))
      .rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('reports provider rejection without exposing credentials', async () => {
    fetchSpy.mockResolvedValue(new Response('provider error', { status: 401 }));

    await expect(sender.sendOtp('+963912345678', '123456', 'REGISTRATION'))
      .rejects.toMatchObject({
        response: {
          code: 'OTP_DELIVERY_FAILED',
          message: expect.not.stringContaining('instance-token'),
        },
      });
  });

  it('rejects responses that do not confirm message acceptance', async () => {
    fetchSpy.mockResolvedValue(new Response('{}', {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }));

    await expect(sender.sendOtp('+963912345678', '123456', 'PASSWORD_RESET'))
      .rejects.toMatchObject({
        response: { code: 'OTP_DELIVERY_FAILED' },
      });
  });
});
