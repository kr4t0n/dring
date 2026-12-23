import {
  PresignUploadsRequestSchema,
  type ArtifactPreviewManifest,
} from '@dring/shared';
import { and, asc, count, desc, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { DbClient } from '../db/index.js';
import { artifacts, models, prompts, rubricTemplates, tasks } from '../db/schema.js';
import { requireAnyRole } from '../plugins/auth.js';
import { ingestManifest } from '../services/ingest.js';
import { sanitizeS3Key, type S3Service } from '../services/s3.js';

export interface SignedPreviewSlide {
  index: number;
  imageUrl: string;
  width: number;
  height: number;
  speakerNotes?: string;
}

export async function signPreviewManifest(
  s3: S3Service,
  manifest: ArtifactPreviewManifest,
): Promise<
  | { kind: 'slides'; slideCount: number; aspectRatio: string; slides: SignedPreviewSlide[] }
  | { kind: 'sheet'; sheets: Array<{ name: string; previewImageUrl: string }> }
  | { kind: 'html'; screenshotUrls: string[]; sandboxUrl?: string }
> {
  if (manifest.kind === 'slides') {
    const slides = await Promise.all(
      [...manifest.slides]
        .sort((a, b) => a.index - b.index)
        .map(async (slide) => ({
          index: slide.index,
          imageUrl: await s3.getPresignedGetUrl(slide.imageS3Key),
          width: slide.width,
          height: slide.height,
          ...(slide.speakerNotes ? { speakerNotes: slide.speakerNotes } : {}),
        })),
    );
    return {
      kind: 'slides',
      slideCount: manifest.slideCount,
      aspectRatio: manifest.aspectRatio,
      slides,
    };
  }

  if (manifest.kind === 'sheet') {
    const sheets = await Promise.all(
      manifest.sheets.map(async (sheet) => ({
        name: sheet.name,
        previewImageUrl: await s3.getPresignedGetUrl(sheet.previewImageS3Key),
      })),
    );
    return { kind: 'sheet', sheets };
  }

  const screenshotUrls = await Promise.all(
    manifest.screenshotS3Keys.map((k) => s3.getPresignedGetUrl(k)),
  );
  const sandboxUrl = manifest.sandboxS3Key
    ? await s3.getPresignedGetUrl(manifest.sandboxS3Key)
    : undefined;
  return {
    kind: 'html',
    screenshotUrls,
    ...(sandboxUrl ? { sandboxUrl } : {}),
  };
}

const ListArtifactsQuerySchema = z.object({
  category: z.enum(['slides', 'sheet', 'html']).optional(),
  dataset: z.string().optional(),
  domain: z.string().optional(),
  modelId: z.string().uuid().optional(),
  taskId: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(200).optional().default(60),
  offset: z.coerce.number().int().min(0).optional().default(0),
});

export function registerArtifactRoutes(
  app: FastifyInstance,
  db: DbClient,
  s3: S3Service,
): void {
  app.post('/api/admin/uploads/presign', async (request, reply) => {
    const caller = requireAnyRole(request, reply, ['admin']);
    if (!caller) return;

    const parsed = PresignUploadsRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: 'Invalid presign upload request',
        details: parsed.error.flatten(),
      });
    }

    // Validate and normalize all keys before touching S3
    const normalizedItems: Array<{ key: string; contentType: string }> = [];
    for (const item of parsed.data.objects) {
      try {
        normalizedItems.push({
          key: sanitizeS3Key(item.key),
          contentType: item.contentType,
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Invalid S3 object key';
        return reply.code(400).send({ error: message });
      }
    }

    const skipIfExists = parsed.data.skipIfExists;
    const results: Array<{
      key: string;
      exists: boolean;
      uploadUrl: string | null;
      method: 'PUT';
      contentType: string;
    }> = new Array(normalizedItems.length);

    const maxConcurrency = 16;
    let cursor = 0;
    const workers = Array.from({ length: Math.min(maxConcurrency, normalizedItems.length) }, async () => {
      while (cursor < normalizedItems.length) {
        const idx = cursor++;
        const item = normalizedItems[idx]!;
        const exists = skipIfExists ? await s3.objectExists(item.key) : false;
        const uploadUrl = exists
          ? null
          : await s3.getPresignedPutUrl({
              key: item.key,
              contentType: item.contentType,
            });
        results[idx] = {
          key: item.key,
          exists,
          uploadUrl,
          method: 'PUT',
          contentType: item.contentType,
        };
      }
    });
    await Promise.all(workers);

    return reply.send({ uploads: results });
  });

  app.post('/api/admin/ingest', async (request, reply) => {
    const caller = requireAnyRole(request, reply, ['admin']);
    if (!caller) return;

    const verifyS3 = (request.query as { verifyS3?: string }).verifyS3 !== 'false';
    try {
      const result = await ingestManifest(db, s3, request.body, { verifyS3Objects: verifyS3 });
      return reply.code(201).send(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Manifest ingestion failed';
      return reply.code(400).send({ error: message });
    }
  });

  app.get('/api/artifacts/filters', async (request, reply) => {
    const caller = requireAnyRole(request, reply, ['viewer', 'admin']);
    if (!caller) return;

    const [allModels, allTasks, allRubrics] = await Promise.all([
      db.select().from(models).orderBy(asc(models.name)),
      db.select().from(tasks).orderBy(asc(tasks.domain), asc(tasks.title)),
      db.select().from(rubricTemplates).where(eq(rubricTemplates.isActive, true)),
    ]);

    const domains = [...new Set(allTasks.map((t) => t.domain))].sort();
    const datasets = [
      ...new Set(allTasks.map((t) => t.dataset).filter((d): d is string => Boolean(d))),
    ].sort();
    return reply.send({
      domains,
      datasets,
      models: allModels.map((m) => ({
        id: m.id,
        name: m.name,
        alias: m.alias,
        reasoningEffort: m.reasoningEffort,
        provider: m.provider,
        version: m.version,
      })),
      tasks: allTasks.map((t) => ({
        id: t.id,
        externalKey: t.externalKey,
        category: t.category,
        domain: t.domain,
        dataset: t.dataset,
        taskType: t.taskType,
        title: t.title,
      })),
      rubricTemplates: allRubrics,
    });
  });

  app.get('/api/artifacts', async (request, reply) => {
    const caller = requireAnyRole(request, reply, ['viewer', 'admin']);
    if (!caller) return;

    const parsed = ListArtifactsQuerySchema.safeParse(request.query);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid query parameters' });
    }

    const conditions = [eq(artifacts.status, 'ready')];
    if (parsed.data.category) {
      conditions.push(eq(artifacts.category, parsed.data.category));
    }
    if (parsed.data.dataset) {
      conditions.push(eq(artifacts.dataset, parsed.data.dataset));
    }
    if (parsed.data.domain) {
      conditions.push(eq(artifacts.domain, parsed.data.domain));
    }
    if (parsed.data.modelId) {
      conditions.push(eq(artifacts.modelId, parsed.data.modelId));
    }
    if (parsed.data.taskId) {
      conditions.push(eq(artifacts.taskId, parsed.data.taskId));
    }

    const whereClause = and(...conditions);

    const [totalRow, rows] = await Promise.all([
      db
        .select({ total: count() })
        .from(artifacts)
        .where(whereClause)
        .then((res) => res[0]),
      db
        .select({
          artifact: artifacts,
          model: models,
          task: tasks,
          prompt: prompts,
        })
        .from(artifacts)
        .innerJoin(models, eq(artifacts.modelId, models.id))
        .innerJoin(tasks, eq(artifacts.taskId, tasks.id))
        .innerJoin(prompts, eq(artifacts.promptId, prompts.id))
        .where(whereClause)
        .orderBy(desc(artifacts.generatedAt), asc(artifacts.id))
        .limit(parsed.data.limit)
        .offset(parsed.data.offset),
    ]);

    const total = Number(totalRow?.total ?? 0);

    const items = await Promise.all(
      rows.map(async ({ artifact, model, task, prompt }) => {
        const preview = await signPreviewManifest(s3, artifact.previewManifest);
        const sourceDownloadUrl = artifact.sourceS3Key
          ? await s3.getPresignedGetUrl(artifact.sourceS3Key)
          : null;
        return {
          id: artifact.id,
          externalId: artifact.externalId,
          category: artifact.category,
          domain: artifact.domain,
          dataset: artifact.dataset,
          trial: artifact.trial,
          jobId: artifact.jobId,
          trialRunId: artifact.trialRunId,
          handoffMatched: artifact.handoffMatched,
          generatedAt: artifact.generatedAt,
          sourceMimeType: artifact.sourceMimeType,
          sourceDownloadUrl,
          preview,
          metadata: artifact.metadata,
          model: {
            id: model.id,
            name: model.name,
            alias: model.alias,
            reasoningEffort: model.reasoningEffort,
            provider: model.provider,
            version: model.version,
          },
          task: {
            id: task.id,
            externalKey: task.externalKey,
            title: task.title,
            domain: task.domain,
            dataset: task.dataset,
            taskType: task.taskType,
          },
          prompt: {
            id: prompt.id,
            version: prompt.version,
            promptText: prompt.promptText,
          },
        };
      }),
    );

    return reply.send({
      artifacts: items,
      total,
      limit: parsed.data.limit,
      offset: parsed.data.offset,
    });
  });

  app.get<{ Params: { id: string } }>('/api/artifacts/:id', async (request, reply) => {
    const caller = requireAnyRole(request, reply, ['viewer', 'admin']);
    if (!caller) return;

    const [row] = await db
      .select({
        artifact: artifacts,
        model: models,
        task: tasks,
        prompt: prompts,
      })
      .from(artifacts)
      .innerJoin(models, eq(artifacts.modelId, models.id))
      .innerJoin(tasks, eq(artifacts.taskId, tasks.id))
      .innerJoin(prompts, eq(artifacts.promptId, prompts.id))
      .where(eq(artifacts.id, request.params.id))
      .limit(1);

    if (!row) {
      return reply.code(404).send({ error: 'Artifact not found' });
    }

    const preview = await signPreviewManifest(s3, row.artifact.previewManifest);
    const sourceDownloadUrl = row.artifact.sourceS3Key
      ? await s3.getPresignedGetUrl(row.artifact.sourceS3Key)
      : null;

    return reply.send({
      artifact: {
        id: row.artifact.id,
        externalId: row.artifact.externalId,
        category: row.artifact.category,
        domain: row.artifact.domain,
        dataset: row.artifact.dataset,
        trial: row.artifact.trial,
        jobId: row.artifact.jobId,
        trialRunId: row.artifact.trialRunId,
        handoffMatched: row.artifact.handoffMatched,
        generatedAt: row.artifact.generatedAt,
        sourceS3Key: row.artifact.sourceS3Key,
        sourceMimeType: row.artifact.sourceMimeType,
        sourceDownloadUrl,
        preview,
        metadata: row.artifact.metadata,
        model: {
          id: row.model.id,
          name: row.model.name,
          alias: row.model.alias,
          reasoningEffort: row.model.reasoningEffort,
          provider: row.model.provider,
          version: row.model.version,
        },
        task: {
          id: row.task.id,
          externalKey: row.task.externalKey,
          title: row.task.title,
          domain: row.task.domain,
          dataset: row.task.dataset,
          taskType: row.task.taskType,
        },
        prompt: {
          id: row.prompt.id,
          version: row.prompt.version,
          promptText: row.prompt.promptText,
        },
      },
    });
  });
}
