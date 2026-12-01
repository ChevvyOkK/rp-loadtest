import { sql, type Kysely, type Migration } from 'kysely';

export const moneyLedgerMigration: Migration = {
  async up(db: Kysely<unknown>) {
    // Append-only: every change of every balance, written in the same transaction as the change.
    // Rows are never updated or deleted, so the history can't be rewritten after the fact.
    await db.schema
      .createTable('money_transactions')
      .addColumn('id', 'integer', (col) => col.unsigned().autoIncrement().primaryKey())
      .addColumn('character_id', 'integer', (col) => col.unsigned().notNull())
      .addColumn('kind', sql`enum('cash', 'bank')`, (col) => col.notNull())
      .addColumn('amount', 'integer', (col) => col.notNull())
      .addColumn('balance_after', 'integer', (col) => col.unsigned().notNull())
      .addColumn('reason', 'varchar(32)', (col) => col.notNull())
      .addColumn('counterparty_character_id', 'integer', (col) => col.unsigned())
      .addColumn('created_at', 'datetime', (col) => col.notNull().defaultTo(sql`CURRENT_TIMESTAMP`))
      .addForeignKeyConstraint(
        'money_transactions_character_fk',
        ['character_id'],
        'characters',
        ['id'],
        // RESTRICT: deleting a character must not silently erase where its money came from.
        (fk) => fk.onDelete('restrict'),
      )
      .addForeignKeyConstraint(
        'money_transactions_counterparty_fk',
        ['counterparty_character_id'],
        'characters',
        ['id'],
        (fk) => fk.onDelete('set null'),
      )
      .modifyEnd(sql`ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`)
      .execute();

    // A player's history, newest first. InnoDB appends the primary key to every secondary index,
    // so this index is effectively (character_id, id) and serves ORDER BY id DESC too.
    await db.schema
      .createIndex('money_transactions_character')
      .on('money_transactions')
      .column('character_id')
      .execute();
    // Economy questions are about periods: "how much money entered the game this week, and from where".
    await db.schema
      .createIndex('money_transactions_created')
      .on('money_transactions')
      .column('created_at')
      .execute();
  },

  async down(db: Kysely<unknown>) {
    await db.schema.dropTable('money_transactions').execute();
  },
};
