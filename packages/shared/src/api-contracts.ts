import { z } from 'zod';
import {
  ArtifactCategorySchema,
  InviteRoleSchema,
  MatchTypeSchema,
  RawOverallChoiceSchema,
  ReviewDecisionSchema,
  UserApprovalStatusSchema,
  UserRoleSchema,
} from './enums.js';
import { DimensionScoresSchema } from './rubric.js';

export const LoginRequestSchema = z.object({
  email: z.string().email(),
  password: z.string().min(6).max(200),
});
export type LoginRequest = z.infer<typeof LoginRequestSchema>;

export const RegisterRequestSchema = z.object({
  inviteCode: z.string().trim().min(4).max(64),
  name: z.string().trim().min(1).max(120),
  email: z.string().trim().email().max(254),
  password: z.string().min(8).max(200),
  background: z.string().trim().min(2).max(1000),
  deviceId: z.string().trim().min(8).max(128).optional(),
  website: z.string().max(200).optional(),
});
export type RegisterRequest = z.infer<typeof RegisterRequestSchema>;

const EmailDomainSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/, 'Invalid email domain');

export const CreateInviteRequestSchema = z
  .object({
    label: z.string().trim().min(1).max(120),
    roles: z.array(InviteRoleSchema).min(1).default(['annotator']),
    maxUses: z.number().int().min(1).max(1000).default(1),
    count: z.number().int().min(1).max(50).default(1),
    requireApproval: z.boolean().optional(),
    allowedEmailDomains: z.array(EmailDomainSchema).max(20).default([]),
    expiresInHours: z.number().int().min(1).max(24 * 365).nullable().optional(),
    managerIds: z.array(z.string().uuid()).max(50).optional(),
  })
  .superRefine((data, ctx) => {
    if (data.count > 1 && data.maxUses > 1) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Batch generation (count > 1) is only supported for single-use invites (maxUses = 1).',
        path: ['count'],
      });
    }
  });
export type CreateInviteRequest = z.infer<typeof CreateInviteRequestSchema>;

export const CreateUserRequestSchema = z.object({
  email: z.string().email(),
  name: z.string().min(1).max(120),
  password: z.string().min(8).max(200),
  roles: z.array(UserRoleSchema).min(1),
  background: z.string().max(1000).default(''),
  managerIds: z.array(z.string().uuid()).max(50).optional(),
});
export type CreateUserRequest = z.infer<typeof CreateUserRequestSchema>;

export const UpdateUserRolesRequestSchema = z.object({
  roles: z.array(UserRoleSchema).min(1),
  isActive: z.boolean().optional(),
  background: z.string().max(1000).optional(),
  managerIds: z.array(z.string().uuid()).max(50).optional(),
});
export type UpdateUserRolesRequest = z.infer<typeof UpdateUserRolesRequestSchema>;

export const UpdateUserRequestSchema = z
  .object({
    name: z.string().min(1).max(120).optional(),
    background: z.string().max(1000).optional(),
    roles: z.array(UserRoleSchema).min(1).optional(),
    isActive: z.boolean().optional(),
    approvalStatus: UserApprovalStatusSchema.optional(),
    managerIds: z.array(z.string().uuid()).max(50).optional(),
  })
  .refine(
    (v) =>
      v.name !== undefined ||
      v.background !== undefined ||
      v.roles !== undefined ||
      v.isActive !== undefined ||
      v.approvalStatus !== undefined ||
      v.managerIds !== undefined,
    { message: 'At least one field must be provided' },
  );
export type UpdateUserRequest = z.infer<typeof UpdateUserRequestSchema>;

export const BulkManagerModeSchema = z.enum(['add', 'remove', 'replace']);
export type BulkManagerMode = z.infer<typeof BulkManagerModeSchema>;

export const BulkAssignManagerRequestSchema = z
  .object({
    mode: BulkManagerModeSchema.default('add'),
    managerIds: z.array(z.string().uuid()).max(50),
    inviteId: z.string().uuid().optional(),
    userIds: z.array(z.string().uuid()).min(1).max(1000).optional(),
  })
  .superRefine((v, ctx) => {
    if (v.inviteId === undefined && (v.userIds === undefined || v.userIds.length === 0)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Either inviteId or userIds must be provided',
        path: ['inviteId'],
      });
    }
    if ((v.mode === 'add' || v.mode === 'remove') && v.managerIds.length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'At least one managerId is required for add or remove mode',
        path: ['managerIds'],
      });
    }
  });
export type BulkAssignManagerRequest = z.infer<typeof BulkAssignManagerRequestSchema>;

const QueryBooleanDefaultTrueSchema = z
  .union([z.boolean(), z.enum(['true', 'false', '1', '0'])])
  .transform((v) => v === true || v === 'true' || v === '1')
  .default(true);

export const ManagerOverviewQuerySchema = z.object({
  matchId: z.string().uuid().optional(),
  managerId: z.string().uuid().optional(),
  includeUnapproved: QueryBooleanDefaultTrueSchema,
});
export type ManagerOverviewQuery = z.infer<typeof ManagerOverviewQuerySchema>;

export const ConsistencyCheckScopeSchema = z.enum(['within_ticket', 'cross_ticket']);
export type ConsistencyCheckScope = z.infer<typeof ConsistencyCheckScopeSchema>;

export const SplitConfigSchema = z.object({
  ticketSize: z.number().int().min(1).max(200).default(10),
  overlapCount: z.number().int().min(1).max(10).default(2),
  positionSwapRatio: z.number().min(0).max(1).default(0.5),
  intraRepeatRatio: z.number().min(0).max(0.5).default(0.1),
  consistencyCheckScope: ConsistencyCheckScopeSchema.optional(),
  seed: z.number().int().optional(),
});
export type SplitConfig = z.infer<typeof SplitConfigSchema>;

const NullableIsoDatetimeSchema = z.string().datetime({ offset: true }).nullable().optional();

export const CreateMatchRequestSchema = z
  .object({
    name: z.string().min(1).max(160),
    description: z.string().max(1000).default(''),
    category: ArtifactCategorySchema.default('slides'),
    matchType: MatchTypeSchema.default('multi_model_pool'),
    rubricTemplateId: z.string().uuid().optional(),
    datasets: z.array(z.string().min(1)).optional(),
    domains: z.array(z.string().min(1)).optional(),
    modelIds: z.array(z.string().uuid()).optional(),
    taskIds: z.array(z.string().uuid()).optional(),
    includeSameModelTrials: z.boolean().default(false),
    maxPairs: z.number().int().positive().max(5000).optional(),
    splitConfig: SplitConfigSchema.default({}),
    generateTicketsNow: z.boolean().default(true),
    startsAt: NullableIsoDatetimeSchema,
    endsAt: NullableIsoDatetimeSchema,
  })
  .superRefine((data, ctx) => {
    if (data.startsAt && data.endsAt) {
      if (new Date(data.endsAt).getTime() <= new Date(data.startsAt).getTime()) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'End time must be after start time.',
          path: ['endsAt'],
        });
      }
    }
  });
export type CreateMatchRequest = z.infer<typeof CreateMatchRequestSchema>;

export const UpdateMatchScheduleRequestSchema = z
  .object({
    startsAt: NullableIsoDatetimeSchema,
    endsAt: NullableIsoDatetimeSchema,
  })
  .superRefine((data, ctx) => {
    if (data.startsAt && data.endsAt) {
      if (new Date(data.endsAt).getTime() <= new Date(data.startsAt).getTime()) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'End time must be after start time.',
          path: ['endsAt'],
        });
      }
    }
  });
export type UpdateMatchScheduleRequest = z.infer<typeof UpdateMatchScheduleRequestSchema>;

export const AssignTicketRequestSchema = z.object({
  annotatorId: z.string().uuid().nullable().optional(),
  reviewerId: z.string().uuid().nullable().optional(),
});
export type AssignTicketRequest = z.infer<typeof AssignTicketRequestSchema>;

export const SaveAnnotationRequestSchema = z.object({
  rawOverallChoice: RawOverallChoiceSchema,
  rawDimensionScores: DimensionScoresSchema,
  note: z.string().max(4000).default(''),
  timeSpentMs: z.number().int().nonnegative().max(86_400_000).default(0),
  isDraft: z.boolean().default(true),
});
export type SaveAnnotationRequest = z.infer<typeof SaveAnnotationRequestSchema>;

export const ReviewItemFeedbackSchema = z.object({
  flagged: z.boolean().default(true),
  comment: z.string().max(1000).default(''),
});
export type ReviewItemFeedback = z.infer<typeof ReviewItemFeedbackSchema>;

export const SubmitReviewRequestSchema = z
  .object({
    decision: ReviewDecisionSchema,
    summaryComment: z.string().max(2000).default(''),
    itemFeedback: z.record(z.string().uuid(), ReviewItemFeedbackSchema).default({}),
  })
  .superRefine((data, ctx) => {
    if (data.decision === 'rejected' && data.summaryComment.trim().length < 3) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Rejection requires a summary comment explaining what needs revision.',
        path: ['summaryComment'],
      });
    }
  });
export type SubmitReviewRequest = z.infer<typeof SubmitReviewRequestSchema>;

export const AnalyticsFilterQuerySchema = z.object({
  domain: z.string().optional(),
  matchId: z.string().uuid().optional(),
  dimension: z.string().optional(),
  includeUnapproved: z.coerce.boolean().default(false),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
});
export type AnalyticsFilterQuery = z.infer<typeof AnalyticsFilterQuerySchema>;

export const PresignUploadItemSchema = z.object({
  key: z.string().min(1).max(512),
  contentType: z.string().min(1).max(160).default('application/octet-stream'),
});
export type PresignUploadItem = z.infer<typeof PresignUploadItemSchema>;

export const PresignUploadsRequestSchema = z.object({
  objects: z.array(PresignUploadItemSchema).min(1).max(200),
  skipIfExists: z.boolean().default(true),
});
export type PresignUploadsRequest = z.infer<typeof PresignUploadsRequestSchema>;
