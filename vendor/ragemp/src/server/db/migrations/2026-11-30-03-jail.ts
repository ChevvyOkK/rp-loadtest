import { sql, type Kysely, type Migration } from 'kysely';

export const jailMigration: Migration = {
  async up(db: Kysely<unknown>) {
    // One row per sentence, kept after release: the punishment history of a player.
    await db.schema
      .createTable('jail_sentences')
      .addColumn('id', 'integer', (col) => col.unsigned().autoIncrement().primaryKey())
      .addColumn('character_id', 'integer', (col) => col.unsigned().notNull())
      .addColumn('admin_account_id', 'integer', (col) => col.unsigned())
      .addColumn('reason', 'varchar(200)', (col) => col.notNull())
      .addColumn('minutes', 'smallint', (col) => col.unsigned().notNull())
      // Time left to serve. Only counts down while the player is online; saved on quit and every
      // minute, so a reconnect or a server restart can't reset it.
      .addColumn('remaining_seconds', 'integer', (col) => col.unsigned().notNull())
      .addColumn('created_at', 'datetime', (col) => col.notNull().defaultTo(sql`CURRENT_TIMESTAMP`))
      // NULL while the sentence is active.
      .addColumn('released_at', 'datetime')
      .addForeignKeyConstraint('jail_sentences_character_fk', ['character_id'], 'characters', ['id'], (fk) =>
        fk.onDelete('restrict'),
      )
      .addForeignKeyConstraint('jail_sentences_admin_fk', ['admin_account_id'], 'accounts', ['id'], (fk) =>
        fk.onDelete('set null'),
      )
      .modifyEnd(sql`ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`)
      .execute();

    // Every spawn asks "does this character have an active sentence".
    await db.schema
      .createIndex('jail_sentences_character_released')
      .on('jail_sentences')
      .columns(['character_id', 'released_at'])
      .execute();
  },

  async down(db: Kysely<unknown>) {
    await db.schema.dropTable('jail_sentences').execute();
  },
};
