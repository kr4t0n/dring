import type {
  ArtifactCategory,
  CanonicalOverallChoice,
  DimensionScores,
  DisplayOrder,
  InviteRole,
  MatchStatus,
  MatchType,
  RawOverallChoice,
  ReviewDecision,
  ReviewItemFeedback,
  RubricDimension,
  SplitConfig,
  TicketStatus,
  UserApprovalStatus,
  UserRole,
} from '@dring/shared';

import { apiBaseUrl } from './runtime-config';

export class ApiError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

export async function apiRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  if (init?.body !== undefined && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const response = await fetch(`${apiBaseUrl()}${path}`, {
    ...init,
    headers,
    credentials: 'include',
  });

  if (!response.ok) {
    let message = `Request failed (${response.status})`;
    try {
      const payload = (await response.json()) as { error?: string };
      if (payload.error) message = payload.error;
    } catch {
      // ignore non-JSON error body
    }
    throw new ApiError(message, response.status);
  }

  return (await response.json()) as T;
}

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  background: string;
  roles: UserRole[];
}

export interface SignedPreviewSlide {
  index: number;
  imageUrl: string;
  width: number;
  height: number;
  speakerNotes?: string;
}

export type SignedPreviewManifest =
  | { kind: 'slides'; slideCount: number; aspectRatio: string; slides: SignedPreviewSlide[] }
  | { kind: 'sheet'; sheets: Array<{ name: string; previewImageUrl: string }> }
  | { kind: 'html'; screenshotUrls: string[]; sandboxUrl?: string };

export interface BlindArtifactDto {
  label: string;
  category: ArtifactCategory;
  domain: string;
  preview: SignedPreviewManifest;
}

export interface SavedAnnotationDto {
  rawOverallChoice: RawOverallChoice;
  rawDimensionScores: DimensionScores;
  note: string;
  timeSpentMs: number;
  isDraft: boolean;
  updatedAt: string;
}

export interface WorkspaceItemDto {
  ticketItemId: string;
  itemOrder: number;
  task: {
    title: string;
    domain: string;
    category: ArtifactCategory;
  };
  promptText: string;
  leftArtifact: BlindArtifactDto | null;
  rightArtifact: BlindArtifactDto | null;
  annotation: SavedAnnotationDto | null;
  reviewFeedback: ReviewItemFeedback | null;
}

export interface TicketWorkspaceResponse {
  ticket: {
    id: string;
    matchId: string;
    matchName: string;
    matchStatus: MatchStatus;
    matchStartsAt: string | null;
    matchEndsAt: string | null;
    sequenceNumber: number;
    status: TicketStatus;
    revision: number;
    annotatorId: string | null;
    reviewerId: string | null;
    submittedAt: string | null;
    reviewedAt: string | null;
    droppedAt: string | null;
  };
  rubric: {
    id: string;
    name: string;
    version: number;
    requireNote: boolean;
    dimensions: RubricDimension[];
  };
  latestReview: {
    revision: number;
    decision: ReviewDecision;
    summaryComment: string;
    itemFeedback: Record<string, ReviewItemFeedback>;
    createdAt: string;
  } | null;
  items: WorkspaceItemDto[];
}

export interface AnnotateQueueTicketDto {
  id: string;
  matchId: string;
  matchName: string;
  matchStatus: MatchStatus;
  startsAt: string | null;
  endsAt: string | null;
  category: ArtifactCategory;
  sequenceNumber: number;
  status: TicketStatus;
  revision: number;
  isMine: boolean;
  totalItems: number;
  completedItems: number;
  latestReviewSummary: {
    decision: ReviewDecision;
    summaryComment: string;
    flaggedCount: number;
  } | null;
  assignedAt: string | null;
  submittedAt: string | null;
  droppedAt: string | null;
}

export interface ReviewQueueTicketDto {
  id: string;
  matchId: string;
  matchName: string;
  sequenceNumber: number;
  status: TicketStatus;
  revision: number;
  annotator: { id: string; name: string; email: string; background: string } | null;
  totalItems: number;
  medianTimeMs: number;
  leftRightRatio: { left: number; right: number; other: number };
  submittedAt: string | null;
  reviewedAt: string | null;
}

export interface ReviewWorkspaceResponse extends TicketWorkspaceResponse {
  annotator: { id: string; name: string; email: string; background: string } | null;
  canSubmitReview?: boolean;
  reviewStats: {
    medianTimeMs: number;
    leftCount: number;
    rightCount: number;
    tieOrBothBadCount: number;
  };
  reviewsHistory: Array<{
    id: string;
    revision: number;
    decision: ReviewDecision;
    summaryComment: string;
    itemFeedback: Record<string, ReviewItemFeedback>;
    createdAt: string;
    reviewerName: string;
  }>;
}

export interface ManagerOptionDto {
  id: string;
  name: string;
  email: string;
  annotatorCount: number;
}

export interface ManagerMatchOptionDto {
  id: string;
  name: string;
  status: MatchStatus;
}

export interface ManagerTicketStatusBreakdownDto {
  total: number;
  assigned: number;
  in_progress: number;
  submitted: number;
  in_review: number;
  approved: number;
  rejected: number;
  aborted: number;
  dropped: number;
}

export interface ManagerRefDto {
  id: string;
  name: string;
}

export interface ManagerAnnotatorStatsDto {
  id: string;
  name: string;
  email: string;
  background: string;
  inviteLabel: string | null;
  managers: ManagerRefDto[];
  isActive: boolean;
  questionsAssigned: number;
  questionsConsumed: number;
  questionsApproved: number;
  questionsAborted: number;
  questionsDraft: number;
  tickets: ManagerTicketStatusBreakdownDto;
  medianTimeMs: number;
  leftRightRatio: { left: number; right: number; other: number };
  lastSubmittedAt: string | null;
}

export interface ManagerTicketDto {
  id: string;
  matchId: string;
  matchName: string;
  sequenceNumber: number;
  status: TicketStatus;
  revision: number;
  annotator: { id: string; name: string; email: string; background: string };
  reviewer: { id: string; name: string } | null;
  totalItems: number;
  answeredItems: number;
  questionsConsumed: number;
  medianTimeMs: number;
  leftRightRatio: { left: number; right: number; other: number };
  assignedAt: string | null;
  submittedAt: string | null;
  reviewedAt: string | null;
  canSubmitReview: boolean;
}

export interface ManagerOverviewResponse {
  selectedManagerId: string | null;
  managers: ManagerOptionDto[];
  matches: ManagerMatchOptionDto[];
  summary: {
    managedAnnotators: number;
    activeAnnotators: number;
    questionsAssigned: number;
    questionsConsumed: number;
    questionsApproved: number;
    questionsAborted: number;
    questionsDraft: number;
    ticketCounts: ManagerTicketStatusBreakdownDto;
    approvalRate: number | null;
    medianTimeMs: number;
  };
  annotators: ManagerAnnotatorStatsDto[];
  tickets: ManagerTicketDto[];
  annotatorQuality: AnnotatorQualityRowDto[];
}

export interface GalleryArtifactDto {
  id: string;
  externalId: string | null;
  category: ArtifactCategory;
  domain: string;
  dataset: string | null;
  trial: number;
  jobId: string | null;
  trialRunId: string | null;
  handoffMatched: boolean | null;
  generatedAt: string;
  sourceMimeType: string | null;
  sourceDownloadUrl: string | null;
  preview: SignedPreviewManifest;
  metadata: Record<string, unknown>;
  model: {
    id: string;
    name: string;
    alias: string | null;
    reasoningEffort: string | null;
    provider: string;
    version: string;
  };
  task: {
    id: string;
    externalKey: string;
    title: string;
    domain: string;
    dataset: string | null;
    taskType: string | null;
  };
  prompt: { id: string; version: number; promptText: string };
}

export interface PromptStackModelSummary {
  id: string;
  name: string;
  alias: string | null;
  reasoningEffort: string | null;
  provider: string;
  version: string;
  trialCount: number;
}

export interface PromptStackDto {
  prompt: {
    id: string;
    version: number;
    promptText: string;
  };
  task: {
    id: string;
    externalKey: string;
    category: ArtifactCategory;
    domain: string;
    dataset: string | null;
    taskType: string | null;
    title: string;
  };
  artifactCount: number;
  modelCount: number;
  latestGeneratedAt: string;
  models: PromptStackModelSummary[];
  cover: {
    artifactId: string;
    modelName: string;
    trial: number;
    slideCount: number;
    imageUrl: string | null;
    width: number | null;
    height: number | null;
  };
}

export interface PromptStacksResponse {
  prompts: PromptStackDto[];
  total: number;
  limit: number;
  offset: number;
}

export interface PromptDetailResponse {
  prompt: {
    id: string;
    version: number;
    promptText: string;
  };
  task: {
    id: string;
    externalKey: string;
    category: ArtifactCategory;
    domain: string;
    dataset: string | null;
    taskType: string | null;
    title: string;
  };
  totalArtifacts: number;
  models: Array<{
    model: GalleryArtifactDto['model'];
    artifacts: GalleryArtifactDto[];
  }>;
}

export interface DuplicateSignalDto {
  kind: 'same_ip' | 'same_device';
  matchedUserId: string;
  matchedName: string;
  matchedEmail: string;
}

export interface AdminUserDto {
  id: string;
  email: string;
  name: string;
  background: string;
  isActive: boolean;
  approvalStatus: UserApprovalStatus;
  inviteId: string | null;
  inviteLabel: string | null;
  inviteCode: string | null;
  managers: ManagerRefDto[];
  registeredIp: string | null;
  duplicateSignals: DuplicateSignalDto[];
  roles: UserRole[];
  createdAt: string;
}

export type InviteMode = 'single_use' | 'cohort';
export type InviteStatus = 'active' | 'exhausted' | 'expired' | 'revoked';

export interface AdminInviteDto {
  id: string;
  code: string;
  label: string;
  mode: InviteMode;
  roles: InviteRole[];
  maxUses: number;
  usedCount: number;
  requireApproval: boolean;
  allowedEmailDomains: string[];
  managers: ManagerRefDto[];
  status: InviteStatus;
  expiresAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

export interface InviteCheckResponse {
  valid: boolean;
  reason?: 'invalid' | 'revoked' | 'expired' | 'exhausted';
  invite?: {
    code: string;
    label: string;
    mode: InviteMode;
    requireApproval: boolean;
    allowedEmailDomains: string[];
    roles: InviteRole[];
    expiresAt: string | null;
  };
}

export interface RegisterResponse {
  status: 'approved' | 'pending';
  user: AuthUser;
}

export interface AuthDomainsResponse {
  domains: string[];
}

export interface MatchListItemDto {
  id: string;
  name: string;
  description: string;
  category: ArtifactCategory;
  rubricTemplateId: string;
  matchType: MatchType;
  splitConfig: SplitConfig;
  status: MatchStatus;
  startsAt: string | null;
  endsAt: string | null;
  createdAt: string;
  pairCount: number;
  ticketCount: number;
  statusCounts: Record<string, number>;
}

export interface MatchDetailResponse {
  match: MatchListItemDto;
  pairCount: number;
  tickets: Array<{
    id: string;
    sequenceNumber: number;
    status: TicketStatus;
    revision: number;
    annotatorId: string | null;
    reviewerId: string | null;
    annotator: { id: string; name: string; email: string; background: string } | null;
    reviewer: { id: string; name: string; email: string; background: string } | null;
    itemStats: { total: number; ab: number; ba: number; checks: number };
    domains: string[];
    submittedAt: string | null;
    reviewedAt: string | null;
    droppedAt: string | null;
  }>;
}

export interface ArtifactFiltersResponse {
  domains: string[];
  datasets: string[];
  models: Array<{
    id: string;
    name: string;
    alias: string | null;
    reasoningEffort: string | null;
    provider: string;
    version: string;
  }>;
  tasks: Array<{
    id: string;
    externalKey: string;
    category: ArtifactCategory;
    domain: string;
    dataset: string | null;
    taskType: string | null;
    title: string;
  }>;
  rubricTemplates: Array<{
    id: string;
    name: string;
    version: number;
    category: ArtifactCategory;
    requireNote: boolean;
    dimensions: RubricDimension[];
  }>;
}

export interface ModelLeaderboardRowDto {
  modelId: string;
  modelName: string;
  elo: number;
  ciLow: number;
  ciHigh: number;
  wins: number;
  losses: number;
  ties: number;
  bothBad: number;
  totalComparisons: number;
  winRate: number;
}

export interface WinRateMatrixCountDto {
  wins: number;
  losses: number;
  ties: number;
  total: number;
}

export interface WinRateMatrixDto {
  models: string[];
  matrix: Array<Array<number | null>>;
  counts: WinRateMatrixCountDto[][];
}

export interface DimensionProfileDto {
  modelName: string;
  scores: Record<string, number | null>;
}

export interface BenchmarkResponse {
  summary: {
    totalApprovedComparisons: number;
    uniquePairsEvaluated: number;
    modelsRanked: number;
    domainsCovered: number;
    includeUnapproved: boolean;
  };
  leaderboard: ModelLeaderboardRowDto[];
  winRateMatrix: WinRateMatrixDto;
  dimensions: RubricDimension[];
  dimensionProfiles: DimensionProfileDto[];
  domainRankings: Array<{
    domain: string;
    rankings: Array<{ modelName: string; winRate: number; comparisons: number }>;
  }>;
  sameModelTrialVariance: Array<{
    modelName: string;
    total: number;
    decisive: number;
    ties: number;
    bothBad: number;
  }>;
}

export interface PositionBiasRowDto {
  label: string;
  id: string;
  leftCount: number;
  rightCount: number;
  tieCount: number;
  bothBadCount: number;
  total: number;
  leftBiasPct: number;
}

export type AnnotatorQualityFlagDto =
  | 'swap_fail'
  | 'low_consensus'
  | 'fast_clicker'
  | 'position_bias'
  | 'high_tie';

export interface AnnotatorQualityRowDto {
  annotatorId: string;
  annotatorName: string;
  annotationsCount: number;
  ticketsCount: number;
  consensusAgreed: number;
  consensusTotal: number;
  consensusRate: number | null;
  swapChecked: number;
  swapConsistent: number;
  swapRate: number | null;
  leftBiasPct: number;
  decisiveCount: number;
  tieBothBadCount: number;
  tieBothBadPct: number;
  medianDurationSec: number;
  fastCount: number;
  medianNoteChars: number;
  flags: AnnotatorQualityFlagDto[];
}

export interface ContestedPairRowDto {
  matchPairId: string;
  matchId: string;
  matchName: string;
  domain: string;
  promptTitle: string;
  modelAName: string;
  modelBName: string;
  raterCount: number;
  votesA: number;
  votesB: number;
  votesTie: number;
  votesBothBad: number;
  consensusPct: number;
}

export interface AdminPairArtifactDto {
  id: string;
  trial: number;
  model: {
    id: string;
    name: string;
    alias: string | null;
    provider: string;
    version: string;
  };
  preview: SignedPreviewManifest;
}

export interface AdminPairAnnotationDto {
  id: string;
  ticketId: string;
  ticketSequenceNumber: number;
  ticketStatus: TicketStatus;
  revision: number;
  annotator: {
    id: string;
    name: string;
    email: string;
  };
  displayOrder: DisplayOrder;
  isConsistencyCheck: boolean;
  rawOverallChoice: RawOverallChoice;
  canonicalOverallChoice: CanonicalOverallChoice;
  canonicalDimensionScores: DimensionScores;
  note: string;
  timeSpentMs: number;
  submittedAt: string | null;
}

export interface AdminPairInspectResponse {
  matchPairId: string;
  match: {
    id: string;
    name: string;
    status: string;
  };
  task: {
    id: string;
    externalKey: string;
    domain: string;
    title: string;
    category: ArtifactCategory;
    dataset: string | null;
  };
  prompt: {
    id: string;
    version: number;
    promptText: string;
  };
  rubric: {
    id: string;
    name: string;
    dimensions: RubricDimension[];
  };
  artifactA: AdminPairArtifactDto;
  artifactB: AdminPairArtifactDto;
  voteSummary: {
    raterCount: number;
    votesA: number;
    votesB: number;
    votesTie: number;
    votesBothBad: number;
    consensusPct: number | null;
  };
  annotations: AdminPairAnnotationDto[];
}

export interface MatchHealthRowDto {
  matchId: string;
  matchName: string;
  status: string;
  totalTickets: number;
  activeTickets: number;
  completedTickets: number;
  completionPct: number;
  inProgress: number;
  awaitingReview: number;
  approved: number;
  rejected: number;
  aborted: number;
  dropped: number;
  annotationsCount: number;
  overlappedPairs: number;
  rawAgreement: number | null;
  krippendorffAlpha: number | null;
  swapChecked: number;
  swapConsistent: number;
  swapConsistencyRate: number | null;
  leftBiasPct: number;
  medianDurationSec: number;
}

export interface AdminAnalyticsResponse {
  overview: {
    totalAnnotations: number;
    totalTickets: number;
    activeTickets: number;
    completedTickets: number;
    completionPct: number;
    ticketStatusCounts: Record<string, number>;
    approvedReviews: number;
    rejectedReviews: number;
    approvalRate: number | null;
    medianDurationSec: number;
    flaggedAnnotatorsCount: number;
    activeAnnotatorsCount: number;
  };
  agreement: {
    overlappedPairCount: number;
    totalCoRatedPairs: number;
    rawAgreement: number | null;
    fleissKappa: number | null;
    krippendorffAlphaNominal: number | null;
    meanCohensKappa: number | null;
    annotatorPairs: Array<{
      annotatorAId: string;
      annotatorAName: string;
      annotatorBId: string;
      annotatorBName: string;
      sharedPairs: number;
      rawAgreement: number;
      cohensKappa: number | null;
    }>;
    annotatorMatrix: {
      annotators: string[];
      matrix: Array<Array<number | null>>;
    };
    dimensionAgreement: Array<{
      dimension: string;
      overlappedPairs: number;
      rawAgreement: number | null;
      krippendorffAlphaOrdinal: number | null;
    }>;
  };
  swapConsistency: {
    checkedPairCount: number;
    consistentCount: number;
    consistencyRate: number | null;
    byAnnotator: Array<{
      annotatorId: string;
      annotatorName: string;
      checkedCount: number;
      consistentCount: number;
      consistencyRate: number | null;
    }>;
  };
  positionBias: {
    overall: PositionBiasRowDto;
    byAnnotator: PositionBiasRowDto[];
    byMatch: PositionBiasRowDto[];
  };
  choiceBreakdown: {
    total: number;
    decisive: number;
    decisivePct: number;
    tie: number;
    tiePct: number;
    bothBad: number;
    bothBadPct: number;
  };
  durationStats: {
    count: number;
    p25Sec: number;
    medianSec: number;
    p75Sec: number;
    p90Sec: number;
    fastCount: number;
    fastPct: number;
    bins: Array<{ label: string; minSec: number; maxSec: number | null; count: number }>;
  };
  durationBins: Array<{ label: string; count: number }>;
  matchSummaries: MatchHealthRowDto[];
  annotatorQuality: AnnotatorQualityRowDto[];
  contestedPairs: ContestedPairRowDto[];
}

export interface MatchPreviewResponse {
  candidateArtifactCount: number;
  pairCount: number;
  summary: {
    pairCount: number;
    ticketCount: number;
    ticketsPerLayer: number;
    totalItems: number;
    baseItems: number;
    consistencyCheckItems: number;
    abCount: number;
    baCount: number;
    overlapCount: number;
  } | null;
}

export interface IngestManifestResponse {
  artifactsUpserted: number;
  modelsUpserted: number;
  tasksUpserted: number;
  promptsUpserted: number;
}
