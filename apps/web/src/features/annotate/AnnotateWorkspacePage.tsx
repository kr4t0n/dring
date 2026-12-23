import {
  RELATIVE_5PT_LABELS,
  type DimensionScores,
  type RawOverallChoice,
  type RelativeScore,
} from '@dring/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ChevronLeft, ChevronRight } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Alert } from '../../components/nodex/alert/component';
import { Badge } from '../../components/nodex/badge/component';
import { Button } from '../../components/nodex/button/component';
import { Card, CardBody, CardSubtitle, CardTitle } from '../../components/nodex/card/component';
import { Kbd } from '../../components/nodex/code/component';
import { Details } from '../../components/nodex/details/component';
import { Progress } from '../../components/nodex/progress/component';
import { Rule } from '../../components/nodex/rule/component';
import { Status } from '../../components/nodex/status/component';
import { Textarea } from '../../components/nodex/textarea/component';
import { DualArtifactCompare } from '../../components/slide-viewer/DualArtifactCompare';
import { ApiError, apiRequest, type TicketWorkspaceResponse, type WorkspaceItemDto } from '../../lib/api';

interface DraftFormState {
  rawOverallChoice: RawOverallChoice | null;
  rawDimensionScores: DimensionScores;
  note: string;
  baseTimeMs: number;
}

const OVERALL_OPTIONS: ReadonlyArray<{
  value: RawOverallChoice;
  label: string;
  shortcut: string;
}> = [
  { value: 'left', label: 'Left Wins', shortcut: '1' },
  { value: 'tie', label: 'Tie', shortcut: '2' },
  { value: 'right', label: 'Right Wins', shortcut: '3' },
  { value: 'both_bad', label: 'Both Bad', shortcut: '4' },
];

function initialDraftFromItem(item: WorkspaceItemDto): DraftFormState {
  return {
    rawOverallChoice: item.annotation?.rawOverallChoice ?? null,
    rawDimensionScores: { ...(item.annotation?.rawDimensionScores ?? {}) },
    note: item.annotation?.note ?? '',
    baseTimeMs: item.annotation?.timeSpentMs ?? 0,
  };
}

export function AnnotateWorkspacePage() {
  const { ticketId } = useParams<{ ticketId: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const workspaceQuery = useQuery({
    queryKey: ['ticket', 'workspace', ticketId],
    enabled: Boolean(ticketId),
    queryFn: () => apiRequest<TicketWorkspaceResponse>(`/api/tickets/${ticketId}/workspace`),
  });

  const [activeIndex, setActiveIndex] = useState(0);
  const [drafts, setDrafts] = useState<Record<string, DraftFormState>>({});
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [submitSuccess, setSubmitSuccess] = useState(false);

  const itemStartTimeRef = useRef<number>(Date.now());
  const debounceTimerRef = useRef<number | null>(null);

  const workspace = workspaceQuery.data;
  const items = workspace?.items ?? [];
  const currentItem = items[activeIndex];
  const isEditable = Boolean(
    workspace && ['assigned', 'in_progress', 'rejected'].includes(workspace.ticket.status),
  );

  // Hydrate local drafts once workspace loads
  useEffect(() => {
    if (!workspace) return;
    setDrafts((prev) => {
      const next = { ...prev };
      for (const item of workspace.items) {
        if (!next[item.ticketItemId]) {
          next[item.ticketItemId] = initialDraftFromItem(item);
        }
      }
      return next;
    });
  }, [workspace]);

  // Reset per-item stopwatch when switching items
  useEffect(() => {
    itemStartTimeRef.current = Date.now();
  }, [activeIndex, ticketId]);

  const saveMutation = useMutation({
    mutationFn: async (vars: { itemId: string; draft: DraftFormState }) => {
      if (!ticketId || !vars.draft.rawOverallChoice) return;
      const elapsed = Math.max(0, Date.now() - itemStartTimeRef.current);
      const totalMs = vars.draft.baseTimeMs + elapsed;
      return apiRequest(
        `/api/tickets/${ticketId}/items/${vars.itemId}/annotation`,
        {
          method: 'PUT',
          body: JSON.stringify({
            rawOverallChoice: vars.draft.rawOverallChoice,
            rawDimensionScores: vars.draft.rawDimensionScores,
            note: vars.draft.note,
            timeSpentMs: totalMs,
            isDraft: true,
          }),
        },
      );
    },
    onMutate: () => {
      setSaveState('saving');
      setErrorMessage(null);
    },
    onSuccess: (_res, vars) => {
      setSaveState('saved');
      const elapsed = Math.max(0, Date.now() - itemStartTimeRef.current);
      itemStartTimeRef.current = Date.now();
      setDrafts((prev) => {
        const cur = prev[vars.itemId];
        if (!cur) return prev;
        return {
          ...prev,
          [vars.itemId]: { ...cur, baseTimeMs: cur.baseTimeMs + elapsed },
        };
      });
    },
    onError: (err) => {
      setSaveState('error');
      setErrorMessage(err instanceof ApiError ? err.message : 'Failed to autosave annotation');
    },
  });

  const scheduleSave = useCallback(
    (itemId: string, nextDraft: DraftFormState) => {
      if (!isEditable || !nextDraft.rawOverallChoice) return;
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
      }
      debounceTimerRef.current = window.setTimeout(() => {
        saveMutation.mutate({ itemId, draft: nextDraft });
      }, 450);
    },
    [isEditable, saveMutation],
  );

  useEffect(() => {
    return () => {
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
      }
    };
  }, []);

  const submitMutation = useMutation({
    mutationFn: async () => {
      if (!ticketId) return;
      // Flush active item before final submit
      if (currentItem) {
        const curDraft = drafts[currentItem.ticketItemId];
        if (curDraft?.rawOverallChoice) {
          await saveMutation.mutateAsync({ itemId: currentItem.ticketItemId, draft: curDraft });
        }
      }
      return apiRequest(`/api/tickets/${ticketId}/submit`, { method: 'POST' });
    },
    onSuccess: () => {
      setSubmitSuccess(true);
      setErrorMessage(null);
      void queryClient.invalidateQueries({ queryKey: ['tickets', 'annotate'] });
      void queryClient.invalidateQueries({ queryKey: ['ticket', 'workspace', ticketId] });
    },
    onError: (err) => {
      setErrorMessage(err instanceof ApiError ? err.message : 'Unable to submit ticket');
    },
  });

  const updateCurrentDraft = useCallback(
    (updater: (prev: DraftFormState) => DraftFormState) => {
      if (!currentItem || !isEditable) return;
      const itemId = currentItem.ticketItemId;
      setDrafts((prev) => {
        const base = prev[itemId] ?? initialDraftFromItem(currentItem);
        const updated = updater(base);
        scheduleSave(itemId, updated);
        return { ...prev, [itemId]: updated };
      });
    },
    [currentItem, isEditable, scheduleSave],
  );

  // Keyboard shortcuts for fast expert annotation: [ / ] change pair, 1..4 pick overall choice
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')
      ) {
        return;
      }
      if (e.key === '[' && activeIndex > 0) {
        e.preventDefault();
        setActiveIndex((i) => i - 1);
      } else if (e.key === ']' && activeIndex < items.length - 1) {
        e.preventDefault();
        setActiveIndex((i) => i + 1);
      } else if (isEditable && ['1', '2', '3', '4'].includes(e.key)) {
        const option = OVERALL_OPTIONS[Number(e.key) - 1];
        if (option) {
          e.preventDefault();
          updateCurrentDraft((prev) => ({ ...prev, rawOverallChoice: option.value }));
        }
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeIndex, items.length, isEditable, updateCurrentDraft]);

  if (workspaceQuery.isLoading) {
    return <p className="text-muted">Loading blind comparison workspace...</p>;
  }

  if (workspaceQuery.isError || !workspace || !currentItem) {
    return (
      <Alert severity="critical" title="Workspace unavailable">
        {workspaceQuery.error instanceof ApiError
          ? workspaceQuery.error.message
          : 'Ticket could not be loaded.'}
      </Alert>
    );
  }

  const requiredDimKeys = workspace.rubric.dimensions
    .filter((d) => d.required)
    .map((d) => d.key);

  const isItemComplete = (item: WorkspaceItemDto): boolean => {
    const d = drafts[item.ticketItemId] ?? initialDraftFromItem(item);
    if (!d.rawOverallChoice) return false;
    const allDimsScored = requiredDimKeys.every((key) => d.rawDimensionScores[key] !== undefined);
    if (!allDimsScored) return false;
    if (workspace.rubric.requireNote && d.note.trim().length === 0) return false;
    return true;
  };

  const completedCount = items.filter(isItemComplete).length;
  const currentDraft = drafts[currentItem.ticketItemId] ?? initialDraftFromItem(currentItem);

  return (
    <div className="space-y-6">
      {/* Header bar */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Button variant="quiet" onClick={() => navigate('/annotate')}>
              <ArrowLeft className="h-3.5 w-3.5" />
              Queue
            </Button>
            <Badge variant="outline">Ticket #{workspace.ticket.sequenceNumber}</Badge>
            <Badge variant="quiet">Rev {workspace.ticket.revision}</Badge>
            <Status
              state={
                workspace.ticket.status === 'approved'
                  ? 'done'
                  : workspace.ticket.status === 'rejected'
                    ? 'failed'
                    : 'working'
              }
            >
              {workspace.ticket.status}
            </Status>
          </div>
          <h1 className="text-[22px] font-extrabold tracking-[-0.02em] text-ink">
            {workspace.ticket.matchName}
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-4">
          <div className="w-48">
            <Progress
              label="Ticket Progress"
              value={completedCount}
              max={Math.max(1, items.length)}
              valueLabel={`${completedCount} / ${items.length}`}
            />
          </div>

          <Status
            state={
              saveState === 'saving'
                ? 'working'
                : saveState === 'saved'
                  ? 'done'
                  : saveState === 'error'
                    ? 'failed'
                    : 'idle'
            }
          >
            {saveState === 'saving'
              ? 'Saving...'
              : saveState === 'saved'
                ? 'Draft saved'
                : saveState === 'error'
                  ? 'Save failed'
                  : 'Ready'}
          </Status>

          {isEditable && (
            <Button
              disabled={submitMutation.isPending || completedCount < items.length}
              onClick={() => submitMutation.mutate()}
            >
              {submitMutation.isPending ? 'Submitting...' : 'Submit Ticket'}
            </Button>
          )}
        </div>
      </div>

      {submitSuccess && (
        <Alert severity="note" title="Ticket submitted for review">
          Your annotations have been locked for Revision {workspace.ticket.revision} and placed in the reviewer queue.
        </Alert>
      )}

      {errorMessage && (
        <Alert severity="critical" role="alert" title="Action required">
          {errorMessage}
        </Alert>
      )}

      {workspace.latestReview?.decision === 'rejected' && (
        <Alert
          severity="important"
          title={`Returned from Review (Revision ${workspace.latestReview.revision})`}
        >
          {workspace.latestReview.summaryComment}
        </Alert>
      )}

      {/* Item stepper pills */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-y border-grid py-3">
        <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Ticket pairs">
          {items.map((item, idx) => {
            const complete = isItemComplete(item);
            const flagged = Boolean(item.reviewFeedback?.flagged);
            const active = idx === activeIndex;
            return (
              <button
                key={item.ticketItemId}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveIndex(idx)}
                className={[
                  'inline-flex h-8 min-w-[36px] items-center justify-center gap-1 rounded-pill border px-2.5 text-[11px] font-semibold transition-colors duration-control',
                  active
                    ? 'border-ink bg-ink text-paper'
                    : flagged
                      ? 'border-dashed border-ink bg-paper text-ink'
                      : complete
                        ? 'border-ink bg-paper text-ink'
                        : 'border-grid bg-paper text-muted hover:border-muted hover:text-ink',
                ].join(' ')}
              >
                <span>{idx + 1}</span>
                {complete && !active && <span aria-hidden="true">·</span>}
                {flagged && <span className="text-[9px] uppercase">!</span>}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2">
          <span className="hidden items-center gap-1 text-[10.5px] text-muted md:inline-flex">
            Pairs <Kbd>[</Kbd> <Kbd>]</Kbd>
          </span>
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
            disabled={activeIndex >= items.length - 1}
            onClick={() => setActiveIndex((i) => i + 1)}
          >
            Next Pair
            <ChevronRight className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>

      {/* Collapsible Task & Prompt Brief */}
      <Details
        open
        summary={`Pair ${activeIndex + 1} of ${items.length} — ${currentItem.task.title}`}
        meta={`${currentItem.task.domain} · ${currentItem.task.category}`}
      >
        <p className="max-w-4xl text-[12px] leading-[1.65] text-ink">{currentItem.promptText}</p>
        {currentItem.reviewFeedback?.flagged && (
          <Alert severity="critical" title="Reviewer flagged this pair" className="mt-3">
            {currentItem.reviewFeedback.comment}
          </Alert>
        )}
      </Details>

      {/* Side-by-side Blind Slide Viewer */}
      <DualArtifactCompare
        resetKey={currentItem.ticketItemId}
        left={
          currentItem.leftArtifact
            ? {
                title: 'Side Left',
                subtitle: 'Model identity hidden',
                preview: currentItem.leftArtifact.preview,
                highlighted: currentDraft.rawOverallChoice === 'left',
              }
            : null
        }
        right={
          currentItem.rightArtifact
            ? {
                title: 'Side Right',
                subtitle: 'Model identity hidden',
                preview: currentItem.rightArtifact.preview,
                highlighted: currentDraft.rawOverallChoice === 'right',
              }
            : null
        }
      />

      {/* Multi-Dimensional Rubric & Overall Decision Dock */}
      <Card>
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <CardTitle>{workspace.rubric.name}</CardTitle>
            <CardSubtitle>
              Score each rubric dimension on the 5-point relative scale, then choose an overall winner.
            </CardSubtitle>
          </div>
          <span className="text-[9.5px] font-medium uppercase tracking-[0.08em] text-muted">
            L++ = Left Much Better · Tie = Equal · R++ = Right Much Better
          </span>
        </div>

        <CardBody className="space-y-6">
          <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
            {workspace.rubric.dimensions.map((dim) => {
              const selectedScore = currentDraft.rawDimensionScores[dim.key];
              return (
                <div key={dim.key} className="space-y-2 border-b border-grid pb-4">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-[12px] font-bold text-ink">
                      {dim.label}
                      {dim.required && <span className="ml-1 text-muted">*</span>}
                    </span>
                    <span className="text-[10px] uppercase tracking-[0.08em] text-muted">
                      {selectedScore !== undefined
                        ? RELATIVE_5PT_LABELS.find((l) => l.value === selectedScore)?.label
                        : 'Unscored'}
                    </span>
                  </div>
                  <p className="text-[11px] text-muted">{dim.description}</p>
                  <div
                    className="grid grid-cols-5 gap-1.5 pt-1"
                    role="radiogroup"
                    aria-label={dim.label}
                  >
                    {RELATIVE_5PT_LABELS.map((opt) => {
                      const active = selectedScore === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          role="radio"
                          aria-checked={active}
                          disabled={!isEditable}
                          onClick={() =>
                            updateCurrentDraft((prev) => ({
                              ...prev,
                              rawDimensionScores: {
                                ...prev.rawDimensionScores,
                                [dim.key]: opt.value as RelativeScore,
                              },
                            }))
                          }
                          className={[
                            'rounded-pill border py-1.5 text-[11px] font-semibold transition-colors duration-control disabled:opacity-50',
                            active
                              ? 'border-ink bg-ink text-paper'
                              : 'border-grid bg-paper text-ink hover:border-ink',
                          ].join(' ')}
                        >
                          {opt.short}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>

          <Rule />

          {/* Overall Winner Choice */}
          <div className="space-y-2.5">
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-[12px] font-bold uppercase tracking-[0.06em] text-ink">
                Overall Preference *
              </span>
              <span className="text-[10.5px] text-muted">
                Shortcuts <Kbd>1</Kbd>–<Kbd>4</Kbd>
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4" role="radiogroup" aria-label="Overall preference">
              {OVERALL_OPTIONS.map((opt) => {
                const active = currentDraft.rawOverallChoice === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    disabled={!isEditable}
                    onClick={() =>
                      updateCurrentDraft((prev) => ({ ...prev, rawOverallChoice: opt.value }))
                    }
                    className={[
                      'flex items-center justify-between rounded-pill border px-4 py-2.5 text-[12px] font-semibold transition-colors duration-control disabled:opacity-50',
                      active
                        ? 'border-ink bg-ink text-paper'
                        : 'border-grid bg-paper text-ink hover:border-ink',
                    ].join(' ')}
                  >
                    <span>{opt.label}</span>
                    <span className={active ? 'text-on-dark-muted' : 'text-muted'}>
                      {opt.shortcut}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Rationale Note */}
          <Textarea
            label={
              workspace.rubric.requireNote
                ? 'Rationale Note (required)'
                : 'Rationale Note (optional, cite slide numbers e.g. Slide 2)'
            }
            placeholder="Summarize why one deck outperformed the other on aesthetics, hierarchy, or prompt fidelity..."
            rows={3}
            disabled={!isEditable}
            value={currentDraft.note}
            count={`${currentDraft.note.length} / 4000`}
            onChange={(e) =>
              updateCurrentDraft((prev) => ({ ...prev, note: e.target.value }))
            }
          />

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <Button
              variant="outline"
              disabled={activeIndex <= 0}
              onClick={() => setActiveIndex((i) => i - 1)}
            >
              Previous Pair
            </Button>

            <div className="flex items-center gap-2">
              {isEditable && currentDraft.rawOverallChoice && (
                <Button
                  variant="outline"
                  disabled={saveMutation.isPending}
                  onClick={() =>
                    saveMutation.mutate({ itemId: currentItem.ticketItemId, draft: currentDraft })
                  }
                >
                  Save Draft
                </Button>
              )}

              {activeIndex < items.length - 1 ? (
                <Button
                  onClick={() => {
                    if (isEditable && currentDraft.rawOverallChoice) {
                      saveMutation.mutate({ itemId: currentItem.ticketItemId, draft: currentDraft });
                    }
                    setActiveIndex((i) => i + 1);
                  }}
                >
                  Save & Next Pair
                </Button>
              ) : (
                isEditable && (
                  <Button
                    disabled={submitMutation.isPending || completedCount < items.length}
                    onClick={() => submitMutation.mutate()}
                  >
                    Submit Completed Ticket
                  </Button>
                )
              )}
            </div>
          </div>
        </CardBody>
      </Card>
    </div>
  );
}
