import { MigrationInterface, QueryRunner } from 'typeorm';
import { splitSchemaStatements } from './initial-schema.sql';
import {
  schemaIntegrityDownSql,
  schemaIntegritySql,
} from './schema-integrity.sql';

export class SchemaIntegrity1735776000000 implements MigrationInterface {
  name = 'SchemaIntegrity1735776000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    for (const statement of splitSchemaStatements(schemaIntegritySql)) {
      await queryRunner.query(statement);
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    for (const statement of splitSchemaStatements(schemaIntegrityDownSql)) {
      await queryRunner.query(statement);
    }
  }
}
