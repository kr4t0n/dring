import { buildApp } from './app.js';
import { seedDatabase } from './cli/seed.js';
import { runMigrations } from './db/migrate.js';
import { users } from './db/schema.js';

async function main() {
  const { app, config, dbConn, s3 } = await buildApp();
  try {
    await runMigrations(config.DATABASE_URL);
    await s3.ensureBucket();

    if (config.NODE_ENV === 'development') {
      const existing = await dbConn.db.select({ id: users.id }).from(users).limit(1);
      if (existing.length === 0) {
        const summary = await seedDatabase(dbConn.db, s3);
        app.log.info({ summary }, 'Auto-seeded empty development database');
      }
    }

    await app.listen({ port: config.API_PORT, host: config.API_HOST });
  } catch (err) {
    app.log.error(err);
    process.exit(1);
  }
}

void main();
