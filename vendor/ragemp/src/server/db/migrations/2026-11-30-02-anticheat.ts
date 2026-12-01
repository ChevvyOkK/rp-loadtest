import { sql, type Kysely, type Migration } from 'kysely';

export const anticheatMigration: Migration = {
  async up(db: Kysely<unknown>) {
    await db.schema
      .createTable('anticheat_alerts')
      .addColumn('id', 'integer', (col) => col.unsigned().autoIncrement().primaryKey())
      .addColumn('character_id', 'integer', (col) => col.unsigned())
      // Stored as text too: the alert must stay readable even if the character is renamed or gone.
      .addColumn('player_name', 'varchar(64)', (col) => col.notNull())
      .addColumn('type', 'varchar(32)', (col) => col.notNull())
      .addColumn('details', 'json', (col) => col.notNull())
      .addColumn('created_at', 'datetime', (col) => col.notNull().defaultTo(sql`CURRENT_TIMESTAMP`))
      .addForeignKeyConstraint(
        'anticheat_alerts_character_fk',
        ['character_id'],
        'characters',
        ['id'],
        (fk) => fk.onDelete('set null'),
      )
      .modifyEnd(sql`ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`)
      .execute();

    // "Latest alerts" for the admin feed, and "everything about this player" for a case review.
    await db.schema
      .createIndex('anticheat_alerts_created')
      .on('anticheat_alerts')
      .column('created_at')
      .execute();
    await db.schema
      .createIndex('anticheat_alerts_character_created')
      .on('anticheat_alerts')
      .columns(['character_id', 'created_at'])
      .execute();
  },

  async down(db: Kysely<unknown>) {
    await db.schema.dropTable('anticheat_alerts').execute();
  },
};
