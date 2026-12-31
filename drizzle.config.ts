import { defineConfig } from 'drizzle-kit';

// Module schemas, one journal (W05-3 Q1a): content (W01-2), kernel (W05-3), identity (W06-1),
// memory (W07-1), drills (W08-2).
export default defineConfig({
  dialect: 'postgresql',
  schema: [
    './packages/content/src/schema/tables.ts',
    './packages/content/src/schema/common.ts',
    './packages/kernel/src/schema/tables.ts',
    './packages/account/src/identity/schema/tables.ts',
    './packages/memory/src/schema/tables.ts',
    './packages/drills/src/schema/tables.ts',
  ],
  out: './packages/persistence/drizzle',
  dbCredentials: {
    url: process.env.DATABASE_URL ?? 'postgres://kizuna:kizuna@localhost:5432/kizuna',
  },
});
