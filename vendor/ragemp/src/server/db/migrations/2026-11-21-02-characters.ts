import { sql, type Kysely, type Migration } from 'kysely';

export const charactersMigration: Migration = {
  async up(db: Kysely<unknown>) {
    await db.schema
      .createTable('characters')
      .addColumn('id', 'integer', (col) => col.unsigned().autoIncrement().primaryKey())
      // One character per account; UNIQUE also serves as the index for lookups by account.
      .addColumn('account_id', 'integer', (col) => col.unsigned().notNull().unique())
      .addColumn('first_name', 'varchar(16)', (col) => col.notNull())
      .addColumn('last_name', 'varchar(16)', (col) => col.notNull())
      .addColumn('gender', sql`enum('male', 'female')`, (col) => col.notNull())
      .addColumn('father', sql`tinyint`, (col) => col.unsigned().notNull())
      .addColumn('mother', sql`tinyint`, (col) => col.unsigned().notNull())
      .addColumn('similarity', sql`tinyint`, (col) => col.unsigned().notNull())
      .addColumn('skin_tone', sql`tinyint`, (col) => col.unsigned().notNull())
      .addColumn('hair', sql`tinyint`, (col) => col.unsigned().notNull())
      .addColumn('hair_color', sql`tinyint`, (col) => col.unsigned().notNull())
      .addColumn('eye_color', sql`tinyint`, (col) => col.unsigned().notNull())
      .addColumn('pos_x', 'double precision', (col) => col.notNull())
      .addColumn('pos_y', 'double precision', (col) => col.notNull())
      .addColumn('pos_z', 'double precision', (col) => col.notNull())
      .addColumn('heading', 'double precision', (col) => col.notNull())
      .addColumn('health', sql`tinyint`, (col) => col.unsigned().notNull())
      // UNSIGNED: a bug that would drive a balance below zero fails with an error instead of
      // silently writing a negative number. INT UNSIGNED caps at ~4.29 billion, enough for RP money.
      .addColumn('cash', 'integer', (col) => col.unsigned().notNull())
      .addColumn('bank', 'integer', (col) => col.unsigned().notNull())
      .addColumn('created_at', 'datetime', (col) => col.notNull().defaultTo(sql`CURRENT_TIMESTAMP`))
      .addUniqueConstraint('characters_name_unique', ['first_name', 'last_name'])
      .addForeignKeyConstraint('characters_account_fk', ['account_id'], 'accounts', ['id'], (fk) =>
        fk.onDelete('cascade'),
      )
      .modifyEnd(sql`ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`)
      .execute();
  },

  async down(db: Kysely<unknown>) {
    await db.schema.dropTable('characters').execute();
  },
};
