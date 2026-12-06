import { MigrationInterface, QueryRunner } from 'typeorm';

export class CartLineItems1830000000000 implements MigrationInterface {
  name = 'CartLineItems1830000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DO $$
      BEGIN
        IF EXISTS (
          SELECT 1 FROM cart_line_items
          WHERE unit_id IS NULL OR quantity IS DISTINCT FROM 1
        ) THEN
          RAISE EXCEPTION 'CART_LINE_ITEM: existing rows do not satisfy a required unit and quantity of 1';
        END IF;
      END
      $$
    `);
    await queryRunner.query(`
      ALTER TABLE cart_line_items
        ALTER COLUMN unit_id SET NOT NULL
    `);
    await queryRunner.query(`
      ALTER TABLE cart_line_items
        DROP CONSTRAINT IF EXISTS cart_line_items_quantity_check
    `);
    await queryRunner.query(`
      ALTER TABLE cart_line_items
        ADD CONSTRAINT cart_line_items_quantity_one CHECK (quantity = 1)
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE cart_line_items
        DROP CONSTRAINT IF EXISTS cart_line_items_quantity_one
    `);
    await queryRunner.query(`
      ALTER TABLE cart_line_items
        ADD CONSTRAINT cart_line_items_quantity_check CHECK (quantity > 0)
    `);
    await queryRunner.query(`
      ALTER TABLE cart_line_items
        ALTER COLUMN unit_id DROP NOT NULL
    `);
  }
}
