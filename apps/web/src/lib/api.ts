import type {
  ArtifactCategory,
  DimensionScores,
  MatchStatus,
  MatchType,
  RawOverallChoice,
  ReviewDecision,
  ReviewItemFeedback,
  RubricDimension,
  SplitConfig,
  TicketStatus,
  UserRole,
} from '@dring/shared';

const API_BASE = (import.meta.env.VITE_API_BASE_URL as string | undefined) ?? 'http://localhost:4000';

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

  const response = await fetch(`${API_BASE}${path}`, {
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
    sequenceNumber: number;
    status: TicketStatus;
    revision: number;
    annotatorId: string | null;
    reviewerId: string | null;
    submittedAt: string | null;
    reviewedAt: string | null;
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
}

export interface ReviewQueueTicketDto {
  id: string;
  matchId: string;
  matchName: string;
  sequenceNumber: number;
  status: TicketStatus;
  revision: number;
  annotator: { id: string; name: string; email: string } | null;
  totalItems: number;
  medianTimeMs: number;
  leftRightRatio: { left: number; right: number; other: number };
  submittedAt: string | null;
  reviewedAt: string | null;
}

export interface ReviewWorkspaceResponse extends TicketWorkspaceResponse {
  annotator: { id: string; name: string; email: string } | null;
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

export interface GalleryArtifactDto {
  id: string;
  category: ArtifactCategory;
  domain: string;
  trial: number;
  generatedAt: string;
  sourceMimeType: string;
  sourceDownloadUrl: string;
  preview: SignedPreviewManifest;
  model: { id: string; name: string; provider: string; version: string };
  task: { id: string; externalKey: string; title: string; domain: string };
  prompt: { id: string; version: number; promptText: string };
}

export interface AdminUserDto {
  id: string;
  email: string;
  name: string;
  isActive: boolean;
  roles: UserRole[];
  createdAt: string;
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
    annotator: { id: string; name: string; email: string } | null;
    reviewer: { id: string; name: string; email: string } | null;
    itemStats: { total: number; ab: number; ba: number; checks: number };
    submittedAt: string | null;
    reviewedAt: string | null;
  }>;
}

export interface ArtifactFiltersResponse {
  domains: string[];
  models: Array<{ id: string; name: string; provider: string; version: string }>;
  tasks: Array<{ id: string; externalKey: string; category: ArtifactCategory; domain: string; title: string }>;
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
  modelName: string;
  elo: number;
  eloCiLow: number;
  eloCiHigh: number;
  btScore: number;
  wins: number;
  losses: number;
  ties: number;
  bothBad: number;
  totalMatches: number;
  winRate: number;
}

export interface WinRateMatrixCellDto {
  wins: number;
  losses: number;
  ties: number;
  bothBad: number;
  total: number;
  winRatePct: number | null;
}

export interface WinRateMatrixDto {
  models: string[];
  matrix: (number | null)[][];
  cells: WinRateMatrixCellDto[][];
}

export interface DimensionProfileDto {
  modelName: string;
  dimensionMeans: Record<string, number | null>;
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
    totalComparisons: number;
    leaderboard: ModelLeaderboardRowDto[];
  }>;
  sameModelTrialVariance: Array<{
    modelName: string;
    total: number;
    decisive: number;
    ties: number;
    bothBad: number;
  }>;
}

export interface AdminAnalyticsResponse {
  overview: {
    totalAnnotations: number;
    totalTickets: number;
    ticketStatusCounts: Record<string, number>;
    approvedReviews: number;
    rejectedReviews: number;
    approvalRate: number | null;
    medianDurationSec: number;
  };
  agreement: {
    overlappingPairCount: number;
    annotators: Array<{ id: string; name: string }>;
    fleissKappa: number | null;
    krippendorffAlphaOverall: number | null;
    pairwiseMatrix: Array<{
      annotatorAId: string;
      annotatorAName: string;
      annotatorBId: string;
      annotatorBName: string;
      sharedPairs: number;
      rawAgreementPct: number | null;
      cohenKappa: number | null;
    }>;
    dimensionAgreement: Array<{
      dimension: string;
      krippendorffAlphaOrdinal: number | null;
      sharedPairCount: number;
    }>;
  };
  swapConsistency: {
    overallRatePct: number | null;
    consistentChecks: number;
    totalChecks: number;
    perAnnotator: Array<{
      annotatorId: string;
      annotatorName: string;
      consistentChecks: number;
      totalChecks: number;
      ratePct: number | null;
    }>;
  };
  positionBias: {
    global: {
      total: number;
      leftCount: number;
      rightCount: number;
      tieCount: number;
      bothBadCount: number;
      leftRatePct: number | null;
      rightRatePct: number | null;
      netLeftBiasPct: number | null;
    };
    perAnnotator: Array<{
      annotatorId: string;
      annotatorName: string;
      total: number;
      leftCount: number;
      rightCount: number;
      tieCount: number;
      bothBadCount: number;
      leftRatePct: number | null;
      rightRatePct: number | null;
      netLeftBiasPct: number | null;
    }>;
    perMatch: Array<{
      matchId: string;
      matchName: string;
      total: number;
      leftCount: number;
      rightCount: number;
      tieCount: number;
      bothBadCount: number;
      leftRatePct: number | null;
      rightRatePct: number | null;
      netLeftBiasPct: number | null;
    }>;
  };
  durationBins: Array<{ label: string; count: number }>;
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
  ingested: number;
  modelsUpserted: number;
  tasksUpserted: number;
  promptsUpserted: number;
}
