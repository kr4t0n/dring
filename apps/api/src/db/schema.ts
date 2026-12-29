import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import type {
  ArtifactPreviewManifest,
  DimensionScores,
  InviteRole,
  ReviewItemFeedback,
  RubricDimension,
  SplitConfig,
} from '@dring/shared';

export const userRoleEnum = pgEnum('user_role', [
  'annotator',
  'reviewer',
  'viewer',
  'manager',
  'admin',
]);
export const userApprovalStatusEnum = pgEnum('user_approval_status', [
  'approved',
  'pending',
  'rejected',
]);
export const artifactCategoryEnum = pgEnum('artifact_category', ['slides', 'sheet', 'html']);
export const artifactStatusEnum = pgEnum('artifact_status', ['ready', 'archived', 'invalid']);
export const matchTypeEnum = pgEnum('match_type', [
  'model_vs_model',
  'multi_model_pool',
  'same_model_trials',
]);
export const matchStatusEnum = pgEnum('match_status', [
  'draft',
  'scheduled',
  'active',
  'completed',
  'archived',
]);
export const ticketStatusEnum = pgEnum('ticket_status', [
  'open',
  'assigned',
  'in_progress',
  'submitted',
  'in_review',
  'approved',
  'rejected',
  'aborted',
  'dropped',
]);
export const displayOrderEnum = pgEnum('display_order', ['AB', 'BA']);
export const rawOverallChoiceEnum = pgEnum('raw_overall_choice', [
  'left',
  'right',
  'tie',
  'both_bad',
]);
export const canonicalOverallChoiceEnum = pgEnum('canonical_overall_choice', [
  'A',
  'B',
  'tie',
  'both_bad',
]);
export const reviewDecisionEnum = pgEnum('review_decision', ['approved', 'rejected', 'aborted']);

export const users = pgTable(
  'users',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    email: text('email').notNull(),
    canonicalEmail: text('canonical_email').notNull(),
    name: text('name').notNull(),
    background: text('background').notNull().default(''),
    passwordHash: text('password_hash').notNull(),
    isActive: boolean('is_active').notNull().default(true),
    approvalStatus: userApprovalStatusEnum('approval_status').notNull().default('approved'),
    inviteId: uuid('invite_id').references((): AnyPgColumn => registrationInvites.id, {
      onDelete: 'set null',
    }),
    registeredIp: text('registered_ip'),
    registeredDeviceId: text('registered_device_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('users_email_unique').on(t.email),
    uniqueIndex('users_canonical_email_unique').on(t.canonicalEmail),
  ],
);

export const registrationInvites = pgTable(
  'registration_invites',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    code: text('code').notNull(),
    label: text('label').notNull(),
    roles: jsonb('roles').$type<InviteRole[]>().notNull().default(['annotator']),
    maxUses: integer('max_uses').notNull().default(1),
    usedCount: integer('used_count').notNull().default(0),
    requireApproval: boolean('require_approval').notNull().default(true),
    allowedEmailDomains: jsonb('allowed_email_domains').$type<string[]>().notNull().default([]),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdBy: uuid('created_by').references((): AnyPgColumn => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('registration_invites_code_unique').on(t.code),
    index('registration_invites_created_at_idx').on(t.createdAt),
    check(
      'registration_invites_uses_check',
      sql`${t.usedCount} >= 0 AND ${t.maxUses} >= 1 AND ${t.usedCount} <= ${t.maxUses}`,
    ),
  ],
);

export const userRoles = pgTable(
  'user_roles',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: userRoleEnum('role').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.role] })],
);

export const userManagers = pgTable(
  'user_managers',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    managerId: uuid('manager_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.managerId] }),
    index('user_managers_manager_id_idx').on(t.managerId),
    check('user_managers_no_self', sql`${t.userId} <> ${t.managerId}`),
  ],
);

export const registrationInviteManagers = pgTable(
  'registration_invite_managers',
  {
    inviteId: uuid('invite_id')
      .notNull()
      .references(() => registrationInvites.id, { onDelete: 'cascade' }),
    managerId: uuid('manager_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.inviteId, t.managerId] }),
    index('registration_invite_managers_manager_id_idx').on(t.managerId),
  ],
);

export const models = pgTable(
  'models',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    name: text('name').notNull(),
    alias: text('alias'),
    reasoningEffort: text('reasoning_effort'),
    provider: text('provider').notNull().default('unknown'),
    version: text('version').notNull().default('latest'),
    metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('models_name_unique').on(t.name)],
);

export const tasks = pgTable(
  'tasks',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    externalKey: text('external_key').notNull(),
    category: artifactCategoryEnum('category').notNull().default('slides'),
    domain: text('domain').notNull(),
    dataset: text('dataset'),
    taskType: text('task_type'),
    title: text('title').notNull(),
    referenceS3Keys: jsonb('reference_s3_keys').$type<string[]>().notNull().default([]),
    metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('tasks_external_key_unique').on(t.externalKey),
    index('tasks_category_domain_idx').on(t.category, t.domain),
    index('tasks_dataset_idx').on(t.dataset),
  ],
);

export const prompts = pgTable(
  'prompts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    taskId: uuid('task_id')
      .notNull()
      .references(() => tasks.id, { onDelete: 'cascade' }),
    version: integer('version').notNull().default(1),
    promptText: text('prompt_text').notNull(),
    systemPrompt: text('system_prompt'),
    metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('prompts_task_version_unique').on(t.taskId, t.version)],
);

export const artifacts = pgTable(
  'artifacts',
  {
    id: uuid('id').primaryKey(),
    externalId: text('external_id'),
    category: artifactCategoryEnum('category').notNull().default('slides'),
    domain: text('domain').notNull(),
    dataset: text('dataset'),
    taskId: uuid('task_id')
      .notNull()
      .references(() => tasks.id, { onDelete: 'restrict' }),
    promptId: uuid('prompt_id')
      .notNull()
      .references(() => prompts.id, { onDelete: 'restrict' }),
    modelId: uuid('model_id')
      .notNull()
      .references(() => models.id, { onDelete: 'restrict' }),
    trial: integer('trial').notNull().default(1),
    jobId: text('job_id'),
    trialRunId: text('trial_run_id'),
    handoffMatched: boolean('handoff_matched'),
    generatedAt: timestamp('generated_at', { withTimezone: true }).notNull().defaultNow(),
    sourceS3Key: text('source_s3_key'),
    sourceMimeType: text('source_mime_type'),
    previewManifest: jsonb('preview_manifest').$type<ArtifactPreviewManifest>().notNull(),
    status: artifactStatusEnum('status').notNull().default('ready'),
    metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('artifacts_task_prompt_model_trial_unique').on(
      t.taskId,
      t.promptId,
      t.modelId,
      t.trial,
    ),
    index('artifacts_category_domain_idx').on(t.category, t.domain),
    index('artifacts_dataset_idx').on(t.dataset),
    index('artifacts_external_id_idx').on(t.externalId),
    index('artifacts_model_idx').on(t.modelId),
  ],
);

export const rubricTemplates = pgTable(
  'rubric_templates',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    category: artifactCategoryEnum('category').notNull().default('slides'),
    name: text('name').notNull(),
    version: integer('version').notNull().default(1),
    isActive: boolean('is_active').notNull().default(true),
    requireNote: boolean('require_note').notNull().default(false),
    dimensions: jsonb('dimensions').$type<RubricDimension[]>().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('rubric_templates_name_version_unique').on(t.name, t.version)],
);

export const matches = pgTable(
  'matches',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    category: artifactCategoryEnum('category').notNull().default('slides'),
    rubricTemplateId: uuid('rubric_template_id')
      .notNull()
      .references(() => rubricTemplates.id, { onDelete: 'restrict' }),
    matchType: matchTypeEnum('match_type').notNull().default('multi_model_pool'),
    splitConfig: jsonb('split_config').$type<SplitConfig>().notNull(),
    status: matchStatusEnum('status').notNull().default('active'),
    startsAt: timestamp('starts_at', { withTimezone: true }),
    endsAt: timestamp('ends_at', { withTimezone: true }),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('matches_status_idx').on(t.status),
    index('matches_status_starts_idx').on(t.status, t.startsAt),
    index('matches_status_ends_idx').on(t.status, t.endsAt),
    check(
      'matches_valid_window',
      sql`${t.startsAt} IS NULL OR ${t.endsAt} IS NULL OR ${t.endsAt} > ${t.startsAt}`,
    ),
  ],
);

export const matchPairs = pgTable(
  'match_pairs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    matchId: uuid('match_id')
      .notNull()
      .references(() => matches.id, { onDelete: 'cascade' }),
    taskId: uuid('task_id')
      .notNull()
      .references(() => tasks.id, { onDelete: 'restrict' }),
    promptId: uuid('prompt_id')
      .notNull()
      .references(() => prompts.id, { onDelete: 'restrict' }),
    artifactAId: uuid('artifact_a_id')
      .notNull()
      .references(() => artifacts.id, { onDelete: 'restrict' }),
    artifactBId: uuid('artifact_b_id')
      .notNull()
      .references(() => artifacts.id, { onDelete: 'restrict' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('match_pairs_canonical_unique').on(t.matchId, t.artifactAId, t.artifactBId),
    check('match_pairs_ordered_artifacts', sql`${t.artifactAId} < ${t.artifactBId}`),
    index('match_pairs_match_idx').on(t.matchId),
  ],
);

export const tickets = pgTable(
  'tickets',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    matchId: uuid('match_id')
      .notNull()
      .references(() => matches.id, { onDelete: 'cascade' }),
    sequenceNumber: integer('sequence_number').notNull(),
    annotatorId: uuid('annotator_id').references(() => users.id, { onDelete: 'set null' }),
    reviewerId: uuid('reviewer_id').references(() => users.id, { onDelete: 'set null' }),
    status: ticketStatusEnum('status').notNull().default('open'),
    revision: integer('revision').notNull().default(1),
    assignedAt: timestamp('assigned_at', { withTimezone: true }),
    submittedAt: timestamp('submitted_at', { withTimezone: true }),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
    droppedAt: timestamp('dropped_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('tickets_match_seq_unique').on(t.matchId, t.sequenceNumber),
    index('tickets_annotator_status_idx').on(t.annotatorId, t.status),
    index('tickets_reviewer_status_idx').on(t.reviewerId, t.status),
  ],
);

export const ticketItems = pgTable(
  'ticket_items',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    ticketId: uuid('ticket_id')
      .notNull()
      .references(() => tickets.id, { onDelete: 'cascade' }),
    matchPairId: uuid('match_pair_id')
      .notNull()
      .references(() => matchPairs.id, { onDelete: 'cascade' }),
    itemOrder: integer('item_order').notNull(),
    displayOrder: displayOrderEnum('display_order').notNull(),
    isConsistencyCheck: boolean('is_consistency_check').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('ticket_items_ticket_order_unique').on(t.ticketId, t.itemOrder),
    index('ticket_items_ticket_idx').on(t.ticketId),
    index('ticket_items_match_pair_idx').on(t.matchPairId),
  ],
);

export const annotations = pgTable(
  'annotations',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    ticketItemId: uuid('ticket_item_id')
      .notNull()
      .references(() => ticketItems.id, { onDelete: 'cascade' }),
    ticketId: uuid('ticket_id')
      .notNull()
      .references(() => tickets.id, { onDelete: 'cascade' }),
    matchId: uuid('match_id')
      .notNull()
      .references(() => matches.id, { onDelete: 'cascade' }),
    matchPairId: uuid('match_pair_id')
      .notNull()
      .references(() => matchPairs.id, { onDelete: 'cascade' }),
    annotatorId: uuid('annotator_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    revision: integer('revision').notNull().default(1),
    rawOverallChoice: rawOverallChoiceEnum('raw_overall_choice').notNull(),
    canonicalOverallChoice: canonicalOverallChoiceEnum('canonical_overall_choice').notNull(),
    rawDimensionScores: jsonb('raw_dimension_scores').$type<DimensionScores>().notNull(),
    canonicalDimensionScores: jsonb('canonical_dimension_scores')
      .$type<DimensionScores>()
      .notNull(),
    note: text('note').notNull().default(''),
    timeSpentMs: integer('time_spent_ms').notNull().default(0),
    isDraft: boolean('is_draft').notNull().default(true),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    submittedAt: timestamp('submitted_at', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('annotations_ticket_item_revision_unique').on(t.ticketItemId, t.revision),
    index('annotations_match_idx').on(t.matchId),
    index('annotations_match_pair_idx').on(t.matchPairId),
    index('annotations_ticket_revision_idx').on(t.ticketId, t.revision),
  ],
);

export const ticketReviews = pgTable(
  'ticket_reviews',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    ticketId: uuid('ticket_id')
      .notNull()
      .references(() => tickets.id, { onDelete: 'cascade' }),
    revision: integer('revision').notNull(),
    reviewerId: uuid('reviewer_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    decision: reviewDecisionEnum('decision').notNull(),
    summaryComment: text('summary_comment').notNull().default(''),
    itemFeedback: jsonb('item_feedback')
      .$type<Record<string, ReviewItemFeedback>>()
      .notNull()
      .default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('ticket_reviews_ticket_revision_unique').on(t.ticketId, t.revision),
    index('ticket_reviews_reviewer_idx').on(t.reviewerId),
  ],
);

// Phase 2 hook: LLM-as-a-judge evaluation runs sharing canonical choice/dimension schema
export const judgeRuns = pgTable('judge_runs', {
  id: uuid('id').defaultRandom().primaryKey(),
  matchId: uuid('match_id')
    .notNull()
    .references(() => matches.id, { onDelete: 'cascade' }),
  judgeModel: text('judge_model').notNull(),
  rubricTemplateId: uuid('rubric_template_id')
    .notNull()
    .references(() => rubricTemplates.id, { onDelete: 'restrict' }),
  config: jsonb('config').$type<Record<string, unknown>>().notNull().default({}),
  status: text('status').notNull().default('pending'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const judgeAnnotations = pgTable(
  'judge_annotations',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    judgeRunId: uuid('judge_run_id')
      .notNull()
      .references(() => judgeRuns.id, { onDelete: 'cascade' }),
    matchPairId: uuid('match_pair_id')
      .notNull()
      .references(() => matchPairs.id, { onDelete: 'cascade' }),
    displayOrder: displayOrderEnum('display_order').notNull(),
    rawOverallChoice: rawOverallChoiceEnum('raw_overall_choice').notNull(),
    canonicalOverallChoice: canonicalOverallChoiceEnum('canonical_overall_choice').notNull(),
    rawDimensionScores: jsonb('raw_dimension_scores').$type<DimensionScores>().notNull(),
    canonicalDimensionScores: jsonb('canonical_dimension_scores')
      .$type<DimensionScores>()
      .notNull(),
    rationale: text('rationale').notNull().default(''),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('judge_annotations_run_pair_order_unique').on(
      t.judgeRunId,
      t.matchPairId,
      t.displayOrder,
    ),
  ],
);
