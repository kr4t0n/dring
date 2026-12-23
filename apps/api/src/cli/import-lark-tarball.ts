import path from 'node:path';
import { loadConfig } from '../config.js';
import { createDbConnection } from '../db/index.js';
import { runMigrations } from '../db/migrate.js';
import {
  importLarkTarball,
  importLarkTarballRemote,
  inspectLarkTarball,
  type LarkImportOptions,
} from '../services/lark-tarball.js';
import { createS3Service } from '../services/s3.js';

function getArgValue(args: string[], flag: string): string | undefined {
  const idx = args.indexOf(flag);
  return idx >= 0 ? args[idx + 1] : undefined;
}

function getIntArg(args: string[], flag: string): number | undefined {
  const raw = getArgValue(args, flag);
  if (raw === undefined) return undefined;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new Error(`Invalid positive integer for ${flag}: ${raw}`);
  }
  return parsed;
}

async function main() {
  const args = process.argv.slice(2);
  const filePath = getArgValue(args, '--file');

  if (!filePath || args.includes('--help')) {
    console.error(
      [
        'Usage: pnpm --filter @dring/api import:lark-tarball --file <archive.tar.gz> [options]',
        'Options:',
        '  --api-url <url>        Remote dring API URL (uses presigned PUT + /api/admin/ingest; env: DRING_API_URL)',
        '  --api-token <token>    Admin API token for remote mode (env: ADMIN_API_TOKEN)',
        '  --per-category <N>     Select up to N source packages per slide_category (keeps all repeats)',
        '  --limit-packages <N>   Cap total source packages selected',
        '  --limit-rollouts <N>   Cap total rollouts (screenshots) selected',
        '  --categories <a,b>     Comma-separated slide_category filter',
        '  --packages <id1,id2>   Comma-separated package_id filter',
        '  --model-label <name>   Override canonical model label',
        '  --include-unmatched    Include rollouts where handoff_matched=false',
        '  --concurrency <N>      Parallel S3 uploads (default: 8)',
        '  --dry-run              Inspect selection without uploading or modifying DB',
      ].join('\n'),
    );
    process.exit(filePath ? 0 : 1);
  }

  const absolutePath = path.resolve(process.cwd(), filePath);
  const categoriesRaw = getArgValue(args, '--categories');
  const packagesRaw = getArgValue(args, '--packages');
  const dryRun = args.includes('--dry-run');

  const importOptions: LarkImportOptions = {
    tarGzPath: absolutePath,
    perCategory: getIntArg(args, '--per-category'),
    limitPackages: getIntArg(args, '--limit-packages'),
    limitRollouts: getIntArg(args, '--limit-rollouts'),
    categories: categoriesRaw
      ? categoriesRaw
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
      : undefined,
    packages: packagesRaw
      ? packagesRaw
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
      : undefined,
    modelLabelOverride: getArgValue(args, '--model-label'),
    includeUnmatched: args.includes('--include-unmatched'),
    concurrency: getIntArg(args, '--concurrency'),
    dryRun,
    onProgress: (msg) => console.log(`[lark-import] ${msg}`),
  };

  if (dryRun) {
    const summary = await inspectLarkTarball(importOptions);
    console.log('\nImport summary:');
    console.log(JSON.stringify(summary, null, 2));
    return;
  }

  const apiUrl = getArgValue(args, '--api-url') ?? process.env.DRING_API_URL?.trim();
  if (apiUrl) {
    const apiToken = getArgValue(args, '--api-token') ?? process.env.ADMIN_API_TOKEN?.trim();
    if (!apiToken) {
      throw new Error('Remote mode (--api-url) requires --api-token or ADMIN_API_TOKEN');
    }
    const summary = await importLarkTarballRemote({ apiUrl, apiToken }, importOptions);
    console.log('\nImport summary:');
    console.log(JSON.stringify(summary, null, 2));
    return;
  }

  const config = loadConfig();
  await runMigrations(config.DATABASE_URL);

  const dbConn = createDbConnection(config.DATABASE_URL);
  const s3 = createS3Service(config);

  try {
    const summary = await importLarkTarball(dbConn.db, s3, importOptions);
    console.log('\nImport summary:');
    console.log(JSON.stringify(summary, null, 2));
  } finally {
    await dbConn.close();
  }
}

main().catch((err) => {
  console.error('Lark tarball import failed:', err);
  process.exit(1);
});
