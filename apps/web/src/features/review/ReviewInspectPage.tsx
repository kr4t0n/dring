import type { ReviewDecision, ReviewItemFeedback } from '@dring/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Check, ChevronLeft, ChevronRight, X } from 'lucide-react';
import { useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { Alert } from '../../components/nodex/alert/component';
import { Badge } from '../../components/nodex/badge/component';
import { Button } from '../../components/nodex/button/component';
import { Card, CardBody, CardSubtitle, CardTitle } from '../../components/nodex/card/component';
import { Details } from '../../components/nodex/details/component';
import { Dialog, DialogAction } from '../../components/nodex/dialog/component';
import { Rule } from '../../components/nodex/rule/component';
import { Stat, StatGroup } from '../../components/nodex/stat/component';
import { Status } from '../../components/nodex/status/component';
import { Textarea } from '../../components/nodex/textarea/component';
import { DualArtifactCompare } from '../../components/slide-viewer/DualArtifactCompare';
import { TicketWorkspaceSkeleton } from '../../components/ui/Skeleton';
import { ApiError, apiRequest, type ReviewWorkspaceResponse } from '../../lib/api';
import { useI18n } from '../../lib/i18n';

export function ReviewInspectPage() {
  const { ticketId } = useParams<{ ticketId: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();
  const { t, locale, tTicketStatus, tChoice, tRelativeScore, tRubricDimension } = useI18n();
  const fromManager = (location.state as { from?: string } | null)?.from === '/manager';
  const backTarget = fromManager ? '/manager' : '/review';

  const reviewQuery = useQuery({
    queryKey: ['review', 'ticket', ticketId],
    enabled: Boolean(ticketId),
    queryFn: () => apiRequest<ReviewWorkspaceResponse>(`/api/reviews/tickets/${ticketId}`),
  });

  const [activeIndex, setActiveIndex] = useState(0);
  const [itemChecks, setItemChecks] = useState<
    Record<string, { verdict?: 'passed' | 'failed'; comment: string }>
  >({});
  const [summaryComment, setSummaryComment] = useState('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [abortDialogOpen, setAbortDialogOpen] = useState(false);

  const decisionMutation = useMutation({
    mutationFn: (decision: ReviewDecision) => {
      if (!ticketId) throw new Error('Missing ticketId');
      const cleanedFeedback: Record<string, ReviewItemFeedback> = {};
      for (const [id, check] of Object.entries(itemChecks)) {
        if (check.verdict === 'failed') {
          cleanedFeedback[id] = { flagged: true, comment: check.comment.trim() };
        }
      }
      return apiRequest(`/api/reviews/tickets/${ticketId}`, {
        method: 'POST',
        body: JSON.stringify({
          decision,
          summaryComment: summaryComment.trim(),
          itemFeedback: cleanedFeedback,
        }),
      });
    },
    onSuccess: () => {
      setErrorMessage(null);
      setAbortDialogOpen(false);
      void queryClient.invalidateQueries({ queryKey: ['tickets', 'review'] });
      void queryClient.invalidateQueries({ queryKey: ['review', 'ticket', ticketId] });
      void queryClient.invalidateQueries({ queryKey: ['manager', 'overview'] });
      navigate(backTarget);
    },
    onError: (err) => {
      setAbortDialogOpen(false);
      setErrorMessage(err instanceof ApiError ? err.message : t('reviewInspect.submitError'));
    },
  });

  if (reviewQuery.isLoading) {
    return <TicketWorkspaceSkeleton label={t('reviewInspect.loading')} showStats />;
  }

  const data = reviewQuery.data;
  const currentItem = data?.items[activeIndex];
  if (reviewQuery.isError || !data || !currentItem) {
    return (
      <Alert severity="critical" title={t('reviewInspect.unavailableTitle')}>
        {reviewQuery.error instanceof ApiError
          ? reviewQuery.error.message
          : t('workspace.ticketLoadError')}
      </Alert>
    );
  }

  const canDecide =
    data.canSubmitReview ?? ['submitted', 'in_review'].includes(data.ticket.status);
  const currentCheck = itemChecks[currentItem.ticketItemId];
  const currentVerdict = currentCheck?.verdict;
  const passedCount = Object.values(itemChecks).filter((c) => c.verdict === 'passed').length;
  const failedCount = Object.values(itemChecks).filter((c) => c.verdict === 'failed').length;

  function setItemVerdict(itemId: string, verdict: 'passed' | 'failed') {
    setItemChecks((prev) => {
      const existing = prev[itemId];
      if (existing?.verdict === verdict) {
        return {
          ...prev,
          [itemId]: { verdict: undefined, comment: existing.comment },
        };
      }
      return {
        ...prev,
        [itemId]: { verdict, comment: existing?.comment ?? '' },
      };
    });
  }

  function updateFailComment(itemId: string, comment: string) {
    setItemChecks((prev) => ({
      ...prev,
      [itemId]: { verdict: 'failed', comment },
    }));
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Button variant="quiet" onClick={() => navigate(backTarget)}>
              <ArrowLeft className="h-3.5 w-3.5" />
              {fromManager ? t('reviewInspect.backToManager') : t('reviewInspect.backToQueue')}
            </Button>
            <Badge variant="outline">
              {t('common.ticketNumber', { num: data.ticket.sequenceNumber })}
            </Badge>
            <Badge variant="quiet">{t('common.rev', { rev: data.ticket.revision })}</Badge>
            <Status
              state={
                data.ticket.status === 'approved'
                  ? 'done'
                  : data.ticket.status === 'rejected'
                    ? 'failed'
                    : data.ticket.status === 'aborted'
                      ? 'idle'
                      : 'working'
              }
            >
              {tTicketStatus(data.ticket.status)}
            </Status>
          </div>
          <h1 className="text-[22px] font-extrabold tracking-[-0.02em] text-ink">
            {data.ticket.matchName}
          </h1>
          <p className="text-[12px] text-muted">
            {t('reviewInspect.annotatorLine', {
              name: data.annotator?.name ?? t('common.unknown'),
              email: data.annotator?.email ?? '—',
            })}
          </p>
        </div>
      </div>

      <StatGroup variant="ruled">
        <Stat label={t('reviewInspect.statPairs')} value={data.items.length} size="sm" />
        <Stat
          label={t('reviewInspect.statMedianTime')}
          value={
            data.reviewStats.medianTimeMs > 0
              ? Math.round(data.reviewStats.medianTimeMs / 1000)
              : '—'
          }
          unit={data.reviewStats.medianTimeMs > 0 ? (locale === 'zh' ? '秒' : 's') : undefined}
          size="sm"
        />
        <Stat
          label={t('reviewInspect.statLrPicks')}
          value={`${data.reviewStats.leftCount} / ${data.reviewStats.rightCount}`}
          note={t('reviewInspect.statTieOrBothBad', {
            count: data.reviewStats.tieOrBothBadCount,
          })}
          size="sm"
        />
        <Stat
          label={t('reviewInspect.statFlagged')}
          value={failedCount}
          note={t('reviewInspect.statPassedNote', {
            passed: passedCount,
            total: data.items.length,
          })}
          size="sm"
        />
      </StatGroup>

      {/* Item stepper */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-y border-grid py-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {data.items.map((item, idx) => {
            const active = idx === activeIndex;
            const verdict = itemChecks[item.ticketItemId]?.verdict;
            const isFailed = verdict === 'failed';
            const isPassed = verdict === 'passed';
            return (
              <button
                key={item.ticketItemId}
                type="button"
                onClick={() => setActiveIndex(idx)}
                className={[
                  'inline-flex h-8 min-w-[36px] items-center justify-center gap-1 rounded-pill border px-2.5 text-[11px] font-semibold transition-colors duration-control',
                  active
                    ? 'border-ink bg-ink text-paper'
                    : isFailed
                      ? 'border-dashed border-ink bg-paper text-ink'
                      : isPassed
                        ? 'border-ink bg-paper text-ink'
                        : 'border-grid text-muted hover:border-ink hover:text-ink',
                ].join(' ')}
              >
                <span>{idx + 1}</span>
                {isPassed && <Check className="h-3 w-3 shrink-0" aria-hidden="true" />}
                {isFailed && <X className="h-3 w-3 shrink-0" aria-hidden="true" />}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            disabled={activeIndex <= 0}
            onClick={() => setActiveIndex((i) => i - 1)}
          >
            <ChevronLeft className="h-3.5 w-3.5" />
            {t('workspace.prevPair')}
          </Button>
          <Button
            variant="outline"
            disabled={activeIndex >= data.items.length - 1}
            onClick={() => setActiveIndex((i) => i + 1)}
          >
            {t('workspace.nextPair')}
            <ChevronRight className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>

      <Details
        open
        summary={t('workspace.pairSummary', {
          current: activeIndex + 1,
          total: data.items.length,
          title: currentItem.task.title,
        })}
        meta={t('reviewInspect.spentMeta', {
          domain: currentItem.task.domain,
          sec: Math.round((currentItem.annotation?.timeSpentMs ?? 0) / 1000),
        })}
      >
        <p className="max-w-4xl text-[12px] leading-[1.65] text-ink">{currentItem.promptText}</p>
      </Details>

      <DualArtifactCompare
        resetKey={currentItem.ticketItemId}
        left={
          currentItem.leftArtifact
            ? {
                title: t('common.sideLeft'),
                badge:
                  currentItem.annotation?.rawOverallChoice === 'left'
                    ? t('reviewInspect.selectedByAnnotator')
                    : undefined,
                preview: currentItem.leftArtifact.preview,
                highlighted: currentItem.annotation?.rawOverallChoice === 'left',
              }
            : null
        }
        right={
          currentItem.rightArtifact
            ? {
                title: t('common.sideRight'),
                badge:
                  currentItem.annotation?.rawOverallChoice === 'right'
                    ? t('reviewInspect.selectedByAnnotator')
                    : undefined,
                preview: currentItem.rightArtifact.preview,
                highlighted: currentItem.annotation?.rawOverallChoice === 'right',
              }
            : null
        }
      />

      {/* Read-only Annotator Submission + Item Pass/Failed Check */}
      <div className="grid grid-cols-1 gap-grid-gap lg:grid-cols-3">
        <Card className="flex flex-col lg:col-span-2">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <CardTitle>{t('reviewInspect.judgmentTitle')}</CardTitle>
              <CardSubtitle>
                {t('reviewInspect.overallChoiceLine', {
                  choice: tChoice(currentItem.annotation?.rawOverallChoice),
                })}
              </CardSubtitle>
            </div>
            <Badge variant="solid">{tChoice(currentItem.annotation?.rawOverallChoice)}</Badge>
          </div>
          <CardBody className="flex flex-1 flex-col space-y-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {data.rubric.dimensions.map((dim) => {
                const localizedDim = tRubricDimension(dim.key, dim.label, dim.description);
                const score = currentItem.annotation?.rawDimensionScores[dim.key];
                const label =
                  score !== undefined ? tRelativeScore(score).label : t('common.unscored');
                return (
                  <div
                    key={dim.key}
                    className="flex items-center justify-between border-b border-grid py-2"
                  >
                    <span className="text-[11.5px] font-medium text-ink">
                      {localizedDim.label}
                    </span>
                    <Badge variant="outline">{label}</Badge>
                  </div>
                );
              })}
            </div>

            <div>
              <p className="text-[9.5px] font-medium uppercase tracking-[0.08em] text-muted">
                {t('reviewInspect.annotatorNote')}
              </p>
              <p className="mt-1.5 text-[12px] leading-[1.65] text-ink">
                {currentItem.annotation?.note?.trim()
                  ? currentItem.annotation.note
                  : t('reviewInspect.noNote')}
              </p>
            </div>

            {canDecide && (
              <div className="mt-auto space-y-3 pt-2">
                <Rule dashed />
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-[10px] font-semibold uppercase tracking-[0.1em] text-muted">
                    {t('reviewInspect.itemVerdictHeading')}
                  </p>
                  <span
                    className={`font-mono text-[10.5px] ${
                      currentVerdict ? 'font-semibold text-ink' : 'text-muted'
                    }`}
                  >
                    {currentVerdict === 'passed'
                      ? t('reviewInspect.itemVerdictPassed')
                      : currentVerdict === 'failed'
                        ? t('reviewInspect.itemVerdictFailed')
                        : t('reviewInspect.itemVerdictUnmarked')}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    aria-pressed={currentVerdict === 'passed'}
                    onClick={() => setItemVerdict(currentItem.ticketItemId, 'passed')}
                    className={[
                      'inline-flex min-h-[38px] items-center justify-center gap-2 rounded-pill border px-4 py-2 text-[12.5px] font-semibold tracking-[0.01em] transition-colors duration-control focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-ink',
                      currentVerdict === 'passed'
                        ? 'border-ink bg-ink text-paper'
                        : 'border-border bg-paper text-ink hover:border-ink',
                    ].join(' ')}
                  >
                    <Check className="h-[15px] w-[15px] shrink-0" aria-hidden="true" />
                    <span>{t('reviewInspect.itemPass')}</span>
                  </button>
                  <button
                    type="button"
                    aria-pressed={currentVerdict === 'failed'}
                    onClick={() => setItemVerdict(currentItem.ticketItemId, 'failed')}
                    className={[
                      'inline-flex min-h-[38px] items-center justify-center gap-2 rounded-pill border px-4 py-2 text-[12.5px] font-semibold tracking-[0.01em] transition-colors duration-control focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-ink',
                      currentVerdict === 'failed'
                        ? 'border-ink bg-ink text-paper'
                        : 'border-border bg-paper text-ink hover:border-ink',
                    ].join(' ')}
                  >
                    <X className="h-[15px] w-[15px] shrink-0" aria-hidden="true" />
                    <span>{t('reviewInspect.itemFail')}</span>
                  </button>
                </div>

                {currentVerdict === 'failed' && (
                  <div className="rounded-[10px] border border-dashed border-border bg-paper p-3">
                    <Textarea
                      label={t('reviewInspect.itemFeedbackLabel')}
                      placeholder={t('reviewInspect.itemFeedbackPlaceholder')}
                      rows={2}
                      value={currentCheck?.comment ?? ''}
                      onChange={(e) =>
                        updateFailComment(currentItem.ticketItemId, e.target.value)
                      }
                    />
                  </div>
                )}
              </div>
            )}
          </CardBody>
        </Card>

        {/* Ticket Decision Panel */}
        <Card>
          <CardTitle>{t('reviewInspect.decisionTitle')}</CardTitle>
          <CardBody className="mt-4 space-y-4">
            {errorMessage && (
              <Alert severity="critical" role="alert">
                {errorMessage}
              </Alert>
            )}

            {canDecide ? (
              <>
                <Textarea
                  label={t('reviewInspect.summaryCommentLabel')}
                  placeholder={t('reviewInspect.summaryCommentPlaceholder')}
                  rows={4}
                  value={summaryComment}
                  onChange={(e) => setSummaryComment(e.target.value)}
                />

                <div className="flex flex-col gap-2.5">
                  <Button
                    disabled={decisionMutation.isPending}
                    onClick={() => decisionMutation.mutate('approved')}
                    className="w-full justify-center"
                  >
                    {t('reviewInspect.approveTicket')}
                  </Button>
                  <Button
                    variant="outline"
                    disabled={decisionMutation.isPending}
                    onClick={() => decisionMutation.mutate('rejected')}
                    className="w-full justify-center"
                  >
                    {t('reviewInspect.rejectTicket')}
                  </Button>
                </div>

                <Rule dashed />

                <div className="space-y-2">
                  <Button
                    variant="quiet"
                    disabled={decisionMutation.isPending}
                    onClick={() => setAbortDialogOpen(true)}
                    className="w-full justify-center border border-dashed border-grid hover:border-ink"
                  >
                    {t('reviewInspect.abortTicket')}
                  </Button>
                  <p className="text-[10.5px] leading-[1.5] text-muted">
                    {t('reviewInspect.abortHint')}
                  </p>
                </div>

                <Dialog
                  open={abortDialogOpen}
                  onOpenChange={setAbortDialogOpen}
                  title={t('reviewInspect.abortConfirmTitle', {
                    num: data.ticket.sequenceNumber,
                  })}
                  description={t('reviewInspect.abortConfirmBody')}
                  actions={
                    <>
                      <DialogAction
                        disabled={decisionMutation.isPending}
                        onClick={() => setAbortDialogOpen(false)}
                      >
                        {t('common.cancel')}
                      </DialogAction>
                      <DialogAction
                        confirm
                        disabled={decisionMutation.isPending}
                        onClick={() => decisionMutation.mutate('aborted')}
                      >
                        {t('reviewInspect.abortConfirmAction')}
                      </DialogAction>
                    </>
                  }
                />
              </>
            ) : (
              <Alert
                severity="note"
                title={t('reviewInspect.alreadyStatusTitle', {
                  status: tTicketStatus(data.ticket.status),
                })}
              >
                {t('reviewInspect.alreadyStatusBody')}
              </Alert>
            )}

            {data.reviewsHistory.length > 0 && (
              <>
                <Rule dashed />
                <div className="space-y-2">
                  <p className="text-[9.5px] font-medium uppercase tracking-[0.08em] text-muted">
                    {t('reviewInspect.reviewHistory')}
                  </p>
                  {data.reviewsHistory.map((rev) => (
                    <div key={rev.id} className="border-b border-grid pb-2 text-[11px]">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-ink">
                          {t('reviewInspect.revDecision', {
                            rev: rev.revision,
                            decision: tTicketStatus(rev.decision),
                          })}
                        </span>
                        <span className="text-muted">{rev.reviewerName}</span>
                      </div>
                      {rev.summaryComment && (
                        <p className="mt-1 text-muted">{rev.summaryComment}</p>
                      )}
                    </div>
                  ))}
                </div>
              </>
            )}
          </CardBody>
        </Card>
      </div>
    </div>
  );
}
