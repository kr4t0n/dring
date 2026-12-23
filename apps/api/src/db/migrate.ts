import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { loadConfig } from '../config.js';
import { createDbConnection } from './index.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export async function runMigrations(connectionString?: string): Promise<void> {
  const config = loadConfig();
  const conn = createDbConnection(connectionString ?? config.DATABASE_URL);
  try {
    const migrationsFolder = path.resolve(__dirname, '../../drizzle');
    await migrate(conn.db, { migrationsFolder });
  } finally {
    await conn.close();
  }
}

const isMain = process.argv[1]?.endsWith('migrate.ts') || process.argv[1]?.endsWith('migrate.js');

if (isMain) {
  runMigrations()
    .then(() => {
      console.log('Database migrations applied successfully.');
    })
    .catch((err) => {
      console.error('Migration failed:', err);
      process.exit(1);
    });
}
