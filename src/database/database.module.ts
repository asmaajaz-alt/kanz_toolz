
import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { InitialSchema1735689600000 } from './migrations/1735689600000-initial-schema';
import { SchemaIntegrity1735776000000 } from './migrations/1735776000000-schema-integrity';
import { OutboxEventEntity } from './entities/outbox-event.entity';
import { Phase2AuthIntegrity1790000000000 } from './migrations/1790000000000-phase2-auth-integrity';
import { IsolatePasswordResetGrants1790000001000 } from './migrations/1790000001000-isolate-password-reset-grants';
import { AuthAuthorization1790000002000 } from './migrations/1790000002000-auth-authorization';
import { AuthWriteIntegrity1790000003000 } from './migrations/1790000003000-auth-write-integrity';
import { AdminAccessVersion1790000004000 } from './migrations/1790000004000-admin-access-version';
import { PrepareLegacyProviderCopy1790000005000 } from './migrations/1790000005000-prepare-legacy-provider-copy';
import { UnifiedUserOwnership1800000000000 } from './migrations/1800000000000-unified-user-ownership';
import { CompanyOperationsAndSecurity1810000000000 } from './migrations/1810000000000-company-operations-and-security';
import { ProtectLegacyPublicationRequests1810000001000 } from './migrations/1810000001000-protect-legacy-publication-requests';
import { PublicationRequests1820000000000 } from './migrations/1820000000000-publication-requests';
import { CartLineItems1830000000000 } from './migrations/1830000000000-cart-line-item-unit';
import { ReturnUnitEvidence1840000000000 } from './migrations/1840000000000-return-unit-evidence';
import { ReturnReceiptVerification1850000000000 } from './migrations/1850000000000-return-receipt-verification';
import { ConditionInspectionEvidence1860000000000 } from './migrations/1860000000000-condition-inspection-evidence';
import { ReturnInspectionIntegrity1870000000000 } from './migrations/1870000000000-return-inspection-integrity';
import { InitialInspectionSettlement1880000000000 } from './migrations/1880000000000-initial-inspection-settlement';
import { AutomaticOrderLifecycle1910000000000 } from './migrations/1910000000000-automatic-order-lifecycle';
import { TechnicianVisits1920000000000 } from './migrations/1920000000000-technician-visits';
import { FailedTechnicianVisits1930000000000 } from './migrations/1930000000000-failed-technician-visits';
import { SupplierPayoutObligations1940000000000 } from './migrations/1940000000000-supplier-payout-obligations';
import { ActivityLogsAndDeviceTokens1950000000000 } from './migrations/1950000000000-activity-logs-and-device-tokens';
import { CheckoutSnapshots1900000000000 } from './migrations/1900000000000-checkout-snapshots';
import { OrderReturnLifecycle1890000000000 } from './migrations/1890000000000-order-return-lifecycle';

@Module({
  imports: [
    TypeOrmModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        type: 'postgres' as const,
        host: config.getOrThrow<string>('DATABASE_HOST'),
        port: config.getOrThrow<number>('DATABASE_PORT'),
        username: config.getOrThrow<string>('DATABASE_USER'),
        password: config.getOrThrow<string>('DATABASE_PASSWORD'),
        database: config.getOrThrow<string>('DATABASE_NAME'),
        autoLoadEntities: true,
        synchronize: false,
        migrations: [
          InitialSchema1735689600000,
          SchemaIntegrity1735776000000,
          Phase2AuthIntegrity1790000000000,
          IsolatePasswordResetGrants1790000001000,
          AuthAuthorization1790000002000,
          AuthWriteIntegrity1790000003000,
          AdminAccessVersion1790000004000,
          PrepareLegacyProviderCopy1790000005000,
          UnifiedUserOwnership1800000000000,
          CompanyOperationsAndSecurity1810000000000,
          ProtectLegacyPublicationRequests1810000001000,
          PublicationRequests1820000000000,
          CartLineItems1830000000000,
          ReturnUnitEvidence1840000000000,
          ReturnReceiptVerification1850000000000,
          ConditionInspectionEvidence1860000000000,
          ReturnInspectionIntegrity1870000000000,
          InitialInspectionSettlement1880000000000,
          OrderReturnLifecycle1890000000000,
          CheckoutSnapshots1900000000000,
          AutomaticOrderLifecycle1910000000000,
          TechnicianVisits1920000000000,
          FailedTechnicianVisits1930000000000,
          SupplierPayoutObligations1940000000000,
          ActivityLogsAndDeviceTokens1950000000000,
        ],
        migrationsRun: false,
        retryAttempts: 10,
        retryDelay: 3000,
      }),
    }),
    TypeOrmModule.forFeature([OutboxEventEntity]),
  ],
})
export class DatabaseModule {}
