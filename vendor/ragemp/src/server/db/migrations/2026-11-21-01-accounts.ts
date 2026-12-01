import { sql, type Kysely, type Migration } from 'kysely';

// Migrations take Kysely<unknown>: they describe the schema at their point in history,
// not the current Database type.
export const accountsMigration: Migration = {
  async up(db: Kysely<unknown>) {
    await db.schema
      .createTable('accounts')
      .addColumn('id', 'integer', (col) => col.unsigned().autoIncrement().primaryKey())
      // Case-insensitive collation: the UNIQUE index treats "Admin" and "admin" as the same login.
      .addColumn('login', 'varchar(20)', (col) => col.notNull().unique())
      .addColumn('password_hash', 'char(60)', (col) => col.notNull())
      .addColumn('created_at', 'datetime', (col) => col.notNull().defaultTo(sql`CURRENT_TIMESTAMP`))
      .addColumn('last_login_at', 'datetime')
      .modifyEnd(sql`ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`)
      .execute();
  },

  async down(db: Kysely<unknown>) {
    await db.schema.dropTable('accounts').execute();
  },
};
