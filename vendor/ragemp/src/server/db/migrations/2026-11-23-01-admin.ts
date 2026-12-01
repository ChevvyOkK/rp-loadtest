import { sql, type Kysely, type Migration } from 'kysely';

const TABLE_OPTIONS = sql`ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`;

// Foreign keys are declared at table level: MySQL silently ignores inline column REFERENCES.
export const adminMigration: Migration = {
  async up(db: Kysely<unknown>) {
    // 0 = player. Changed by hand (SQL / Adminer) by the server owner; there is no command for it,
    // so a compromised admin account can't promote itself.
    await db.schema
      .alterTable('accounts')
      .addColumn('admin_level', sql`tinyint`, (col) => col.unsigned().notNull().defaultTo(0))
      .execute();

    await db.schema
      .createTable('bans')
      .addColumn('id', 'integer', (col) => col.unsigned().autoIncrement().primaryKey())
      .addColumn('account_id', 'integer', (col) => col.unsigned().notNull())
      .addColumn('admin_account_id', 'integer', (col) => col.unsigned())
      .addColumn('reason', 'varchar(200)', (col) => col.notNull())
      .addColumn('created_at', 'datetime', (col) => col.notNull().defaultTo(sql`CURRENT_TIMESTAMP`))
      // NULL means permanent.
      .addColumn('expires_at', 'datetime')
      .addForeignKeyConstraint('bans_account_fk', ['account_id'], 'accounts', ['id'], (fk) =>
        fk.onDelete('cascade'),
      )
      .addForeignKeyConstraint('bans_admin_fk', ['admin_account_id'], 'accounts', ['id'], (fk) =>
        fk.onDelete('set null'),
      )
      .modifyEnd(TABLE_OPTIONS)
      .execute();
    // Every login looks up the active bans of one account.
    await db.schema
      .createIndex('bans_account_expires')
      .on('bans')
      .columns(['account_id', 'expires_at'])
      .execute();

    await db.schema
      .createTable('admin_audit')
      .addColumn('id', 'integer', (col) => col.unsigned().autoIncrement().primaryKey())
      .addColumn('admin_account_id', 'integer', (col) => col.unsigned().notNull())
      .addColumn('action', 'varchar(32)', (col) => col.notNull())
      .addColumn('target_account_id', 'integer', (col) => col.unsigned())
      .addColumn('details', 'json', (col) => col.notNull())
      .addColumn('created_at', 'datetime', (col) => col.notNull().defaultTo(sql`CURRENT_TIMESTAMP`))
      // RESTRICT: an admin account with history can't be deleted and take its audit trail with it.
      .addForeignKeyConstraint('admin_audit_admin_fk', ['admin_account_id'], 'accounts', ['id'], (fk) =>
        fk.onDelete('restrict'),
      )
      .addForeignKeyConstraint('admin_audit_target_fk', ['target_account_id'], 'accounts', ['id'], (fk) =>
        fk.onDelete('set null'),
      )
      .modifyEnd(TABLE_OPTIONS)
      .execute();
    // The two questions an audit log answers: "what did this admin do" and "what was done to this player".
    await db.schema
      .createIndex('admin_audit_admin_created')
      .on('admin_audit')
      .columns(['admin_account_id', 'created_at'])
      .execute();
    await db.schema
      .createIndex('admin_audit_target_created')
      .on('admin_audit')
      .columns(['target_account_id', 'created_at'])
      .execute();
  },

  async down(db: Kysely<unknown>) {
    await db.schema.dropTable('admin_audit').execute();
    await db.schema.dropTable('bans').execute();
    await db.schema.alterTable('accounts').dropColumn('admin_level').execute();
  },
};
