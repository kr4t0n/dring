import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { access, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import readline from 'node:readline';
import {
  buildIngestionManifestFromRecords,
  type IngestionManifest,
  type RolloutBundleAsset,
  type RolloutBundleMeta,
  RolloutBundleMetaSchema,
  type RolloutBundleRecord,
  RolloutBundleRecordSchema,
} from '@dring/shared';
import type { DbClient } from '../db/index.js';
import { ingestManifest, type IngestResult } from './ingest.js';
import type { ProgressSnapshot } from './progress-bar.js';
import type { S3Service } from './s3.js';
import { parseImageDimensions, streamTarGzFiles } from './tar-stream.js';

export interface BundleRemoteApiOptions {
  apiUrl: string;
  apiToken: string;
  fetchImpl?: typeof fetch;
  /** Default false in streaming remote batch mode because each batch already verified existence or got HTTP 200 PUT. */
  verifyS3OnIngest?: boolean;
}

export interface BundleUploadOptions {
  /** Number of rollout records flushed per presign + upload + ingest batch (default: 100) */
  batchSize?: number;
  /** Parallel asset uploads within a batch (default: 16) */
  concurrency?: number;
  /** Skip S3 upload when object key already exists (default: true) */
  skipIfExists?: boolean;
  /** Max retries for transient HTTP/network failures (default: 3) */
  retries?: number;
  /** Base backoff delay in ms for retries (default: 400) */
  retryBaseDelayMs?: number;
  /** Optional record offset into records.jsonl */
  offset?: number;
  /** Optional cap on total records uploaded */
  limit?: number;
  /** Validate and count without uploading or ingesting */
  dryRun?: boolean;
  /** Override archive path when uploading an archive-indexed bundle */
  archivePathOverride?: string;
  onProgress?: (snapshot: ProgressSnapshot) => void;
  onLog?: (message: string) => void;
}

export interface BundleUploadSummary {
  inputPath: string;
  mode: 'filesystem' | 'archive-stream';
  totalRecords: number;
  batchesFlushed: number;
  uploadedAssets: number;
  skippedAssets: number;
  modelsUpserted: number;
  tasksUpserted: number;
  promptsUpserted: number;
  artifactsUpserted: number;
  elapsedMs: number;
  dryRun: boolean;
}

export interface PreparedAssetSlot {
  s3Key: string;
  exists: boolean;
  uploadUrl?: string | null;
}

export interface BundleUploadTarget {
  prepareBatch(
    assets: ReadonlyArray<{ s3Key: string; contentType: string }>,
    skipIfExists: boolean,
  ): Promise<Map<string, PreparedAssetSlot>>;
  uploadAsset(params: {
    s3Key: string;
    data: Buffer;
    contentType: string;
    slot: PreparedAssetSlot;
  }): Promise<'uploaded' | 'skipped'>;
  ingestBatch(manifest: IngestionManifest): Promise<IngestResult>;
}

interface PresignResponsePayload {
  uploads: Array<{
    key: string;
    exists: boolean;
    uploadUrl: string | null;
    method: 'PUT';
    contentType: string;
  }>;
}

class RetryableHttpError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 429 || (status >= 500 && status <= 599);
}

async function sleep(ms: number): Promise<void> {
  if (ms <= 0) return;
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function withRetries<T>(
  fn: () => Promise<T>,
  retries: number,
  baseDelayMs: number,
  onRetry?: (attempt: number, err: unknown) => void,
): Promise<T> {
  let attempt = 0;
  while (true) {
    try {
      return await fn();
    } catch (err) {
      const retryable =
        err instanceof RetryableHttpError ||
        (err instanceof TypeError) || // Node fetch network error
        (err instanceof Error && /ECONNRESET|ETIMEDOUT|EAI_AGAIN|fetch failed|socket/i.test(err.message));

      if (!retryable || attempt >= retries) {
        throw err;
      }
      attempt += 1;
      onRetry?.(attempt, err);
      const delay = baseDelayMs * 2 ** (attempt - 1);
      await sleep(delay);
    }
  }
}

/** Creates an HTTP target talking to a remote dring API (`POST /api/admin/uploads/presign`, direct S3 PUT, `POST /api/admin/ingest`). */
export function createRemoteBundleTarget(
  api: BundleRemoteApiOptions,
  retryOptions: { retries?: number; retryBaseDelayMs?: number; onLog?: (msg: string) => void } = {},
): BundleUploadTarget {
  const baseUrl = api.apiUrl.trim().replace(/\/+$/, '');
  const fetchFn = api.fetchImpl ?? fetch;
  const verifyS3 = api.verifyS3OnIngest ?? false;
  const retries = retryOptions.retries ?? 3;
  const retryBaseDelayMs = retryOptions.retryBaseDelayMs ?? 400;

  return {
    async prepareBatch(assets, skipIfExists) {
      const map = new Map<string, PreparedAssetSlot>();
      const chunkSize = 100; // Matches PresignUploadsRequestSchema (max 200)
      for (let i = 0; i < assets.length; i += chunkSize) {
        const chunk = assets.slice(i, i + chunkSize);
        const payload = await withRetries(
          async () => {
            const res = await fetchFn(`${baseUrl}/api/admin/uploads/presign`, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'X-API-Key': api.apiToken,
              },
              body: JSON.stringify({
                skipIfExists,
                objects: chunk.map((a) => ({ key: a.s3Key, contentType: a.contentType })),
              }),
            });
            if (!res.ok) {
              const detail = await res.text().catch(() => '');
              const msg = `Presign request failed (${res.status}): ${detail || res.statusText}`;
              if (isRetryableStatus(res.status)) {
                throw new RetryableHttpError(msg, res.status);
              }
              throw new Error(msg);
            }
            return (await res.json()) as PresignResponsePayload;
          },
          retries,
          retryBaseDelayMs,
          (attempt, err) =>
            retryOptions.onLog?.(
              `Retrying presign batch (attempt ${attempt}/${retries}): ${err instanceof Error ? err.message : String(err)}`,
            ),
        );

        for (const entry of payload.uploads) {
          map.set(entry.key, {
            s3Key: entry.key,
            exists: entry.exists,
            uploadUrl: entry.uploadUrl,
          });
        }
      }
      return map;
    },

    async uploadAsset({ s3Key, data, contentType, slot }) {
      if (slot.exists) {
        return 'skipped';
      }
      if (!slot.uploadUrl) {
        throw new Error(`Missing presigned uploadUrl for S3 key: ${s3Key}`);
      }
      const uploadUrl = slot.uploadUrl;
      await withRetries(
        async () => {
          const putRes = await fetchFn(uploadUrl, {
            method: 'PUT',
            headers: {
              'Content-Type': contentType,
            },
            body: new Uint8Array(data),
          });
          if (!putRes.ok) {
            const detail = await putRes.text().catch(() => '');
            const msg = `S3 PUT upload failed for ${s3Key} (${putRes.status}): ${detail || putRes.statusText}`;
            if (isRetryableStatus(putRes.status)) {
              throw new RetryableHttpError(msg, putRes.status);
            }
            throw new Error(msg);
          }
        },
        retries,
        retryBaseDelayMs,
        (attempt, err) =>
          retryOptions.onLog?.(
            `Retrying upload for ${s3Key} (attempt ${attempt}/${retries}): ${err instanceof Error ? err.message : String(err)}`,
          ),
      );
      return 'uploaded';
    },

    async ingestBatch(manifest) {
      const qs = verifyS3 ? 'verifyS3=true' : 'verifyS3=false';
      return withRetries(
        async () => {
          const res = await fetchFn(`${baseUrl}/api/admin/ingest?${qs}`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-API-Key': api.apiToken,
            },
            body: JSON.stringify(manifest),
          });
          if (!res.ok) {
            const detail = await res.text().catch(() => '');
            const msg = `Manifest ingest failed (${res.status}): ${detail || res.statusText}`;
            if (isRetryableStatus(res.status)) {
              throw new RetryableHttpError(msg, res.status);
            }
            throw new Error(msg);
          }
          return (await res.json()) as IngestResult;
        },
        retries,
        retryBaseDelayMs,
        (attempt, err) =>
          retryOptions.onLog?.(
            `Retrying batch ingest (attempt ${attempt}/${retries}): ${err instanceof Error ? err.message : String(err)}`,
          ),
      );
    },
  };
}

/** Creates a local direct DB + S3 target (no HTTP server required). */
export function createLocalBundleTarget(db: DbClient, s3: S3Service): BundleUploadTarget {
  let bucketEnsured = false;

  return {
    async prepareBatch(assets, skipIfExists) {
      if (!bucketEnsured) {
        await s3.ensureBucket();
        bucketEnsured = true;
      }
      const map = new Map<string, PreparedAssetSlot>();
      const maxChecks = 16;
      let cursor = 0;
      const workers = Array.from({ length: Math.min(maxChecks, assets.length) }, async () => {
        while (cursor < assets.length) {
          const idx = cursor++;
          const asset = assets[idx]!;
          const exists = skipIfExists ? await s3.objectExists(asset.s3Key) : false;
          map.set(asset.s3Key, { s3Key: asset.s3Key, exists });
        }
      });
      await Promise.all(workers);
      return map;
    },

    async uploadAsset({ s3Key, data, contentType, slot }) {
      if (slot.exists) return 'skipped';
      await s3.putObject({ key: s3Key, body: data, contentType });
      return 'uploaded';
    },

    async ingestBatch(manifest) {
      return ingestManifest(db, s3, manifest, { verifyS3Objects: false });
    },
  };
}

function enrichRecordWithDimensions(
  record: RolloutBundleRecord,
  dimsByS3Key: ReadonlyMap<string, { width: number; height: number }>,
): RolloutBundleRecord {
  if (dimsByS3Key.size === 0 || record.artifact.previewManifest.kind !== 'slides') {
    return record;
  }

  let changed = false;
  const updatedSlides = record.artifact.previewManifest.slides.map((slide) => {
    const dims = dimsByS3Key.get(slide.imageS3Key);
    if (!dims || (dims.width === slide.width && dims.height === slide.height)) {
      return slide;
    }
    changed = true;
    return { ...slide, width: dims.width, height: dims.height };
  });

  if (!changed) return record;

  const first = updatedSlides[0];
  const aspectRatio =
    first && first.height > 0
      ? Math.abs(first.width / first.height - 16 / 9) < 0.05
        ? '16:9'
        : `${first.width}:${first.height}`
      : record.artifact.previewManifest.aspectRatio;

  return {
    ...record,
    artifact: {
      ...record.artifact,
      previewManifest: {
        ...record.artifact.previewManifest,
        aspectRatio,
        slides: updatedSlides,
      },
    },
  };
}

function verifySha256(data: Buffer, expected: string, label: string): void {
  const actual = createHash('sha256').update(data).digest('hex');
  if (actual !== expected.toLowerCase()) {
    throw new Error(`SHA-256 mismatch for ${label}: expected ${expected}, got ${actual}`);
  }
}

async function runWithConcurrency<T>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  if (items.length === 0) return;
  let cursor = 0;
  const limit = Math.max(1, Math.min(concurrency, items.length));
  await Promise.all(
    Array.from({ length: limit }, async () => {
      while (cursor < items.length) {
        const idx = cursor++;
        await worker(items[idx]!);
      }
    }),
  );
}

interface BatchExecutionContext {
  target: BundleUploadTarget;
  concurrency: number;
  skipIfExists: boolean;
  totalRecords: number;
  totalBatches: number;
  state: {
    completedRecords: number;
    batchesFlushed: number;
    uploadedAssets: number;
    skippedAssets: number;
    modelsUpserted: number;
    tasksUpserted: number;
    promptsUpserted: number;
    artifactsUpserted: number;
  };
  onProgress?: (snap: ProgressSnapshot) => void;
}

async function flushResolvedBatch(
  batch: Array<{
    record: RolloutBundleRecord;
    resolveData: (asset: RolloutBundleAsset) => Promise<Buffer>;
    getCachedData?: (asset: RolloutBundleAsset) => Buffer | undefined;
  }>,
  ctx: BatchExecutionContext,
): Promise<void> {
  if (batch.length === 0) return;

  // Deduplicate unique S3 assets across this batch
  const uniqueAssets = new Map<
    string,
    {
      asset: RolloutBundleAsset;
      resolveData: (asset: RolloutBundleAsset) => Promise<Buffer>;
      getCachedData?: (asset: RolloutBundleAsset) => Buffer | undefined;
    }
  >();
  for (const item of batch) {
    for (const asset of item.record.assets) {
      if (!uniqueAssets.has(asset.s3Key)) {
        uniqueAssets.set(asset.s3Key, {
          asset,
          resolveData: item.resolveData,
          getCachedData: item.getCachedData,
        });
      }
    }
  }

  const assetList = [...uniqueAssets.values()];
  const preparedSlots =
    assetList.length > 0
      ? await ctx.target.prepareBatch(
          assetList.map((a) => ({ s3Key: a.asset.s3Key, contentType: a.asset.contentType })),
          ctx.skipIfExists,
        )
      : new Map<string, PreparedAssetSlot>();

  const dimsByS3Key = new Map<string, { width: number; height: number }>();

  await runWithConcurrency(assetList, ctx.concurrency, async ({ asset, resolveData, getCachedData }) => {
    const slot = preparedSlots.get(asset.s3Key);
    if (!slot) {
      throw new Error(`Missing prepared upload slot for S3 key: ${asset.s3Key}`);
    }

    if (slot.exists) {
      const cached = getCachedData?.(asset);
      if (cached) {
        const dims = parseImageDimensions(cached);
        if (dims) dimsByS3Key.set(asset.s3Key, dims);
      }
      ctx.state.skippedAssets += 1;
      ctx.onProgress?.({
        completed: ctx.state.completedRecords,
        total: ctx.totalRecords,
        uploadedAssets: ctx.state.uploadedAssets,
        skippedAssets: ctx.state.skippedAssets,
        batchesCompleted: ctx.state.batchesFlushed,
        totalBatches: ctx.totalBatches,
      });
      return;
    }

    const data = getCachedData?.(asset) ?? (await resolveData(asset));
    if (asset.sha256) {
      verifySha256(data, asset.sha256, asset.file);
    }
    const dims = parseImageDimensions(data);
    if (dims) {
      dimsByS3Key.set(asset.s3Key, dims);
    }

    const outcome = await ctx.target.uploadAsset({
      s3Key: asset.s3Key,
      data,
      contentType: asset.contentType,
      slot,
    });
    if (outcome === 'skipped') {
      ctx.state.skippedAssets += 1;
    } else {
      ctx.state.uploadedAssets += 1;
    }

    ctx.onProgress?.({
      completed: ctx.state.completedRecords,
      total: ctx.totalRecords,
      uploadedAssets: ctx.state.uploadedAssets,
      skippedAssets: ctx.state.skippedAssets,
      batchesCompleted: ctx.state.batchesFlushed,
      totalBatches: ctx.totalBatches,
    });
  });

  const enrichedRecords = batch.map(({ record }) => enrichRecordWithDimensions(record, dimsByS3Key));
  const manifest = buildIngestionManifestFromRecords(enrichedRecords);
  const ingestResult = await ctx.target.ingestBatch(manifest);

  ctx.state.batchesFlushed += 1;
  ctx.state.completedRecords += batch.length;
  ctx.state.modelsUpserted += ingestResult.modelsUpserted;
  ctx.state.tasksUpserted += ingestResult.tasksUpserted;
  ctx.state.promptsUpserted += ingestResult.promptsUpserted;
  ctx.state.artifactsUpserted += ingestResult.artifactsUpserted;

  ctx.onProgress?.({
    completed: ctx.state.completedRecords,
    total: ctx.totalRecords,
    uploadedAssets: ctx.state.uploadedAssets,
    skippedAssets: ctx.state.skippedAssets,
    batchesCompleted: ctx.state.batchesFlushed,
    totalBatches: ctx.totalBatches,
  });
}

async function countJsonlLines(filePath: string): Promise<number> {
  const rl = readline.createInterface({
    input: createReadStream(filePath, { encoding: 'utf8' }),
    crlfDelay: Infinity,
  });
  let count = 0;
  for await (const line of rl) {
    if (line.trim().length > 0) count += 1;
  }
  return count;
}

async function* iterateBundleRecords(
  jsonlPath: string,
  offset: number,
  limit?: number,
): AsyncGenerator<RolloutBundleRecord> {
  const rl = readline.createInterface({
    input: createReadStream(jsonlPath, { encoding: 'utf8' }),
    crlfDelay: Infinity,
  });
  let seen = 0;
  let yielded = 0;
  let lineNo = 0;
  for await (const rawLine of rl) {
    lineNo += 1;
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    if (seen < offset) {
      seen += 1;
      continue;
    }
    if (limit !== undefined && yielded >= limit) {
      rl.close();
      break;
    }
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(trimmed);
    } catch (err) {
      throw new Error(
        `Invalid JSON in ${jsonlPath} at line ${lineNo}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    const record = RolloutBundleRecordSchema.parse(parsedJson);
    seen += 1;
    yielded += 1;
    yield record;
  }
}

export interface ResolvedBundleInput {
  inputPath: string;
  baseDir: string;
  recordsPath: string;
  meta: RolloutBundleMeta | null;
}

export async function resolveBundleInput(inputPath: string): Promise<ResolvedBundleInput> {
  const resolved = path.resolve(inputPath);
  const st = await stat(resolved);

  if (st.isDirectory()) {
    const recordsPath = path.join(resolved, 'records.jsonl');
    const metaPath = path.join(resolved, 'bundle.json');
    let meta: RolloutBundleMeta | null = null;
    try {
      const rawMeta = await readFile(metaPath, 'utf8');
      meta = RolloutBundleMetaSchema.parse(JSON.parse(rawMeta));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw err;
      }
    }
    return { inputPath: resolved, baseDir: resolved, recordsPath, meta };
  }

  // Direct path to a records.jsonl file
  const baseDir = path.dirname(resolved);
  let meta: RolloutBundleMeta | null = null;
  try {
    const rawMeta = await readFile(path.join(baseDir, 'bundle.json'), 'utf8');
    meta = RolloutBundleMetaSchema.parse(JSON.parse(rawMeta));
  } catch {
    meta = null;
  }
  return { inputPath: resolved, baseDir, recordsPath: resolved, meta };
}

/**
 * Streams a `.tar.gz` archive in a single pass and flushes RolloutBundleRecords
 * in bounded-memory batches as soon as each batch's assets arrive.
 */
export async function uploadRecordsFromTarGz(
  records: readonly RolloutBundleRecord[],
  tarGzPath: string,
  target: BundleUploadTarget,
  options: BundleUploadOptions & { inputPathLabel?: string } = {},
): Promise<BundleUploadSummary> {
  const startedAt = Date.now();
  const batchSize = Math.max(1, options.batchSize ?? 100);
  const concurrency = Math.max(1, options.concurrency ?? 16);
  const skipIfExists = options.skipIfExists ?? true;
  const totalRecords = records.length;
  const totalBatches = totalRecords === 0 ? 0 : Math.ceil(totalRecords / batchSize);

  const ctx: BatchExecutionContext = {
    target,
    concurrency,
    skipIfExists,
    totalRecords,
    totalBatches,
    state: {
      completedRecords: 0,
      batchesFlushed: 0,
      uploadedAssets: 0,
      skippedAssets: 0,
      modelsUpserted: 0,
      tasksUpserted: 0,
      promptsUpserted: 0,
      artifactsUpserted: 0,
    },
    onProgress: options.onProgress,
  };

  if (options.dryRun || totalRecords === 0) {
    return {
      inputPath: options.inputPathLabel ?? tarGzPath,
      mode: 'archive-stream',
      totalRecords,
      batchesFlushed: 0,
      uploadedAssets: 0,
      skippedAssets: 0,
      modelsUpserted: 0,
      tasksUpserted: 0,
      promptsUpserted: 0,
      artifactsUpserted: 0,
      elapsedMs: Date.now() - startedAt,
      dryRun: Boolean(options.dryRun),
    };
  }

  // Index wanted archive entries -> list of record indices waiting on each entry
  const wantedEntries = new Map<string, number[]>();
  const remainingByRecord = new Map<number, number>();
  const buffersByRecord = new Map<number, Map<string, Buffer>>();
  const readyBatch: Array<{
    record: RolloutBundleRecord;
    buffers: Map<string, Buffer>;
  }> = [];

  for (let i = 0; i < records.length; i++) {
    const rec = records[i]!;
    if (rec.assets.length === 0) {
      readyBatch.push({ record: rec, buffers: new Map() });
      continue;
    }
    const uniqueFiles = new Set(rec.assets.map((a) => a.file));
    remainingByRecord.set(i, uniqueFiles.size);
    buffersByRecord.set(i, new Map());
    for (const file of uniqueFiles) {
      let waiters = wantedEntries.get(file);
      if (!waiters) {
        waiters = [];
        wantedEntries.set(file, waiters);
      }
      waiters.push(i);
    }
  }

  async function drainReadyBatch(force: boolean): Promise<void> {
    while (readyBatch.length >= batchSize || (force && readyBatch.length > 0)) {
      const slice = readyBatch.splice(0, batchSize);
      await flushResolvedBatch(
        slice.map(({ record, buffers }) => ({
          record,
          getCachedData: (asset) => buffers.get(asset.file),
          resolveData: async (asset) => {
            const buf = buffers.get(asset.file);
            if (!buf) {
              throw new Error(`Missing buffered archive entry for ${asset.file}`);
            }
            return buf;
          },
        })),
        ctx,
      );
      // Release references immediately so GC reclaims image buffers
      for (const item of slice) {
        item.buffers.clear();
      }
    }
  }

  // Flush any asset-less records immediately
  await drainReadyBatch(false);

  let matchedEntries = 0;
  const totalWantedEntries = wantedEntries.size;

  if (totalWantedEntries > 0) {
    await streamTarGzFiles(
      tarGzPath,
      (entryPath) => wantedEntries.has(entryPath),
      async (entryPath, data) => {
        const waiters = wantedEntries.get(entryPath);
        if (!waiters) return 'continue';
        wantedEntries.delete(entryPath);
        matchedEntries += 1;

        for (const recIdx of waiters) {
          const bufMap = buffersByRecord.get(recIdx);
          if (bufMap) {
            bufMap.set(entryPath, data);
          }
          const left = (remainingByRecord.get(recIdx) ?? 1) - 1;
          if (left <= 0) {
            remainingByRecord.delete(recIdx);
            buffersByRecord.delete(recIdx);
            readyBatch.push({
              record: records[recIdx]!,
              buffers: bufMap ?? new Map(),
            });
          } else {
            remainingByRecord.set(recIdx, left);
          }
        }

        if (readyBatch.length >= batchSize) {
          await drainReadyBatch(false);
        }

        return matchedEntries >= totalWantedEntries ? 'stop' : 'continue';
      },
    );
  }

  if (remainingByRecord.size > 0) {
    const missingFiles = [...wantedEntries.keys()].slice(0, 5).join(', ');
    throw new Error(
      `Archive ended before all referenced assets were found (${remainingByRecord.size} incomplete records; e.g. ${missingFiles})`,
    );
  }

  await drainReadyBatch(true);

  return {
    inputPath: options.inputPathLabel ?? tarGzPath,
    mode: 'archive-stream',
    totalRecords,
    batchesFlushed: ctx.state.batchesFlushed,
    uploadedAssets: ctx.state.uploadedAssets,
    skippedAssets: ctx.state.skippedAssets,
    modelsUpserted: ctx.state.modelsUpserted,
    tasksUpserted: ctx.state.tasksUpserted,
    promptsUpserted: ctx.state.promptsUpserted,
    artifactsUpserted: ctx.state.artifactsUpserted,
    elapsedMs: Date.now() - startedAt,
    dryRun: false,
  };
}

/**
 * Dataset-agnostic streaming flush uploader for any `dring-rollout-bundle/v1` directory
 * or `records.jsonl` file.
 */
export async function uploadBundle(
  inputPath: string,
  target: BundleUploadTarget,
  options: BundleUploadOptions = {},
): Promise<BundleUploadSummary> {
  const startedAt = Date.now();
  const bundle = await resolveBundleInput(inputPath);
  const offset = Math.max(0, options.offset ?? 0);
  const limit = options.limit;
  const batchSize = Math.max(1, options.batchSize ?? 100);
  const concurrency = Math.max(1, options.concurrency ?? 16);
  const skipIfExists = options.skipIfExists ?? true;

  const archivePathRaw = options.archivePathOverride ?? bundle.meta?.archivePath;
  const archivePath = archivePathRaw
    ? path.isAbsolute(archivePathRaw)
      ? archivePathRaw
      : path.resolve(bundle.baseDir, archivePathRaw)
    : null;

  // Archive-reference mode: load the filtered JSONL index, then stream the .tar.gz in 1 pass
  if (archivePath) {
    const selectedRecords: RolloutBundleRecord[] = [];
    for await (const rec of iterateBundleRecords(bundle.recordsPath, offset, limit)) {
      selectedRecords.push(rec);
    }
    return uploadRecordsFromTarGz(selectedRecords, archivePath, target, {
      ...options,
      inputPathLabel: bundle.inputPath,
    });
  }

  // Filesystem bundle mode: stream records.jsonl in bounded batches, reading only each batch's files
  const totalInFile = await countJsonlLines(bundle.recordsPath);
  const availableAfterOffset = Math.max(0, totalInFile - offset);
  const totalRecords =
    limit !== undefined ? Math.min(availableAfterOffset, limit) : availableAfterOffset;
  const totalBatches = totalRecords === 0 ? 0 : Math.ceil(totalRecords / batchSize);

  if (options.dryRun || totalRecords === 0) {
    // Still validate all selected lines on dryRun so schema errors surface early
    let validated = 0;
    for await (const _rec of iterateBundleRecords(bundle.recordsPath, offset, limit)) {
      validated += 1;
    }
    return {
      inputPath: bundle.inputPath,
      mode: 'filesystem',
      totalRecords: validated,
      batchesFlushed: 0,
      uploadedAssets: 0,
      skippedAssets: 0,
      modelsUpserted: 0,
      tasksUpserted: 0,
      promptsUpserted: 0,
      artifactsUpserted: 0,
      elapsedMs: Date.now() - startedAt,
      dryRun: Boolean(options.dryRun),
    };
  }

  const ctx: BatchExecutionContext = {
    target,
    concurrency,
    skipIfExists,
    totalRecords,
    totalBatches,
    state: {
      completedRecords: 0,
      batchesFlushed: 0,
      uploadedAssets: 0,
      skippedAssets: 0,
      modelsUpserted: 0,
      tasksUpserted: 0,
      promptsUpserted: 0,
      artifactsUpserted: 0,
    },
    onProgress: options.onProgress,
  };

  let pending: RolloutBundleRecord[] = [];

  async function flushPending(): Promise<void> {
    if (pending.length === 0) return;
    const batch = pending;
    pending = [];
    await flushResolvedBatch(
      batch.map((record) => ({
        record,
        resolveData: async (asset) => {
          if (asset.file.includes('\0')) {
            throw new Error(`Invalid asset path containing null byte: ${asset.file}`);
          }
          const resolvedFile = path.isAbsolute(asset.file)
            ? asset.file
            : path.resolve(bundle.baseDir, asset.file);
          return readFile(resolvedFile);
        },
      })),
      ctx,
    );
  }

  for await (const record of iterateBundleRecords(bundle.recordsPath, offset, limit)) {
    pending.push(record);
    if (pending.length >= batchSize) {
      await flushPending();
    }
  }
  await flushPending();

  return {
    inputPath: bundle.inputPath,
    mode: 'filesystem',
    totalRecords: ctx.state.completedRecords,
    batchesFlushed: ctx.state.batchesFlushed,
    uploadedAssets: ctx.state.uploadedAssets,
    skippedAssets: ctx.state.skippedAssets,
    modelsUpserted: ctx.state.modelsUpserted,
    tasksUpserted: ctx.state.tasksUpserted,
    promptsUpserted: ctx.state.promptsUpserted,
    artifactsUpserted: ctx.state.artifactsUpserted,
    elapsedMs: Date.now() - startedAt,
    dryRun: false,
  };
}

export interface BundleValidationSummary {
  inputPath: string;
  recordsPath: string;
  mode: 'filesystem' | 'archive-stream';
  archivePath: string | null;
  totalRecords: number;
  totalAssets: number;
  uniqueModels: string[];
  uniqueTasks: number;
  uniquePrompts: number;
  domains: Record<string, number>;
  datasets: Record<string, number>;
  missingFiles: string[];
}

/**
 * Validates every record in a `dring-rollout-bundle/v1` bundle against the canonical Zod
 * schemas and optionally checks that referenced local asset files (or archivePath) exist.
 */
export async function validateBundle(
  inputPath: string,
  options: { checkFiles?: boolean; archivePathOverride?: string } = {},
): Promise<BundleValidationSummary> {
  const bundle = await resolveBundleInput(inputPath);
  const archivePathRaw = options.archivePathOverride ?? bundle.meta?.archivePath;
  const archivePath = archivePathRaw
    ? path.isAbsolute(archivePathRaw)
      ? archivePathRaw
      : path.resolve(bundle.baseDir, archivePathRaw)
    : null;
  const mode: 'filesystem' | 'archive-stream' = archivePath ? 'archive-stream' : 'filesystem';

  const models = new Set<string>();
  const tasks = new Set<string>();
  const prompts = new Set<string>();
  const domains: Record<string, number> = {};
  const datasets: Record<string, number> = {};
  const missingFiles: string[] = [];
  const checkedPaths = new Set<string>();
  let totalRecords = 0;
  let totalAssets = 0;

  if (options.checkFiles && archivePath) {
    try {
      await access(archivePath);
    } catch {
      missingFiles.push(archivePath);
    }
  }

  for await (const rec of iterateBundleRecords(bundle.recordsPath, 0)) {
    totalRecords += 1;
    models.add(rec.model.name);
    tasks.add(rec.task.externalKey);
    prompts.add(`${rec.prompt.taskExternalKey}::${rec.prompt.version}`);
    domains[rec.task.domain] = (domains[rec.task.domain] ?? 0) + 1;
    const ds = rec.task.dataset ?? rec.artifact.dataset ?? '(none)';
    datasets[ds] = (datasets[ds] ?? 0) + 1;

    for (const asset of rec.assets) {
      totalAssets += 1;
      if (options.checkFiles && mode === 'filesystem') {
        const resolved = path.isAbsolute(asset.file)
          ? asset.file
          : path.resolve(bundle.baseDir, asset.file);
        if (!checkedPaths.has(resolved)) {
          checkedPaths.add(resolved);
          try {
            await access(resolved);
          } catch {
            missingFiles.push(asset.file);
          }
        }
      }
    }
  }

  return {
    inputPath: bundle.inputPath,
    recordsPath: bundle.recordsPath,
    mode,
    archivePath,
    totalRecords,
    totalAssets,
    uniqueModels: [...models].sort(),
    uniqueTasks: tasks.size,
    uniquePrompts: prompts.size,
    domains,
    datasets,
    missingFiles,
  };
}
