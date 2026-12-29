import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp, type AppContext } from './app.js';
import { loadConfig } from './config.js';
import { matchPairs, matches, tickets, userRoles, users } from './db/schema.js';
import { hashPassword } from './services/password.js';
import { canonicalizeEmail } from './services/registration.js';

const SHOULD_RUN = process.env.RUN_INTEGRATION_TESTS === 'true';

function extractSessionCookie(headers: Record<string, unknown>): string {
  const setCookie = headers['set-cookie'];
  const list = Array.isArray(setCookie)
    ? setCookie.map(String)
    : typeof setCookie === 'string'
      ? [setCookie]
      : [];
  const first = list.find((c) => c.startsWith('dring_session='));
  if (!first) {
    throw new Error('Missing dring_session cookie in response');
  }
  return first.split(';')[0]!;
}

describe.skipIf(!SHOULD_RUN)('dring end-to-end API integration (Postgres + RustFS S3)', () => {
  let ctx: AppContext;
  let adminCookie = '';
  let annotator1Cookie = '';
  let annotator2Cookie = '';
  let reviewerCookie = '';
  let otherReviewerCookie = '';
  let viewerCookie = '';

  const ids = {
    admin: '',
    annotator1: '',
    annotator2: '',
    reviewer: '',
    otherReviewer: '',
    viewer: '',
  };

  const uniqueSuffix = randomUUID().slice(0, 8);
  const modelAlpha = `Alpha-Model-${uniqueSuffix}`;
  const modelBeta = `Beta-Model-${uniqueSuffix}`;
  const modelGamma = `Gamma-Model-${uniqueSuffix}`;

  async function seedUser(email: string, name: string, roles: Array<'annotator' | 'reviewer' | 'viewer' | 'manager' | 'admin'>) {
    const passwordHash = await hashPassword('integration-pass-123');
    const [u] = await ctx.dbConn.db
      .insert(users)
      .values({
        email,
        canonicalEmail: canonicalizeEmail(email),
        name,
        passwordHash,
        isActive: true,
        approvalStatus: 'approved',
      })
      .returning();
    if (!u) throw new Error('Failed to insert user');
    await ctx.dbConn.db.insert(userRoles).values(roles.map((role) => ({ userId: u.id, role })));
    return u.id;
  }

  async function loginAs(email: string): Promise<string> {
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email, password: 'integration-pass-123' },
    });
    expect(res.statusCode).toBe(200);
    return extractSessionCookie(res.headers);
  }

  const testAdminApiToken = `dring_integration_token_${uniqueSuffix}_secret`;

  beforeAll(async () => {
    ctx = await buildApp({
      config: loadConfig({ ...process.env, ADMIN_API_TOKEN: testAdminApiToken }),
      logger: false,
    });
    await ctx.s3.ensureBucket();
    await ctx.app.ready();

    ids.admin = await seedUser(`admin-${uniqueSuffix}@dring.test`, 'Admin Test', ['admin']);
    ids.annotator1 = await seedUser(`ann1-${uniqueSuffix}@dring.test`, 'Annotator One', ['annotator']);
    ids.annotator2 = await seedUser(`ann2-${uniqueSuffix}@dring.test`, 'Annotator Two', ['annotator']);
    ids.reviewer = await seedUser(`rev-${uniqueSuffix}@dring.test`, 'Reviewer One', ['reviewer']);
    ids.otherReviewer = await seedUser(`rev2-${uniqueSuffix}@dring.test`, 'Reviewer Two', ['reviewer']);
    ids.viewer = await seedUser(`view-${uniqueSuffix}@dring.test`, 'Viewer One', ['viewer']);

    adminCookie = await loginAs(`admin-${uniqueSuffix}@dring.test`);
    annotator1Cookie = await loginAs(`ann1-${uniqueSuffix}@dring.test`);
    annotator2Cookie = await loginAs(`ann2-${uniqueSuffix}@dring.test`);
    reviewerCookie = await loginAs(`rev-${uniqueSuffix}@dring.test`);
    otherReviewerCookie = await loginAs(`rev2-${uniqueSuffix}@dring.test`);
    viewerCookie = await loginAs(`view-${uniqueSuffix}@dring.test`);
  });

  afterAll(async () => {
    if (ctx) {
      await ctx.app.close();
    }
  });

  it('enforces health check, session auth, and strict RBAC boundaries', async () => {
    const health = await ctx.app.inject({ method: 'GET', url: '/health' });
    expect(health.statusCode).toBe(200);
    expect(health.json()).toEqual({ status: 'ok', service: 'dring-api' });

    const me = await ctx.app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { cookie: annotator1Cookie },
    });
    expect(me.statusCode).toBe(200);
    expect(me.json().user.roles).toEqual(['annotator']);

    const forbiddenAdmin = await ctx.app.inject({
      method: 'GET',
      url: '/api/admin/users',
      headers: { cookie: annotator1Cookie },
    });
    expect(forbiddenAdmin.statusCode).toBe(403);

    const forbiddenAnalytics = await ctx.app.inject({
      method: 'GET',
      url: '/api/admin/analytics',
      headers: { cookie: viewerCookie },
    });
    expect(forbiddenAnalytics.statusCode).toBe(403);
  });

  it('runs the full ingest → match split → blind annotate → reject/revise → approve → benchmark & analytics pipeline', async () => {
    // 1. Upload 6 real artifacts (2 tasks x 3 models) to RustFS S3 and ingest via POST /api/admin/ingest
    const taskDefs = [
      { key: `task-int-1-${uniqueSuffix}`, title: 'Integration Deck 1', domain: 'Strategy' },
      { key: `task-int-2-${uniqueSuffix}`, title: 'Integration Deck 2', domain: 'Engineering' },
    ];
    const modelNames = [modelAlpha, modelBeta, modelGamma];

    const manifest = {
      models: modelNames.map((name) => ({
        name,
        provider: 'dring-test-provider',
        version: '1.0',
      })),
      tasks: taskDefs.map((t) => ({
        externalKey: t.key,
        category: 'slides' as const,
        domain: t.domain,
        title: t.title,
      })),
      prompts: taskDefs.map((t) => ({
        taskExternalKey: t.key,
        version: 1,
        promptText: `Generate a slide deck for ${t.title}`,
      })),
      artifacts: [] as Array<Record<string, unknown>>,
    };

    for (const taskDef of taskDefs) {
      for (const modelName of modelNames) {
        const artifactUuid = randomUUID();
        const sourceKey = `integration/${artifactUuid}/source.pptx`;
        const slide0Key = `integration/${artifactUuid}/slides/slide-001.svg`;
        const slide1Key = `integration/${artifactUuid}/slides/slide-002.svg`;

        await ctx.s3.putObject({
          key: sourceKey,
          body: Buffer.from('synthetic-pptx-bytes'),
          contentType: 'application/octet-stream',
        });
        await ctx.s3.putObject({
          key: slide0Key,
          body: Buffer.from(
            `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720"><rect width="100%" height="100%" fill="#F0EFEB"/><text x="40" y="80">${taskDef.title} S1</text></svg>`,
          ),
          contentType: 'image/svg+xml',
        });
        await ctx.s3.putObject({
          key: slide1Key,
          body: Buffer.from(
            `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720"><rect width="100%" height="100%" fill="#F0EFEB"/><text x="40" y="80">${taskDef.title} S2</text></svg>`,
          ),
          contentType: 'image/svg+xml',
        });

        manifest.artifacts.push({
          uuid: artifactUuid,
          category: 'slides',
          domain: taskDef.domain,
          taskExternalKey: taskDef.key,
          promptVersion: 1,
          modelName,
          trial: 1,
          timestamp: new Date().toISOString(),
          sourceS3Key: sourceKey,
          sourceMimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
          previewManifest: {
            kind: 'slides',
            slideCount: 2,
            aspectRatio: '16:9',
            slides: [
              { index: 0, imageS3Key: slide0Key, width: 1280, height: 720 },
              { index: 1, imageS3Key: slide1Key, width: 1280, height: 720 },
            ],
          },
        });
      }
    }

    const ingestRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/admin/ingest?verifyS3=true',
      headers: { cookie: adminCookie },
      payload: manifest,
    });
    expect(ingestRes.statusCode).toBe(201);
    expect(ingestRes.json().artifactsUpserted).toBe(6);

    // 2. Fetch model IDs and create an overlapped match (2 layers -> 2 tickets covering 6 pairs each + swap checks)
    const filtersRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/artifacts/filters',
      headers: { cookie: adminCookie },
    });
    expect(filtersRes.statusCode).toBe(200);
    const createdModelIds = (filtersRes.json().models as Array<{ id: string; name: string }>)
      .filter((m) => modelNames.includes(m.name))
      .map((m) => m.id);
    expect(createdModelIds).toHaveLength(3);

    // 2a. Verify prompt-grouped Gallery endpoints return stacked prompt summaries and per-model detail
    const promptsListRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/artifacts/prompts?limit=24&offset=0',
      headers: { cookie: viewerCookie },
    });
    expect(promptsListRes.statusCode).toBe(200);
    const promptStacks = promptsListRes.json().prompts as Array<{
      prompt: { id: string; version: number; promptText: string };
      task: { externalKey: string; domain: string; title: string };
      artifactCount: number;
      modelCount: number;
      models: Array<{ id: string; name: string; trialCount: number }>;
      cover: { imageUrl: string | null; slideCount: number };
    }>;
    const targetStack = promptStacks.find((s) => s.task.externalKey === taskDefs[0]!.key);
    expect(targetStack).toBeDefined();
    expect(targetStack!.artifactCount).toBe(3);
    expect(targetStack!.modelCount).toBe(3);
    expect(targetStack!.models).toHaveLength(3);
    expect(targetStack!.cover.imageUrl).toBeTruthy();
    expect(targetStack!.cover.slideCount).toBe(2);

    const promptDetailRes = await ctx.app.inject({
      method: 'GET',
      url: `/api/artifacts/prompts/${targetStack!.prompt.id}`,
      headers: { cookie: viewerCookie },
    });
    expect(promptDetailRes.statusCode).toBe(200);
    const promptDetail = promptDetailRes.json() as {
      totalArtifacts: number;
      models: Array<{ model: { name: string }; artifacts: Array<{ trial: number }> }>;
    };
    expect(promptDetail.totalArtifacts).toBe(3);
    expect(promptDetail.models).toHaveLength(3);
    expect(promptDetail.models.map((m) => m.model.name)).toEqual([...modelNames].sort());

    const invalidPromptRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/artifacts/prompts/not-a-uuid',
      headers: { cookie: viewerCookie },
    });
    expect(invalidPromptRes.statusCode).toBe(400);

    const missingPromptRes = await ctx.app.inject({
      method: 'GET',
      url: `/api/artifacts/prompts/${randomUUID()}`,
      headers: { cookie: viewerCookie },
    });
    expect(missingPromptRes.statusCode).toBe(404);

    const createMatchRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/admin/matches',
      headers: { cookie: adminCookie },
      payload: {
        name: `Integration Arena ${uniqueSuffix}`,
        description: 'End-to-end integration test match',
        category: 'slides',
        matchType: 'multi_model_pool',
        modelIds: createdModelIds,
        splitConfig: {
          ticketSize: 6,
          overlapCount: 2,
          positionSwapRatio: 0.5,
          intraRepeatRatio: 0.25,
          seed: 42,
        },
        generateTicketsNow: true,
      },
    });
    expect(createMatchRes.statusCode).toBe(201);
    const matchId: string = createMatchRes.json().match.id;
    expect(createMatchRes.json().pairCount).toBe(6);

    const matchDetailRes = await ctx.app.inject({
      method: 'GET',
      url: `/api/admin/matches/${matchId}`,
      headers: { cookie: adminCookie },
    });
    expect(matchDetailRes.statusCode).toBe(200);
    const matchTickets = matchDetailRes.json().tickets as Array<{ id: string }>;
    expect(matchTickets).toHaveLength(2);
    const ticket1Id = matchTickets[0]!.id;
    const ticket2Id = matchTickets[1]!.id;

    // 3. Assign tickets & assert conflict-of-interest + overlap guardrails
    const selfReviewRes = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/admin/tickets/${ticket1Id}/assign`,
      headers: { cookie: adminCookie },
      payload: { annotatorId: ids.annotator1, reviewerId: ids.annotator1 },
    });
    expect(selfReviewRes.statusCode).toBe(409);

    const assign1Res = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/admin/tickets/${ticket1Id}/assign`,
      headers: { cookie: adminCookie },
      payload: { annotatorId: ids.annotator1, reviewerId: ids.reviewer },
    });
    expect(assign1Res.statusCode).toBe(200);

    // Assigning overlapping ticket2 to the same annotator1 must be blocked with 409
    const overlapConflictRes = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/admin/tickets/${ticket2Id}/assign`,
      headers: { cookie: adminCookie },
      payload: { annotatorId: ids.annotator1 },
    });
    expect(overlapConflictRes.statusCode).toBe(409);

    const assign2Res = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/admin/tickets/${ticket2Id}/assign`,
      headers: { cookie: adminCookie },
      payload: { annotatorId: ids.annotator2, reviewerId: ids.reviewer },
    });
    expect(assign2Res.statusCode).toBe(200);

    // 4. Annotator 1 opens blind workspace -> verify ZERO model metadata leakage!
    const ws1Res = await ctx.app.inject({
      method: 'GET',
      url: `/api/tickets/${ticket1Id}/workspace`,
      headers: { cookie: annotator1Cookie },
    });
    expect(ws1Res.statusCode).toBe(200);
    const rawWs1Body = ws1Res.body;
    for (const secretModel of modelNames) {
      expect(rawWs1Body).not.toContain(secretModel);
    }
    expect(rawWs1Body).not.toContain('dring-test-provider');
    expect(rawWs1Body).not.toContain('displayOrder');

    const ws1Items = ws1Res.json().items as Array<{ ticketItemId: string }>;
    expect(ws1Items.length).toBeGreaterThanOrEqual(7); // 6 base + >=1 consistency check

    // Annotate and submit Ticket 1
    for (let i = 0; i < ws1Items.length; i++) {
      const item = ws1Items[i]!;
      const choice = i % 2 === 0 ? 'left' : 'right';
      const saveRes = await ctx.app.inject({
        method: 'PUT',
        url: `/api/tickets/${ticket1Id}/items/${item.ticketItemId}/annotation`,
        headers: { cookie: annotator1Cookie },
        payload: {
          rawOverallChoice: choice,
          rawDimensionScores: {
            visual_aesthetics: choice === 'left' ? -1 : 1,
            layout_hierarchy: choice === 'left' ? -1 : 1,
            content_fidelity: 0,
            coherence_flow: choice === 'left' ? -1 : 1,
          },
          note: `Evaluation note for item ${i + 1}`,
          timeSpentMs: 18_000,
          isDraft: true,
        },
      });
      expect(saveRes.statusCode).toBe(200);
    }

    const submit1Res = await ctx.app.inject({
      method: 'POST',
      url: `/api/tickets/${ticket1Id}/submit`,
      headers: { cookie: annotator1Cookie },
    });
    expect(submit1Res.statusCode).toBe(200);

    // 5. Reviewer scoping: another reviewer cannot see, inspect, or review a ticket assigned to ids.reviewer,
    //    while admin and the assigned reviewer can.
    const otherRevQueue = await ctx.app.inject({
      method: 'GET',
      url: '/api/tickets/review',
      headers: { cookie: otherReviewerCookie },
    });
    expect(otherRevQueue.statusCode).toBe(200);
    expect(
      (otherRevQueue.json().tickets as Array<{ id: string }>).some((t) => t.id === ticket1Id),
    ).toBe(false);

    const otherRevInspect = await ctx.app.inject({
      method: 'GET',
      url: `/api/reviews/tickets/${ticket1Id}`,
      headers: { cookie: otherReviewerCookie },
    });
    expect(otherRevInspect.statusCode).toBe(403);

    const otherRevWorkspace = await ctx.app.inject({
      method: 'GET',
      url: `/api/tickets/${ticket1Id}/workspace`,
      headers: { cookie: otherReviewerCookie },
    });
    expect(otherRevWorkspace.statusCode).toBe(403);

    const otherRevSubmit = await ctx.app.inject({
      method: 'POST',
      url: `/api/reviews/tickets/${ticket1Id}`,
      headers: { cookie: otherReviewerCookie },
      payload: { decision: 'approved', summaryComment: 'Should be forbidden' },
    });
    expect(otherRevSubmit.statusCode).toBe(403);

    const adminRevQueue = await ctx.app.inject({
      method: 'GET',
      url: '/api/tickets/review',
      headers: { cookie: adminCookie },
    });
    expect(adminRevQueue.statusCode).toBe(200);
    expect(
      (adminRevQueue.json().tickets as Array<{ id: string }>).some((t) => t.id === ticket1Id),
    ).toBe(true);

    // 5b. Assigned reviewer inspects Ticket 1 blindly, REJECTS with item feedback, annotator revises & resubmits, reviewer APPROVES
    const revInspect1 = await ctx.app.inject({
      method: 'GET',
      url: `/api/reviews/tickets/${ticket1Id}`,
      headers: { cookie: reviewerCookie },
    });
    expect(revInspect1.statusCode).toBe(200);
    for (const secretModel of modelNames) {
      expect(revInspect1.body).not.toContain(secretModel);
    }

    const rejectRes = await ctx.app.inject({
      method: 'POST',
      url: `/api/reviews/tickets/${ticket1Id}`,
      headers: { cookie: reviewerCookie },
      payload: {
        decision: 'rejected',
        summaryComment: 'Please add clearer reasoning on item 1 layout contrast.',
        itemFeedback: {
          [ws1Items[0]!.ticketItemId]: {
            flagged: true,
            comment: 'Re-check visual hierarchy on slide 2.',
          },
        },
      },
    });
    expect(rejectRes.statusCode).toBe(201);
    expect(rejectRes.json().ticket.status).toBe('rejected');
    expect(rejectRes.json().ticket.revision).toBe(2);

    // Annotator revises flagged item (prior drafts carried forward automatically into revision 2!)
    const reviseRes = await ctx.app.inject({
      method: 'PUT',
      url: `/api/tickets/${ticket1Id}/items/${ws1Items[0]!.ticketItemId}/annotation`,
      headers: { cookie: annotator1Cookie },
      payload: {
        rawOverallChoice: 'left',
        rawDimensionScores: {
          visual_aesthetics: -2,
          layout_hierarchy: -1,
          content_fidelity: 0,
          coherence_flow: -1,
        },
        note: 'Revised after reviewer feedback: clearer slide 2 contrast and hierarchy on Left.',
        timeSpentMs: 24_000,
        isDraft: true,
      },
    });
    expect(reviseRes.statusCode).toBe(200);

    const resubmit1Res = await ctx.app.inject({
      method: 'POST',
      url: `/api/tickets/${ticket1Id}/submit`,
      headers: { cookie: annotator1Cookie },
    });
    expect(resubmit1Res.statusCode).toBe(200);

    const approve1Res = await ctx.app.inject({
      method: 'POST',
      url: `/api/reviews/tickets/${ticket1Id}`,
      headers: { cookie: reviewerCookie },
      payload: { decision: 'approved', summaryComment: 'Solid revision.' },
    });
    expect(approve1Res.statusCode).toBe(201);
    expect(approve1Res.json().ticket.status).toBe('approved');

    // 6. Annotator 2 completes Ticket 2 and Reviewer approves it -> gives us 2x overlap for κ & α!
    const ws2Res = await ctx.app.inject({
      method: 'GET',
      url: `/api/tickets/${ticket2Id}/workspace`,
      headers: { cookie: annotator2Cookie },
    });
    expect(ws2Res.statusCode).toBe(200);
    const ws2Items = ws2Res.json().items as Array<{ ticketItemId: string }>;

    for (let i = 0; i < ws2Items.length; i++) {
      const item = ws2Items[i]!;
      await ctx.app.inject({
        method: 'PUT',
        url: `/api/tickets/${ticket2Id}/items/${item.ticketItemId}/annotation`,
        headers: { cookie: annotator2Cookie },
        payload: {
          rawOverallChoice: i % 3 === 0 ? 'tie' : 'right',
          rawDimensionScores: {
            visual_aesthetics: 1,
            layout_hierarchy: 0,
            content_fidelity: 1,
            coherence_flow: 0,
          },
          note: `Annotator 2 item ${i + 1}`,
          timeSpentMs: 22_000,
          isDraft: true,
        },
      });
    }
    await ctx.app.inject({
      method: 'POST',
      url: `/api/tickets/${ticket2Id}/submit`,
      headers: { cookie: annotator2Cookie },
    });
    await ctx.app.inject({
      method: 'POST',
      url: `/api/reviews/tickets/${ticket2Id}`,
      headers: { cookie: reviewerCookie },
      payload: { decision: 'approved', summaryComment: 'Approved.' },
    });

    // 7. Viewer fetches Benchmark + Artifact Gallery
    const benchRes = await ctx.app.inject({
      method: 'GET',
      url: `/api/benchmark?matchId=${matchId}`,
      headers: { cookie: viewerCookie },
    });
    expect(benchRes.statusCode).toBe(200);
    const bench = benchRes.json();
    expect(bench.summary.modelsRanked).toBe(3);
    expect(bench.summary.uniquePairsEvaluated).toBe(6);
    expect(bench.leaderboard).toHaveLength(3);
    expect(bench.winRateMatrix.models).toHaveLength(3);

    const galleryRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/artifacts',
      headers: { cookie: viewerCookie },
    });
    expect(galleryRes.statusCode).toBe(200);
    expect(galleryRes.json().artifacts.length).toBeGreaterThanOrEqual(6);
    expect(galleryRes.json().artifacts[0].sourceDownloadUrl).toContain('http://localhost:9000/');

    // 8. Admin fetches Consistency & Quality Analytics
    const analyticsRes = await ctx.app.inject({
      method: 'GET',
      url: `/api/admin/analytics?matchId=${matchId}`,
      headers: { cookie: adminCookie },
    });
    expect(analyticsRes.statusCode).toBe(200);
    const analytics = analyticsRes.json();
    expect(analytics.agreement.overlappedPairCount).toBe(6);
    expect(analytics.agreement.annotatorPairs).toHaveLength(1);
    expect(analytics.swapConsistency.checkedPairCount).toBeGreaterThanOrEqual(2);
    expect(analytics.positionBias.overall.total).toBeGreaterThanOrEqual(12);
    expect(analytics.overview.approvedReviews).toBe(2);
    expect(analytics.overview.rejectedReviews).toBe(1);

    // 8b. Admin inspects an individual pair via /api/admin/analytics/pairs/:pairId (non-admin blocked 403)
    const [samplePair] = await ctx.dbConn.db
      .select({ id: matchPairs.id })
      .from(matchPairs)
      .where(eq(matchPairs.matchId, matchId))
      .limit(1);
    expect(samplePair).toBeDefined();

    const pairForbidden = await ctx.app.inject({
      method: 'GET',
      url: `/api/admin/analytics/pairs/${samplePair!.id}`,
      headers: { cookie: viewerCookie },
    });
    expect(pairForbidden.statusCode).toBe(403);

    const pairInspectRes = await ctx.app.inject({
      method: 'GET',
      url: `/api/admin/analytics/pairs/${samplePair!.id}?includeUnapproved=true`,
      headers: { cookie: adminCookie },
    });
    expect(pairInspectRes.statusCode).toBe(200);
    const pairDetail = pairInspectRes.json();
    expect(pairDetail.matchPairId).toBe(samplePair!.id);
    expect(pairDetail.artifactA.preview.kind).toBe('slides');
    expect(pairDetail.artifactB.preview.kind).toBe('slides');
    expect(pairDetail.artifactA.model.name).toBeTruthy();
    expect(pairDetail.artifactB.model.name).toBeTruthy();
    expect(pairDetail.voteSummary.raterCount).toBe(2);
    expect(pairDetail.annotations.length).toBeGreaterThanOrEqual(2);

    // 9. Verify CORS preflight permits PUT and PATCH for cross-origin browser SPA requests
    const preflightRes = await ctx.app.inject({
      method: 'OPTIONS',
      url: `/api/tickets/${ticket2Id}/items/${ws2Items[0]!.ticketItemId}/annotation`,
      headers: {
        origin: 'http://localhost:5173',
        'access-control-request-method': 'PUT',
        'access-control-request-headers': 'content-type',
      },
    });
    expect(preflightRes.statusCode).toBe(204);
    const allowMethods = String(preflightRes.headers['access-control-allow-methods'] ?? '');
    expect(allowMethods).toContain('PUT');
    expect(allowMethods).toContain('PATCH');

    // 10. Verify ADMIN_API_TOKEN allows direct admin & viewer API calls (X-API-Key & Bearer)
    //     while rejecting invalid tokens and blocking human annotation/review writes.
    const badTokenRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/admin/users',
      headers: { 'x-api-key': 'wrong-token-value-123456' },
    });
    expect(badTokenRes.statusCode).toBe(401);

    const tokenMeRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { 'x-api-key': testAdminApiToken },
    });
    expect(tokenMeRes.statusCode).toBe(200);
    expect(tokenMeRes.json().user.roles).toEqual(['admin', 'viewer']);

    const tokenCreateUserRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/admin/users',
      headers: { authorization: `Bearer ${testAdminApiToken}` },
      payload: {
        email: `svc-created-${uniqueSuffix}@dring.test`,
        name: 'Service Created User',
        password: 'service-created-pass-123',
        roles: ['annotator', 'viewer'],
      },
    });
    expect(tokenCreateUserRes.statusCode).toBe(201);

    const tokenBenchRes = await ctx.app.inject({
      method: 'GET',
      url: `/api/benchmark?matchId=${matchId}`,
      headers: { 'x-api-key': testAdminApiToken },
    });
    expect(tokenBenchRes.statusCode).toBe(200);

    const tokenAnnotateQueueRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/tickets/annotate',
      headers: { 'x-api-key': testAdminApiToken },
    });
    expect(tokenAnnotateQueueRes.statusCode).toBe(200);

    const tokenReviewQueueRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/tickets/review',
      headers: { 'x-api-key': testAdminApiToken },
    });
    expect(tokenReviewQueueRes.statusCode).toBe(200);

    const tokenClaimForbidden = await ctx.app.inject({
      method: 'POST',
      url: `/api/tickets/${ticket2Id}/claim`,
      headers: { 'x-api-key': testAdminApiToken },
    });
    expect(tokenClaimForbidden.statusCode).toBe(403);

    const tokenReviewForbidden = await ctx.app.inject({
      method: 'POST',
      url: `/api/reviews/tickets/${ticket2Id}`,
      headers: { 'x-api-key': testAdminApiToken },
      payload: { decision: 'approved', summaryComment: 'Should be blocked' },
    });
    expect(tokenReviewForbidden.statusCode).toBe(403);
  });

  it('presigns S3 PUT uploads via ADMIN_API_TOKEN, accepts direct PUT to RustFS, and skips existing objects', async () => {
    // Use S3_ENDPOINT as S3_PUBLIC_ENDPOINT so the test container can PUT directly to RustFS
    const uploadCtx = await buildApp({
      config: loadConfig({
        ...process.env,
        ADMIN_API_TOKEN: testAdminApiToken,
        S3_PUBLIC_ENDPOINT: process.env.S3_ENDPOINT,
      }),
      logger: false,
    });
    await uploadCtx.s3.ensureBucket();
    await uploadCtx.app.ready();

    try {
      const slideKey = `integration-presign/${uniqueSuffix}/page_0001.svg`;

      // Non-admin must be rejected
      const forbiddenRes = await uploadCtx.app.inject({
        method: 'POST',
        url: '/api/admin/uploads/presign',
        headers: { cookie: annotator1Cookie },
        payload: { objects: [{ key: slideKey, contentType: 'image/svg+xml' }] },
      });
      expect(forbiddenRes.statusCode).toBe(403);

      // Path traversal must be rejected with 400
      const invalidKeyRes = await uploadCtx.app.inject({
        method: 'POST',
        url: '/api/admin/uploads/presign',
        headers: { 'x-api-key': testAdminApiToken },
        payload: { objects: [{ key: '../etc/passwd', contentType: 'text/plain' }] },
      });
      expect(invalidKeyRes.statusCode).toBe(400);

      // 1. Presign upload for new object
      const presign1 = await uploadCtx.app.inject({
        method: 'POST',
        url: '/api/admin/uploads/presign',
        headers: { 'x-api-key': testAdminApiToken },
        payload: { objects: [{ key: slideKey, contentType: 'image/svg+xml' }] },
      });
      expect(presign1.statusCode).toBe(200);
      const firstUpload = presign1.json().uploads[0] as {
        key: string;
        exists: boolean;
        uploadUrl: string | null;
        method: string;
        contentType: string;
      };
      expect(firstUpload.key).toBe(slideKey);
      expect(firstUpload.exists).toBe(false);
      expect(firstUpload.method).toBe('PUT');
      expect(firstUpload.uploadUrl).toBeTruthy();

      // 2. PUT payload directly to RustFS via presigned URL
      const svgPayload = '<svg xmlns="http://www.w3.org/2000/svg" width="960" height="540"></svg>';
      const putRes = await fetch(firstUpload.uploadUrl!, {
        method: 'PUT',
        headers: { 'Content-Type': 'image/svg+xml' },
        body: svgPayload,
      });
      expect(putRes.ok).toBe(true);

      // 3. Re-presigning with skipIfExists=true reports exists=true and omits uploadUrl
      const presign2 = await uploadCtx.app.inject({
        method: 'POST',
        url: '/api/admin/uploads/presign',
        headers: { 'x-api-key': testAdminApiToken },
        payload: { objects: [{ key: slideKey, contentType: 'image/svg+xml' }] },
      });
      expect(presign2.statusCode).toBe(200);
      expect(presign2.json().uploads[0]).toMatchObject({
        key: slideKey,
        exists: true,
        uploadUrl: null,
      });

      // 4. Ingest referencing that uploaded key passes live S3 verification
      const artifactUuid = randomUUID();
      const ingestRes = await uploadCtx.app.inject({
        method: 'POST',
        url: '/api/admin/ingest?verifyS3=true',
        headers: { 'x-api-key': testAdminApiToken },
        payload: {
          models: [{ name: `Presign-Model-${uniqueSuffix}`, provider: 'test', version: '1.0' }],
          tasks: [
            {
              externalKey: `presign-task-${uniqueSuffix}`,
              category: 'slides',
              domain: 'product',
              title: 'Presigned Upload Verification',
            },
          ],
          prompts: [
            {
              taskExternalKey: `presign-task-${uniqueSuffix}`,
              version: 1,
              promptText: 'Verify presigned PUT upload + ingest flow.',
            },
          ],
          artifacts: [
            {
              uuid: artifactUuid,
              category: 'slides',
              domain: 'product',
              taskExternalKey: `presign-task-${uniqueSuffix}`,
              promptVersion: 1,
              modelName: `Presign-Model-${uniqueSuffix}`,
              trial: 1,
              sourceS3Key: null,
              sourceMimeType: null,
              previewManifest: {
                kind: 'slides',
                slideCount: 1,
                aspectRatio: '16:9',
                slides: [{ index: 0, imageS3Key: slideKey, width: 960, height: 540 }],
              },
              status: 'ready',
            },
          ],
        },
      });
      expect(ingestRes.statusCode).toBe(201);
      expect(ingestRes.json().artifactsUpserted).toBe(1);
    } finally {
      await uploadCtx.app.close();
    }
  });

  it('creates, lists, and updates user background via admin user routes', async () => {
    const email = `bg-user-${uniqueSuffix}@dring.test`;
    const createRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/admin/users',
      headers: { cookie: adminCookie },
      payload: {
        email,
        name: 'Domain Specialist',
        password: 'specialist-pass-123',
        background: '  Healthcare & clinical trial decks  ',
        roles: ['annotator'],
      },
    });
    expect(createRes.statusCode).toBe(201);
    const created = createRes.json().user as {
      id: string;
      email: string;
      name: string;
      background: string;
      roles: string[];
    };
    expect(created.background).toBe('Healthcare & clinical trial decks');

    // PATCH /api/admin/users/:id updates background without touching roles
    const patchRes = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/admin/users/${created.id}`,
      headers: { cookie: adminCookie },
      payload: { background: 'Biomedical research & executive strategy slides' },
    });
    expect(patchRes.statusCode).toBe(200);
    expect(patchRes.json().user).toMatchObject({
      id: created.id,
      background: 'Biomedical research & executive strategy slides',
      roles: ['annotator'],
    });

    // GET /api/admin/users exposes persisted background
    const listRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/admin/users',
      headers: { cookie: adminCookie },
    });
    expect(listRes.statusCode).toBe(200);
    const listed = (listRes.json().users as Array<{ id: string; background: string }>).find(
      (u) => u.id === created.id,
    );
    expect(listed?.background).toBe('Biomedical research & executive strategy slides');

    // Clearing background back to empty string succeeds
    const clearRes = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/admin/users/${created.id}`,
      headers: { cookie: adminCookie },
      payload: { background: '   ' },
    });
    expect(clearRes.statusCode).toBe(200);
    expect(clearRes.json().user.background).toBe('');
  });

  it('supports single-use and cohort invites, anti-abuse checks, duplicate signals, and admin approval', async () => {
    // 1. Create a single-use invite (auto-approves by default)
    const singleRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/admin/invites',
      headers: { 'x-api-key': testAdminApiToken },
      payload: {
        label: `Personal Invite ${uniqueSuffix}`,
        roles: ['annotator'],
        maxUses: 1,
        expiresInHours: 24,
      },
    });
    expect(singleRes.statusCode).toBe(201);
    const singleInvite = singleRes.json().invites[0] as {
      id: string;
      code: string;
      mode: string;
      requireApproval: boolean;
      status: string;
    };
    expect(singleInvite.mode).toBe('single_use');
    expect(singleInvite.requireApproval).toBe(false);
    expect(singleInvite.status).toBe('active');

    // Public domains endpoint lists distinct gallery domains for registration dropdown
    const publicDomainsRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/auth/domains',
    });
    expect(publicDomainsRes.statusCode).toBe(200);
    expect(Array.isArray(publicDomainsRes.json().domains)).toBe(true);
    expect(publicDomainsRes.json().domains).toContain('product');

    // Public invite lookup returns valid metadata
    const checkSingle = await ctx.app.inject({
      method: 'GET',
      url: `/api/auth/invites/${singleInvite.code}`,
    });
    expect(checkSingle.statusCode).toBe(200);
    expect(checkSingle.json().valid).toBe(true);
    expect(checkSingle.json().invite.mode).toBe('single_use');

    // Missing domain background is rejected (400) without consuming invite
    const missingBg = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: {
        inviteCode: singleInvite.code,
        name: 'No Background',
        email: `nobg-${uniqueSuffix}@example.com`,
        password: 'strong-password-123',
        background: '   ',
      },
    });
    expect(missingBg.statusCode).toBe(400);

    // Valid registration on single-use invite immediately authenticates
    const regSingle = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: {
        inviteCode: singleInvite.code.toLowerCase(),
        name: 'Solo Annotator',
        email: `s.o.l.o.${uniqueSuffix}@gmail.com`,
        password: 'strong-password-123',
        background: 'Enterprise strategy & consulting decks',
        deviceId: `device-solo-${uniqueSuffix}`,
      },
    });
    expect(regSingle.statusCode).toBe(201);
    expect(regSingle.json().status).toBe('approved');
    const soloCookie = extractSessionCookie(regSingle.headers);
    const soloMe = await ctx.app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { cookie: soloCookie },
    });
    expect(soloMe.statusCode).toBe(200);
    expect(soloMe.json().user.roles).toEqual(['annotator']);

    // Reusing exhausted single-use invite fails with 409
    const reuseSingle = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: {
        inviteCode: singleInvite.code,
        name: 'Second Person',
        email: `second-${uniqueSuffix}@example.com`,
        password: 'strong-password-123',
        background: 'Brand design & visual identity',
      },
    });
    expect(reuseSingle.statusCode).toBe(409);
    expect(reuseSingle.json().code).toBe('INVITE_EXHAUSTED');

    // 2. Create a cohort invite (requires admin approval by default)
    const cohortRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/admin/invites',
      headers: { cookie: adminCookie },
      payload: {
        label: `Recruiting Cohort ${uniqueSuffix}`,
        roles: ['annotator'],
        maxUses: 5,
      },
    });
    expect(cohortRes.statusCode).toBe(201);
    const cohortInvite = cohortRes.json().invites[0] as {
      id: string;
      code: string;
      mode: string;
      requireApproval: boolean;
    };
    expect(cohortInvite.mode).toBe('cohort');
    expect(cohortInvite.requireApproval).toBe(true);

    // Gmail +alias / dot-folding duplicate of earlier user is blocked (409) without using cohort slot
    const canonicalDup = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: {
        inviteCode: cohortInvite.code,
        name: 'Solo Alias Attempt',
        email: `solo${uniqueSuffix}+dup@googlemail.com`,
        password: 'strong-password-123',
        background: 'Duplicate alias test account',
      },
    });
    expect(canonicalDup.statusCode).toBe(409);
    expect(canonicalDup.json().code).toBe('EMAIL_EXISTS');

    // Disposable email is blocked (400)
    const disposable = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: {
        inviteCode: cohortInvite.code,
        name: 'Temp Mailer',
        email: `temp-${uniqueSuffix}@mailinator.com`,
        password: 'strong-password-123',
        background: 'Throwaway signup attempt',
      },
    });
    expect(disposable.statusCode).toBe(400);
    expect(disposable.json().code).toBe('DISPOSABLE_EMAIL');

    // Cohort signup lands in pending approval (no session cookie; login blocked with 403)
    const sharedDevice = `device-cohort-${uniqueSuffix}`;
    const cohortSignup1 = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: {
        inviteCode: cohortInvite.code,
        name: 'Cohort Applicant One',
        email: `cohort1-${uniqueSuffix}@example.org`,
        password: 'strong-password-123',
        background: 'B2B product marketing & pitch decks',
        deviceId: sharedDevice,
      },
    });
    expect(cohortSignup1.statusCode).toBe(201);
    expect(cohortSignup1.json().status).toBe('pending');
    expect(cohortSignup1.headers['set-cookie']).toBeUndefined();
    const applicant1Id = cohortSignup1.json().user.id as string;

    const pendingLogin = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: {
        email: `cohort1-${uniqueSuffix}@example.org`,
        password: 'strong-password-123',
      },
    });
    expect(pendingLogin.statusCode).toBe(403);
    expect(pendingLogin.json().code).toBe('ACCOUNT_PENDING');

    // Second applicant from same browser device triggers duplicate signal for admin review
    const cohortSignup2 = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: {
        inviteCode: cohortInvite.code,
        name: 'Cohort Applicant Two',
        email: `cohort2-${uniqueSuffix}@example.net`,
        password: 'strong-password-123',
        background: 'Academic STEM lecture slides',
        deviceId: sharedDevice,
      },
    });
    expect(cohortSignup2.statusCode).toBe(201);
    const applicant2Id = cohortSignup2.json().user.id as string;

    const adminUsersRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/admin/users',
      headers: { cookie: adminCookie },
    });
    expect(adminUsersRes.statusCode).toBe(200);
    const adminUsers = adminUsersRes.json().users as Array<{
      id: string;
      approvalStatus: string;
      inviteLabel: string | null;
      duplicateSignals: Array<{ kind: string; matchedUserId: string }>;
    }>;
    const listedApplicant2 = adminUsers.find((u) => u.id === applicant2Id);
    expect(listedApplicant2?.approvalStatus).toBe('pending');
    expect(listedApplicant2?.inviteLabel).toBe(`Recruiting Cohort ${uniqueSuffix}`);
    expect(
      listedApplicant2?.duplicateSignals.some(
        (s) => s.kind === 'same_device' && s.matchedUserId === applicant1Id,
      ),
    ).toBe(true);

    // Approve applicant 1 -> can now sign in; reject applicant 2 -> remains blocked
    const approveRes = await ctx.app.inject({
      method: 'POST',
      url: `/api/admin/users/${applicant1Id}/approve`,
      headers: { cookie: adminCookie },
    });
    expect(approveRes.statusCode).toBe(200);
    expect(approveRes.json().user.approvalStatus).toBe('approved');

    const approvedLogin = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: {
        email: `cohort1-${uniqueSuffix}@example.org`,
        password: 'strong-password-123',
      },
    });
    expect(approvedLogin.statusCode).toBe(200);

    const rejectRes = await ctx.app.inject({
      method: 'POST',
      url: `/api/admin/users/${applicant2Id}/reject`,
      headers: { cookie: adminCookie },
    });
    expect(rejectRes.statusCode).toBe(200);
    expect(rejectRes.json().user.approvalStatus).toBe('rejected');

    const rejectedLogin = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: {
        email: `cohort2-${uniqueSuffix}@example.net`,
        password: 'strong-password-123',
      },
    });
    expect(rejectedLogin.statusCode).toBe(403);
    expect(rejectedLogin.json().code).toBe('ACCOUNT_REJECTED');

    // Revoking cohort invite immediately blocks new registrations (410)
    const revokeRes = await ctx.app.inject({
      method: 'POST',
      url: `/api/admin/invites/${cohortInvite.id}/revoke`,
      headers: { cookie: adminCookie },
    });
    expect(revokeRes.statusCode).toBe(200);
    expect(revokeRes.json().invite.status).toBe('revoked');

    const postRevoke = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: {
        inviteCode: cohortInvite.code,
        name: 'Late Applicant',
        email: `late-${uniqueSuffix}@example.org`,
        password: 'strong-password-123',
        background: 'Finance & investor updates',
      },
    });
    expect(postRevoke.statusCode).toBe(410);
    expect(postRevoke.json().code).toBe('INVITE_REVOKED');
  });

  it('allows a reviewer to abort a submitted ticket and excludes it from all statistics', async () => {
    const filtersRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/artifacts/filters',
      headers: { cookie: adminCookie },
    });
    expect(filtersRes.statusCode).toBe(200);
    const modelIds = (filtersRes.json().models as Array<{ id: string; name: string }>)
      .filter((m) => [modelAlpha, modelBeta, modelGamma].includes(m.name))
      .map((m) => m.id);
    expect(modelIds).toHaveLength(3);

    const createMatchRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/admin/matches',
      headers: { cookie: adminCookie },
      payload: {
        name: `Abort Stats Arena ${uniqueSuffix}`,
        description: 'Verify aborted tickets contribute nothing to benchmark or analytics',
        category: 'slides',
        matchType: 'multi_model_pool',
        modelIds,
        splitConfig: {
          ticketSize: 6,
          overlapCount: 1,
          positionSwapRatio: 0.5,
          intraRepeatRatio: 0,
          seed: 77,
        },
        generateTicketsNow: true,
      },
    });
    expect(createMatchRes.statusCode).toBe(201);
    const abortMatchId = createMatchRes.json().match.id as string;

    const detailRes = await ctx.app.inject({
      method: 'GET',
      url: `/api/admin/matches/${abortMatchId}`,
      headers: { cookie: adminCookie },
    });
    expect(detailRes.statusCode).toBe(200);
    const ticketId = (detailRes.json().tickets as Array<{ id: string }>)[0]!.id;

    // Assign to annotator1 + reviewer
    const assignRes = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/admin/tickets/${ticketId}/assign`,
      headers: { cookie: adminCookie },
      payload: { annotatorId: ids.annotator1, reviewerId: ids.reviewer },
    });
    expect(assignRes.statusCode).toBe(200);

    // Annotator completes and submits Revision 1
    const wsRes = await ctx.app.inject({
      method: 'GET',
      url: `/api/tickets/${ticketId}/workspace`,
      headers: { cookie: annotator1Cookie },
    });
    expect(wsRes.statusCode).toBe(200);
    const items = wsRes.json().items as Array<{ ticketItemId: string }>;

    for (const item of items) {
      const saveRes = await ctx.app.inject({
        method: 'PUT',
        url: `/api/tickets/${ticketId}/items/${item.ticketItemId}/annotation`,
        headers: { cookie: annotator1Cookie },
        payload: {
          rawOverallChoice: 'left',
          rawDimensionScores: {
            visual_aesthetics: -1,
            layout_hierarchy: -1,
            content_fidelity: 0,
            coherence_flow: -1,
          },
          note: 'Initial submission before abort test.',
          timeSpentMs: 15_000,
          isDraft: true,
        },
      });
      expect(saveRes.statusCode).toBe(200);
    }

    const submit1Res = await ctx.app.inject({
      method: 'POST',
      url: `/api/tickets/${ticketId}/submit`,
      headers: { cookie: annotator1Cookie },
    });
    expect(submit1Res.statusCode).toBe(200);

    // Reviewer rejects Rev 1, annotator resubmits Rev 2, then reviewer ABORTS Rev 2
    const rejectRev1Res = await ctx.app.inject({
      method: 'POST',
      url: `/api/reviews/tickets/${ticketId}`,
      headers: { cookie: reviewerCookie },
      payload: {
        decision: 'rejected',
        summaryComment: 'Low effort first pass.',
      },
    });
    expect(rejectRev1Res.statusCode).toBe(201);
    expect(rejectRev1Res.json().ticket.revision).toBe(2);

    const submit2Res = await ctx.app.inject({
      method: 'POST',
      url: `/api/tickets/${ticketId}/submit`,
      headers: { cookie: annotator1Cookie },
    });
    expect(submit2Res.statusCode).toBe(200);

    const abortRes = await ctx.app.inject({
      method: 'POST',
      url: `/api/reviews/tickets/${ticketId}`,
      headers: { cookie: reviewerCookie },
      payload: {
        decision: 'aborted',
        summaryComment: 'Discarding ticket entirely.',
      },
    });
    expect(abortRes.statusCode).toBe(201);
    expect(abortRes.json().ticket.status).toBe('aborted');
    expect(abortRes.json().ticket.revision).toBe(2);

    // Aborted ticket is permanently closed: no edits, resubmits, re-reviews, or reassignments
    const editBlocked = await ctx.app.inject({
      method: 'PUT',
      url: `/api/tickets/${ticketId}/items/${items[0]!.ticketItemId}/annotation`,
      headers: { cookie: annotator1Cookie },
      payload: {
        rawOverallChoice: 'right',
        rawDimensionScores: {
          visual_aesthetics: 1,
          layout_hierarchy: 1,
          content_fidelity: 1,
          coherence_flow: 1,
        },
        note: 'Should fail',
        timeSpentMs: 1000,
        isDraft: true,
      },
    });
    expect(editBlocked.statusCode).toBe(409);

    const submitBlocked = await ctx.app.inject({
      method: 'POST',
      url: `/api/tickets/${ticketId}/submit`,
      headers: { cookie: annotator1Cookie },
    });
    expect(submitBlocked.statusCode).toBe(409);

    const reviewBlocked = await ctx.app.inject({
      method: 'POST',
      url: `/api/reviews/tickets/${ticketId}`,
      headers: { cookie: reviewerCookie },
      payload: { decision: 'approved', summaryComment: 'Should fail' },
    });
    expect(reviewBlocked.statusCode).toBe(409);

    const reassignBlocked = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/admin/tickets/${ticketId}/assign`,
      headers: { cookie: adminCookie },
      payload: { annotatorId: ids.annotator2 },
    });
    expect(reassignBlocked.statusCode).toBe(409);

    // Still visible in reviewer history with status 'aborted'
    const revQueueRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/tickets/review',
      headers: { cookie: reviewerCookie },
    });
    expect(revQueueRes.statusCode).toBe(200);
    const queued = (revQueueRes.json().tickets as Array<{ id: string; status: string }>).find(
      (t) => t.id === ticketId,
    );
    expect(queued?.status).toBe('aborted');

    // Contributes ZERO to Benchmark (both approved-only and includeUnapproved=true)
    for (const includeUnapproved of [false, true]) {
      const benchRes = await ctx.app.inject({
        method: 'GET',
        url: `/api/benchmark?matchId=${abortMatchId}&includeUnapproved=${includeUnapproved}`,
        headers: { cookie: adminCookie },
      });
      expect(benchRes.statusCode).toBe(200);
      expect(benchRes.json().summary.totalApprovedComparisons).toBe(0);
      expect(benchRes.json().leaderboard).toHaveLength(0);
    }

    // Contributes ZERO to Admin Analytics (even with includeUnapproved=true and prior Rev 1 rejection)
    const analyticsRes = await ctx.app.inject({
      method: 'GET',
      url: `/api/admin/analytics?matchId=${abortMatchId}&includeUnapproved=true`,
      headers: { cookie: adminCookie },
    });
    expect(analyticsRes.statusCode).toBe(200);
    const analytics = analyticsRes.json();
    expect(analytics.overview.totalAnnotations).toBe(0);
    expect(analytics.overview.approvedReviews).toBe(0);
    expect(analytics.overview.rejectedReviews).toBe(0);
    expect(analytics.overview.approvalRate).toBeNull();
    expect(analytics.overview.ticketStatusCounts.aborted).toBe(1);
    expect(analytics.positionBias.overall.total).toBe(0);
  });

  it('scopes manager dashboard stats and quick-review permissions strictly to managed annotators (including many-to-many layered managers)', async () => {
    // 1. Seed three manager accounts (mgr1 = L1 lead, mgr2 = separate team lead, mgr3 = L2 ops director)
    const mgr1Email = `mgr1-${uniqueSuffix}@dring.test`;
    const mgr2Email = `mgr2-${uniqueSuffix}@dring.test`;
    const mgr3Email = `mgr3-${uniqueSuffix}@dring.test`;
    const mgr1Id = await seedUser(mgr1Email, 'Manager One', ['manager']);
    const mgr2Id = await seedUser(mgr2Email, 'Manager Two', ['manager']);
    const mgr3Id = await seedUser(mgr3Email, 'Manager Layer Two', ['manager']);
    const mgr1Cookie = await loginAs(mgr1Email);
    const mgr2Cookie = await loginAs(mgr2Email);
    const mgr3Cookie = await loginAs(mgr3Email);

    // 2. Invite with default managerIds automatically binds new self-registered annotator to mgr1
    const mgrInviteRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/admin/invites',
      headers: { cookie: adminCookie },
      payload: {
        label: `Managed Batch ${uniqueSuffix}`,
        roles: ['annotator'],
        maxUses: 5,
        requireApproval: false,
        managerIds: [mgr1Id],
      },
    });
    expect(mgrInviteRes.statusCode).toBe(201);
    const mgrInvite = mgrInviteRes.json().invites[0] as {
      id: string;
      code: string;
      managers: Array<{ id: string; name: string }>;
    };
    expect(mgrInvite.managers.map((m) => m.id)).toEqual([mgr1Id]);

    const managedAnnEmail = `managed-ann-${uniqueSuffix}@example.org`;
    const regManagedRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: {
        inviteCode: mgrInvite.code,
        name: 'Managed Annotator',
        email: managedAnnEmail,
        password: 'strong-password-123',
        background: 'Product design & slide decks',
      },
    });
    expect(regManagedRes.statusCode).toBe(201);
    const managedAnnId = regManagedRes.json().user.id as string;
    const managedAnnCookie = extractSessionCookie(regManagedRes.headers);

    // 2b. Invite with MULTIPLE default managers binds self-registered user to BOTH managers
    const dualInviteRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/admin/invites',
      headers: { cookie: adminCookie },
      payload: {
        label: `Dual Managed Batch ${uniqueSuffix}`,
        roles: ['annotator'],
        maxUses: 5,
        requireApproval: false,
        managerIds: [mgr1Id, mgr3Id],
      },
    });
    expect(dualInviteRes.statusCode).toBe(201);
    const dualInvite = dualInviteRes.json().invites[0] as {
      id: string;
      code: string;
      managers: Array<{ id: string; name: string }>;
    };
    expect(dualInvite.managers.map((m) => m.id).sort()).toEqual([mgr1Id, mgr3Id].sort());

    const dualAnnEmail = `dual-ann-${uniqueSuffix}@example.org`;
    const regDualRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: {
        inviteCode: dualInvite.code,
        name: 'Dual Managed Annotator',
        email: dualAnnEmail,
        password: 'strong-password-123',
        background: 'Consulting & decks',
      },
    });
    expect(regDualRes.statusCode).toBe(201);
    const dualAnnId = regDualRes.json().user.id as string;

    // 3. Bulk-assign existing annotator1 -> mgr1 and annotator2 -> mgr2
    const bulk1Res = await ctx.app.inject({
      method: 'POST',
      url: '/api/admin/users/bulk-manager',
      headers: { cookie: adminCookie },
      payload: { mode: 'add', managerIds: [mgr1Id], userIds: [ids.annotator1] },
    });
    expect(bulk1Res.statusCode).toBe(200);
    expect(bulk1Res.json().updatedCount).toBe(1);

    const bulk2Res = await ctx.app.inject({
      method: 'POST',
      url: '/api/admin/users/bulk-manager',
      headers: { cookie: adminCookie },
      payload: { mode: 'add', managerIds: [mgr2Id], userIds: [ids.annotator2] },
    });
    expect(bulk2Res.statusCode).toBe(200);
    expect(bulk2Res.json().updatedCount).toBe(1);

    // 3b. Bulk-ADD Layer-2 manager (mgr3) to mgrInvite cohort without wiping out mgr1!
    const bulkAddL2Res = await ctx.app.inject({
      method: 'POST',
      url: '/api/admin/users/bulk-manager',
      headers: { cookie: adminCookie },
      payload: { mode: 'add', managerIds: [mgr3Id], inviteId: mgrInvite.id },
    });
    expect(bulkAddL2Res.statusCode).toBe(200);
    expect(bulkAddL2Res.json().updatedCount).toBe(1);

    // 4. Create a fresh match with 1 ticket for managedAnn, explicitly assigned to otherReviewer
    const filtersRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/artifacts/filters',
      headers: { cookie: adminCookie },
    });
    const modelIds = (filtersRes.json().models as Array<{ id: string; name: string }>)
      .filter((m) => [modelAlpha, modelBeta, modelGamma].includes(m.name))
      .map((m) => m.id);

    const matchRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/admin/matches',
      headers: { cookie: adminCookie },
      payload: {
        name: `Manager Quick Review ${uniqueSuffix}`,
        category: 'slides',
        matchType: 'multi_model_pool',
        modelIds,
        splitConfig: {
          ticketSize: 6,
          overlapCount: 1,
          positionSwapRatio: 0.5,
          intraRepeatRatio: 0,
          seed: 99,
        },
        generateTicketsNow: true,
      },
    });
    expect(matchRes.statusCode).toBe(201);
    const mgrMatchId = matchRes.json().match.id as string;

    const matchDetail = await ctx.app.inject({
      method: 'GET',
      url: `/api/admin/matches/${mgrMatchId}`,
      headers: { cookie: adminCookie },
    });
    const managedTicketId = (matchDetail.json().tickets as Array<{ id: string }>)[0]!.id;

    const assignRes = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/admin/tickets/${managedTicketId}/assign`,
      headers: { cookie: adminCookie },
      payload: { annotatorId: managedAnnId, reviewerId: ids.otherReviewer },
    });
    expect(assignRes.statusCode).toBe(200);

    // Managed annotator completes & submits all 6 items
    const wsRes = await ctx.app.inject({
      method: 'GET',
      url: `/api/tickets/${managedTicketId}/workspace`,
      headers: { cookie: managedAnnCookie },
    });
    const wsItems = wsRes.json().items as Array<{ ticketItemId: string }>;
    for (const item of wsItems) {
      await ctx.app.inject({
        method: 'PUT',
        url: `/api/tickets/${managedTicketId}/items/${item.ticketItemId}/annotation`,
        headers: { cookie: managedAnnCookie },
        payload: {
          rawOverallChoice: 'left',
          rawDimensionScores: {
            visual_aesthetics: -1,
            layout_hierarchy: 0,
            content_fidelity: -1,
            coherence_flow: 0,
          },
          note: 'Managed annotator response.',
          timeSpentMs: 18_000,
          isDraft: true,
        },
      });
    }
    const submitRes = await ctx.app.inject({
      method: 'POST',
      url: `/api/tickets/${managedTicketId}/submit`,
      headers: { cookie: managedAnnCookie },
    });
    expect(submitRes.statusCode).toBe(200);

    // 5. Manager 1 overview sees annotator1 + managedAnn (never annotator2!), even if trying to spoof managerId=mgr2Id
    const mgr1OverviewRes = await ctx.app.inject({
      method: 'GET',
      url: `/api/manager/overview?managerId=${mgr2Id}`,
      headers: { cookie: mgr1Cookie },
    });
    expect(mgr1OverviewRes.statusCode).toBe(200);
    const mgr1Overview = mgr1OverviewRes.json() as {
      selectedManagerId: string;
      summary: { managedAnnotators: number; questionsConsumed: number; questionsAborted: number };
      annotators: Array<{ id: string; questionsConsumed: number; tickets: { approved: number; aborted: number; submitted: number } }>;
      tickets: Array<{ id: string; canSubmitReview: boolean }>;
      annotatorQuality: Array<{ annotatorId: string; annotationsCount: number }>;
    };
    expect(mgr1Overview.selectedManagerId).toBe(mgr1Id);
    const mgr1AnnIds = mgr1Overview.annotators.map((a) => a.id);
    expect(mgr1AnnIds).toContain(managedAnnId);
    expect(mgr1AnnIds).toContain(ids.annotator1);
    expect(mgr1AnnIds).not.toContain(ids.annotator2);
    // Quality scorecard is strictly scoped to Manager 1's managed annotators (never leaks annotator2)
    const mgr1QualityIds = mgr1Overview.annotatorQuality.map((q) => q.annotatorId);
    expect(mgr1QualityIds).toContain(managedAnnId);
    expect(mgr1QualityIds).not.toContain(ids.annotator2);
    expect(mgr1Overview.annotatorQuality.find((q) => q.annotatorId === managedAnnId)?.annotationsCount).toBe(6);
    // annotator1 has 1 approved ticket + 1 aborted ticket from earlier tests, and managedAnn has 6 submitted questions
    const managedAnnRow = mgr1Overview.annotators.find((a) => a.id === managedAnnId)!;
    expect(managedAnnRow.questionsConsumed).toBe(6);
    expect(managedAnnRow.tickets.submitted).toBe(1);
    const ann1Row = mgr1Overview.annotators.find((a) => a.id === ids.annotator1)!;
    expect(ann1Row.tickets.approved).toBeGreaterThanOrEqual(1);
    expect(ann1Row.tickets.aborted).toBeGreaterThanOrEqual(1);
    expect(mgr1Overview.tickets.find((t) => t.id === managedTicketId)?.canSubmitReview).toBe(true);

    // 5b. Layer-2 manager (mgr3) ALSO sees managedAnn + dualAnn (not annotator1/annotator2) and CAN inspect managedTicketId
    const mgr3OverviewRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/manager/overview',
      headers: { cookie: mgr3Cookie },
    });
    expect(mgr3OverviewRes.statusCode).toBe(200);
    const mgr3AnnIds = (mgr3OverviewRes.json().annotators as Array<{ id: string }>).map((a) => a.id);
    expect(mgr3AnnIds).toContain(managedAnnId);
    expect(mgr3AnnIds).toContain(dualAnnId);
    expect(mgr3AnnIds).not.toContain(ids.annotator1);
    expect(mgr3AnnIds).not.toContain(ids.annotator2);

    const mgr3Inspect = await ctx.app.inject({
      method: 'GET',
      url: `/api/reviews/tickets/${managedTicketId}`,
      headers: { cookie: mgr3Cookie },
    });
    expect(mgr3Inspect.statusCode).toBe(200);
    expect(mgr3Inspect.json().canSubmitReview).toBe(true);

    // 5c. Admin "All Managers" view deduplicates shared annotators (never double-counted!)
    const adminAllMgrsRes = await ctx.app.inject({
      method: 'GET',
      url: `/api/manager/overview?matchId=${mgrMatchId}`,
      headers: { cookie: adminCookie },
    });
    expect(adminAllMgrsRes.statusCode).toBe(200);
    const adminAll = adminAllMgrsRes.json() as {
      summary: { questionsConsumed: number };
      annotators: Array<{ id: string; managers: Array<{ id: string; name: string }> }>;
    };
    const matchingManagedRows = adminAll.annotators.filter((a) => a.id === managedAnnId);
    expect(matchingManagedRows).toHaveLength(1);
    expect(matchingManagedRows[0]!.managers.map((m) => m.id).sort()).toEqual([mgr1Id, mgr3Id].sort());
    expect(adminAll.summary.questionsConsumed).toBe(6);

    // 6. Manager 2 CANNOT inspect or review Manager 1/3's annotator ticket (403)
    const mgr2InspectBlocked = await ctx.app.inject({
      method: 'GET',
      url: `/api/reviews/tickets/${managedTicketId}`,
      headers: { cookie: mgr2Cookie },
    });
    expect(mgr2InspectBlocked.statusCode).toBe(403);

    const mgr2SubmitBlocked = await ctx.app.inject({
      method: 'POST',
      url: `/api/reviews/tickets/${managedTicketId}`,
      headers: { cookie: mgr2Cookie },
      payload: { decision: 'approved', summaryComment: 'Should be blocked' },
    });
    expect(mgr2SubmitBlocked.statusCode).toBe(403);

    // 7. Manager 1 CAN blindly inspect AND quick-review (approve) their annotator's ticket even though otherReviewer was assigned!
    const mgr1Inspect = await ctx.app.inject({
      method: 'GET',
      url: `/api/reviews/tickets/${managedTicketId}`,
      headers: { cookie: mgr1Cookie },
    });
    expect(mgr1Inspect.statusCode).toBe(200);
    expect(mgr1Inspect.json().canSubmitReview).toBe(true);
    for (const secretModel of [modelAlpha, modelBeta, modelGamma]) {
      expect(mgr1Inspect.body).not.toContain(secretModel);
    }

    const mgr1Approve = await ctx.app.inject({
      method: 'POST',
      url: `/api/reviews/tickets/${managedTicketId}`,
      headers: { cookie: mgr1Cookie },
      payload: { decision: 'approved', summaryComment: 'Quick-reviewed and approved by batch manager.' },
    });
    expect(mgr1Approve.statusCode).toBe(201);
    expect(mgr1Approve.json().ticket.status).toBe('approved');
    expect(mgr1Approve.json().ticket.reviewerId).toBe(mgr1Id);

    // 8. Bulk REMOVE detaches mgr3 from mgrInvite cohort while preserving mgr1
    const bulkRemoveL2Res = await ctx.app.inject({
      method: 'POST',
      url: '/api/admin/users/bulk-manager',
      headers: { cookie: adminCookie },
      payload: { mode: 'remove', managerIds: [mgr3Id], inviteId: mgrInvite.id },
    });
    expect(bulkRemoveL2Res.statusCode).toBe(200);
    expect(bulkRemoveL2Res.json().updatedCount).toBe(1);

    const mgr3BlockedAfterRemove = await ctx.app.inject({
      method: 'GET',
      url: `/api/reviews/tickets/${managedTicketId}`,
      headers: { cookie: mgr3Cookie },
    });
    expect(mgr3BlockedAfterRemove.statusCode).toBe(403);

    const mgr1StillAllowed = await ctx.app.inject({
      method: 'GET',
      url: `/api/reviews/tickets/${managedTicketId}`,
      headers: { cookie: mgr1Cookie },
    });
    expect(mgr1StillAllowed.statusCode).toBe(200);

    // 9. Revoking manager role from both co-managers of dualAnn must NOT deadlock individual manager removal/addition
    const revokeMgr1Res = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/admin/users/${mgr1Id}`,
      headers: { cookie: adminCookie },
      payload: { roles: ['annotator'] },
    });
    expect(revokeMgr1Res.statusCode).toBe(200);

    const revokeMgr3Res = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/admin/users/${mgr3Id}`,
      headers: { cookie: adminCookie },
      payload: { roles: ['annotator'] },
    });
    expect(revokeMgr3Res.statusCode).toBe(200);

    // Remove mgr3 from dualAnn while former manager mgr1 is still retained -> must succeed (200)
    const detachFormerMgr3 = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/admin/users/${dualAnnId}`,
      headers: { cookie: adminCookie },
      payload: { managerIds: [mgr1Id] },
    });
    expect(detachFormerMgr3.statusCode).toBe(200);
    expect(
      (detachFormerMgr3.json().user.managers as Array<{ id: string }>).map((m) => m.id),
    ).toEqual([mgr1Id]);

    // Re-adding detached former manager mgr3 must still be rejected (400)
    const readdFormerMgr3 = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/admin/users/${dualAnnId}`,
      headers: { cookie: adminCookie },
      payload: { managerIds: [mgr1Id, mgr3Id] },
    });
    expect(readdFormerMgr3.statusCode).toBe(400);

    // Adding an active valid manager (mgr2) alongside retained former manager mgr1 succeeds, then detaching mgr1 leaves [mgr2]
    const addValidMgr2 = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/admin/users/${dualAnnId}`,
      headers: { cookie: adminCookie },
      payload: { managerIds: [mgr1Id, mgr2Id] },
    });
    expect(addValidMgr2.statusCode).toBe(200);
    expect(
      (addValidMgr2.json().user.managers as Array<{ id: string }>).map((m) => m.id).sort(),
    ).toEqual([mgr1Id, mgr2Id].sort());

    const detachFormerMgr1 = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/admin/users/${dualAnnId}`,
      headers: { cookie: adminCookie },
      payload: { managerIds: [mgr2Id] },
    });
    expect(detachFormerMgr1.statusCode).toBe(200);
    expect(
      (detachFormerMgr1.json().user.managers as Array<{ id: string }>).map((m) => m.id),
    ).toEqual([mgr2Id]);
  });

  it('provisions scheduled matches hidden until startsAt and auto-drops only never-submitted tickets at endsAt', async () => {
    const startsAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    const endsAt = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();

    // 1. Create a match scheduled in the future
    const createRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/admin/matches',
      headers: { cookie: adminCookie },
      payload: {
        name: 'Scheduled Lifecycle Wave',
        description: 'Provisioned in advance',
        category: 'slides',
        matchType: 'multi_model_pool',
        splitConfig: {
          ticketSize: 6,
          overlapCount: 2,
          positionSwapRatio: 0.5,
          intraRepeatRatio: 0,
          seed: 77,
        },
        generateTicketsNow: true,
        startsAt,
        endsAt,
      },
    });
    expect(createRes.statusCode).toBe(201);
    const createdMatchId = createRes.json().match.id as string;
    expect(createRes.json().match.status).toBe('scheduled');

    // 2. Admin can pre-assign tickets while scheduled
    const detailRes = await ctx.app.inject({
      method: 'GET',
      url: `/api/admin/matches/${createdMatchId}`,
      headers: { cookie: adminCookie },
    });
    const mTickets = detailRes.json().tickets as Array<{ id: string; status: string }>;
    expect(mTickets.length).toBeGreaterThanOrEqual(2);
    const tSubmitId = mTickets[0]!.id;
    const tDropId = mTickets[1]!.id;

    const assign1 = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/admin/tickets/${tSubmitId}/assign`,
      headers: { cookie: adminCookie },
      payload: { annotatorId: ids.annotator1 },
    });
    expect(assign1.statusCode).toBe(200);
    const assign2 = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/admin/tickets/${tDropId}/assign`,
      headers: { cookie: adminCookie },
      payload: { annotatorId: ids.annotator2 },
    });
    expect(assign2.statusCode).toBe(200);

    // 3. Before startsAt, annotator queue & direct workspace URL are completely blocked
    const queueBefore = await ctx.app.inject({
      method: 'GET',
      url: '/api/tickets/annotate',
      headers: { cookie: annotator1Cookie },
    });
    expect(queueBefore.statusCode).toBe(200);
    expect(
      (queueBefore.json().tickets as Array<{ matchId: string }>).some(
        (t) => t.matchId === createdMatchId,
      ),
    ).toBe(false);

    const wsBefore = await ctx.app.inject({
      method: 'GET',
      url: `/api/tickets/${tSubmitId}/workspace`,
      headers: { cookie: annotator1Cookie },
    });
    expect(wsBefore.statusCode).toBe(403);

    // 4. Advance startsAt into the past -> reconciles automatically to active & visible to annotators
    await ctx.dbConn.db
      .update(matches)
      .set({ startsAt: new Date(Date.now() - 60_000) })
      .where(eq(matches.id, createdMatchId));

    const queueLive = await ctx.app.inject({
      method: 'GET',
      url: '/api/tickets/annotate',
      headers: { cookie: annotator1Cookie },
    });
    expect(queueLive.statusCode).toBe(200);
    expect(
      (queueLive.json().tickets as Array<{ id: string }>).some((t) => t.id === tSubmitId),
    ).toBe(true);

    // Annotator 1 submits tSubmitId; Annotator 2 leaves tDropId unsubmitted
    const ws1 = await ctx.app.inject({
      method: 'GET',
      url: `/api/tickets/${tSubmitId}/workspace`,
      headers: { cookie: annotator1Cookie },
    });
    expect(ws1.statusCode).toBe(200);
    for (const item of ws1.json().items as Array<{ ticketItemId: string }>) {
      const saveRes = await ctx.app.inject({
        method: 'PUT',
        url: `/api/tickets/${tSubmitId}/items/${item.ticketItemId}/annotation`,
        headers: { cookie: annotator1Cookie },
        payload: {
          rawOverallChoice: 'left',
          rawDimensionScores: {
            visual_aesthetics: -1,
            layout_composition: -1,
            clarity_readability: -1,
            prompt_adherence: -1,
          },
          note: 'On-time submission.',
          timeSpentMs: 12_000,
          isDraft: true,
        },
      });
      expect(saveRes.statusCode).toBe(200);
    }
    const subRes = await ctx.app.inject({
      method: 'POST',
      url: `/api/tickets/${tSubmitId}/submit`,
      headers: { cookie: annotator1Cookie },
    });
    expect(subRes.statusCode).toBe(200);

    // 5. Advance endsAt into the past -> match auto-completes, tDropId becomes dropped, tSubmitId stays submitted
    await ctx.dbConn.db
      .update(matches)
      .set({ endsAt: new Date(Date.now() - 10_000) })
      .where(eq(matches.id, createdMatchId));

    const detailAfter = await ctx.app.inject({
      method: 'GET',
      url: `/api/admin/matches/${createdMatchId}`,
      headers: { cookie: adminCookie },
    });
    expect(detailAfter.statusCode).toBe(200);
    expect(detailAfter.json().match.status).toBe('completed');
    const afterTickets = detailAfter.json().tickets as Array<{ id: string; status: string }>;
    expect(afterTickets.find((t) => t.id === tSubmitId)?.status).toBe('submitted');
    expect(afterTickets.find((t) => t.id === tDropId)?.status).toBe('dropped');

    // Reassigning a dropped ticket is blocked (409)
    const reassignDropped = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/admin/tickets/${tDropId}/assign`,
      headers: { cookie: adminCookie },
      payload: { annotatorId: ids.annotator1 },
    });
    expect(reassignDropped.statusCode).toBe(409);

    // Submitting a dropped ticket is blocked (409)
    const lateSubmit = await ctx.app.inject({
      method: 'POST',
      url: `/api/tickets/${tDropId}/submit`,
      headers: { cookie: annotator2Cookie },
    });
    expect(lateSubmit.statusCode).toBe(409);

    // Verify tickets.droppedAt was recorded
    const [droppedRow] = await ctx.dbConn.db
      .select({ droppedAt: tickets.droppedAt })
      .from(tickets)
      .where(eq(tickets.id, tDropId))
      .limit(1);
    expect(droppedRow?.droppedAt).toBeTruthy();
  });
});
