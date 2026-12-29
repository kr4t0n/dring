import { z } from 'zod';

export const ARTIFACT_CATEGORIES = ['slides', 'sheet', 'html'] as const;
export const ArtifactCategorySchema = z.enum(ARTIFACT_CATEGORIES);
export type ArtifactCategory = z.infer<typeof ArtifactCategorySchema>;

export const USER_ROLES = ['annotator', 'reviewer', 'viewer', 'manager', 'admin'] as const;
export const UserRoleSchema = z.enum(USER_ROLES);
export type UserRole = z.infer<typeof UserRoleSchema>;

export const INVITE_GRANTABLE_ROLES = ['annotator', 'reviewer', 'viewer'] as const;
export const InviteRoleSchema = z.enum(INVITE_GRANTABLE_ROLES);
export type InviteRole = z.infer<typeof InviteRoleSchema>;

export const USER_APPROVAL_STATUSES = ['approved', 'pending', 'rejected'] as const;
export const UserApprovalStatusSchema = z.enum(USER_APPROVAL_STATUSES);
export type UserApprovalStatus = z.infer<typeof UserApprovalStatusSchema>;

export const ARTIFACT_STATUSES = ['ready', 'archived', 'invalid'] as const;
export const ArtifactStatusSchema = z.enum(ARTIFACT_STATUSES);
export type ArtifactStatus = z.infer<typeof ArtifactStatusSchema>;

export const MATCH_TYPES = ['model_vs_model', 'multi_model_pool', 'same_model_trials'] as const;
export const MatchTypeSchema = z.enum(MATCH_TYPES);
export type MatchType = z.infer<typeof MatchTypeSchema>;

export const MATCH_STATUSES = ['draft', 'scheduled', 'active', 'completed', 'archived'] as const;
export const MatchStatusSchema = z.enum(MATCH_STATUSES);
export type MatchStatus = z.infer<typeof MatchStatusSchema>;

export const TICKET_STATUSES = [
  'open',
  'assigned',
  'in_progress',
  'submitted',
  'in_review',
  'approved',
  'rejected',
  'aborted',
  'dropped',
] as const;
export const TicketStatusSchema = z.enum(TICKET_STATUSES);
export type TicketStatus = z.infer<typeof TicketStatusSchema>;

export const DISPLAY_ORDERS = ['AB', 'BA'] as const;
export const DisplayOrderSchema = z.enum(DISPLAY_ORDERS);
export type DisplayOrder = z.infer<typeof DisplayOrderSchema>;

export const RAW_OVERALL_CHOICES = ['left', 'right', 'tie', 'both_bad'] as const;
export const RawOverallChoiceSchema = z.enum(RAW_OVERALL_CHOICES);
export type RawOverallChoice = z.infer<typeof RawOverallChoiceSchema>;

export const CANONICAL_OVERALL_CHOICES = ['A', 'B', 'tie', 'both_bad'] as const;
export const CanonicalOverallChoiceSchema = z.enum(CANONICAL_OVERALL_CHOICES);
export type CanonicalOverallChoice = z.infer<typeof CanonicalOverallChoiceSchema>;

export const REVIEW_DECISIONS = ['approved', 'rejected', 'aborted'] as const;
export const ReviewDecisionSchema = z.enum(REVIEW_DECISIONS);
export type ReviewDecision = z.infer<typeof ReviewDecisionSchema>;
