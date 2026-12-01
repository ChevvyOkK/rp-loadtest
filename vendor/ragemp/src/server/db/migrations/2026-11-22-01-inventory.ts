import { sql, type Kysely, type Migration } from 'kysely';

export const inventoryMigration: Migration = {
  async up(db: Kysely<unknown>) {
    await db.schema
      .createTable('inventory_items')
      .addColumn('character_id', 'integer', (col) => col.unsigned().notNull())
      .addColumn('slot', sql`tinyint`, (col) => col.unsigned().notNull())
      .addColumn('item_key', 'varchar(32)', (col) => col.notNull())
      .addColumn('quantity', 'smallint', (col) => col.unsigned().notNull())
      // Natural key: a slot holds one stack. InnoDB clusters rows by the primary key, so one
      // character's inventory sits together and "WHERE character_id = ?" reads a single range.
      .addPrimaryKeyConstraint('inventory_items_pk', ['character_id', 'slot'])
      // Empty slots are deleted rows, never rows with quantity 0.
      .addCheckConstraint('inventory_items_quantity_positive', sql`quantity > 0`)
      .addForeignKeyConstraint('inventory_items_character_fk', ['character_id'], 'characters', ['id'], (fk) =>
        fk.onDelete('cascade'),
      )
      .modifyEnd(sql`ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`)
      .execute();
  },

  async down(db: Kysely<unknown>) {
    await db.schema.dropTable('inventory_items').execute();
  },
};
