import { MigrationInterface, QueryRunner } from 'typeorm';
import {
  initialSchemaDownSql,
  initialSchemaSql,
  splitSchemaStatements,
} from './initial-schema.sql';

export class InitialSchema1735689600000 implements MigrationInterface {
  name = 'InitialSchema1735689600000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    for (const statement of splitSchemaStatements(initialSchemaSql)) {
      await queryRunner.query(statement);
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    for (const statement of splitSchemaStatements(initialSchemaDownSql)) {
      await queryRunner.query(statement);
    }
  }
}
