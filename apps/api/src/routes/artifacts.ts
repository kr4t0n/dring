import type { ArtifactPreviewManifest } from '@dring/shared';
import { and, asc, desc, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { DbClient } from '../db/index.js';
import { artifacts, models, prompts, rubricTemplates, tasks } from '../db/schema.js';
import { requireAnyRole } from '../plugins/auth.js';
import { ingestManifest } from '../services/ingest.js';
import type { S3Service } from '../services/s3.js';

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
  domain: z.string().optional(),
  modelId: z.string().uuid().optional(),
  taskId: z.string().uuid().optional(),
});

export function registerArtifactRoutes(
  app: FastifyInstance,
  db: DbClient,
  s3: S3Service,
): void {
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
    return reply.send({
      domains,
      models: allModels.map((m) => ({
        id: m.id,
        name: m.name,
        provider: m.provider,
        version: m.version,
      })),
      tasks: allTasks.map((t) => ({
        id: t.id,
        externalKey: t.externalKey,
        category: t.category,
        domain: t.domain,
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
    if (parsed.data.domain) {
      conditions.push(eq(artifacts.domain, parsed.data.domain));
    }
    if (parsed.data.modelId) {
      conditions.push(eq(artifacts.modelId, parsed.data.modelId));
    }
    if (parsed.data.taskId) {
      conditions.push(eq(artifacts.taskId, parsed.data.taskId));
    }

    const rows = await db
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
      .where(and(...conditions))
      .orderBy(desc(artifacts.generatedAt));

    const items = await Promise.all(
      rows.map(async ({ artifact, model, task, prompt }) => {
        const preview = await signPreviewManifest(s3, artifact.previewManifest);
        const sourceDownloadUrl = await s3.getPresignedGetUrl(artifact.sourceS3Key);
        return {
          id: artifact.id,
          category: artifact.category,
          domain: artifact.domain,
          trial: artifact.trial,
          generatedAt: artifact.generatedAt,
          sourceMimeType: artifact.sourceMimeType,
          sourceDownloadUrl,
          preview,
          model: {
            id: model.id,
            name: model.name,
            provider: model.provider,
            version: model.version,
          },
          task: {
            id: task.id,
            externalKey: task.externalKey,
            title: task.title,
            domain: task.domain,
          },
          prompt: {
            id: prompt.id,
            version: prompt.version,
            promptText: prompt.promptText,
          },
        };
      }),
    );

    return reply.send({ artifacts: items });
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
    const sourceDownloadUrl = await s3.getPresignedGetUrl(row.artifact.sourceS3Key);

    return reply.send({
      artifact: {
        id: row.artifact.id,
        category: row.artifact.category,
        domain: row.artifact.domain,
        trial: row.artifact.trial,
        generatedAt: row.artifact.generatedAt,
        sourceS3Key: row.artifact.sourceS3Key,
        sourceMimeType: row.artifact.sourceMimeType,
        sourceDownloadUrl,
        preview,
        metadata: row.artifact.metadata,
        model: {
          id: row.model.id,
          name: row.model.name,
          provider: row.model.provider,
          version: row.model.version,
        },
        task: {
          id: row.task.id,
          externalKey: row.task.externalKey,
          title: row.task.title,
          domain: row.task.domain,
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
