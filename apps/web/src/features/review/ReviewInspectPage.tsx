import { RELATIVE_5PT_LABELS, type ReviewDecision, type ReviewItemFeedback } from '@dring/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ChevronLeft, ChevronRight, Flag } from 'lucide-react';
import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Alert } from '../../components/nodex/alert/component';
import { Badge } from '../../components/nodex/badge/component';
import { Button } from '../../components/nodex/button/component';
import { Card, CardBody, CardSubtitle, CardTitle } from '../../components/nodex/card/component';
import { Details } from '../../components/nodex/details/component';
import { Rule } from '../../components/nodex/rule/component';
import { Stat, StatGroup } from '../../components/nodex/stat/component';
import { Status } from '../../components/nodex/status/component';
import { Textarea } from '../../components/nodex/textarea/component';
import { DualArtifactCompare } from '../../components/slide-viewer/DualArtifactCompare';
import { ApiError, apiRequest, type ReviewWorkspaceResponse } from '../../lib/api';

function formatChoiceLabel(choice: string | undefined): string {
  switch (choice) {
    case 'left':
      return 'Left Wins';
    case 'right':
      return 'Right Wins';
    case 'tie':
      return 'Tie';
    case 'both_bad':
      return 'Both Bad';
    default:
      return 'Unlabeled';
  }
}

export function ReviewInspectPage() {
  const { ticketId } = useParams<{ ticketId: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const reviewQuery = useQuery({
    queryKey: ['review', 'ticket', ticketId],
    enabled: Boolean(ticketId),
    queryFn: () => apiRequest<ReviewWorkspaceResponse>(`/api/reviews/tickets/${ticketId}`),
  });

  const [activeIndex, setActiveIndex] = useState(0);
  const [itemFeedback, setItemFeedback] = useState<Record<string, ReviewItemFeedback>>({});
  const [summaryComment, setSummaryComment] = useState('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const decisionMutation = useMutation({
    mutationFn: (decision: ReviewDecision) => {
      if (!ticketId) throw new Error('Missing ticketId');
      const cleanedFeedback: Record<string, ReviewItemFeedback> = {};
      for (const [id, fb] of Object.entries(itemFeedback)) {
        if (fb.flagged && fb.comment.trim().length > 0) {
          cleanedFeedback[id] = { flagged: true, comment: fb.comment.trim() };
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
      void queryClient.invalidateQueries({ queryKey: ['tickets', 'review'] });
      void queryClient.invalidateQueries({ queryKey: ['review', 'ticket', ticketId] });
      navigate('/review');
    },
    onError: (err) => {
      setErrorMessage(err instanceof ApiError ? err.message : 'Unable to submit review');
    },
  });

  if (reviewQuery.isLoading) {
    return <p className="text-muted">Loading blind review inspection...</p>;
  }

  const data = reviewQuery.data;
  const currentItem = data?.items[activeIndex];
  if (reviewQuery.isError || !data || !currentItem) {
    return (
      <Alert severity="critical" title="Review unavailable">
        {reviewQuery.error instanceof ApiError
          ? reviewQuery.error.message
          : 'Ticket could not be loaded.'}
      </Alert>
    );
  }

  const canDecide = ['submitted', 'in_review'].includes(data.ticket.status);
  const currentFeedback = itemFeedback[currentItem.ticketItemId];
  const flaggedCount = Object.values(itemFeedback).filter(
    (fb) => fb.flagged && fb.comment.trim().length > 0,
  ).length;

  function toggleFlag(itemId: string) {
    setItemFeedback((prev) => {
      const existing = prev[itemId];
      if (existing?.flagged) {
        const copy = { ...prev };
        delete copy[itemId];
        return copy;
      }
      return {
        ...prev,
        [itemId]: { flagged: true, comment: existing?.comment ?? '' },
      };
    });
  }

  function updateFlagComment(itemId: string, comment: string) {
    setItemFeedback((prev) => ({
      ...prev,
      [itemId]: { flagged: true, comment },
    }));
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Button variant="quiet" onClick={() => navigate('/review')}>
              <ArrowLeft className="h-3.5 w-3.5" />
              Review Queue
            </Button>
            <Badge variant="outline">Ticket #{data.ticket.sequenceNumber}</Badge>
            <Badge variant="quiet">Rev {data.ticket.revision}</Badge>
            <Status
              state={
                data.ticket.status === 'approved'
                  ? 'done'
                  : data.ticket.status === 'rejected'
                    ? 'failed'
                    : 'working'
              }
            >
              {data.ticket.status}
            </Status>
          </div>
          <h1 className="text-[22px] font-extrabold tracking-[-0.02em] text-ink">
            {data.ticket.matchName}
          </h1>
          <p className="text-[12px] text-muted">
            Annotator: {data.annotator?.name ?? 'Unknown'} ({data.annotator?.email ?? '—'}) · Blind review mode (model names hidden)
          </p>
        </div>
      </div>

      <StatGroup variant="ruled">
        <Stat label="Pairs" value={data.items.length} size="sm" />
        <Stat
          label="Median Time / Pair"
          value={data.reviewStats.medianTimeMs > 0 ? Math.round(data.reviewStats.medianTimeMs / 1000) : '—'}
          unit={data.reviewStats.medianTimeMs > 0 ? 's' : undefined}
          size="sm"
        />
        <Stat
          label="Left / Right Picks"
          value={`${data.reviewStats.leftCount} / ${data.reviewStats.rightCount}`}
          note={`${data.reviewStats.tieOrBothBadCount} tie or both bad`}
          size="sm"
        />
        <Stat label="Flagged Items" value={flaggedCount} size="sm" />
      </StatGroup>

      {/* Item stepper */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-y border-grid py-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {data.items.map((item, idx) => {
            const active = idx === activeIndex;
            const isFlagged = Boolean(itemFeedback[item.ticketItemId]?.flagged);
            return (
              <button
                key={item.ticketItemId}
                type="button"
                onClick={() => setActiveIndex(idx)}
                className={[
                  'inline-flex h-8 min-w-[36px] items-center justify-center gap-1 rounded-pill border px-2.5 text-[11px] font-semibold transition-colors duration-control',
                  active
                    ? 'border-ink bg-ink text-paper'
                    : isFlagged
                      ? 'border-dashed border-ink text-ink'
                      : 'border-grid text-ink hover:border-ink',
                ].join(' ')}
              >
                <span>{idx + 1}</span>
                {isFlagged && <span className="text-[9px]">!</span>}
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
            Prev Pair
          </Button>
          <Button
            variant="outline"
            disabled={activeIndex >= data.items.length - 1}
            onClick={() => setActiveIndex((i) => i + 1)}
          >
            Next Pair
            <ChevronRight className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>

      <Details
        open
        summary={`Pair ${activeIndex + 1} of ${data.items.length} — ${currentItem.task.title}`}
        meta={`${currentItem.task.domain} · ${Math.round((currentItem.annotation?.timeSpentMs ?? 0) / 1000)}s spent`}
      >
        <p className="max-w-4xl text-[12px] leading-[1.65] text-ink">{currentItem.promptText}</p>
      </Details>

      <DualArtifactCompare
        resetKey={currentItem.ticketItemId}
        left={
          currentItem.leftArtifact
            ? {
                title: 'Side Left',
                subtitle:
                  currentItem.annotation?.rawOverallChoice === 'left'
                    ? 'Annotator selected Left'
                    : 'Model identity hidden',
                preview: currentItem.leftArtifact.preview,
                highlighted: currentItem.annotation?.rawOverallChoice === 'left',
              }
            : null
        }
        right={
          currentItem.rightArtifact
            ? {
                title: 'Side Right',
                subtitle:
                  currentItem.annotation?.rawOverallChoice === 'right'
                    ? 'Annotator selected Right'
                    : 'Model identity hidden',
                preview: currentItem.rightArtifact.preview,
                highlighted: currentItem.annotation?.rawOverallChoice === 'right',
              }
            : null
        }
      />

      {/* Read-only Annotator Submission + Item Flag */}
      <div className="grid grid-cols-1 gap-grid-gap lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <CardTitle>Annotator Judgment (Read-Only)</CardTitle>
              <CardSubtitle>
                Overall choice: {formatChoiceLabel(currentItem.annotation?.rawOverallChoice)}
              </CardSubtitle>
            </div>
            <Badge variant="solid">
              {formatChoiceLabel(currentItem.annotation?.rawOverallChoice)}
            </Badge>
          </div>
          <CardBody className="space-y-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {data.rubric.dimensions.map((dim) => {
                const score = currentItem.annotation?.rawDimensionScores[dim.key];
                const label =
                  score !== undefined
                    ? RELATIVE_5PT_LABELS.find((l) => l.value === score)?.label ?? String(score)
                    : 'Unscored';
                return (
                  <div
                    key={dim.key}
                    className="flex items-center justify-between border-b border-grid py-2"
                  >
                    <span className="text-[11.5px] font-medium text-ink">{dim.label}</span>
                    <Badge variant="outline">{label}</Badge>
                  </div>
                );
              })}
            </div>

            <div>
              <p className="text-[9.5px] font-medium uppercase tracking-[0.08em] text-muted">
                Annotator Note
              </p>
              <p className="mt-1.5 text-[12px] leading-[1.65] text-ink">
                {currentItem.annotation?.note?.trim()
                  ? currentItem.annotation.note
                  : 'No note provided.'}
              </p>
            </div>

            {canDecide && (
              <>
                <Rule dashed />
                <div className="space-y-3">
                  <Button
                    variant={currentFeedback?.flagged ? 'solid' : 'outline'}
                    onClick={() => toggleFlag(currentItem.ticketItemId)}
                  >
                    <Flag className="h-3.5 w-3.5" />
                    {currentFeedback?.flagged ? 'Flagged for Revision' : 'Flag This Pair'}
                  </Button>
                  {currentFeedback?.flagged && (
                    <Textarea
                      label="Item-level feedback for annotator"
                      placeholder="Explain what should be re-examined on this pair (e.g. rubric score conflicts with note)..."
                      rows={2}
                      value={currentFeedback.comment}
                      onChange={(e) => updateFlagComment(currentItem.ticketItemId, e.target.value)}
                    />
                  )}
                </div>
              </>
            )}
          </CardBody>
        </Card>

        {/* Ticket Decision Panel */}
        <Card>
          <CardTitle>Review Decision</CardTitle>
          <CardSubtitle>
            Approve to publish into benchmarks, or reject to return to the annotator. No overrides.
          </CardSubtitle>
          <CardBody className="space-y-4">
            {errorMessage && (
              <Alert severity="critical" role="alert">
                {errorMessage}
              </Alert>
            )}

            {canDecide ? (
              <>
                <Textarea
                  label="Summary Comment (required if rejecting)"
                  placeholder="Optional note on approval, or clear revision guidance if rejecting..."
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
                    Approve Ticket
                  </Button>
                  <Button
                    variant="outline"
                    disabled={decisionMutation.isPending}
                    onClick={() => decisionMutation.mutate('rejected')}
                    className="w-full justify-center"
                  >
                    Reject & Return to Annotator
                  </Button>
                </div>
              </>
            ) : (
              <Alert severity="note" title={`Ticket already ${data.ticket.status}`}>
                This ticket revision is no longer awaiting review.
              </Alert>
            )}

            {data.reviewsHistory.length > 0 && (
              <>
                <Rule dashed />
                <div className="space-y-2">
                  <p className="text-[9.5px] font-medium uppercase tracking-[0.08em] text-muted">
                    Review History
                  </p>
                  {data.reviewsHistory.map((rev) => (
                    <div key={rev.id} className="border-b border-grid pb-2 text-[11px]">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-ink">
                          Rev {rev.revision} · {rev.decision}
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
