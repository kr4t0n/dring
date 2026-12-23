import {
  DEFAULT_SLIDES_RUBRIC_DIMENSIONS,
  IngestionManifestSchema,
  type ArtifactPreviewManifest,
  type IngestionManifest,
} from '@dring/shared';
import { and, eq } from 'drizzle-orm';
import type { DbClient } from '../db/index.js';
import { artifacts, models, prompts, rubricTemplates, tasks } from '../db/schema.js';
import { type S3Service, sanitizeS3Key } from './s3.js';

export interface IngestResult {
  modelsUpserted: number;
  tasksUpserted: number;
  promptsUpserted: number;
  artifactsUpserted: number;
}

function collectPreviewS3Keys(manifest: ArtifactPreviewManifest): string[] {
  switch (manifest.kind) {
    case 'slides':
      return manifest.slides.map((s) => s.imageS3Key);
    case 'sheet':
      return manifest.sheets.map((s) => s.previewImageS3Key);
    case 'html':
      return manifest.sandboxS3Key
        ? [...manifest.screenshotS3Keys, manifest.sandboxS3Key]
        : [...manifest.screenshotS3Keys];
  }
}

export async function ensureDefaultSlidesRubric(db: DbClient): Promise<string> {
  const [existing] = await db
    .select()
    .from(rubricTemplates)
    .where(and(eq(rubricTemplates.name, 'Slides Editorial Rubric'), eq(rubricTemplates.version, 1)))
    .limit(1);

  if (existing) {
    return existing.id;
  }

  const [created] = await db
    .insert(rubricTemplates)
    .values({
      category: 'slides',
      name: 'Slides Editorial Rubric',
      version: 1,
      isActive: true,
      requireNote: false,
      dimensions: DEFAULT_SLIDES_RUBRIC_DIMENSIONS,
    })
    .returning();

  if (!created) {
    throw new Error('Failed to create default slides rubric template');
  }
  return created.id;
}

export async function ingestManifest(
  db: DbClient,
  s3: S3Service,
  rawManifest: unknown,
  options?: { verifyS3Objects?: boolean },
): Promise<IngestResult> {
  const manifest: IngestionManifest = IngestionManifestSchema.parse(rawManifest);
  const verifyS3Objects = options?.verifyS3Objects ?? true;

  if (verifyS3Objects) {
    const missingKeys: string[] = [];
    for (const artifact of manifest.artifacts) {
      const keysToCheck = [
        ...(artifact.sourceS3Key ? [artifact.sourceS3Key] : []),
        ...collectPreviewS3Keys(artifact.previewManifest),
      ];
      for (const rawKey of keysToCheck) {
        const key = sanitizeS3Key(rawKey);
        const exists = await s3.objectExists(key);
        if (!exists) {
          missingKeys.push(key);
        }
      }
    }
    if (missingKeys.length > 0) {
      throw new Error(
        `Missing S3 objects (${missingKeys.length}): ${missingKeys.slice(0, 5).join(', ')}`,
      );
    }
  }

  return db.transaction(async (tx) => {
    const modelIdByName = new Map<string, string>();
    let modelsUpserted = 0;

    // Collect models declared explicitly + referenced by artifacts
    const modelInputs = [...manifest.models];
    const declaredModelNames = new Set(modelInputs.map((m) => m.name));
    for (const artifact of manifest.artifacts) {
      if (!declaredModelNames.has(artifact.modelName)) {
        declaredModelNames.add(artifact.modelName);
        modelInputs.push({
          name: artifact.modelName,
          provider: 'unknown',
          version: 'latest',
          metadata: {},
        });
      }
    }

    for (const m of modelInputs) {
      const [row] = await tx
        .insert(models)
        .values({
          ...(m.id ? { id: m.id } : {}),
          name: m.name,
          alias: m.alias ?? null,
          reasoningEffort: m.reasoningEffort ?? null,
          provider: m.provider,
          version: m.version,
          metadata: m.metadata,
        })
        .onConflictDoUpdate({
          target: models.name,
          set: {
            alias: m.alias ?? null,
            reasoningEffort: m.reasoningEffort ?? null,
            provider: m.provider,
            version: m.version,
            metadata: m.metadata,
          },
        })
        .returning({ id: models.id, name: models.name });

      if (row) {
        modelIdByName.set(row.name, row.id);
        modelsUpserted += 1;
      }
    }

    const taskIdByKey = new Map<string, string>();
    const taskDatasetByKey = new Map<string, string | null>();
    let tasksUpserted = 0;
    for (const task of manifest.tasks) {
      const [row] = await tx
        .insert(tasks)
        .values({
          ...(task.id ? { id: task.id } : {}),
          externalKey: task.externalKey,
          category: task.category,
          domain: task.domain,
          dataset: task.dataset ?? null,
          taskType: task.taskType ?? null,
          title: task.title,
          referenceS3Keys: task.referenceS3Keys.map(sanitizeS3Key),
          metadata: task.metadata,
        })
        .onConflictDoUpdate({
          target: tasks.externalKey,
          set: {
            domain: task.domain,
            dataset: task.dataset ?? null,
            taskType: task.taskType ?? null,
            title: task.title,
            referenceS3Keys: task.referenceS3Keys.map(sanitizeS3Key),
            metadata: task.metadata,
          },
        })
        .returning({ id: tasks.id, externalKey: tasks.externalKey, dataset: tasks.dataset });

      if (row) {
        taskIdByKey.set(row.externalKey, row.id);
        taskDatasetByKey.set(row.externalKey, row.dataset ?? null);
        tasksUpserted += 1;
      }
    }

    const promptIdByKey = new Map<string, string>();
    let promptsUpserted = 0;
    for (const prompt of manifest.prompts) {
      let taskId = taskIdByKey.get(prompt.taskExternalKey);
      if (!taskId) {
        const [existingTask] = await tx
          .select({ id: tasks.id, dataset: tasks.dataset })
          .from(tasks)
          .where(eq(tasks.externalKey, prompt.taskExternalKey))
          .limit(1);
        taskId = existingTask?.id;
        if (taskId) {
          taskIdByKey.set(prompt.taskExternalKey, taskId);
          taskDatasetByKey.set(prompt.taskExternalKey, existingTask?.dataset ?? null);
        }
      }
      if (!taskId) {
        throw new Error(`Prompt references unknown taskExternalKey: ${prompt.taskExternalKey}`);
      }

      const [row] = await tx
        .insert(prompts)
        .values({
          ...(prompt.id ? { id: prompt.id } : {}),
          taskId,
          version: prompt.version,
          promptText: prompt.promptText,
          systemPrompt: prompt.systemPrompt ?? null,
          metadata: prompt.metadata,
        })
        .onConflictDoUpdate({
          target: [prompts.taskId, prompts.version],
          set: {
            promptText: prompt.promptText,
            systemPrompt: prompt.systemPrompt ?? null,
            metadata: prompt.metadata,
          },
        })
        .returning({ id: prompts.id });

      if (row) {
        promptIdByKey.set(`${prompt.taskExternalKey}::${prompt.version}`, row.id);
        promptsUpserted += 1;
      }
    }

    let artifactsUpserted = 0;
    for (const art of manifest.artifacts) {
      let taskId = taskIdByKey.get(art.taskExternalKey);
      if (!taskId) {
        const [existingTask] = await tx
          .select({ id: tasks.id, dataset: tasks.dataset })
          .from(tasks)
          .where(eq(tasks.externalKey, art.taskExternalKey))
          .limit(1);
        taskId = existingTask?.id;
        if (taskId) {
          taskIdByKey.set(art.taskExternalKey, taskId);
          taskDatasetByKey.set(art.taskExternalKey, existingTask?.dataset ?? null);
        }
      }
      if (!taskId) {
        throw new Error(`Artifact ${art.uuid} references unknown taskExternalKey: ${art.taskExternalKey}`);
      }

      const promptLookupKey = `${art.taskExternalKey}::${art.promptVersion}`;
      let promptId = promptIdByKey.get(promptLookupKey);
      if (!promptId) {
        const [existingPrompt] = await tx
          .select({ id: prompts.id })
          .from(prompts)
          .where(and(eq(prompts.taskId, taskId), eq(prompts.version, art.promptVersion)))
          .limit(1);
        promptId = existingPrompt?.id;
      }
      if (!promptId) {
        throw new Error(
          `Artifact ${art.uuid} references unknown prompt (${art.taskExternalKey} v${art.promptVersion})`,
        );
      }

      const modelId = modelIdByName.get(art.modelName);
      if (!modelId) {
        throw new Error(`Artifact ${art.uuid} references unknown model: ${art.modelName}`);
      }

      const normalizedSourceKey = art.sourceS3Key ? sanitizeS3Key(art.sourceS3Key) : null;
      const resolvedDataset = art.dataset ?? taskDatasetByKey.get(art.taskExternalKey) ?? null;
      const generatedAt = art.timestamp ? new Date(art.timestamp) : new Date();

      await tx
        .insert(artifacts)
        .values({
          id: art.uuid,
          externalId: art.externalId ?? null,
          category: art.category,
          domain: art.domain,
          dataset: resolvedDataset,
          taskId,
          promptId,
          modelId,
          trial: art.trial,
          jobId: art.jobId ?? null,
          trialRunId: art.trialRunId ?? null,
          handoffMatched: art.handoffMatched ?? null,
          generatedAt,
          sourceS3Key: normalizedSourceKey,
          sourceMimeType: normalizedSourceKey ? (art.sourceMimeType ?? null) : null,
          previewManifest: art.previewManifest,
          status: art.status,
          metadata: art.metadata,
        })
        .onConflictDoUpdate({
          target: artifacts.id,
          set: {
            externalId: art.externalId ?? null,
            domain: art.domain,
            dataset: resolvedDataset,
            taskId,
            promptId,
            modelId,
            trial: art.trial,
            jobId: art.jobId ?? null,
            trialRunId: art.trialRunId ?? null,
            handoffMatched: art.handoffMatched ?? null,
            generatedAt,
            sourceS3Key: normalizedSourceKey,
            sourceMimeType: normalizedSourceKey ? (art.sourceMimeType ?? null) : null,
            previewManifest: art.previewManifest,
            status: art.status,
            metadata: art.metadata,
          },
        });

      artifactsUpserted += 1;
    }

    return {
      modelsUpserted,
      tasksUpserted,
      promptsUpserted,
      artifactsUpserted,
    };
  });
}
