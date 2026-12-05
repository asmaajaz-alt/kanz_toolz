'use strict';

require('reflect-metadata');

const { ValidationPipe, VersioningType } = require('@nestjs/common');
const { ConfigService } = require('@nestjs/config');
const { SwaggerModule } = require('@nestjs/swagger');
const { Test } = require('@nestjs/testing');
const Redis = require('ioredis');
const helmet = require('helmet');
const { AppModule } = require('../dist/app.module');
const { configureCors } = require('../dist/config/cors');
const { createWorkingSwagger } = require('../dist/config/working-openapi');
const { AllExceptionsFilter } = require('../dist/common/filters/all-exceptions.filter');
const { ResponseEnvelopeInterceptor } = require('../dist/common/interceptors/response-envelope.interceptor');
const { WhatsAppOtpSender } = require('../dist/modules/auth/services/whatsapp-otp.sender');
const { REDIS_CLIENT } = require('../dist/redis/redis.constants');

async function start() {
  const { NODE_ENV, DATABASE_HOST, DATABASE_NAME, REDIS_HOST, REDIS_PORT, DEV_SEED_ENABLED, MANUAL_TEST_OTP_ENABLED } = process.env;
  const local = ['127.0.0.1', 'localhost', '::1'];
  if (!['development', 'test'].includes(NODE_ENV) || DEV_SEED_ENABLED !== 'true' || MANUAL_TEST_OTP_ENABLED !== 'true'
    || !local.includes(DATABASE_HOST) || !local.includes(REDIS_HOST) || !/^kanz_[a-z0-9_]+_(dev|test)$/.test(DATABASE_NAME ?? '')) {
    throw new Error('Manual OTP server requires explicit local opt-in, loopback PostgreSQL and Redis, and a disposable kanz_*_dev or kanz_*_test database');
  }

  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(REDIS_CLIENT)
    .useFactory({ factory: () => new Redis({ host: REDIS_HOST, port: Number(REDIS_PORT || 6379),
      keyPrefix: 'manual:' + DATABASE_NAME + ':', lazyConnect: true, commandTimeout: 2500, maxRetriesPerRequest: 1 }) })
    .overrideProvider(WhatsAppOtpSender)
    .useValue({
      async sendOtp(phone, otp, purpose) {
        if (!/^\+120255501[0-9]{2}$/.test(phone)) {
          throw new Error('Manual OTP delivery is limited to fictional +120255501xx numbers');
        }
        console.log('[local OTP]', phone, purpose, otp);
      },
    })
    .compile();
  const app = moduleRef.createNestApplication();
  const config = app.get(ConfigService);
  configureCors(app, config.getOrThrow('CORS_ORIGINS'), config.getOrThrow('CORS_MAX_AGE_SECONDS'));
  app.use(helmet());
  app.setGlobalPrefix('api');
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  app.useGlobalFilters(new AllExceptionsFilter());
  app.useGlobalInterceptors(new ResponseEnvelopeInterceptor());
  SwaggerModule.setup('docs', app, createWorkingSwagger(app));
  app.enableShutdownHooks();
  const port = config.getOrThrow('PORT');
  await app.listen(port, '127.0.0.1');
  console.log('Manual test API listening at http://127.0.0.1:' + port);
}

start().catch((error) => {
  console.error(error instanceof Error ? error.message : 'Manual test server failed');
  process.exitCode = 1;
});
