import { z } from 'zod';
import { ArtifactCategorySchema, ArtifactStatusSchema } from './enums.js';

export const SlidePreviewPageSchema = z.object({
  index: z.number().int().nonnegative(),
  imageS3Key: z.string().min(1),
  width: z.number().int().positive().default(1920),
  height: z.number().int().positive().default(1080),
  speakerNotes: z.string().optional(),
  sha256: z.string().min(1).optional(),
});
export type SlidePreviewPage = z.infer<typeof SlidePreviewPageSchema>;

export const SlidesPreviewManifestSchema = z.object({
  kind: z.literal('slides').default('slides'),
  slideCount: z.number().int().positive(),
  aspectRatio: z.string().default('16:9'),
  slides: z.array(SlidePreviewPageSchema).min(1),
});
export type SlidesPreviewManifest = z.infer<typeof SlidesPreviewManifestSchema>;

export const SheetPreviewManifestSchema = z.object({
  kind: z.literal('sheet'),
  sheets: z
    .array(
      z.object({
        name: z.string().min(1),
        previewImageS3Key: z.string().min(1),
      }),
    )
    .min(1),
});

export const HtmlPreviewManifestSchema = z.object({
  kind: z.literal('html'),
  screenshotS3Keys: z.array(z.string().min(1)).min(1),
  sandboxS3Key: z.string().min(1).optional(),
});

export const ArtifactPreviewManifestSchema = z.union([
  SlidesPreviewManifestSchema,
  SheetPreviewManifestSchema,
  HtmlPreviewManifestSchema,
]);
export type ArtifactPreviewManifest = z.infer<typeof ArtifactPreviewManifestSchema>;

export const ManifestModelInputSchema = z.object({
  id: z.string().uuid().optional(),
  name: z.string().min(1).max(120),
  alias: z.string().min(1).max(120).optional(),
  reasoningEffort: z.string().min(1).max(64).optional(),
  provider: z.string().min(1).max(120).default('unknown'),
  version: z.string().min(1).max(64).default('latest'),
  metadata: z.record(z.unknown()).default({}),
});

export const ManifestTaskInputSchema = z.object({
  id: z.string().uuid().optional(),
  externalKey: z.string().min(1).max(160),
  category: ArtifactCategorySchema.default('slides'),
  domain: z.string().min(1).max(80),
  dataset: z.string().min(1).max(160).optional(),
  taskType: z.string().min(1).max(64).optional(),
  title: z.string().min(1).max(240),
  referenceS3Keys: z.array(z.string().min(1)).default([]),
  metadata: z.record(z.unknown()).default({}),
});

export const ManifestPromptInputSchema = z.object({
  id: z.string().uuid().optional(),
  taskExternalKey: z.string().min(1).max(160),
  version: z.number().int().positive().default(1),
  promptText: z.string().min(1),
  systemPrompt: z.string().optional(),
  metadata: z.record(z.unknown()).default({}),
});

export const ManifestArtifactInputSchema = z.object({
  uuid: z.string().uuid(),
  externalId: z.string().min(1).max(200).optional(),
  category: ArtifactCategorySchema.default('slides'),
  domain: z.string().min(1).max(80),
  dataset: z.string().min(1).max(160).optional(),
  taskExternalKey: z.string().min(1).max(160),
  promptVersion: z.number().int().positive().default(1),
  modelName: z.string().min(1).max(120),
  trial: z.number().int().positive().default(1),
  jobId: z.string().min(1).max(120).optional(),
  trialRunId: z.string().min(1).max(120).optional(),
  handoffMatched: z.boolean().optional(),
  timestamp: z.string().datetime().optional(),
  sourceS3Key: z.string().min(1).nullable().optional(),
  sourceMimeType: z.string().min(1).nullable().optional(),
  previewManifest: ArtifactPreviewManifestSchema,
  status: ArtifactStatusSchema.default('ready'),
  metadata: z.record(z.unknown()).default({}),
});

export const IngestionManifestSchema = z.object({
  models: z.array(ManifestModelInputSchema).default([]),
  tasks: z.array(ManifestTaskInputSchema).default([]),
  prompts: z.array(ManifestPromptInputSchema).default([]),
  artifacts: z.array(ManifestArtifactInputSchema).min(1),
});
export type IngestionManifest = z.infer<typeof IngestionManifestSchema>;
