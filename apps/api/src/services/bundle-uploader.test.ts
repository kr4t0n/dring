import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import {
  buildIngestionManifestFromRecords,
  ROLLOUT_BUNDLE_FORMAT,
  type RolloutBundleMeta,
  type RolloutBundleRecord,
} from '@dring/shared';
import { describe, expect, it } from 'vitest';
import {
  createRemoteBundleTarget,
  uploadBundle,
  validateBundle,
} from './bundle-uploader.js';
import { formatDuration, renderProgressLine } from './progress-bar.js';
import { parseImageDimensions, uuidV5 } from './tar-stream.js';

const TEST_UUID_NS = '6b2e9b8a-3f4c-4c31-9c1d-5d6f7a8b9c0d';

function createFakeJpeg(width: number, height: number): Buffer {
  const buf = Buffer.alloc(17);
  buf[0] = 0xff;
  buf[1] = 0xd8; // SOI
  buf[2] = 0xff;
  buf[3] = 0xc0; // SOF0
  buf.writeUInt16BE(11, 4);
  buf[6] = 8; // precision
  buf.writeUInt16BE(height, 7);
  buf.writeUInt16BE(width, 9);
  buf[11] = 3;
  buf[12] = 1;
  buf[13] = 0x11;
  buf[14] = 0;
  buf[15] = 0xff;
  buf[16] = 0xd9; // EOI
  return buf;
}

function createFakePng(width: number, height: number): Buffer {
  const buf = Buffer.alloc(24);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0);
  buf.writeUInt32BE(13, 8);
  buf.write('IHDR', 12, 'ascii');
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(height, 20);
  return buf;
}

function createUstarEntry(filePath: string, content: Buffer): Buffer {
  const header = Buffer.alloc(512, 0);
  const nameBuf = Buffer.from(filePath, 'utf8');
  nameBuf.copy(header, 0, 0, Math.min(nameBuf.length, 100));
  header.write('0000644\0', 100, 8, 'ascii');
  header.write('0000000\0', 108, 8, 'ascii');
  header.write('0000000\0', 116, 8, 'ascii');
  header.write(`${content.length.toString(8).padStart(11, '0')}\0`, 124, 12, 'ascii');
  header.write('00000000000\0', 136, 12, 'ascii');
  header.fill(0x20, 148, 156);
  header[156] = 0x30;
  header.write('ustar\0', 257, 6, 'ascii');
  header.write('00', 263, 2, 'ascii');

  let checksum = 0;
  for (let i = 0; i < 512; i += 1) {
    checksum += header[i]!;
  }
  header.write(`${checksum.toString(8).padStart(6, '0')}\0 `, 148, 8, 'ascii');
  const padLen = (512 - (content.length % 512)) % 512;
  return Buffer.concat([header, content, Buffer.alloc(padLen, 0)]);
}

function makeBundleRecord(
  index: number,
  options: { assetFile: string; sha256: string; width?: number; height?: number },
): RolloutBundleRecord {
  const taskNum = Math.floor(index / 2) + 1;
  const trial = (index % 2) + 1;
  const taskKey = `task-${taskNum}`;
  const s3Key = `artifacts/demo/run-1/entry-${index}/page_0001.jpg`;
  const width = options.width ?? 960;
  const height = options.height ?? 540;

  return {
    model: {
      name: 'demo-model (medium)',
      alias: 'demo-model',
      reasoningEffort: 'medium',
      provider: 'demo',
      version: 'v1',
      metadata: {},
    },
    task: {
      externalKey: taskKey,
      category: 'slides',
      domain: 'business',
      dataset: 'demo-slides-v1',
      taskType: 'create',
      title: `Demo slide prompt #${taskNum}`,
      referenceS3Keys: [],
      metadata: {},
    },
    prompt: {
      taskExternalKey: taskKey,
      version: 1,
      promptText: `Create a clean business slide deck cover #${taskNum}`,
      metadata: {},
    },
    artifact: {
      uuid: uuidV5(TEST_UUID_NS, `entry-${index}`),
      externalId: `rollout-${index}`,
      category: 'slides',
      domain: 'business',
      dataset: 'demo-slides-v1',
      taskExternalKey: taskKey,
      promptVersion: 1,
      modelName: 'demo-model (medium)',
      trial,
      jobId: 'job-001',
      trialRunId: 'run-1',
      handoffMatched: true,
      timestamp: '2026-12-23T00:00:00.000Z',
      sourceS3Key: null,
      sourceMimeType: null,
      previewManifest: {
        kind: 'slides',
        slideCount: 1,
        aspectRatio: '16:9',
        slides: [
          {
            index: 0,
            imageS3Key: s3Key,
            width,
            height,
            sha256: options.sha256,
          },
        ],
      },
      status: 'ready',
      metadata: {},
    },
    assets: [
      {
        file: options.assetFile,
        s3Key,
        contentType: 'image/jpeg',
        sha256: options.sha256,
      },
    ],
  };
}

describe('uniform rollout bundle + streaming flush uploader', () => {
  it('parses JPEG & PNG dimensions and generates deterministic RFC 4122 UUIDv5', () => {
    expect(parseImageDimensions(createFakeJpeg(1920, 1080))).toEqual({ width: 1920, height: 1080 });
    expect(parseImageDimensions(createFakePng(1280, 720))).toEqual({ width: 1280, height: 720 });

    const a = uuidV5(TEST_UUID_NS, 'entry-1');
    const b = uuidV5(TEST_UUID_NS, 'entry-1');
    const c = uuidV5(TEST_UUID_NS, 'entry-2');
    expect(a).toBe(b);
    expect(a).not.toBe(c);
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });

  it('formats terminal progress bar and duration cleanly', () => {
    expect(formatDuration(45)).toBe('45s');
    expect(formatDuration(125)).toBe('2m 05s');
    expect(formatDuration(3720)).toBe('1h 02m');

    const line = renderProgressLine(
      'dring upload',
      'rec',
      {
        completed: 50,
        total: 100,
        uploadedAssets: 40,
        skippedAssets: 10,
        batchesCompleted: 1,
        totalBatches: 2,
      },
      5000,
      10,
    );
    expect(line).toContain('[█████░░░░░] 50/100 ( 50.0%)');
    expect(line).toContain('10.0 rec/s');
    expect(line).toContain('ETA 5s');
    expect(line).toContain('up:40 skip:10');
    expect(line).toContain('batch 1/2');
  });

  it('validates and uploads a filesystem bundle in bounded streaming batches with skipIfExists and offset/limit', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dring-fs-bundle-'));
    const jpeg = createFakeJpeg(1280, 720);
    const sha = createHash('sha256').update(jpeg).digest('hex');

    try {
      const records: RolloutBundleRecord[] = [];
      for (let i = 0; i < 5; i++) {
        const relFile = `assets/entry-${i}/page_0001.jpg`;
        const absFile = path.join(dir, relFile);
        await fs.mkdir(path.dirname(absFile), { recursive: true });
        await fs.writeFile(absFile, jpeg);
        records.push(makeBundleRecord(i, { assetFile: relFile, sha256: sha }));
      }

      await fs.writeFile(
        path.join(dir, 'records.jsonl'),
        records.map((r) => JSON.stringify(r)).join('\n') + '\n',
        'utf8',
      );
      const meta: RolloutBundleMeta = {
        format: ROLLOUT_BUNDLE_FORMAT,
        createdAt: new Date().toISOString(),
        totalRecords: records.length,
        totalAssets: records.length,
        metadata: {},
      };
      await fs.writeFile(path.join(dir, 'bundle.json'), JSON.stringify(meta, null, 2), 'utf8');

      // Validate bundle & file presence
      const validation = await validateBundle(dir, { checkFiles: true });
      expect(validation.mode).toBe('filesystem');
      expect(validation.totalRecords).toBe(5);
      expect(validation.totalAssets).toBe(5);
      expect(validation.uniqueModels).toEqual(['demo-model (medium)']);
      expect(validation.uniqueTasks).toBe(3);
      expect(validation.uniquePrompts).toBe(3);
      expect(validation.missingFiles).toEqual([]);

      // Coalescing helper deduplicates models/tasks/prompts cleanly
      const coalesced = buildIngestionManifestFromRecords(records);
      expect(coalesced.models).toHaveLength(1);
      expect(coalesced.tasks).toHaveLength(3);
      expect(coalesced.prompts).toHaveLength(3);
      expect(coalesced.artifacts).toHaveLength(5);

      const existingKey = records[0]!.assets[0]!.s3Key;
      let presignCalls = 0;
      const ingestBatchSizes: number[] = [];
      const uploadedKeys: string[] = [];
      const ingestedWidths: number[] = [];

      const mockFetch: typeof fetch = async (input, init) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;

        if (url === 'https://dring-api.test/api/admin/uploads/presign') {
          presignCalls += 1;
          const body = JSON.parse(String(init?.body)) as {
            objects: Array<{ key: string; contentType: string }>;
          };
          return new Response(
            JSON.stringify({
              uploads: body.objects.map((o) =>
                o.key === existingKey
                  ? { key: o.key, exists: true, uploadUrl: null, method: 'PUT', contentType: o.contentType }
                  : {
                      key: o.key,
                      exists: false,
                      uploadUrl: `https://b2.test/${o.key}`,
                      method: 'PUT',
                      contentType: o.contentType,
                    },
              ),
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }

        if (url.startsWith('https://b2.test/')) {
          uploadedKeys.push(url.slice('https://b2.test/'.length));
          return new Response('', { status: 200 });
        }

        if (url === 'https://dring-api.test/api/admin/ingest?verifyS3=false') {
          const manifest = JSON.parse(String(init?.body)) as {
            models: unknown[];
            tasks: unknown[];
            prompts: unknown[];
            artifacts: Array<{
              previewManifest: { kind: string; slides?: Array<{ width: number }> };
            }>;
          };
          ingestBatchSizes.push(manifest.artifacts.length);
          for (const art of manifest.artifacts) {
            if (art.previewManifest.kind === 'slides' && art.previewManifest.slides?.[0]) {
              ingestedWidths.push(art.previewManifest.slides[0].width);
            }
          }
          return new Response(
            JSON.stringify({
              modelsUpserted: manifest.models.length,
              tasksUpserted: manifest.tasks.length,
              promptsUpserted: manifest.prompts.length,
              artifactsUpserted: manifest.artifacts.length,
            }),
            { status: 201, headers: { 'Content-Type': 'application/json' } },
          );
        }

        throw new Error(`Unexpected fetch URL: ${url}`);
      };

      const target = createRemoteBundleTarget(
        { apiUrl: 'https://dring-api.test', apiToken: 'tok-1234567890123456', fetchImpl: mockFetch },
        { retries: 2, retryBaseDelayMs: 1 },
      );

      const summary = await uploadBundle(dir, target, {
        batchSize: 2,
        concurrency: 4,
      });

      expect(summary.mode).toBe('filesystem');
      expect(summary.totalRecords).toBe(5);
      expect(summary.batchesFlushed).toBe(3);
      expect(presignCalls).toBe(3);
      expect(ingestBatchSizes).toEqual([2, 2, 1]);
      expect(summary.uploadedAssets).toBe(4);
      expect(summary.skippedAssets).toBe(1);
      expect(uploadedKeys).toHaveLength(4);
      expect(uploadedKeys).not.toContain(existingKey);
      // 4 newly uploaded entries got enriched to 1280px; skipped entry kept its 960px from records.jsonl
      expect(ingestedWidths).toEqual([960, 1280, 1280, 1280, 1280]);

      // Verify offset + limit slice
      const sliced = await uploadBundle(dir, target, {
        batchSize: 2,
        offset: 2,
        limit: 2,
        dryRun: true,
      });
      expect(sliced.totalRecords).toBe(2);
      expect(sliced.dryRun).toBe(true);

      // Verify missing file detection
      await fs.rm(path.join(dir, 'assets/entry-0/page_0001.jpg'));
      const invalid = await validateBundle(dir, { checkFiles: true });
      expect(invalid.missingFiles).toEqual(['assets/entry-0/page_0001.jpg']);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('streams directly from an archive-indexed bundle in batches and retries transient 5xx failures', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dring-archive-bundle-'));
    const jpeg = createFakeJpeg(1600, 900);
    const sha = createHash('sha256').update(jpeg).digest('hex');

    try {
      const tarPath = path.join(dir, 'rollouts.tar.gz');
      const tarChunks: Buffer[] = [];
      const records: RolloutBundleRecord[] = [];

      for (let i = 0; i < 5; i++) {
        const entryPath = `slides/entry-${i}/page_0001.jpg`;
        tarChunks.push(createUstarEntry(entryPath, jpeg));
        records.push(makeBundleRecord(i, { assetFile: entryPath, sha256: sha }));
      }
      tarChunks.push(Buffer.alloc(1024, 0));
      await fs.writeFile(tarPath, zlib.gzipSync(Buffer.concat(tarChunks)));

      const bundleDir = path.join(dir, 'bundle');
      await fs.mkdir(bundleDir, { recursive: true });
      await fs.writeFile(
        path.join(bundleDir, 'records.jsonl'),
        records.map((r) => JSON.stringify(r)).join('\n') + '\n',
        'utf8',
      );
      const meta: RolloutBundleMeta = {
        format: ROLLOUT_BUNDLE_FORMAT,
        createdAt: new Date().toISOString(),
        totalRecords: records.length,
        totalAssets: records.length,
        archivePath: tarPath,
        metadata: {},
      };
      await fs.writeFile(path.join(bundleDir, 'bundle.json'), JSON.stringify(meta, null, 2), 'utf8');

      const validation = await validateBundle(bundleDir, { checkFiles: true });
      expect(validation.mode).toBe('archive-stream');
      expect(validation.missingFiles).toEqual([]);

      let putAttempts = 0;
      let ingestAttempts = 0;
      const ingestedWidths: number[] = [];
      const ingestBatchSizes: number[] = [];

      const mockFetch: typeof fetch = async (input, init) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;

        if (url === 'https://dring-api.test/api/admin/uploads/presign') {
          const body = JSON.parse(String(init?.body)) as {
            objects: Array<{ key: string; contentType: string }>;
          };
          return new Response(
            JSON.stringify({
              uploads: body.objects.map((o) => ({
                key: o.key,
                exists: false,
                uploadUrl: `https://b2.test/${o.key}`,
                method: 'PUT',
                contentType: o.contentType,
              })),
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }

        if (url.startsWith('https://b2.test/')) {
          putAttempts += 1;
          if (putAttempts === 1) {
            return new Response('transient 503', { status: 503 });
          }
          return new Response('', { status: 200 });
        }

        if (url === 'https://dring-api.test/api/admin/ingest?verifyS3=false') {
          ingestAttempts += 1;
          if (ingestAttempts === 1) {
            return new Response('transient 502', { status: 502 });
          }
          const manifest = JSON.parse(String(init?.body)) as {
            models: unknown[];
            tasks: unknown[];
            prompts: unknown[];
            artifacts: Array<{
              previewManifest: { kind: string; slides?: Array<{ width: number }> };
            }>;
          };
          ingestBatchSizes.push(manifest.artifacts.length);
          for (const art of manifest.artifacts) {
            if (art.previewManifest.kind === 'slides' && art.previewManifest.slides?.[0]) {
              ingestedWidths.push(art.previewManifest.slides[0].width);
            }
          }
          return new Response(
            JSON.stringify({
              modelsUpserted: manifest.models.length,
              tasksUpserted: manifest.tasks.length,
              promptsUpserted: manifest.prompts.length,
              artifactsUpserted: manifest.artifacts.length,
            }),
            { status: 201, headers: { 'Content-Type': 'application/json' } },
          );
        }

        throw new Error(`Unexpected fetch URL: ${url}`);
      };

      const target = createRemoteBundleTarget(
        { apiUrl: 'https://dring-api.test', apiToken: 'tok-1234567890123456', fetchImpl: mockFetch },
        { retries: 3, retryBaseDelayMs: 1 },
      );

      const summary = await uploadBundle(bundleDir, target, {
        batchSize: 2,
        concurrency: 3,
      });

      expect(summary.mode).toBe('archive-stream');
      expect(summary.totalRecords).toBe(5);
      expect(summary.batchesFlushed).toBe(3);
      expect(summary.uploadedAssets).toBe(5);
      expect(summary.skippedAssets).toBe(0);
      expect(ingestBatchSizes).toEqual([2, 2, 1]);
      expect(putAttempts).toBe(6);
      expect(ingestAttempts).toBe(4);
      expect(ingestedWidths).toEqual([1600, 1600, 1600, 1600, 1600]);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
});
