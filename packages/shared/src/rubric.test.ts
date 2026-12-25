import { describe, expect, it } from 'vitest';
import {
  BulkAssignManagerRequestSchema,
  CreateInviteRequestSchema,
  CreateUserRequestSchema,
  IngestionManifestSchema,
  RegisterRequestSchema,
  SubmitReviewRequestSchema,
  UpdateUserRequestSchema,
  UpdateUserRolesRequestSchema,
  mapCanonicalToRawChoice,
  mapRawToCanonicalChoice,
  mapRawToCanonicalDimensions,
} from './index.js';

describe('rubric orientation mapping', () => {
  it('maps AB display order without inversion', () => {
    expect(mapRawToCanonicalChoice('left', 'AB')).toBe('A');
    expect(mapRawToCanonicalChoice('right', 'AB')).toBe('B');
    expect(mapRawToCanonicalChoice('tie', 'AB')).toBe('tie');
    expect(mapRawToCanonicalChoice('both_bad', 'AB')).toBe('both_bad');

    expect(
      mapRawToCanonicalDimensions({ visual_aesthetics: -2, layout_hierarchy: 1, content_fidelity: 0 }, 'AB'),
    ).toEqual({ visual_aesthetics: -2, layout_hierarchy: 1, content_fidelity: 0 });
  });

  it('inverts left/right choices and dimension signs for BA display order', () => {
    expect(mapRawToCanonicalChoice('left', 'BA')).toBe('B');
    expect(mapRawToCanonicalChoice('right', 'BA')).toBe('A');
    expect(mapRawToCanonicalChoice('tie', 'BA')).toBe('tie');
    expect(mapRawToCanonicalChoice('both_bad', 'BA')).toBe('both_bad');

    const canonical = mapRawToCanonicalDimensions(
      { visual_aesthetics: -2, layout_hierarchy: 1, content_fidelity: 0 },
      'BA',
    );
    expect(canonical).toEqual({ visual_aesthetics: 2, layout_hierarchy: -1, content_fidelity: 0 });
    expect(Object.is(canonical.content_fidelity, -0)).toBe(false);
  });

  it('round-trips canonical <-> raw choices for both display orders', () => {
    for (const order of ['AB', 'BA'] as const) {
      for (const raw of ['left', 'right', 'tie', 'both_bad'] as const) {
        const canonical = mapRawToCanonicalChoice(raw, order);
        expect(mapCanonicalToRawChoice(canonical, order)).toBe(raw);
      }
    }
  });
});

describe('contracts validation', () => {
  it('rejects a review rejection without a summary comment', () => {
    const parsed = SubmitReviewRequestSchema.safeParse({
      decision: 'rejected',
      summaryComment: ' ',
    });
    expect(parsed.success).toBe(false);
  });

  it('accepts abort review decisions with or without a summary comment', () => {
    expect(SubmitReviewRequestSchema.safeParse({ decision: 'aborted' }).success).toBe(true);
    expect(
      SubmitReviewRequestSchema.safeParse({
        decision: 'aborted',
        summaryComment: 'Duplicate low-effort submission; discard from stats.',
      }).success,
    ).toBe(true);
  });

  it('validates a complete slides ingestion manifest', () => {
    const parsed = IngestionManifestSchema.safeParse({
      models: [{ name: 'model-alpha', provider: 'acme', version: 'v1' }],
      tasks: [{ externalKey: 'mkt-q3-launch', category: 'slides', domain: 'marketing', title: 'Q3 Launch' }],
      prompts: [{ taskExternalKey: 'mkt-q3-launch', version: 1, promptText: 'Create a 5-slide launch deck.' }],
      artifacts: [
        {
          uuid: '11111111-1111-4111-8111-111111111111',
          category: 'slides',
          domain: 'marketing',
          taskExternalKey: 'mkt-q3-launch',
          promptVersion: 1,
          modelName: 'model-alpha',
          trial: 1,
          timestamp: '2026-12-23T03:00:00.000Z',
          sourceS3Key: 'sources/11111111.pptx',
          previewManifest: {
            kind: 'slides',
            slideCount: 1,
            aspectRatio: '16:9',
            slides: [{ index: 0, imageS3Key: 'previews/11111111/slide-0.png', width: 1280, height: 720 }],
          },
        },
      ],
    });
    expect(parsed.success).toBe(true);
  });

  it('defaults user background to empty string and enforces max length', () => {
    const withoutBg = CreateUserRequestSchema.parse({
      email: 'ann@dring.local',
      name: 'Annotator',
      password: 'password123',
      roles: ['annotator'],
    });
    expect(withoutBg.background).toBe('');

    const withBg = CreateUserRequestSchema.parse({
      email: 'ann@dring.local',
      name: 'Annotator',
      password: 'password123',
      roles: ['annotator'],
      background: 'Clinical medicine & biomedical slides',
    });
    expect(withBg.background).toBe('Clinical medicine & biomedical slides');

    const tooLong = CreateUserRequestSchema.safeParse({
      email: 'ann@dring.local',
      name: 'Annotator',
      password: 'password123',
      roles: ['annotator'],
      background: 'a'.repeat(1001),
    });
    expect(tooLong.success).toBe(false);
  });

  it('validates user updates with background and rejects empty PATCH payloads', () => {
    expect(UpdateUserRequestSchema.safeParse({}).success).toBe(false);
    expect(
      UpdateUserRequestSchema.parse({ background: 'Corporate finance & treasury decks' }),
    ).toEqual({ background: 'Corporate finance & treasury decks' });
    expect(
      UpdateUserRolesRequestSchema.parse({
        roles: ['annotator', 'viewer'],
        background: 'Marketing decks',
      }),
    ).toEqual({ roles: ['annotator', 'viewer'], background: 'Marketing decks' });
  });

  it('requires non-empty domain background for self-registration and rejects admin role on invites', () => {
    expect(
      RegisterRequestSchema.safeParse({
        inviteCode: 'DRING-ABCD-EFGH',
        name: 'Alice Chen',
        email: 'alice@example.com',
        password: 'password123',
        background: '   ',
      }).success,
    ).toBe(false);

    expect(
      RegisterRequestSchema.safeParse({
        inviteCode: 'DRING-ABCD-EFGH',
        name: 'Alice Chen',
        email: 'alice@example.com',
        password: 'password123',
        background: 'x',
      }).success,
    ).toBe(false);

    expect(
      RegisterRequestSchema.safeParse({
        inviteCode: 'DRING-ABCD-EFGH',
        name: 'Alice Chen',
        email: 'alice@example.com',
        password: 'password123',
        background: 'tech',
      }).success,
    ).toBe(true);

    expect(
      RegisterRequestSchema.safeParse({
        inviteCode: 'DRING-ABCD-EFGH',
        name: 'Alice Chen',
        email: 'alice@example.com',
        password: 'password123',
        background: 'B2B SaaS marketing & executive decks',
      }).success,
    ).toBe(true);

    expect(
      CreateInviteRequestSchema.safeParse({
        label: 'Bad Admin Invite',
        roles: ['admin'],
      }).success,
    ).toBe(false);

    expect(
      CreateInviteRequestSchema.safeParse({
        label: 'Invalid Batch Cohort',
        maxUses: 10,
        count: 3,
      }).success,
    ).toBe(false);

    const cohort = CreateInviteRequestSchema.parse({
      label: 'Design School Cohort',
      maxUses: 25,
      allowedEmailDomains: ['Example.EDU'],
    });
    expect(cohort.roles).toEqual(['annotator']);
    expect(cohort.allowedEmailDomains).toEqual(['example.edu']);

    expect(
      CreateInviteRequestSchema.safeParse({
        label: 'Bad Manager Invite',
        roles: ['manager'],
      }).success,
    ).toBe(false);

    expect(
      BulkAssignManagerRequestSchema.safeParse({
        managerIds: ['11111111-1111-4111-8111-111111111111'],
      }).success,
    ).toBe(false);

    expect(
      BulkAssignManagerRequestSchema.safeParse({
        mode: 'add',
        managerIds: [],
        inviteId: '22222222-2222-4222-8222-222222222222',
      }).success,
    ).toBe(false);

    expect(
      BulkAssignManagerRequestSchema.safeParse({
        mode: 'replace',
        managerIds: [],
        inviteId: '22222222-2222-4222-8222-222222222222',
      }).success,
    ).toBe(true);

    expect(
      BulkAssignManagerRequestSchema.safeParse({
        managerIds: [
          '11111111-1111-4111-8111-111111111111',
          '33333333-3333-4333-8333-333333333333',
        ],
        inviteId: '22222222-2222-4222-8222-222222222222',
      }).success,
    ).toBe(true);

    expect(
      UpdateUserRequestSchema.safeParse({
        managerIds: [],
      }).success,
    ).toBe(true);
  });
});
