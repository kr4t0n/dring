import { buildApp } from './app.js';

async function main() {
  const { app, config } = await buildApp();
  try {
    await app.listen({ port: config.API_PORT, host: config.API_HOST });
  } catch (err) {
    app.log.error(err);
    process.exit(1);
  }
}

void main();
