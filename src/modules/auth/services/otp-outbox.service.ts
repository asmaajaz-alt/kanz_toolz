import { createCipheriv, createDecipheriv, randomBytes } from "crypto";
import { DataSource, EntityManager } from "typeorm";
import {
  Logger,
  Injectable,
  OnModuleDestroy,
  OnModuleInit,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { OutboxEventEntity } from "../../../database/entities/outbox-event.entity";
import { UserEntity } from "../../users/entities/users.entities";
import { OtpPurpose, WhatsAppOtpSender } from "./whatsapp-otp.sender";

interface EncryptedOtp {
  iv: string;
  tag: string;
  ciphertext: string;
  purpose: OtpPurpose;
}

@Injectable()
export class OtpOutboxService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(OtpOutboxService.name);
  private timer: NodeJS.Timeout | undefined;
  private processing = false;

  constructor(
    private readonly dataSource: DataSource,
    private readonly config: ConfigService,
    private readonly sender: WhatsAppOtpSender,
  ) {}

  onModuleInit(): void {
    this.timer = setInterval(() => {
      void this.processDueEvents().catch((error: unknown) => {
        this.logger.error(
          "OTP outbox polling failed",
          error instanceof Error ? error.stack : String(error),
        );
      });
    }, 1000);

    this.timer.unref();

    void this.processDueEvents().catch((error: unknown) => {
      this.logger.error(
        "OTP outbox polling failed",
        error instanceof Error ? error.stack : String(error),
      );
    });
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async enqueue(
    manager: EntityManager,
    userId: string,
    otp: string,
    purpose: OtpPurpose,
  ): Promise<void> {
    const encrypted = this.encrypt(otp, purpose);
    await manager.getRepository(OutboxEventEntity).save(
      manager.getRepository(OutboxEventEntity).create({
        aggregateType: "USER",
        aggregateId: userId,
        eventType: "OTP_WHATSAPP_SEND_REQUESTED",
        payload: {
          iv: encrypted.iv,
          tag: encrypted.tag,
          ciphertext: encrypted.ciphertext,
          purpose: encrypted.purpose,
        },
        createdAt: new Date(),
        publishedAt: null,
        attempts: 0,
        nextAttemptAt: new Date(),
        lockedUntil: null,
        failedAt: null,
      }),
    );
  }

  private async processDueEvents(): Promise<void> {
    if (this.processing || !this.dataSource.isInitialized) return;
    this.processing = true;
    try {
      const runner = this.dataSource.createQueryRunner();
      await runner.connect();
      await runner.startTransaction();
      let events: Array<{
        id: string;
        aggregate_id: string;
        payload: EncryptedOtp;
        attempts: number;
      }>;
      try {
        events = await runner.query(
          `SELECT id, aggregate_id, payload, attempts
          FROM outbox_events
          WHERE event_type = 'OTP_WHATSAPP_SEND_REQUESTED'
            AND published_at IS NULL
            AND failed_at IS NULL
            AND next_attempt_at <= now()
            AND (locked_until IS NULL OR locked_until < now())
          ORDER BY created_at, id
          LIMIT 10
          FOR UPDATE SKIP LOCKED`,
        );
        if (events.length) {
          await runner.query(
            `UPDATE outbox_events
             SET locked_until = now() + interval '1 minute'
             WHERE id = ANY($1::uuid[])`,
            [events.map((event) => event.id)],
          );
        }
        await runner.commitTransaction();
      } catch (error) {
        await runner.rollbackTransaction();
        throw error;
      } finally {
        await runner.release();
      }

      for (const event of events) {
        await this.dispatch(event);
      }
    } finally {
      this.processing = false;
    }
  }

  private async dispatch(event: {
    id: string;
    aggregate_id: string;
    payload: EncryptedOtp;
    attempts: number;
  }): Promise<void> {
    try {
      const user = await this.dataSource.getRepository(UserEntity).findOne({
        where: { id: event.aggregate_id },
        select: { id: true, phone: true },
      });
      if (!user) {
        await this.dataSource.query(
          `UPDATE outbox_events
           SET failed_at = now(), locked_until = NULL
           WHERE id = $1 AND published_at IS NULL`,
          [event.id],
        );
        return;
      }

      const otp = this.decrypt(event.payload);
      await this.sender.sendOtp(user.phone, otp, event.payload.purpose);
      await this.dataSource.query(
        `UPDATE outbox_events
         SET published_at = now(), locked_until = NULL
         WHERE id = $1 AND published_at IS NULL`,
        [event.id],
      );
    } catch {
      const attempts = event.attempts + 1;
      const terminal = attempts >= 10;
      const delaySeconds = Math.min(3600, 5 * 2 ** Math.min(attempts, 9));
      await this.dataSource.query(
        `UPDATE outbox_events
         SET attempts = $2,
             next_attempt_at = now() + ($3 * interval '1 second'),
             failed_at = CASE WHEN $4 THEN now() ELSE NULL END,
             locked_until = NULL
         WHERE id = $1 AND published_at IS NULL`,
        [event.id, attempts, delaySeconds, terminal],
      );
      this.logger.warn(
        `OTP delivery attempt failed for outbox event ${event.id}`,
      );
    }
  }

  private encrypt(otp: string, purpose: OtpPurpose): EncryptedOtp {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.encryptionKey(), iv);
    const ciphertext = Buffer.concat([
      cipher.update(otp, "utf8"),
      cipher.final(),
    ]);
    return {
      iv: iv.toString("hex"),
      tag: cipher.getAuthTag().toString("hex"),
      ciphertext: ciphertext.toString("hex"),
      purpose,
    };
  }

  private decrypt(payload: EncryptedOtp): string {
    const decipher = createDecipheriv(
      "aes-256-gcm",
      this.encryptionKey(),
      Buffer.from(payload.iv, "hex"),
    );
    decipher.setAuthTag(Buffer.from(payload.tag, "hex"));
    return Buffer.concat([
      decipher.update(Buffer.from(payload.ciphertext, "hex")),
      decipher.final(),
    ]).toString("utf8");
  }

  private encryptionKey(): Buffer {
    return Buffer.from(
      this.config.getOrThrow<string>("OTP_OUTBOX_ENCRYPTION_KEY"),
      "hex",
    );
  }
}
