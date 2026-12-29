import type { UserRole } from '@dring/shared';
import { buildApp } from './app.js';
import { seedDatabase } from './cli/seed.js';
import { runMigrations } from './db/migrate.js';
import { userRoles, users } from './db/schema.js';
import { ensureDefaultSlidesRubric } from './services/ingest.js';
import { reconcileMatchLifecycles } from './services/match-lifecycle.js';
import { hashPassword } from './services/password.js';
import { canonicalizeEmail, normalizeEmail } from './services/registration.js';

const BOOTSTRAP_ADMIN_ROLES: UserRole[] = ['admin', 'viewer', 'reviewer', 'annotator'];
const MATCH_LIFECYCLE_SWEEP_MS = 30_000;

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
    } else {
      await ensureDefaultSlidesRubric(dbConn.db);

      if (config.ADMIN_EMAIL && config.ADMIN_PASSWORD) {
        const existing = await dbConn.db.select({ id: users.id }).from(users).limit(1);
        if (existing.length === 0) {
          const passwordHash = await hashPassword(config.ADMIN_PASSWORD);
          const adminEmail = normalizeEmail(config.ADMIN_EMAIL);
          const [created] = await dbConn.db
            .insert(users)
            .values({
              email: adminEmail,
              canonicalEmail: canonicalizeEmail(adminEmail),
              name: 'Admin',
              passwordHash,
              isActive: true,
              approvalStatus: 'approved',
            })
            .returning({ id: users.id, email: users.email });
          if (created) {
            await dbConn.db
              .insert(userRoles)
              .values(BOOTSTRAP_ADMIN_ROLES.map((role) => ({ userId: created.id, role })));
            app.log.info({ email: created.email }, 'Bootstrapped initial admin user');
          }
        }
      }
    }

    await reconcileMatchLifecycles(dbConn.db);
    await app.listen({ port: config.API_PORT, host: config.API_HOST });

    const lifecycleTimer = setInterval(() => {
      void reconcileMatchLifecycles(dbConn.db)
        .then((res) => {
          if (
            res.activatedMatchIds.length > 0 ||
            res.completedMatchIds.length > 0 ||
            res.droppedTicketCount > 0
          ) {
            app.log.info(res, 'Reconciled scheduled/expired matches');
          }
        })
        .catch((err) => {
          app.log.error(err, 'Match lifecycle sweep failed');
        });
    }, MATCH_LIFECYCLE_SWEEP_MS);
    lifecycleTimer.unref();

    let shuttingDown = false;
    const shutdown = async (signal: string) => {
      if (shuttingDown) return;
      shuttingDown = true;
      clearInterval(lifecycleTimer);
      app.log.info({ signal }, 'Received shutdown signal; draining active requests');
      try {
        await app.close();
        process.exit(0);
      } catch (closeErr) {
        app.log.error(closeErr, 'Error during graceful shutdown');
        process.exit(1);
      }
    };

    process.once('SIGTERM', () => {
      void shutdown('SIGTERM');
    });
    process.once('SIGINT', () => {
      void shutdown('SIGINT');
    });
  } catch (err) {
    app.log.error(err);
    process.exit(1);
  }
}

void main();
