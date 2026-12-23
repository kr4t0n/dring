import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { loadConfig } from '../config.js';
import { createDbConnection } from '../db/index.js';
import { ingestManifest } from '../services/ingest.js';
import { createS3Service } from '../services/s3.js';

async function main() {
  const args = process.argv.slice(2);
  const fileIdx = args.indexOf('--file');
  const filePath = fileIdx >= 0 ? args[fileIdx + 1] : undefined;
  const skipS3Check = args.includes('--skip-s3-check');

  if (!filePath) {
    console.error('Usage: pnpm --filter @dring/api ingest --file <manifest.json> [--skip-s3-check]');
    process.exit(1);
  }

  const absolutePath = path.resolve(process.cwd(), filePath);
  const raw = JSON.parse(await readFile(absolutePath, 'utf-8')) as unknown;

  const config = loadConfig();
  const dbConn = createDbConnection(config.DATABASE_URL);
  const s3 = createS3Service(config);

  try {
    const result = await ingestManifest(dbConn.db, s3, raw, {
      verifyS3Objects: !skipS3Check,
    });
    console.log('Ingestion complete:', JSON.stringify(result, null, 2));
  } finally {
    await dbConn.close();
  }
}

main().catch((err) => {
  console.error('Ingestion failed:', err);
  process.exit(1);
});
