import type { Kysely, Migration } from 'kysely';

export const discordLinkMigration: Migration = {
  async up(db: Kysely<unknown>) {
    // Set when the bot confirms a /link code. NULL = not linked.
    await db.schema.alterTable('accounts').addColumn('discord_tag', 'varchar(64)').execute();
  },

  async down(db: Kysely<unknown>) {
    await db.schema.alterTable('accounts').dropColumn('discord_tag').execute();
  },
};
