import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createGunzip } from 'node:zlib';
import type { IngestionManifest } from '@dring/shared';
import { z } from 'zod';
import type { DbClient } from '../db/index.js';
import { ingestManifest, type IngestResult } from './ingest.js';
import type { S3Service } from './s3.js';

// Fixed RFC 4122 namespace UUID for deterministic Lark/Seed artifact IDs
const DRING_LARK_NAMESPACE = '6b2e9b8a-3f4c-4c31-9c1d-5d6f7a8b9c0d';

export const LarkRolloutRecordSchema = z.object({
  id: z.string().min(1),
  package_id: z.string().min(1),
  package_uri: z.string().optional().default(''),
  package_ref: z.string().optional().default(''),
  dataset: z.string().min(1),
  source_uid: z.string().optional().default(''),
  source_uuid: z.string().optional().default(''),
  source_shard: z.string().optional().default(''),
  source_row: z.number().int().optional(),
  prompt: z.string().min(1),
  model_name: z.string().min(1),
  model_alias: z.string().optional().default(''),
  reasoning_effort: z.string().optional().default(''),
  category: z.string().min(1),
  slide_category: z.string().optional().default(''),
  source_category: z.string().optional().default('create'),
  job_id: z.string().optional().default(''),
  trial_id: z.string().optional().default(''),
  instance_id: z.string().optional().default(''),
  repeat: z.number().int().positive(),
  worker: z.string().optional().default(''),
  archive_entry_id: z.string().min(1),
  handoff_matched: z.boolean().optional().default(true),
  slide_count: z.number().int().nonnegative(),
  screenshots: z.array(z.string().min(1)),
  sha256: z.record(z.string()).optional().default({}),
  metadata_path: z.string().optional(),
});
export type LarkRolloutRecord = z.infer<typeof LarkRolloutRecordSchema>;

export interface LarkSelectionOptions {
  categories?: string[];
  packages?: string[];
  perCategory?: number;
  limitPackages?: number;
  limitRollouts?: number;
  includeUnmatched?: boolean;
}

export interface LarkImportOptions extends LarkSelectionOptions {
  tarGzPath: string;
  modelLabelOverride?: string;
  concurrency?: number;
  dryRun?: boolean;
  onProgress?: (msg: string) => void;
}

export interface LarkRemoteApiOptions {
  apiUrl: string;
  apiToken: string;
  fetchImpl?: typeof fetch;
}

export interface LarkImportSummary {
  archivePath: string;
  archiveTotalRecords: number;
  selectedPackages: number;
  selectedRollouts: number;
  categoryCounts: Record<string, number>;
  modelLabel: string;
  uploadedImages: number;
  skippedExistingImages: number;
  dryRun: boolean;
  ingestResult: IngestResult | null;
}

/** Deterministic RFC 4122 UUIDv5 (SHA-1) using built-in node:crypto. */
export function uuidV5(namespaceUuid: string, name: string): string {
  const nsHex = namespaceUuid.replaceAll('-', '');
  if (nsHex.length !== 32) {
    throw new Error(`Invalid namespace UUID: ${namespaceUuid}`);
  }
  const nsBytes = Buffer.from(nsHex, 'hex');
  const hash = createHash('sha1').update(nsBytes).update(name, 'utf8').digest();
  const bytes = Buffer.from(hash.subarray(0, 16));
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x50; // version 5
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80; // RFC 4122 variant
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

export function deriveLarkArtifactUuid(archiveEntryId: string): string {
  return uuidV5(DRING_LARK_NAMESPACE, archiveEntryId);
}

export function parsePackageRefVersion(packageRef: string): number {
  const match = /\/v(\d+)$/.exec(packageRef.trim());
  if (!match?.[1]) return 1;
  const parsed = Number.parseInt(match[1], 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 1;
}

export function deriveLarkModelLabel(
  record: Pick<LarkRolloutRecord, 'model_name' | 'model_alias' | 'reasoning_effort'>,
  override?: string,
): string {
  if (override && override.trim().length > 0) {
    return override.trim();
  }
  const base = record.model_alias.trim() || record.model_name.trim();
  const effort = record.reasoning_effort.trim();
  return effort ? `${base} (${effort})` : base;
}

const LEAD_IN_PATTERNS: RegExp[] = [
  /^(?:您好|你好|麻烦|请)[，,、\s]*/u,
  /^(?:麻烦|请)?(?:帮我|帮忙)?(?:制作|生成|设计|出|做)一页?(?:独立的|独立)?(?:多媒体)?(?:幻灯片|presentation\s*slide|slide|PPT)[哦喔呢]?[，,：:\s]*/iu,
  /^(?:我(?:现在)?(?:要|需要)(?:整理|制作|做|设计))?(?:一页)?(?:用在)?/u,
  /^(?:用于|用在|主题是|主题围绕|内容对应为|内容如下|具体要求如下)[：:\s]*/u,
];

export function deriveShortTaskTitle(prompt: string, fallbackKey: string): string {
  let cleaned = prompt.replace(/\s+/g, ' ').trim();
  for (let pass = 0; pass < 3; pass++) {
    let changed = false;
    for (const pattern of LEAD_IN_PATTERNS) {
      const next = cleaned.replace(pattern, '').trim();
      if (next !== cleaned && next.length > 0) {
        cleaned = next;
        changed = true;
      }
    }
    if (!changed) break;
  }

  // Take first clause before sentence/list delimiters when reasonable
  const clause = cleaned.split(/[。！？\n]/u)[0]?.trim() ?? cleaned;
  const candidate = clause.length >= 6 ? clause : cleaned;
  if (!candidate) return fallbackKey;
  if (candidate.length <= 48) return candidate;
  return `${candidate.slice(0, 47).trimEnd()}…`;
}

/** Parses JPEG SOF0/SOF1/SOF2 width & height directly from buffer bytes. */
export function parseJpegDimensions(buf: Buffer): { width: number; height: number } | null {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return null;
  let i = 2;
  while (i + 3 < buf.length) {
    while (i < buf.length && buf[i] === 0xff) i += 1;
    if (i >= buf.length) break;
    const marker = buf[i]!;
    i += 1;
    if (marker === 0xd9 || marker === 0xda) break; // EOI / SOS
    if (marker >= 0xd0 && marker <= 0xd7) continue; // RSTn
    if (i + 2 > buf.length) break;
    const segLen = buf.readUInt16BE(i);
    if (segLen < 2 || i + segLen > buf.length) break;
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      if (i + 7 <= buf.length) {
        const height = buf.readUInt16BE(i + 3);
        const width = buf.readUInt16BE(i + 5);
        if (width > 0 && height > 0) {
          return { width, height };
        }
      }
      break;
    }
    i += segLen;
  }
  return null;
}

export function selectLarkRollouts(
  records: readonly LarkRolloutRecord[],
  options: LarkSelectionOptions = {},
): LarkRolloutRecord[] {
  const categorySet =
    options.categories && options.categories.length > 0
      ? new Set(options.categories.map((c) => c.trim().toLowerCase()).filter(Boolean))
      : null;
  const packageSet =
    options.packages && options.packages.length > 0
      ? new Set(options.packages.map((p) => p.trim()).filter(Boolean))
      : null;

  // Group eligible rollouts by package_id while preserving deterministic archive order
  const packagesInOrder: Array<{
    packageId: string;
    category: string;
    rollouts: LarkRolloutRecord[];
  }> = [];
  const byPkg = new Map<string, { packageId: string; category: string; rollouts: LarkRolloutRecord[] }>();

  for (const record of records) {
    if (record.slide_count <= 0 || record.screenshots.length === 0) continue;
    if (!options.includeUnmatched && !record.handoff_matched) continue;

    const domain = (record.slide_category || record.category).trim().toLowerCase();
    if (categorySet && !categorySet.has(domain)) continue;
    if (packageSet && !packageSet.has(record.package_id)) continue;

    let entry = byPkg.get(record.package_id);
    if (!entry) {
      entry = { packageId: record.package_id, category: domain, rollouts: [] };
      byPkg.set(record.package_id, entry);
      packagesInOrder.push(entry);
    }
    entry.rollouts.push(record);
  }

  const chosenPackages: typeof packagesInOrder = [];
  const perCategoryTaken = new Map<string, number>();

  for (const pkg of packagesInOrder) {
    if (options.perCategory !== undefined) {
      const taken = perCategoryTaken.get(pkg.category) ?? 0;
      if (taken >= options.perCategory) continue;
      perCategoryTaken.set(pkg.category, taken + 1);
    }
    chosenPackages.push(pkg);
    if (options.limitPackages !== undefined && chosenPackages.length >= options.limitPackages) {
      break;
    }
  }

  const selected = chosenPackages.flatMap((p) => p.rollouts);
  if (options.limitRollouts !== undefined) {
    return selected.slice(0, options.limitRollouts);
  }
  return selected;
}

export function buildLarkS3Key(
  record: Pick<LarkRolloutRecord, 'trial_id' | 'dataset' | 'archive_entry_id'>,
  screenshotIndex: number,
  originalRelPath: string,
): string {
  const trialBucket = record.trial_id.trim() || record.dataset.trim() || 'lark';
  const extMatch = /\.([a-zA-Z0-9]+)$/.exec(originalRelPath);
  const ext = extMatch?.[1]?.toLowerCase() ?? 'jpg';
  const pageNum = String(screenshotIndex + 1).padStart(4, '0');
  return `artifacts/lark/${trialBucket}/${record.archive_entry_id}/page_${pageNum}.${ext}`;
}

export function buildLarkIngestionManifest(
  selectedRecords: readonly LarkRolloutRecord[],
  dimsByKey: ReadonlyMap<string, { width: number; height: number }>,
  options: { modelLabelOverride?: string; fallbackTimestampIso?: string } = {},
): IngestionManifest {
  const fallbackTimestamp = options.fallbackTimestampIso ?? new Date().toISOString();

  const modelsMap = new Map<string, IngestionManifest['models'][number]>();
  const tasksMap = new Map<string, IngestionManifest['tasks'][number]>();
  const promptsMap = new Map<string, IngestionManifest['prompts'][number]>();
  const artifactsList: IngestionManifest['artifacts'] = [];

  for (const record of selectedRecords) {
    const domain = (record.slide_category || record.category).trim();
    const modelLabel = deriveLarkModelLabel(record, options.modelLabelOverride);
    const promptVersion = parsePackageRefVersion(record.package_ref);

    if (!modelsMap.has(modelLabel)) {
      modelsMap.set(modelLabel, {
        name: modelLabel,
        alias: record.model_alias || undefined,
        reasoningEffort: record.reasoning_effort || undefined,
        provider: 'seed',
        version: record.reasoning_effort || 'default',
        metadata: {
          solverModelName: record.model_name,
          modelAlias: record.model_alias,
          reasoningEffort: record.reasoning_effort,
        },
      });
    }

    if (!tasksMap.has(record.package_id)) {
      tasksMap.set(record.package_id, {
        externalKey: record.package_id,
        category: 'slides',
        domain,
        dataset: record.dataset,
        taskType: record.source_category || 'create',
        title: deriveShortTaskTitle(record.prompt, record.package_id),
        referenceS3Keys: [],
        metadata: {
          sourceUuid: record.source_uuid,
          sourceUid: record.source_uid,
          sourceShard: record.source_shard,
          sourceRow: record.source_row,
          packageUri: record.package_uri,
          packageRef: record.package_ref,
          instanceId: record.instance_id,
        },
      });
    }

    const promptKey = `${record.package_id}::${promptVersion}`;
    if (!promptsMap.has(promptKey)) {
      promptsMap.set(promptKey, {
        taskExternalKey: record.package_id,
        version: promptVersion,
        promptText: record.prompt,
        metadata: {
          packageRef: record.package_ref,
          sourceUuid: record.source_uuid,
          sourceUid: record.source_uid,
        },
      });
    }

    const slides = record.screenshots.map((relPath, idx) => {
      const imageS3Key = buildLarkS3Key(record, idx, relPath);
      const dims = dimsByKey.get(imageS3Key) ?? { width: 960, height: 540 };
      const checksum = record.sha256[relPath];
      return {
        index: idx,
        imageS3Key,
        width: dims.width,
        height: dims.height,
        ...(checksum ? { sha256: checksum } : {}),
      };
    });

    const firstSlide = slides[0];
    const aspectRatio =
      firstSlide && firstSlide.height > 0
        ? Math.abs(firstSlide.width / firstSlide.height - 16 / 9) < 0.05
          ? '16:9'
          : `${firstSlide.width}:${firstSlide.height}`
        : '16:9';

    artifactsList.push({
      uuid: deriveLarkArtifactUuid(record.archive_entry_id),
      externalId: record.id,
      category: 'slides',
      domain,
      dataset: record.dataset,
      taskExternalKey: record.package_id,
      promptVersion,
      modelName: modelLabel,
      trial: record.repeat,
      jobId: record.job_id || undefined,
      trialRunId: record.trial_id || undefined,
      handoffMatched: record.handoff_matched,
      timestamp: fallbackTimestamp,
      sourceS3Key: null,
      sourceMimeType: null,
      previewManifest: {
        kind: 'slides',
        slideCount: slides.length,
        aspectRatio,
        slides,
      },
      status: 'ready',
      metadata: {
        archiveEntryId: record.archive_entry_id,
        instanceId: record.instance_id,
        packageId: record.package_id,
        packageUri: record.package_uri,
        packageRef: record.package_ref,
        sourceUuid: record.source_uuid,
        sourceUid: record.source_uid,
        sourceShard: record.source_shard,
        sourceRow: record.source_row,
        worker: record.worker,
        solverModelName: record.model_name,
        modelAlias: record.model_alias,
        reasoningEffort: record.reasoning_effort,
        sourceCategory: record.source_category,
        jobId: record.job_id,
        trialId: record.trial_id,
        handoffMatched: record.handoff_matched,
      },
    });
  }

  return {
    models: [...modelsMap.values()],
    tasks: [...tasksMap.values()],
    prompts: [...promptsMap.values()],
    artifacts: artifactsList,
  };
}

// ---------------------------------------------------------------------------
// Zero-dependency streaming POSIX USTAR / PAX / GNU .tar.gz reader
// ---------------------------------------------------------------------------

function readTarString(buf: Buffer, offset: number, length: number): string {
  let end = offset;
  const max = Math.min(buf.length, offset + length);
  while (end < max && buf[end] !== 0) end += 1;
  return buf.subarray(offset, end).toString('utf8');
}

function readTarSize(buf: Buffer, offset: number, length: number): number {
  const first = buf[offset] ?? 0;
  if ((first & 0x80) !== 0) {
    // GNU base-256 big-endian size
    let val = 0;
    for (let i = 1; i < length; i++) {
      val = val * 256 + (buf[offset + i] ?? 0);
    }
    return val;
  }
  const raw = readTarString(buf, offset, length).trim();
  if (!raw) return 0;
  return Number.parseInt(raw, 8);
}

function parsePaxPath(data: Buffer): string | null {
  const text = data.toString('utf8');
  let pos = 0;
  while (pos < text.length) {
    const spaceIdx = text.indexOf(' ', pos);
    if (spaceIdx < 0) break;
    const len = Number.parseInt(text.slice(pos, spaceIdx), 10);
    if (!Number.isFinite(len) || len <= 0) break;
    const record = text.slice(spaceIdx + 1, pos + len - 1);
    if (record.startsWith('path=')) {
      return record.slice(5);
    }
    pos += len;
  }
  return null;
}

function isAllZeroBlock(block: Buffer): boolean {
  for (let i = 0; i < block.length; i++) {
    if (block[i] !== 0) return false;
  }
  return true;
}

export async function streamTarGzFiles(
  tarGzPath: string,
  shouldRead: (entryPath: string) => boolean,
  onFile: (entryPath: string, data: Buffer) => Promise<'continue' | 'stop' | void> | 'continue' | 'stop' | void,
): Promise<void> {
  const fileStream = createReadStream(tarGzPath);
  const gunzip = createGunzip();
  fileStream.pipe(gunzip);

  const iterator = gunzip[Symbol.asyncIterator]();
  let pendingChunks: Buffer[] = [];
  let pendingOffset = 0;
  let pendingBytes = 0;
  let eof = false;

  async function fillTo(needed: number): Promise<boolean> {
    while (pendingBytes < needed && !eof) {
      const next = await iterator.next();
      if (next.done) {
        eof = true;
        break;
      }
      const chunk = Buffer.isBuffer(next.value) ? next.value : Buffer.from(next.value);
      if (chunk.length > 0) {
        pendingChunks.push(chunk);
        pendingBytes += chunk.length;
      }
    }
    return pendingBytes >= needed;
  }

  async function readExact(n: number): Promise<Buffer | null> {
    if (n === 0) return Buffer.alloc(0);
    if (!(await fillTo(n))) return null;

    const first = pendingChunks[0]!;
    const availInFirst = first.length - pendingOffset;
    if (availInFirst >= n) {
      const slice = Buffer.from(first.subarray(pendingOffset, pendingOffset + n));
      pendingOffset += n;
      pendingBytes -= n;
      if (pendingOffset >= first.length) {
        pendingChunks.shift();
        pendingOffset = 0;
      }
      return slice;
    }

    const out = Buffer.allocUnsafe(n);
    let written = 0;
    while (written < n) {
      const head = pendingChunks[0]!;
      const take = Math.min(n - written, head.length - pendingOffset);
      head.copy(out, written, pendingOffset, pendingOffset + take);
      written += take;
      pendingOffset += take;
      pendingBytes -= take;
      if (pendingOffset >= head.length) {
        pendingChunks.shift();
        pendingOffset = 0;
      }
    }
    return out;
  }

  async function skipExact(n: number): Promise<boolean> {
    let remaining = n;
    while (remaining > 0) {
      if (pendingBytes === 0) {
        const next = await iterator.next();
        if (next.done) {
          eof = true;
          return false;
        }
        const chunk = Buffer.isBuffer(next.value) ? next.value : Buffer.from(next.value);
        if (chunk.length > 0) {
          pendingChunks.push(chunk);
          pendingBytes += chunk.length;
        }
        continue;
      }
      const head = pendingChunks[0]!;
      const avail = head.length - pendingOffset;
      const take = Math.min(remaining, avail);
      remaining -= take;
      pendingOffset += take;
      pendingBytes -= take;
      if (pendingOffset >= head.length) {
        pendingChunks.shift();
        pendingOffset = 0;
      }
    }
    return true;
  }

  let pendingLongName: string | null = null;
  let pendingPaxPath: string | null = null;

  try {
    while (true) {
      const header = await readExact(512);
      if (!header || isAllZeroBlock(header)) break;

      const name = readTarString(header, 0, 100);
      const prefix = readTarString(header, 345, 155);
      const size = readTarSize(header, 124, 12);
      const typeFlag = String.fromCharCode(header[156] ?? 0);
      const padding = (512 - (size % 512)) % 512;

      if (typeFlag === 'L') {
        const data = await readExact(size);
        if (!data) break;
        if (padding > 0 && !(await skipExact(padding))) break;
        pendingLongName = data.toString('utf8').replace(/\0+$/, '');
        continue;
      }

      if (typeFlag === 'x') {
        const data = await readExact(size);
        if (!data) break;
        if (padding > 0 && !(await skipExact(padding))) break;
        const p = parsePaxPath(data);
        if (p) pendingPaxPath = p;
        continue;
      }

      const fullPath =
        pendingPaxPath ?? pendingLongName ?? (prefix ? `${prefix}/${name}` : name);
      pendingLongName = null;
      pendingPaxPath = null;

      const isRegularFile = typeFlag === '0' || typeFlag === '\0' || typeFlag === '';
      if (isRegularFile && shouldRead(fullPath)) {
        const data = await readExact(size);
        if (!data) break;
        if (padding > 0 && !(await skipExact(padding))) break;
        const signal = await onFile(fullPath, data);
        if (signal === 'stop') break;
      } else {
        if (size + padding > 0 && !(await skipExact(size + padding))) break;
      }
    }
  } finally {
    fileStream.destroy();
    gunzip.destroy();
    pendingChunks = [];
  }
}

interface LarkImportTarget {
  prepare(
    wantedObjects: Array<{ s3Key: string; mimeType: string }>,
  ): Promise<void>;
  uploadImage(params: {
    s3Key: string;
    data: Buffer;
    mimeType: string;
  }): Promise<'uploaded' | 'skipped'>;
  ingest(manifest: IngestionManifest): Promise<IngestResult>;
}

interface ScannedTarballSelection {
  archiveMtimeIso: string;
  rootPrefix: string;
  allRecords: LarkRolloutRecord[];
  selected: LarkRolloutRecord[];
  packageIds: Set<string>;
  categoryCounts: Record<string, number>;
  modelLabel: string;
}

async function scanLarkTarballMetadata(
  options: LarkImportOptions,
): Promise<ScannedTarballSelection> {
  const fileStat = await stat(options.tarGzPath);
  const archiveMtimeIso = fileStat.mtime.toISOString();

  // Pass 1: Read metadata.jsonl (located at the start of the tarball)
  let rootPrefix = '';
  let metadataRaw: string | null = null;
  await streamTarGzFiles(
    options.tarGzPath,
    (entryPath) => entryPath === 'metadata.jsonl' || entryPath.endsWith('/metadata.jsonl'),
    (entryPath, data) => {
      const idx = entryPath.lastIndexOf('/metadata.jsonl');
      rootPrefix = idx >= 0 ? entryPath.slice(0, idx + 1) : '';
      metadataRaw = data.toString('utf8');
      return 'stop';
    },
  );

  if (!metadataRaw) {
    throw new Error(`No metadata.jsonl found inside archive: ${options.tarGzPath}`);
  }

  const allRecords: LarkRolloutRecord[] = [];
  const rawMetadata: string = metadataRaw;
  for (const line of rawMetadata.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    allRecords.push(LarkRolloutRecordSchema.parse(JSON.parse(trimmed)));
  }

  const selected = selectLarkRollouts(allRecords, options);
  const packageIds = new Set(selected.map((r) => r.package_id));
  const categoryCounts: Record<string, number> = {};
  for (const r of selected) {
    const c = r.slide_category || r.category;
    categoryCounts[c] = (categoryCounts[c] ?? 0) + 1;
  }

  const modelLabel = selected[0]
    ? deriveLarkModelLabel(selected[0], options.modelLabelOverride)
    : 'unknown';

  return {
    archiveMtimeIso,
    rootPrefix,
    allRecords,
    selected,
    packageIds,
    categoryCounts,
    modelLabel,
  };
}

export async function inspectLarkTarball(
  options: LarkImportOptions,
): Promise<LarkImportSummary> {
  const log = options.onProgress ?? (() => {});
  const scanned = await scanLarkTarballMetadata(options);
  log(
    `Scanned ${scanned.allRecords.length} rollouts -> selected ${scanned.selected.length} rollouts across ${scanned.packageIds.size} packages (${Object.entries(scanned.categoryCounts)
      .map(([k, v]) => `${k}:${v}`)
      .join(', ')})`,
  );
  return {
    archivePath: options.tarGzPath,
    archiveTotalRecords: scanned.allRecords.length,
    selectedPackages: scanned.packageIds.size,
    selectedRollouts: scanned.selected.length,
    categoryCounts: scanned.categoryCounts,
    modelLabel: scanned.modelLabel,
    uploadedImages: 0,
    skippedExistingImages: 0,
    dryRun: true,
    ingestResult: null,
  };
}

async function runLarkTarballImport(
  target: LarkImportTarget,
  options: LarkImportOptions,
): Promise<LarkImportSummary> {
  const log = options.onProgress ?? (() => {});
  const scanned = await scanLarkTarballMetadata(options);
  const { archiveMtimeIso, rootPrefix, allRecords, selected, packageIds, categoryCounts, modelLabel } =
    scanned;

  log(
    `Scanned ${allRecords.length} rollouts -> selected ${selected.length} rollouts across ${packageIds.size} packages (${Object.entries(categoryCounts)
      .map(([k, v]) => `${k}:${v}`)
      .join(', ')})`,
  );

  if (options.dryRun || selected.length === 0) {
    return {
      archivePath: options.tarGzPath,
      archiveTotalRecords: allRecords.length,
      selectedPackages: packageIds.size,
      selectedRollouts: selected.length,
      categoryCounts,
      modelLabel,
      uploadedImages: 0,
      skippedExistingImages: 0,
      dryRun: Boolean(options.dryRun),
      ingestResult: null,
    };
  }

  // Map archive path -> upload target info
  const wantedImages = new Map<
    string,
    { s3Key: string; expectedSha256?: string; mimeType: string }
  >();
  for (const record of selected) {
    record.screenshots.forEach((relPath, idx) => {
      const archiveEntryPath = `${rootPrefix}${relPath}`;
      const s3Key = buildLarkS3Key(record, idx, relPath);
      const mimeType = relPath.toLowerCase().endsWith('.png') ? 'image/png' : 'image/jpeg';
      wantedImages.set(archiveEntryPath, {
        s3Key,
        expectedSha256: record.sha256[relPath],
        mimeType,
      });
    });
  }

  await target.prepare(
    [...wantedImages.values()].map((item) => ({
      s3Key: item.s3Key,
      mimeType: item.mimeType,
    })),
  );

  const dimsByKey = new Map<string, { width: number; height: number }>();
  let uploadedImages = 0;
  let skippedExistingImages = 0;
  let processedImages = 0;
  const maxConcurrency = Math.max(1, options.concurrency ?? 8);
  const inFlight = new Set<Promise<void>>();

  // Pass 2: Stream only wanted JPEGs, verify SHA-256, upload with bounded concurrency
  await streamTarGzFiles(
    options.tarGzPath,
    (entryPath) => wantedImages.has(entryPath),
    async (entryPath, data) => {
      const item = wantedImages.get(entryPath);
      if (!item) return 'continue';

      if (item.expectedSha256) {
        const actualSha256 = createHash('sha256').update(data).digest('hex');
        if (actualSha256 !== item.expectedSha256) {
          throw new Error(
            `SHA-256 mismatch for ${entryPath}: expected ${item.expectedSha256}, got ${actualSha256}`,
          );
        }
      }

      const dims = parseJpegDimensions(data);
      if (dims) {
        dimsByKey.set(item.s3Key, dims);
      }

      const task = (async () => {
        const outcome = await target.uploadImage({
          s3Key: item.s3Key,
          data,
          mimeType: item.mimeType,
        });
        if (outcome === 'skipped') {
          skippedExistingImages += 1;
        } else {
          uploadedImages += 1;
        }
      })();

      inFlight.add(task);
      void task.finally(() => inFlight.delete(task));
      if (inFlight.size >= maxConcurrency) {
        await Promise.race(inFlight);
      }

      processedImages += 1;
      if (processedImages % 25 === 0 || processedImages === wantedImages.size) {
        log(`Processed ${processedImages}/${wantedImages.size} slide images...`);
      }

      return processedImages >= wantedImages.size ? 'stop' : 'continue';
    },
  );

  await Promise.all(inFlight);

  if (processedImages < wantedImages.size) {
    throw new Error(
      `Archive ended before all selected screenshots were found (${processedImages}/${wantedImages.size})`,
    );
  }

  const manifest = buildLarkIngestionManifest(selected, dimsByKey, {
    modelLabelOverride: options.modelLabelOverride,
    fallbackTimestampIso: archiveMtimeIso,
  });

  const ingestResult = await target.ingest(manifest);
  log(
    `Ingested ${ingestResult.artifactsUpserted} artifacts (${ingestResult.tasksUpserted} tasks, ${ingestResult.promptsUpserted} prompts, ${ingestResult.modelsUpserted} models).`,
  );

  return {
    archivePath: options.tarGzPath,
    archiveTotalRecords: allRecords.length,
    selectedPackages: packageIds.size,
    selectedRollouts: selected.length,
    categoryCounts,
    modelLabel,
    uploadedImages,
    skippedExistingImages,
    dryRun: false,
    ingestResult,
  };
}

export async function importLarkTarball(
  db: DbClient,
  s3: S3Service,
  options: LarkImportOptions,
): Promise<LarkImportSummary> {
  return runLarkTarballImport(
    {
      async prepare() {
        await s3.ensureBucket();
      },
      async uploadImage({ s3Key, data, mimeType }) {
        const exists = await s3.objectExists(s3Key);
        if (exists) return 'skipped';
        await s3.putObject({ key: s3Key, body: data, contentType: mimeType });
        return 'uploaded';
      },
      async ingest(manifest) {
        return ingestManifest(db, s3, manifest, { verifyS3Objects: false });
      },
    },
    options,
  );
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

export async function importLarkTarballRemote(
  api: LarkRemoteApiOptions,
  options: LarkImportOptions,
): Promise<LarkImportSummary> {
  const baseUrl = api.apiUrl.trim().replace(/\/+$/, '');
  const fetchFn = api.fetchImpl ?? fetch;
  const presignedByKey = new Map<string, { exists: boolean; uploadUrl: string | null }>();

  return runLarkTarballImport(
    {
      async prepare(wantedObjects) {
        const batchSize = 100;
        for (let i = 0; i < wantedObjects.length; i += batchSize) {
          const chunk = wantedObjects.slice(i, i + batchSize);
          const res = await fetchFn(`${baseUrl}/api/admin/uploads/presign`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-API-Key': api.apiToken,
            },
            body: JSON.stringify({
              skipIfExists: true,
              objects: chunk.map((o) => ({ key: o.s3Key, contentType: o.mimeType })),
            }),
          });
          if (!res.ok) {
            const detail = await res.text().catch(() => '');
            throw new Error(
              `Presign request failed (${res.status}): ${detail || res.statusText}`,
            );
          }
          const payload = (await res.json()) as PresignResponsePayload;
          for (const entry of payload.uploads) {
            presignedByKey.set(entry.key, {
              exists: entry.exists,
              uploadUrl: entry.uploadUrl,
            });
          }
        }
      },
      async uploadImage({ s3Key, data, mimeType }) {
        const entry = presignedByKey.get(s3Key);
        if (!entry) {
          throw new Error(`Missing presigned upload target for S3 key: ${s3Key}`);
        }
        if (entry.exists) {
          return 'skipped';
        }
        if (!entry.uploadUrl) {
          throw new Error(`Missing uploadUrl for S3 key: ${s3Key}`);
        }
        const putRes = await fetchFn(entry.uploadUrl, {
          method: 'PUT',
          headers: {
            'Content-Type': mimeType,
          },
          body: new Uint8Array(data),
        });
        if (!putRes.ok) {
          const detail = await putRes.text().catch(() => '');
          throw new Error(
            `S3 PUT upload failed for ${s3Key} (${putRes.status}): ${detail || putRes.statusText}`,
          );
        }
        return 'uploaded';
      },
      async ingest(manifest) {
        const res = await fetchFn(`${baseUrl}/api/admin/ingest?verifyS3=true`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-API-Key': api.apiToken,
          },
          body: JSON.stringify(manifest),
        });
        if (!res.ok) {
          const detail = await res.text().catch(() => '');
          throw new Error(`Manifest ingest failed (${res.status}): ${detail || res.statusText}`);
        }
        return (await res.json()) as IngestResult;
      },
    },
    options,
  );
}
