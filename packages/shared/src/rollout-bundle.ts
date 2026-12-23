import { z } from 'zod';
import {
  type IngestionManifest,
  ManifestArtifactInputSchema,
  ManifestModelInputSchema,
  ManifestPromptInputSchema,
  ManifestTaskInputSchema,
} from './manifests.js';

export const ROLLOUT_BUNDLE_FORMAT = 'dring-rollout-bundle/v1' as const;

export const RolloutBundleAssetSchema = z.object({
  /** Relative file path inside the bundle directory, or entry path inside archivePath */
  file: z.string().min(1),
  /** Destination S3 object key */
  s3Key: z.string().min(1).max(512),
  /** Content-Type header for S3 PUT upload */
  contentType: z.string().min(1).max(160).default('application/octet-stream'),
  /** Optional expected SHA-256 hex digest verified prior to upload */
  sha256: z.string().min(1).optional(),
});
export type RolloutBundleAsset = z.infer<typeof RolloutBundleAssetSchema>;

/**
 * Canonical, dataset-agnostic single-rollout record (one JSON object per line in `records.jsonl`).
 * Self-contained so any subset or batch can be streamed, filtered, retried, and ingested independently.
 */
export const RolloutBundleRecordSchema = z.object({
  model: ManifestModelInputSchema,
  task: ManifestTaskInputSchema,
  prompt: ManifestPromptInputSchema,
  artifact: ManifestArtifactInputSchema,
  assets: z.array(RolloutBundleAssetSchema).default([]),
});
export type RolloutBundleRecord = z.infer<typeof RolloutBundleRecordSchema>;

/**
 * Optional bundle directory descriptor (`bundle.json`) accompanying `records.jsonl`.
 */
export const RolloutBundleMetaSchema = z.object({
  format: z.literal(ROLLOUT_BUNDLE_FORMAT),
  createdAt: z.string().datetime(),
  sourceAdapter: z.string().min(1).optional(),
  totalRecords: z.number().int().nonnegative().optional(),
  totalAssets: z.number().int().nonnegative().optional(),
  /**
   * When present, `assets[].file` paths refer to member paths inside this `.tar.gz`
   * archive (zero-copy index mode) rather than extracted files on disk.
   */
  archivePath: z.string().min(1).optional(),
  metadata: z.record(z.unknown()).default({}),
});
export type RolloutBundleMeta = z.infer<typeof RolloutBundleMetaSchema>;

/**
 * Coalesces a batch of self-contained rollout bundle records into a deduplicated
 * `IngestionManifest` ready for `POST /api/admin/ingest`.
 */
export function buildIngestionManifestFromRecords(
  records: readonly RolloutBundleRecord[],
): IngestionManifest {
  const modelsMap = new Map<string, IngestionManifest['models'][number]>();
  const tasksMap = new Map<string, IngestionManifest['tasks'][number]>();
  const promptsMap = new Map<string, IngestionManifest['prompts'][number]>();
  const artifacts: IngestionManifest['artifacts'] = [];

  for (const rec of records) {
    if (!modelsMap.has(rec.model.name)) {
      modelsMap.set(rec.model.name, rec.model);
    }
    if (!tasksMap.has(rec.task.externalKey)) {
      tasksMap.set(rec.task.externalKey, rec.task);
    }
    const promptKey = `${rec.prompt.taskExternalKey}::${rec.prompt.version}`;
    if (!promptsMap.has(promptKey)) {
      promptsMap.set(promptKey, rec.prompt);
    }
    artifacts.push(rec.artifact);
  }

  return {
    models: [...modelsMap.values()],
    tasks: [...tasksMap.values()],
    prompts: [...promptsMap.values()],
    artifacts,
  };
}
