import { MigrationInterface, QueryRunner } from 'typeorm';

export class CheckoutSnapshots1900000000000 implements MigrationInterface {
  name = 'CheckoutSnapshots1900000000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE cart_lines DROP CONSTRAINT cart_lines_delivery_address_id_fkey,
        ADD FOREIGN KEY (delivery_address_id) REFERENCES addresses(id) ON DELETE SET NULL;
      ALTER TABLE checkout_quotes ADD CONSTRAINT checkout_quotes_expiration_required
        CHECK (expires_at IS NOT NULL AND expires_at > created_at) NOT VALID;
      ALTER TABLE quote_items DROP CONSTRAINT quote_items_cart_line_id_fkey,
        ADD COLUMN rental_start timestamptz,
        ADD COLUMN rental_end timestamptz,
        ADD COLUMN package_id_snapshot uuid,
        ADD COLUMN package_type_snapshot package_type,
        ADD COLUMN line_name_snapshot varchar(200),
        ADD COLUMN delivery_address_snapshot jsonb,
        ADD CONSTRAINT quote_items_complete_snapshot CHECK (
          rental_start IS NOT NULL AND rental_end IS NOT NULL AND rental_end > rental_start
            AND package_type_snapshot IS NOT NULL AND delivery_address_snapshot IS NOT NULL) NOT VALID;
      ALTER TABLE order_lines ALTER COLUMN delivery_address_id DROP NOT NULL,
        ADD COLUMN delivery_address_snapshot jsonb,
        ADD CONSTRAINT order_lines_delivery_source CHECK (
          (delivery_address_id IS NULL) <> (delivery_address_snapshot IS NULL));
      CREATE FUNCTION freeze_quote_item() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        RAISE EXCEPTION 'QUOTE_ITEM_IMMUTABLE: quoted items cannot be modified';
      END;
      $$;
      CREATE TRIGGER quote_items_freeze BEFORE UPDATE OR DELETE ON quote_items
      FOR EACH ROW EXECUTE FUNCTION freeze_quote_item();
      CREATE FUNCTION freeze_checkout_quote() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF (to_jsonb(NEW) - 'status') IS DISTINCT FROM (to_jsonb(OLD) - 'status') THEN
          RAISE EXCEPTION 'QUOTE_IMMUTABLE: quoted terms cannot be modified';
        END IF;
        RETURN NEW;
      END;
      $$;
      CREATE TRIGGER checkout_quotes_freeze BEFORE UPDATE ON checkout_quotes
      FOR EACH ROW EXECUTE FUNCTION freeze_checkout_quote();

      CREATE OR REPLACE FUNCTION freeze_order_line_address() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW.order_id IS DISTINCT FROM OLD.order_id
          OR NEW.delivery_address_id IS DISTINCT FROM OLD.delivery_address_id
          OR NEW.delivery_address_snapshot IS DISTINCT FROM OLD.delivery_address_snapshot THEN
          RAISE EXCEPTION 'DELIVERY_ZONE: the order delivery address is fixed';
        END IF;
        RETURN NEW;
      END;
      $$;

      CREATE OR REPLACE FUNCTION enforce_order_delivery_snapshot() RETURNS trigger LANGUAGE plpgsql AS $$
      DECLARE
        oid uuid;
        header orders%ROWTYPE;
        address_count integer;
        address_id uuid;
        address_city varchar(100);
        address_area varchar(150);
      BEGIN
        IF TG_TABLE_NAME = 'orders' THEN oid := NEW.id; ELSE oid := NEW.order_id; END IF;
        SELECT * INTO header FROM orders WHERE id = oid;
        IF EXISTS (SELECT 1 FROM order_lines WHERE order_id = oid AND delivery_address_snapshot IS NOT NULL) THEN
          IF header.quote_id IS NULL OR NOT EXISTS (
            SELECT 1 FROM checkout_quotes q WHERE q.id = header.quote_id
              AND q.user_id = header.user_id AND q.delivery_zone_id = header.delivery_zone_id
              AND q.delivery_fee = header.delivery_fee AND q.status = 'CONFIRMED'
              AND q.expires_at > header.confirmed_at
          ) OR EXISTS (
            SELECT 1 FROM order_lines l WHERE l.order_id = oid AND (
              l.delivery_address_snapshot IS NULL OR NOT EXISTS (
                SELECT 1 FROM quote_items qi WHERE qi.quote_id = header.quote_id
                  AND qi.delivery_address_snapshot = l.delivery_address_snapshot
                  AND qi.rental_start = l.rental_start AND qi.rental_end = l.rental_end))
          ) THEN
            RAISE EXCEPTION 'DELIVERY_ZONE: order lines must match their confirmed quote';
          END IF;
          RETURN NULL;
        END IF;
        SELECT COUNT(DISTINCT delivery_address_id), MIN(delivery_address_id::text)::uuid
          INTO address_count, address_id FROM order_lines WHERE order_id = oid;
        IF address_count <> 1 THEN
          RAISE EXCEPTION 'DELIVERY_ZONE: an order has exactly one delivery address';
        END IF;
        SELECT city, area INTO address_city, address_area FROM addresses WHERE id = address_id;
        IF NOT EXISTS (
          SELECT 1 FROM delivery_zone_areas za WHERE za.delivery_zone_id = header.delivery_zone_id
            AND za.city = address_city AND za.area = address_area
        ) THEN RAISE EXCEPTION 'DELIVERY_ZONE: the delivery address must belong to the order zone'; END IF;
        IF TG_TABLE_NAME = 'orders' AND NOT EXISTS (
          SELECT 1 FROM delivery_zones z WHERE z.id = header.delivery_zone_id AND z.is_active
           AND z.delivery_fee = header.delivery_fee
        ) THEN RAISE EXCEPTION 'DELIVERY_ZONE: the order fee must match the active zone fee'; END IF;
        RETURN NULL;
      END;
      $$;
    `);
  }

  async down(): Promise<void> {
    throw new Error('Checkout snapshots require a data-aware rollback.');
  }
}
