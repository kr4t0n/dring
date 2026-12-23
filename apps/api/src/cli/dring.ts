import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { loadConfig } from '../config.js';
import { createDbConnection } from '../db/index.js';
import { runMigrations } from '../db/migrate.js';
import {
  createLocalBundleTarget,
  createRemoteBundleTarget,
  resolveBundleInput,
  uploadBundle,
  validateBundle,
} from '../services/bundle-uploader.js';
import { ingestManifest } from '../services/ingest.js';
import { TerminalProgressBar } from '../services/progress-bar.js';
import { createS3Service } from '../services/s3.js';

function resolveUserPath(targetPath: string): string {
  return path.resolve(process.env.INIT_CWD || process.cwd(), targetPath);
}

function getArgValue(args: string[], flag: string): string | undefined {
  const idx = args.indexOf(flag);
  return idx >= 0 ? args[idx + 1] : undefined;
}

function getIntArg(args: string[], flag: string, allowZero = false): number | undefined {
  const raw = getArgValue(args, flag);
  if (raw === undefined) return undefined;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || (allowZero ? parsed < 0 : parsed <= 0)) {
    throw new Error(
      `Invalid ${allowZero ? 'non-negative' : 'positive'} integer for ${flag}: ${raw}`,
    );
  }
  return parsed;
}

function printMainUsage(): void {
  console.error(
    [
      'dring CLI — unified operator & dataset ingestion tool for Design Arena',
      '',
      'Usage: pnpm dring <command> [options]',
      '',
      'Commands:',
      '  upload     Stream-upload a uniform `dring-rollout-bundle/v1` bundle with batch flush & progress bar',
      '  validate   Validate a uniform bundle directory or records.jsonl against dring schemas',
      '  ingest     Register a pre-uploaded S3 IngestionManifest JSON file',
      '  status     Check a remote dring API health and current dataset/artifact counts',
      '',
      'Run `pnpm dring <command> --help` for command-specific options.',
    ].join('\n'),
  );
}

function printUploadUsage(): void {
  console.error(
    [
      'Usage: pnpm dring upload --input <bundle-dir-or-records.jsonl> [options]',
      '',
      'Uploads any dataset formatted as `dring-rollout-bundle/v1` (bundle.json + records.jsonl +',
      'local assets or archivePath) using bounded-memory streaming batch flush with live progress bar.',
      '',
      'Options:',
      '  --input <path>        Bundle directory (containing records.jsonl) or path to records.jsonl',
      '  --api-url <url>       Remote dring API URL (env: DRING_API_URL). Omit for local DB+S3 mode',
      '  --api-token <token>   Admin API token for remote mode (env: ADMIN_API_TOKEN)',
      '  --batch-size <N>      Rollouts flushed per presign + upload + ingest batch (default: 100)',
      '  --concurrency <N>     Parallel asset uploads within each batch (default: 16)',
      '  --retries <N>         Retry attempts for transient HTTP/network failures (default: 3)',
      '  --offset <N>          Skip the first N records in records.jsonl (default: 0)',
      '  --limit <N>           Cap total records uploaded from records.jsonl',
      '  --archive <path>      Override archive path for archive-indexed bundles',
      '  --no-skip-existing    Force re-upload even if S3 object key already exists',
      '  --verify-s3           Ask server to run HeadObject checks on /api/admin/ingest (slower)',
      '  --dry-run             Validate records.jsonl without uploading or writing to DB',
    ].join('\n'),
  );
}

function printValidateUsage(): void {
  console.error(
    [
      'Usage: pnpm dring validate --input <bundle-dir-or-records.jsonl> [options]',
      '',
      'Options:',
      '  --input <path>        Bundle directory (containing records.jsonl) or path to records.jsonl',
      '  --check-files         Verify that all referenced local asset files (or archivePath) exist',
      '  --archive <path>      Override archive path for archive-indexed bundles',
    ].join('\n'),
  );
}

function printIngestUsage(): void {
  console.error(
    [
      'Usage: pnpm dring ingest --file <manifest.json> [options]',
      '',
      'Options:',
      '  --file <path>         Path to a canonical IngestionManifest JSON file',
      '  --api-url <url>       Remote dring API URL (env: DRING_API_URL). Omit for local DB+S3 mode',
      '  --api-token <token>   Admin API token for remote mode (env: ADMIN_API_TOKEN)',
      '  --skip-s3-check       Skip S3 HeadObject verification on ingest',
    ].join('\n'),
  );
}

function printStatusUsage(): void {
  console.error(
    [
      'Usage: pnpm dring status --api-url <url> [--api-token <token>]',
      '',
      'Options:',
      '  --api-url <url>       Remote dring API URL (env: DRING_API_URL)',
      '  --api-token <token>   Admin API token (env: ADMIN_API_TOKEN)',
    ].join('\n'),
  );
}

async function runUploadCommand(args: string[]): Promise<void> {
  const inputArg = getArgValue(args, '--input');
  if (!inputArg || args.includes('--help') || args.includes('-h')) {
    printUploadUsage();
    process.exit(inputArg ? 0 : 1);
  }

  const inputPath = resolveUserPath(inputArg);
  const batchSize = getIntArg(args, '--batch-size') ?? 100;
  const concurrency = getIntArg(args, '--concurrency') ?? 16;
  const retries = getIntArg(args, '--retries', true) ?? 3;
  const offset = getIntArg(args, '--offset', true) ?? 0;
  const limit = getIntArg(args, '--limit');
  const dryRun = args.includes('--dry-run');
  const skipIfExists = !args.includes('--no-skip-existing');
  const verifyS3OnIngest = args.includes('--verify-s3');
  const archiveArg = getArgValue(args, '--archive');
  const archivePathOverride = archiveArg ? resolveUserPath(archiveArg) : undefined;

  const bundle = await resolveBundleInput(inputPath);
  const progress = new TerminalProgressBar({
    label: 'dring upload',
    total: bundle.meta?.totalRecords ?? 0,
    unit: 'rec',
  });

  const commonOptions = {
    batchSize,
    concurrency,
    retries,
    offset,
    limit,
    dryRun,
    skipIfExists,
    archivePathOverride,
    onProgress: (snap: Parameters<TerminalProgressBar['update']>[0]) => {
      if (snap.total && snap.total > 0) progress.setTotal(snap.total);
      progress.update(snap);
    },
    onLog: (msg: string) => progress.log(`[dring upload] ${msg}`),
  };

  if (dryRun) {
    const dummyTarget = {
      prepareBatch: async () => new Map(),
      uploadAsset: async () => 'skipped' as const,
      ingestBatch: async () => ({
        modelsUpserted: 0,
        tasksUpserted: 0,
        promptsUpserted: 0,
        artifactsUpserted: 0,
      }),
    };
    const summary = await uploadBundle(inputPath, dummyTarget, commonOptions);
    console.log('\nUpload dry-run summary:');
    console.log(JSON.stringify(summary, null, 2));
    return;
  }

  const apiUrl = getArgValue(args, '--api-url') ?? process.env.DRING_API_URL?.trim();
  if (apiUrl) {
    const apiToken = getArgValue(args, '--api-token') ?? process.env.ADMIN_API_TOKEN?.trim();
    if (!apiToken) {
      throw new Error('Remote mode (--api-url) requires --api-token or ADMIN_API_TOKEN');
    }

    const target = createRemoteBundleTarget(
      { apiUrl, apiToken, verifyS3OnIngest },
      { retries, onLog: (msg) => progress.log(`[dring upload] ${msg}`) },
    );

    const summary = await uploadBundle(inputPath, target, commonOptions);
    progress.finish({
      completed: summary.totalRecords,
      total: summary.totalRecords,
      uploadedAssets: summary.uploadedAssets,
      skippedAssets: summary.skippedAssets,
      batchesCompleted: summary.batchesFlushed,
      totalBatches: summary.batchesFlushed,
      phase: 'done',
    });
    console.log('\nUpload summary:');
    console.log(JSON.stringify(summary, null, 2));
    return;
  }

  const config = loadConfig();
  await runMigrations(config.DATABASE_URL);
  const dbConn = createDbConnection(config.DATABASE_URL);
  const s3 = createS3Service(config);

  try {
    const target = createLocalBundleTarget(dbConn.db, s3);
    const summary = await uploadBundle(inputPath, target, commonOptions);
    progress.finish({
      completed: summary.totalRecords,
      total: summary.totalRecords,
      uploadedAssets: summary.uploadedAssets,
      skippedAssets: summary.skippedAssets,
      batchesCompleted: summary.batchesFlushed,
      totalBatches: summary.batchesFlushed,
      phase: 'done',
    });
    console.log('\nUpload summary:');
    console.log(JSON.stringify(summary, null, 2));
  } finally {
    await dbConn.close();
  }
}

async function runValidateCommand(args: string[]): Promise<void> {
  const inputArg = getArgValue(args, '--input');
  if (!inputArg || args.includes('--help') || args.includes('-h')) {
    printValidateUsage();
    process.exit(inputArg ? 0 : 1);
  }

  const inputPath = resolveUserPath(inputArg);
  const checkFiles = args.includes('--check-files');
  const archiveArg = getArgValue(args, '--archive');
  const archivePathOverride = archiveArg ? resolveUserPath(archiveArg) : undefined;

  const summary = await validateBundle(inputPath, { checkFiles, archivePathOverride });
  console.log(JSON.stringify(summary, null, 2));

  if (summary.missingFiles.length > 0) {
    console.error(`\nValidation failed: ${summary.missingFiles.length} missing file(s).`);
    process.exit(1);
  }
}

async function runIngestCommand(args: string[]): Promise<void> {
  const fileArg = getArgValue(args, '--file');
  if (!fileArg || args.includes('--help') || args.includes('-h')) {
    printIngestUsage();
    process.exit(fileArg ? 0 : 1);
  }

  const absolutePath = resolveUserPath(fileArg);
  const rawJson = await readFile(absolutePath, 'utf8');
  const parsed: unknown = JSON.parse(rawJson);
  const skipS3Check = args.includes('--skip-s3-check');

  const apiUrl = getArgValue(args, '--api-url') ?? process.env.DRING_API_URL?.trim();
  if (apiUrl) {
    const apiToken = getArgValue(args, '--api-token') ?? process.env.ADMIN_API_TOKEN?.trim();
    if (!apiToken) {
      throw new Error('Remote mode (--api-url) requires --api-token or ADMIN_API_TOKEN');
    }
    const baseUrl = apiUrl.replace(/\/+$/, '');
    const qs = skipS3Check ? 'verifyS3=false' : 'verifyS3=true';
    const res = await fetch(`${baseUrl}/api/admin/ingest?${qs}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-API-Key': apiToken,
      },
      body: JSON.stringify(parsed),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      throw new Error(`Remote ingest failed (${res.status}): ${detail || res.statusText}`);
    }
    console.log('Ingested manifest:', JSON.stringify(await res.json(), null, 2));
    return;
  }

  const config = loadConfig();
  await runMigrations(config.DATABASE_URL);
  const dbConn = createDbConnection(config.DATABASE_URL);
  const s3 = createS3Service(config);

  try {
    const result = await ingestManifest(dbConn.db, s3, parsed, {
      verifyS3Objects: !skipS3Check,
    });
    console.log('Ingested manifest:', JSON.stringify(result, null, 2));
  } finally {
    await dbConn.close();
  }
}

async function runStatusCommand(args: string[]): Promise<void> {
  const apiUrl = getArgValue(args, '--api-url') ?? process.env.DRING_API_URL?.trim();
  if (!apiUrl || args.includes('--help') || args.includes('-h')) {
    printStatusUsage();
    process.exit(apiUrl ? 0 : 1);
  }

  const baseUrl = apiUrl.replace(/\/+$/, '');
  const apiToken = getArgValue(args, '--api-token') ?? process.env.ADMIN_API_TOKEN?.trim();

  const healthRes = await fetch(`${baseUrl}/health`);
  if (!healthRes.ok) {
    throw new Error(`Health check failed (${healthRes.status})`);
  }
  const health = (await healthRes.json()) as Record<string, unknown>;

  if (!apiToken) {
    console.log(JSON.stringify({ apiUrl: baseUrl, health }, null, 2));
    return;
  }

  const headers = { 'X-API-Key': apiToken };
  const [artifactsRes, promptsRes, matchesRes, usersRes] = await Promise.all([
    fetch(`${baseUrl}/api/artifacts?limit=1`, { headers }),
    fetch(`${baseUrl}/api/artifacts/prompts?limit=1`, { headers }),
    fetch(`${baseUrl}/api/admin/matches`, { headers }),
    fetch(`${baseUrl}/api/admin/users`, { headers }),
  ]);

  const artifacts = artifactsRes.ok
    ? ((await artifactsRes.json()) as { total?: number })
    : { total: null };
  const prompts = promptsRes.ok
    ? ((await promptsRes.json()) as { total?: number })
    : { total: null };
  const matches = matchesRes.ok
    ? ((await matchesRes.json()) as { matches?: unknown[] })
    : { matches: null };
  const users = usersRes.ok
    ? ((await usersRes.json()) as { users?: unknown[] })
    : { users: null };

  console.log(
    JSON.stringify(
      {
        apiUrl: baseUrl,
        health,
        artifacts: artifacts.total ?? null,
        prompts: prompts.total ?? null,
        matches: Array.isArray(matches.matches) ? matches.matches.length : null,
        users: Array.isArray(users.users) ? users.users.length : null,
      },
      null,
      2,
    ),
  );
}

async function main(): Promise<void> {
  const [command, ...rest] = process.argv.slice(2);

  if (!command || command === '--help' || command === '-h' || command === 'help') {
    printMainUsage();
    process.exit(0);
  }

  switch (command) {
    case 'upload':
      await runUploadCommand(rest);
      return;
    case 'validate':
      await runValidateCommand(rest);
      return;
    case 'ingest':
      await runIngestCommand(rest);
      return;
    case 'status':
      await runStatusCommand(rest);
      return;
    default:
      console.error(`Unknown dring command: ${command}\n`);
      printMainUsage();
      process.exit(1);
  }
}

main().catch((err) => {
  console.error('\ndring CLI error:', err instanceof Error ? err.message : err);
  process.exit(1);
});
