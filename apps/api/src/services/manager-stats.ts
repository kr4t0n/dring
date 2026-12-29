import type { RawOverallChoice, TicketStatus } from '@dring/shared';
import {
  computeAnnotatorQuality,
  type AnnotatorQualityRow,
  type ComparisonRecord,
} from './analytics.js';
import type { ManagerRef } from './manager-access.js';

export interface ManagerAnnotatorInput {
  id: string;
  name: string;
  email: string;
  background: string;
  inviteLabel: string | null;
  managers: ManagerRef[];
  isActive: boolean;
}

export interface ManagerTicketInput {
  id: string;
  matchId: string;
  matchName: string;
  sequenceNumber: number;
  status: TicketStatus;
  revision: number;
  annotatorId: string;
  reviewerId: string | null;
  reviewerName: string | null;
  assignedAt: Date | null;
  submittedAt: Date | null;
  reviewedAt: Date | null;
}

export interface ManagerAnnotationInput {
  ticketId: string;
  revision: number;
  rawOverallChoice: RawOverallChoice;
  timeSpentMs: number;
  isDraft: boolean;
}

export interface TicketStatusBreakdown {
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

export interface ManagerAnnotatorStats {
  id: string;
  name: string;
  email: string;
  background: string;
  inviteLabel: string | null;
  managers: ManagerRef[];
  isActive: boolean;
  questionsAssigned: number;
  questionsConsumed: number;
  questionsApproved: number;
  questionsAborted: number;
  questionsDraft: number;
  tickets: TicketStatusBreakdown;
  medianTimeMs: number;
  leftRightRatio: { left: number; right: number; other: number };
  lastSubmittedAt: Date | null;
}

export interface ManagerTicketRow {
  id: string;
  matchId: string;
  matchName: string;
  sequenceNumber: number;
  status: TicketStatus;
  revision: number;
  annotator: {
    id: string;
    name: string;
    email: string;
    background: string;
  };
  reviewer: {
    id: string;
    name: string;
  } | null;
  totalItems: number;
  answeredItems: number;
  questionsConsumed: number;
  medianTimeMs: number;
  leftRightRatio: { left: number; right: number; other: number };
  assignedAt: Date | null;
  submittedAt: Date | null;
  reviewedAt: Date | null;
  canSubmitReview: boolean;
}

export interface ManagerOverviewSummary {
  managedAnnotators: number;
  activeAnnotators: number;
  questionsAssigned: number;
  questionsConsumed: number;
  questionsApproved: number;
  questionsAborted: number;
  questionsDraft: number;
  ticketCounts: TicketStatusBreakdown;
  approvalRate: number | null;
  medianTimeMs: number;
}

function createEmptyTicketCounts(): TicketStatusBreakdown {
  return {
    total: 0,
    assigned: 0,
    in_progress: 0,
    submitted: 0,
    in_review: 0,
    approved: 0,
    rejected: 0,
    aborted: 0,
    dropped: 0,
  };
}

function incrementTicketCount(counts: TicketStatusBreakdown, status: TicketStatus): void {
  counts.total += 1;
  switch (status) {
    case 'assigned':
      counts.assigned += 1;
      break;
    case 'in_progress':
      counts.in_progress += 1;
      break;
    case 'submitted':
      counts.submitted += 1;
      break;
    case 'in_review':
      counts.in_review += 1;
      break;
    case 'approved':
      counts.approved += 1;
      break;
    case 'rejected':
      counts.rejected += 1;
      break;
    case 'aborted':
      counts.aborted += 1;
      break;
    case 'dropped':
      counts.dropped += 1;
      break;
    default:
      break;
  }
}

function medianPositive(values: number[]): number {
  const positive = values.filter((v) => v > 0).sort((a, b) => a - b);
  if (positive.length === 0) return 0;
  const mid = Math.floor(positive.length / 2);
  if (positive.length % 2 === 1) {
    return positive[mid]!;
  }
  return Math.round(((positive[mid - 1]! + positive[mid]!) / 2) * 10) / 10;
}

function submittedRevisionForTicket(ticket: Pick<ManagerTicketInput, 'status' | 'revision'>): number | null {
  if (['submitted', 'in_review', 'approved', 'aborted'].includes(ticket.status)) {
    return ticket.revision;
  }
  if (ticket.status === 'rejected') {
    return Math.max(1, ticket.revision - 1);
  }
  return null;
}

export function buildManagerOverview(params: {
  annotators: readonly ManagerAnnotatorInput[];
  tickets: readonly ManagerTicketInput[];
  itemCountsByTicket: ReadonlyMap<string, number>;
  annotations: readonly ManagerAnnotationInput[];
  caller: { id: string; isServiceToken?: boolean };
}): {
  summary: ManagerOverviewSummary;
  annotators: ManagerAnnotatorStats[];
  tickets: ManagerTicketRow[];
} {
  const annotatorById = new Map(params.annotators.map((a) => [a.id, a]));
  const annsByTicketRev = new Map<string, ManagerAnnotationInput[]>();
  for (const ann of params.annotations) {
    const key = `${ann.ticketId}::${ann.revision}`;
    const list = annsByTicketRev.get(key) ?? [];
    list.push(ann);
    annsByTicketRev.set(key, list);
  }

  const annotatorAccum = new Map<
    string,
    {
      info: ManagerAnnotatorInput;
      questionsAssigned: number;
      questionsConsumed: number;
      questionsApproved: number;
      questionsAborted: number;
      questionsDraft: number;
      tickets: TicketStatusBreakdown;
      submittedTimes: number[];
      left: number;
      right: number;
      other: number;
      lastSubmittedAt: Date | null;
    }
  >();

  for (const a of params.annotators) {
    annotatorAccum.set(a.id, {
      info: a,
      questionsAssigned: 0,
      questionsConsumed: 0,
      questionsApproved: 0,
      questionsAborted: 0,
      questionsDraft: 0,
      tickets: createEmptyTicketCounts(),
      submittedTimes: [],
      left: 0,
      right: 0,
      other: 0,
      lastSubmittedAt: null,
    });
  }

  const summaryTicketCounts = createEmptyTicketCounts();
  let totalQuestionsAssigned = 0;
  let totalQuestionsConsumed = 0;
  let totalQuestionsApproved = 0;
  let totalQuestionsAborted = 0;
  let totalQuestionsDraft = 0;
  const allSubmittedTimes: number[] = [];

  const ticketRows: ManagerTicketRow[] = [];

  for (const tk of params.tickets) {
    const acc = annotatorAccum.get(tk.annotatorId);
    const annInfo = annotatorById.get(tk.annotatorId);
    if (!acc || !annInfo) continue;

    const totalItems = params.itemCountsByTicket.get(tk.id) ?? 0;
    const submittedRev = submittedRevisionForTicket(tk);
    const submittedAnns =
      submittedRev !== null
        ? (annsByTicketRev.get(`${tk.id}::${submittedRev}`) ?? []).filter((a) => !a.isDraft)
        : [];
    const currentRevAnns = annsByTicketRev.get(`${tk.id}::${tk.revision}`) ?? [];

    const questionsConsumed = submittedAnns.length;
    const isWorking = tk.status === 'assigned' || tk.status === 'in_progress';
    const answeredItems = isWorking ? currentRevAnns.length : questionsConsumed;
    const statsAnns = submittedAnns.length > 0 ? submittedAnns : currentRevAnns;

    const leftCount = statsAnns.filter((a) => a.rawOverallChoice === 'left').length;
    const rightCount = statsAnns.filter((a) => a.rawOverallChoice === 'right').length;
    const otherCount = statsAnns.length - leftCount - rightCount;
    const ticketMedianTimeMs = medianPositive(statsAnns.map((a) => a.timeSpentMs));

    // Accumulate annotator metrics
    incrementTicketCount(acc.tickets, tk.status);
    incrementTicketCount(summaryTicketCounts, tk.status);

    acc.questionsAssigned += totalItems;
    totalQuestionsAssigned += totalItems;

    acc.questionsConsumed += questionsConsumed;
    totalQuestionsConsumed += questionsConsumed;

    if (tk.status === 'approved') {
      acc.questionsApproved += questionsConsumed;
      totalQuestionsApproved += questionsConsumed;
    } else if (tk.status === 'aborted') {
      acc.questionsAborted += questionsConsumed;
      totalQuestionsAborted += questionsConsumed;
    } else if (isWorking) {
      acc.questionsDraft += currentRevAnns.length;
      totalQuestionsDraft += currentRevAnns.length;
    }

    for (const a of submittedAnns) {
      if (a.timeSpentMs > 0) {
        acc.submittedTimes.push(a.timeSpentMs);
        allSubmittedTimes.push(a.timeSpentMs);
      }
      if (a.rawOverallChoice === 'left') acc.left += 1;
      else if (a.rawOverallChoice === 'right') acc.right += 1;
      else acc.other += 1;
    }

    if (tk.submittedAt && (!acc.lastSubmittedAt || tk.submittedAt > acc.lastSubmittedAt)) {
      acc.lastSubmittedAt = tk.submittedAt;
    }

    const canSubmitReview =
      !params.caller.isServiceToken &&
      ['submitted', 'in_review'].includes(tk.status) &&
      tk.annotatorId !== params.caller.id;

    ticketRows.push({
      id: tk.id,
      matchId: tk.matchId,
      matchName: tk.matchName,
      sequenceNumber: tk.sequenceNumber,
      status: tk.status,
      revision: tk.revision,
      annotator: {
        id: annInfo.id,
        name: annInfo.name,
        email: annInfo.email,
        background: annInfo.background,
      },
      reviewer:
        tk.reviewerId && tk.reviewerName
          ? { id: tk.reviewerId, name: tk.reviewerName }
          : null,
      totalItems,
      answeredItems,
      questionsConsumed,
      medianTimeMs: ticketMedianTimeMs,
      leftRightRatio: {
        left: leftCount,
        right: rightCount,
        other: otherCount,
      },
      assignedAt: tk.assignedAt,
      submittedAt: tk.submittedAt,
      reviewedAt: tk.reviewedAt,
      canSubmitReview,
    });
  }

  // Sort tickets: awaiting review first, then most recently submitted, then assigned
  const statusPriority = (status: TicketStatus): number => {
    if (status === 'submitted' || status === 'in_review') return 0;
    if (status === 'rejected') return 1;
    if (status === 'approved') return 2;
    if (status === 'aborted') return 3;
    if (status === 'dropped') return 4;
    return 5;
  };

  ticketRows.sort((a, b) => {
    const prioDiff = statusPriority(a.status) - statusPriority(b.status);
    if (prioDiff !== 0) return prioDiff;
    const aTime = a.submittedAt?.getTime() ?? a.assignedAt?.getTime() ?? 0;
    const bTime = b.submittedAt?.getTime() ?? b.assignedAt?.getTime() ?? 0;
    if (bTime !== aTime) return bTime - aTime;
    return a.sequenceNumber - b.sequenceNumber;
  });

  const annotatorRows: ManagerAnnotatorStats[] = [...annotatorAccum.values()]
    .map((acc) => ({
      id: acc.info.id,
      name: acc.info.name,
      email: acc.info.email,
      background: acc.info.background,
      inviteLabel: acc.info.inviteLabel,
      managers: acc.info.managers,
      isActive: acc.info.isActive,
      questionsAssigned: acc.questionsAssigned,
      questionsConsumed: acc.questionsConsumed,
      questionsApproved: acc.questionsApproved,
      questionsAborted: acc.questionsAborted,
      questionsDraft: acc.questionsDraft,
      tickets: acc.tickets,
      medianTimeMs: medianPositive(acc.submittedTimes),
      leftRightRatio: {
        left: acc.left,
        right: acc.right,
        other: acc.other,
      },
      lastSubmittedAt: acc.lastSubmittedAt,
    }))
    .sort(
      (a, b) =>
        b.questionsConsumed - a.questionsConsumed ||
        b.tickets.total - a.tickets.total ||
        a.name.localeCompare(b.name),
    );

  const decidedTickets = summaryTicketCounts.approved + summaryTicketCounts.rejected;
  const approvalRate =
    decidedTickets > 0
      ? Math.round((summaryTicketCounts.approved / decidedTickets) * 1000) / 10
      : null;

  return {
    summary: {
      managedAnnotators: annotatorRows.length,
      activeAnnotators: annotatorRows.filter((a) => a.tickets.total > 0).length,
      questionsAssigned: totalQuestionsAssigned,
      questionsConsumed: totalQuestionsConsumed,
      questionsApproved: totalQuestionsApproved,
      questionsAborted: totalQuestionsAborted,
      questionsDraft: totalQuestionsDraft,
      ticketCounts: summaryTicketCounts,
      approvalRate,
      medianTimeMs: medianPositive(allSubmittedTimes),
    },
    annotators: annotatorRows,
    tickets: ticketRows,
  };
}

/**
 * Computes per-annotator quality scorecard across the full peer comparison pool
 * (preserving accurate leave-one-out peer consensus against co-raters managed
 * by other managers), then filters results strictly to the managed annotator set.
 */
export function computeScopedAnnotatorQuality(
  comparisons: readonly ComparisonRecord[],
  allowedAnnotatorIds: ReadonlySet<string>,
): AnnotatorQualityRow[] {
  if (allowedAnnotatorIds.size === 0 || comparisons.length === 0) {
    return [];
  }
  return computeAnnotatorQuality(comparisons).filter((row) =>
    allowedAnnotatorIds.has(row.annotatorId),
  );
}
