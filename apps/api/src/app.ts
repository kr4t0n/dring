import cors from '@fastify/cors';
import Fastify, { type FastifyInstance } from 'fastify';
import { type AppConfig, loadConfig } from './config.js';
import { type DbConnection, createDbConnection } from './db/index.js';
import { registerAuthPlugin } from './plugins/auth.js';
import { registerAdminAnalyticsRoutes } from './routes/admin-analytics.js';
import { registerArtifactRoutes } from './routes/artifacts.js';
import { registerAuthRoutes } from './routes/auth.js';
import { registerBenchmarkRoutes } from './routes/benchmark.js';
import { registerManagerRoutes } from './routes/manager.js';
import { registerMatchRoutes } from './routes/matches.js';
import { registerReviewRoutes } from './routes/reviews.js';
import { registerTicketRoutes } from './routes/tickets.js';
import { registerUserRoutes } from './routes/users.js';
import { type S3Service, createS3Service } from './services/s3.js';

export interface AppContext {
  app: FastifyInstance;
  config: AppConfig;
  dbConn: DbConnection;
  s3: S3Service;
}

export async function buildApp(options?: {
  config?: AppConfig;
  logger?: boolean;
  enableRateLimit?: boolean;
}): Promise<AppContext> {
  const config = options?.config ?? loadConfig();
  const dbConn = createDbConnection(config.DATABASE_URL);
  const s3 = createS3Service(config);

  const app = Fastify({
    logger: options?.logger ?? config.NODE_ENV !== 'test',
    trustProxy: config.TRUST_PROXY,
  });

  await app.register(cors, {
    origin: config.CORS_ORIGIN.split(',').map((o) => o.trim()),
    methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    credentials: true,
  });

  await registerAuthPlugin(app, config, dbConn.db);

  app.get('/health', async () => ({
    status: 'ok',
    service: 'dring-api',
  }));

  registerAuthRoutes(app, config, dbConn.db, {
    enableRateLimit: options?.enableRateLimit ?? config.NODE_ENV !== 'test',
  });
  registerUserRoutes(app, dbConn.db);
  registerArtifactRoutes(app, dbConn.db, s3);
  registerMatchRoutes(app, dbConn.db);
  registerTicketRoutes(app, dbConn.db, s3);
  registerReviewRoutes(app, dbConn.db, s3);
  registerManagerRoutes(app, dbConn.db);
  registerBenchmarkRoutes(app, dbConn.db);
  registerAdminAnalyticsRoutes(app, dbConn.db, s3);

  app.addHook('onClose', async () => {
    await dbConn.close();
  });

  return { app, config, dbConn, s3 };
}
