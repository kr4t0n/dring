import {
  mapCanonicalToRawChoice,
  type CanonicalOverallChoice,
  type DimensionScores,
  type IngestionManifest,
  type UserRole,
} from '@dring/shared';
import { eq } from 'drizzle-orm';
import { loadConfig } from '../config.js';
import { createDbConnection, type DbClient } from '../db/index.js';
import {
  annotations,
  artifacts,
  matches,
  matchPairs,
  models,
  ticketItems,
  ticketReviews,
  tickets,
  userRoles,
  users,
} from '../db/schema.js';
import { ensureDefaultSlidesRubric, ingestManifest } from '../services/ingest.js';
import { hashPassword } from '../services/password.js';
import { canonicalizeEmail } from '../services/registration.js';
import { createS3Service, type S3Service } from '../services/s3.js';
import {
  buildCanonicalMatchPairs,
  createRng,
  splitMatchPairsIntoTickets,
} from '../services/ticket-splitter.js';
import { renderSyntheticSlideSvg } from './slide-svg-generator.js';

const SEED_USERS: Array<{ email: string; name: string; background: string; roles: UserRole[] }> = [
  {
    email: 'admin@dring.local',
    name: 'Avery Chen (Admin)',
    background: 'Evaluation lead, design systems & benchmark methodology',
    roles: ['admin', 'viewer', 'reviewer', 'annotator'],
  },
  {
    email: 'annotator1@dring.local',
    name: 'Maya Lin',
    background: 'B2B SaaS marketing, brand storytelling & product design decks',
    roles: ['annotator', 'viewer'],
  },
  {
    email: 'annotator2@dring.local',
    name: 'Noah Patel',
    background: 'Corporate finance, treasury reviews & STEM university lectures',
    roles: ['annotator', 'viewer'],
  },
  {
    email: 'reviewer1@dring.local',
    name: 'Elena Rivera',
    background: 'Editorial QA & information hierarchy specialist',
    roles: ['reviewer', 'viewer'],
  },
  {
    email: 'viewer1@dring.local',
    name: 'Samir Okafor',
    background: 'Research engineering & model evaluation stakeholder',
    roles: ['viewer'],
  },
];

const SEED_TASKS = [
  {
    externalKey: 'mkt-q4-launch',
    domain: 'marketing',
    title: 'Q4 Product Launch Strategy',
    promptText:
      'Design a 4-slide executive launch deck for an AI developer analytics platform entering mid-market SaaS teams. Include positioning, GTM funnel, adoption targets, and launch timeline.',
    slides: [
      { headline: 'Accelerating Engineering Clarity', bullets: ['Unified telemetry for product squads', 'Zero-config CI/CD deployment hooks', 'Built for fast-moving design & eng orgs'], metricLabel: 'Target ARR', metricValue: '$4.2M' },
      { headline: 'Positioning & Competitive Wedge', bullets: ['Replaces 3 fragmented dashboard tools', '42% faster incident root-cause isolation', 'Editorial-grade automated weekly briefs'], metricLabel: 'Win Rate', metricValue: '68%' },
      { headline: 'Go-To-Market Channel Mix', bullets: ['Developer community templates & OSS starter', 'Self-serve team workspace trial (14 days)', 'Enterprise security pack for 200+ seat orgs'], metricLabel: 'SQL Growth', metricValue: '3.1x' },
      { headline: '90-Day Launch Execution Plan', bullets: ['Weeks 1-4: Design partner lighthouse stories', 'Weeks 5-8: Public launch & benchmark report', 'Weeks 9-12: Partner integrations rollout'], metricLabel: 'Launch Readiness', metricValue: '94%' },
    ],
  },
  {
    externalKey: 'edu-climate-systems',
    domain: 'education',
    title: 'Urban Microclimate Systems',
    promptText:
      'Create a 4-slide university lecture deck explaining urban heat islands, permeable surface interventions, canopy albedo trade-offs, and municipal sensor networks.',
    slides: [
      { headline: 'Understanding Urban Heat Islands', bullets: ['Impervious asphalt elevates night temps by 4C', 'Spatial variance tracks tree canopy density', 'Direct impact on grid peak cooling demand'], metricLabel: 'Peak Delta', metricValue: '+4.6C' },
      { headline: 'Passive Cooling Interventions', bullets: ['High-albedo reflective roof coatings', 'Permeable bioswales and green corridors', 'Ventilation corridors along prevailing winds'], metricLabel: 'Surface Drop', metricValue: '-2.8C' },
      { headline: 'Sensor Telemetry & Field Validation', bullets: ['120 low-power IoT nodes across 6 districts', '15-minute thermal & humidity sampling', 'Open calibration benchmark for urban planners'], metricLabel: 'Sensor Uptime', metricValue: '99.2%' },
      { headline: 'Seminar Discussion & Lab Exercise', bullets: ['Compare two zoning scenarios using thermal maps', 'Quantify shade-equity index per census tract', 'Submit 1-page policy brief by Friday'], metricLabel: 'Case Districts', metricValue: '12' },
    ],
  },
  {
    externalKey: 'fin-annual-review',
    domain: 'finance',
    title: 'FY26 Treasury & Margin Review',
    promptText:
      'Build a 4-slide board finance briefing summarizing gross margin expansion, cloud infrastructure unit economics, cash runway scenarios, and capital allocation priorities.',
    slides: [
      { headline: 'FY26 Financial Performance Snapshot', bullets: ['Gross margin expanded 420 bps YoY to 78.4%', 'Net dollar retention held steady at 119%', 'Operating burn reduced 31% across H2'], metricLabel: 'Gross Margin', metricValue: '78.4%' },
      { headline: 'Cloud Compute Unit Economics', bullets: ['Inference cost per 1k decks fell 54%', 'Reserved capacity covers 72% baseline load', 'Storage tiering saves $380k annually'], metricLabel: 'Cost / Deck', metricValue: '$0.04' },
      { headline: 'Cash Runway & Sensitivity Model', bullets: ['38 months runway under base growth plan', 'Cash-flow breakeven achievable by Q3 FY27', 'Short-duration T-bill yield adds $1.1M'], metricLabel: 'Runway', metricValue: '38 mo' },
      { headline: 'Capital Allocation Priorities', bullets: ['55% R&D model quality & evaluation tooling', '30% enterprise field engineering capacity', '15% security compliance & regional hosting'], metricLabel: 'R&D Share', metricValue: '55%' },
    ],
  },
  {
    externalKey: 'prod-design-ops',
    domain: 'product',
    title: 'Design Systems Maturity Audit',
    promptText:
      'Prepare a 4-slide product review deck evaluating component token adoption, accessibility audit scores, design-to-code cycle time, and Q1 roadmap priorities.',
    slides: [
      { headline: 'Component Adoption Across Surfaces', bullets: ['86% of core workflows use canonical tokens', 'Legacy CSS overrides reduced by 61%', 'Unified monochrome review mode launched'], metricLabel: 'Token Coverage', metricValue: '86%' },
      { headline: 'Accessibility & Contrast Findings', bullets: ['100% AA contrast compliance on primary views', 'Keyboard shortcuts standardized across forms', 'Reduced-motion guards verified in CI'], metricLabel: 'WCAG AA', metricValue: '100%' },
      { headline: 'Design-to-Production Velocity', bullets: ['Median PR cycle time dropped from 5d to 1.8d', 'Visual regression catch rate rose to 93%', 'Zero hardcoded hex colors in new modules'], metricLabel: 'Cycle Time', metricValue: '1.8d' },
      { headline: 'Q1 Platform Priorities', bullets: ['Add spreadsheet & HTML artifact renderers', 'Ship automated inter-annotator drift alerts', 'Publish open benchmark methodology report'], metricLabel: 'P0 Milestones', metricValue: '3' },
    ],
  },
];

const SEED_MODELS = [
  { name: 'Prism-Slide-v2', provider: 'Prism Labs', version: '2.1', trials: [1, 2] },
  { name: 'Atelier-Pro-4', provider: 'Atelier AI', version: '4.0', trials: [1] },
  { name: 'Canvas-Nova', provider: 'Nova Studio', version: '1.8', trials: [1] },
  { name: 'DeckCraft-Lite', provider: 'DeckCraft', version: '1.2', trials: [1] },
];

function deterministicUuid(seedIndex: number): string {
  const hex = seedIndex.toString(16).padStart(12, '0');
  return `a0000000-0000-4000-8000-${hex}`;
}

export async function seedDatabase(db: DbClient, s3: S3Service): Promise<{
  usersSeeded: number;
  rubricId: string;
  artifactsSeeded: number;
}> {
  await s3.ensureBucket();
  const passwordHash = await hashPassword('dring-dev-pass');

  for (const u of SEED_USERS) {
    const [existing] = await db.select().from(users).where(eq(users.email, u.email)).limit(1);
    let userId: string;
    if (existing) {
      userId = existing.id;
    } else {
      const [inserted] = await db
        .insert(users)
        .values({
          email: u.email,
          canonicalEmail: canonicalizeEmail(u.email),
          name: u.name,
          background: u.background,
          passwordHash,
          isActive: true,
          approvalStatus: 'approved',
        })
        .returning({ id: users.id });
      if (!inserted) {
        throw new Error(`Failed to seed user ${u.email}`);
      }
      userId = inserted.id;
    }

    await db.delete(userRoles).where(eq(userRoles.userId, userId));
    await db.insert(userRoles).values(u.roles.map((role) => ({ userId, role })));
  }

  const rubricId = await ensureDefaultSlidesRubric(db);

  const manifest: IngestionManifest = {
    models: SEED_MODELS.map((m) => ({
      name: m.name,
      provider: m.provider,
      version: m.version,
      metadata: { seeded: true },
    })),
    tasks: SEED_TASKS.map((t) => ({
      externalKey: t.externalKey,
      category: 'slides',
      domain: t.domain,
      title: t.title,
      referenceS3Keys: [],
      metadata: { seeded: true },
    })),
    prompts: SEED_TASKS.map((t) => ({
      taskExternalKey: t.externalKey,
      version: 1,
      promptText: t.promptText,
      metadata: { seeded: true },
    })),
    artifacts: [],
  };

  let seq = 1;
  const baseTimestamp = Date.parse('2026-12-20T09:00:00.000Z');

  for (const task of SEED_TASKS) {
    for (const model of SEED_MODELS) {
      for (const trial of model.trials) {
        const artifactUuid = deterministicUuid(seq++);
        const sourceS3Key = `sources/${task.externalKey}/${model.name}-trial-${trial}.pptx`;

        await s3.putObject({
          key: sourceS3Key,
          body: `Synthetic PPTX source placeholder for ${task.title} / ${model.name} trial ${trial}`,
          contentType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        });

        const slidesManifest = [];
        for (let i = 0; i < task.slides.length; i++) {
          const slideSpec = task.slides[i]!;
          const imageS3Key = `previews/${artifactUuid}/slide-${i + 1}.svg`;
          const svg = renderSyntheticSlideSvg({
            modelName: model.name,
            trial,
            domain: task.domain,
            taskTitle: task.title,
            slideIndex: i,
            slideCount: task.slides.length,
            headline: slideSpec.headline,
            bullets: slideSpec.bullets,
            metricLabel: slideSpec.metricLabel,
            metricValue: slideSpec.metricValue,
          });

          await s3.putObject({
            key: imageS3Key,
            body: svg,
            contentType: 'image/svg+xml',
          });

          slidesManifest.push({
            index: i,
            imageS3Key,
            width: 1280,
            height: 720,
          });
        }

        manifest.artifacts.push({
          uuid: artifactUuid,
          category: 'slides',
          domain: task.domain,
          taskExternalKey: task.externalKey,
          promptVersion: 1,
          modelName: model.name,
          trial,
          timestamp: new Date(baseTimestamp + seq * 3_600_000).toISOString(),
          sourceS3Key,
          sourceMimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
          previewManifest: {
            kind: 'slides',
            slideCount: slidesManifest.length,
            aspectRatio: '16:9',
            slides: slidesManifest,
          },
          status: 'ready',
          metadata: { seeded: true, generatorStyle: model.name },
        });
      }
    }
  }

  const result = await ingestManifest(db, s3, manifest, { verifyS3Objects: true });

  // Seed a sample active match with overlapped & swapped tickets if none exists yet
  const existingMatches = await db
    .select({ id: matches.id })
    .from(matches)
    .where(eq(matches.name, 'Slides Editorial Benchmark — Round 1'))
    .limit(1);

  if (existingMatches.length === 0) {
    await seedSampleMatchAndTickets(db, rubricId);
  }

  return {
    usersSeeded: SEED_USERS.length,
    rubricId,
    artifactsSeeded: result.artifactsUpserted,
  };
}

const MODEL_STRENGTH: Record<string, number> = {
  'Atelier-Pro-4': 1.45,
  'Prism-Slide-v2': 1.15,
  'Canvas-Nova': 0.85,
  'DeckCraft-Lite': 0.45,
};

async function seedSampleMatchAndTickets(db: DbClient, rubricId: string): Promise<void> {
  const allUsers = await db.select().from(users);
  const userByEmail = new Map(allUsers.map((u) => [u.email, u.id]));
  const adminId = userByEmail.get('admin@dring.local') ?? null;
  const ann1 = userByEmail.get('annotator1@dring.local')!;
  const ann2 = userByEmail.get('annotator2@dring.local')!;
  const rev1 = userByEmail.get('reviewer1@dring.local')!;

  const allArtifacts = await db.select().from(artifacts);
  const allModels = await db.select().from(models);
  const modelNameById = new Map(allModels.map((m) => [m.id, m.name]));
  const artifactModelName = new Map(
    allArtifacts.map((a) => [a.id, modelNameById.get(a.modelId) ?? 'unknown']),
  );

  const canonicalPairs = buildCanonicalMatchPairs(
    allArtifacts.map((a) => ({
      id: a.id,
      taskId: a.taskId,
      promptId: a.promptId,
      modelId: a.modelId,
      trial: a.trial,
      domain: a.domain,
    })),
    {
      matchType: 'multi_model_pool',
      includeSameModelTrials: true,
      maxPairs: 24,
    },
  );

  const splitConfig = {
    ticketSize: 8,
    overlapCount: 2,
    positionSwapRatio: 0.5,
    intraRepeatRatio: 0.15,
    seed: 20261223,
  };

  const rng = createRng(777);

  await db.transaction(async (tx) => {
    const [match] = await tx
      .insert(matches)
      .values({
        name: 'Slides Editorial Benchmark — Round 1',
        description:
          'Seeded cross-domain slide evaluation comparing 4 models (plus Prism-Slide-v2 trial variance) with 2x annotator overlap and balanced AB/BA position swapping.',
        category: 'slides',
        rubricTemplateId: rubricId,
        matchType: 'multi_model_pool',
        splitConfig,
        status: 'active',
        createdBy: adminId,
      })
      .returning();

    if (!match) return;

    const insertedPairs = await tx
      .insert(matchPairs)
      .values(
        canonicalPairs.map((p) => ({
          matchId: match.id,
          taskId: p.taskId,
          promptId: p.promptId,
          artifactAId: p.artifactAId,
          artifactBId: p.artifactBId,
        })),
      )
      .returning();

    const pairById = new Map(insertedPairs.map((p) => [p.id, p]));
    const splitPlan = splitMatchPairsIntoTickets(
      insertedPairs.map((p) => p.id),
      splitConfig,
    );

    const now = new Date();
    const notesPool = [
      'Cleaner typographic hierarchy and stronger figure-ground contrast on slide 2.',
      'Layout spacing is noticeably calmer; metric callouts read effortlessly.',
      'Better prompt adherence across all four slides with cohesive visual rhythm.',
      'Comparable content fidelity, slight edge on whitespace discipline and cover framing.',
    ];

    const usedPairsByAnnotator = new Map<string, Set<string>>([
      [ann1, new Set()],
      [ann2, new Set()],
    ]);

    const pickNonOverlappingAnnotator = (
      pairIds: string[],
      preferredOrder: string[],
    ): string | null => {
      for (const candidate of preferredOrder) {
        const used = usedPairsByAnnotator.get(candidate)!;
        if (!pairIds.some((id) => used.has(id))) {
          for (const id of pairIds) used.add(id);
          return candidate;
        }
      }
      return null;
    };

    for (let idx = 0; idx < splitPlan.tickets.length; idx++) {
      const planned = splitPlan.tickets[idx]!;
      const basePairIds = planned.items
        .filter((i) => !i.isConsistencyCheck)
        .map((i) => i.matchPairId);

      // Layer 0 tickets go to ann1, Layer 1 tickets go to ann2 -> guaranteed zero self-overlap & high cross-annotator overlap!
      const layerOwner = planned.layerIndex === 0 ? ann1 : ann2;
      let annotatorId: string | null = null;
      let reviewerId: string | null = null;
      let status: 'open' | 'assigned' | 'submitted' | 'approved' = 'open';

      // Tickets 0,1 (Layer 0) & Tickets 3,4 (Layer 1) -> approved (strong cross-annotator overlap!)
      // Ticket 2 (Layer 0) -> assigned to ann1 (ready to annotate live!)
      // Ticket 5 (Layer 1) -> submitted by ann2 (ready for reviewer1!)
      const ticketInLayer = idx % splitPlan.summary.ticketsPerLayer;
      if (ticketInLayer < 2) {
        annotatorId = pickNonOverlappingAnnotator(basePairIds, [layerOwner]);
        if (annotatorId) {
          reviewerId = rev1;
          status = 'approved';
        }
      } else if (planned.layerIndex === 0) {
        annotatorId = pickNonOverlappingAnnotator(basePairIds, [layerOwner]);
        if (annotatorId) {
          status = 'assigned';
        }
      } else {
        annotatorId = pickNonOverlappingAnnotator(basePairIds, [layerOwner]);
        if (annotatorId) {
          status = 'submitted';
        }
      }

      const [ticket] = await tx
        .insert(tickets)
        .values({
          matchId: match.id,
          sequenceNumber: planned.sequenceNumber,
          annotatorId,
          reviewerId,
          status,
          revision: 1,
          assignedAt: annotatorId ? now : null,
          submittedAt: status === 'submitted' || status === 'approved' ? now : null,
          reviewedAt: status === 'approved' ? now : null,
        })
        .returning();

      if (!ticket) continue;

      const insertedItems = await tx
        .insert(ticketItems)
        .values(
          planned.items.map((item) => ({
            ticketId: ticket.id,
            matchPairId: item.matchPairId,
            itemOrder: item.itemOrder,
            displayOrder: item.displayOrder,
            isConsistencyCheck: item.isConsistencyCheck,
          })),
        )
        .returning();

      if ((status === 'approved' || status === 'submitted') && annotatorId) {
        for (const item of insertedItems) {
          const pair = pairById.get(item.matchPairId);
          if (!pair) continue;

          const modelA = artifactModelName.get(pair.artifactAId) ?? '';
          const modelB = artifactModelName.get(pair.artifactBId) ?? '';
          const sA = MODEL_STRENGTH[modelA] ?? 0.8;
          const sB = MODEL_STRENGTH[modelB] ?? 0.8;
          const probA = 1 / (1 + Math.exp(-(sA - sB) * 2.4));

          const roll = rng();
          let canonicalOverall: CanonicalOverallChoice;
          if (Math.abs(sA - sB) < 0.15 && roll > 0.35 && roll < 0.65) {
            canonicalOverall = 'tie';
          } else {
            canonicalOverall = roll < probA ? 'A' : 'B';
          }

          const rawOverall = mapCanonicalToRawChoice(canonicalOverall, item.displayOrder);
          const sign = canonicalOverall === 'A' ? -1 : canonicalOverall === 'B' ? 1 : 0;

          const canonicalDims: DimensionScores = {
            visual_aesthetics: sign === 0 ? 0 : sign * (rng() < 0.45 ? 2 : 1),
            layout_hierarchy: sign === 0 ? (rng() < 0.5 ? 0 : 1) : sign * (rng() < 0.4 ? 2 : 1),
            content_fidelity: sign === 0 ? 0 : rng() < 0.25 ? 0 : sign,
            coherence_flow: sign === 0 ? 0 : sign * (rng() < 0.35 ? 2 : 1),
          };

          const rawDims: DimensionScores = {};
          for (const [k, v] of Object.entries(canonicalDims)) {
            rawDims[k] = item.displayOrder === 'AB' ? v : v === 0 ? 0 : -v;
          }

          await tx.insert(annotations).values({
            ticketItemId: item.id,
            ticketId: ticket.id,
            matchId: match.id,
            matchPairId: item.matchPairId,
            annotatorId,
            revision: 1,
            rawOverallChoice: rawOverall,
            canonicalOverallChoice: canonicalOverall,
            rawDimensionScores: rawDims,
            canonicalDimensionScores: canonicalDims,
            note: notesPool[Math.floor(rng() * notesPool.length)]!,
            timeSpentMs: Math.round(18_000 + rng() * 34_000),
            isDraft: false,
            updatedAt: now,
            submittedAt: now,
          });
        }

        if (status === 'approved') {
          await tx.insert(ticketReviews).values({
            ticketId: ticket.id,
            revision: 1,
            reviewerId: rev1,
            decision: 'approved',
            summaryComment: 'Consistent rubric alignment and clear slide-specific notes.',
            itemFeedback: {},
          });
        }
      }
    }
  });
}

const isMain = process.argv[1]?.endsWith('seed.ts') || process.argv[1]?.endsWith('seed.js');

if (isMain) {
  const config = loadConfig();
  const dbConn = createDbConnection(config.DATABASE_URL);
  const s3 = createS3Service(config);

  seedDatabase(dbConn.db, s3)
    .then((summary) => {
      console.log('Seed completed:', JSON.stringify(summary, null, 2));
    })
    .catch((err) => {
      console.error('Seed failed:', err);
      process.exit(1);
    })
    .finally(async () => {
      await dbConn.close();
    });
}
