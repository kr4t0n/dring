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
import { Card, CardBody, CardTitle } from '../../components/nodex/card/component';
import { Kbd } from '../../components/nodex/code/component';
import { Details } from '../../components/nodex/details/component';
import { Progress } from '../../components/nodex/progress/component';
import { Rule } from '../../components/nodex/rule/component';
import { Status } from '../../components/nodex/status/component';
import { Textarea } from '../../components/nodex/textarea/component';
import { DualArtifactCompare } from '../../components/slide-viewer/DualArtifactCompare';
import { TicketWorkspaceSkeleton } from '../../components/ui/Skeleton';
import {
  ApiError,
  apiRequest,
  type TicketWorkspaceResponse,
  type WorkspaceItemDto,
} from '../../lib/api';
import { useI18n } from '../../lib/i18n';
import { formatDeadlineMeta } from '../../lib/schedule';

interface DraftFormState {
  rawOverallChoice: RawOverallChoice | null;
  rawDimensionScores: DimensionScores;
  note: string;
  baseTimeMs: number;
}

const OVERALL_OPTIONS: ReadonlyArray<{
  value: RawOverallChoice;
  shortcut: string;
}> = [
  { value: 'left', shortcut: '1' },
  { value: 'tie', shortcut: '2' },
  { value: 'right', shortcut: '3' },
  { value: 'both_bad', shortcut: '4' },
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
  const {
    t,
    tTicketStatus,
    tCategory,
    tChoice,
    tRelativeScore,
    tRubricName,
    tRubricDimension,
    formatDateTime,
  } = useI18n();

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
  const [showValidation, setShowValidation] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const itemStartTimeRef = useRef<number>(Date.now());
  const debounceTimerRef = useRef<number | null>(null);
  const draftsRef = useRef<Record<string, DraftFormState>>(drafts);
  draftsRef.current = drafts;

  const workspace = workspaceQuery.data;
  const items = workspace?.items ?? [];
  const currentItem = items[activeIndex];

  const matchEndsAt = workspace?.ticket.matchEndsAt ?? null;
  useEffect(() => {
    if (!matchEndsAt) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 15_000);
    return () => window.clearInterval(id);
  }, [matchEndsAt]);

  const matchEndMs = matchEndsAt ? Date.parse(matchEndsAt) : null;
  const deadlinePassedForUnsubmitted = Boolean(
    workspace &&
      ['assigned', 'in_progress'].includes(workspace.ticket.status) &&
      matchEndMs !== null &&
      !Number.isNaN(matchEndMs) &&
      nowMs >= matchEndMs,
  );
  const isEditable = Boolean(
    workspace &&
      ['assigned', 'in_progress', 'rejected'].includes(workspace.ticket.status) &&
      !deadlinePassedForUnsubmitted,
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

  // Reset per-item stopwatch and validation state when switching items
  useEffect(() => {
    itemStartTimeRef.current = Date.now();
    setShowValidation(false);
  }, [activeIndex, ticketId]);

  const saveMutation = useMutation({
    mutationFn: async (vars: { itemId: string; draft: DraftFormState }) => {
      if (!ticketId || !vars.draft.rawOverallChoice) return;
      const elapsed = Math.max(0, Date.now() - itemStartTimeRef.current);
      const totalMs = vars.draft.baseTimeMs + elapsed;
      return apiRequest(`/api/tickets/${ticketId}/items/${vars.itemId}/annotation`, {
        method: 'PUT',
        body: JSON.stringify({
          rawOverallChoice: vars.draft.rawOverallChoice,
          rawDimensionScores: vars.draft.rawDimensionScores,
          note: vars.draft.note,
          timeSpentMs: totalMs,
          isDraft: true,
        }),
      });
    },
    onMutate: () => {
      setSaveState('saving');
    },
    onSuccess: (_res, vars) => {
      setSaveState('saved');
      setErrorMessage(null);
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
      setErrorMessage(err instanceof ApiError ? err.message : t('workspace.autosaveError'));
      if (err instanceof ApiError && err.status === 409) {
        void queryClient.invalidateQueries({ queryKey: ['ticket', 'workspace', ticketId] });
        void queryClient.invalidateQueries({ queryKey: ['tickets', 'annotate'] });
      }
    },
  });

  const saveMutateRef = useRef(saveMutation.mutate);
  saveMutateRef.current = saveMutation.mutate;

  const scheduleSave = useCallback(
    (itemId: string, nextDraft: DraftFormState) => {
      if (!isEditable || !nextDraft.rawOverallChoice) return;
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
      }
      debounceTimerRef.current = window.setTimeout(() => {
        saveMutateRef.current({ itemId, draft: nextDraft });
      }, 450);
    },
    [isEditable],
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
      setErrorMessage(err instanceof ApiError ? err.message : t('workspace.submitError'));
      if (err instanceof ApiError && err.status === 409) {
        void queryClient.invalidateQueries({ queryKey: ['ticket', 'workspace', ticketId] });
        void queryClient.invalidateQueries({ queryKey: ['tickets', 'annotate'] });
      }
    },
  });

  const updateCurrentDraft = useCallback(
    (updater: (prev: DraftFormState) => DraftFormState) => {
      if (!currentItem || !isEditable) return;
      const itemId = currentItem.ticketItemId;
      const base = draftsRef.current[itemId] ?? initialDraftFromItem(currentItem);
      const updated = updater(base);
      draftsRef.current = { ...draftsRef.current, [itemId]: updated };
      setDrafts((prev) => ({ ...prev, [itemId]: updated }));
      scheduleSave(itemId, updated);
    },
    [currentItem, isEditable, scheduleSave],
  );

  // Keyboard shortcuts for fast expert annotation: [ / ] change pair, 1..4 pick overall choice
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (document.querySelector('dialog[open]')) return;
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
    return <TicketWorkspaceSkeleton label={t('workspace.loading')} />;
  }

  if (workspaceQuery.isError || !workspace || !currentItem) {
    return (
      <Alert severity="critical" title={t('workspace.unavailableTitle')}>
        {workspaceQuery.error instanceof ApiError
          ? workspaceQuery.error.message
          : t('workspace.ticketLoadError')}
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

  const missingDimensions = workspace.rubric.dimensions
    .filter((dim) => dim.required && currentDraft.rawDimensionScores[dim.key] === undefined)
    .map((dim) => ({
      key: dim.key,
      label: tRubricDimension(dim.key, dim.label, dim.description).label,
    }));
  const missingOverall = !currentDraft.rawOverallChoice;
  const missingNote = workspace.rubric.requireNote && currentDraft.note.trim().length === 0;
  const missingFieldLabels = [
    ...missingDimensions.map((d) => d.label),
    ...(missingOverall ? [t('workspace.overallPreference')] : []),
    ...(missingNote ? [t('workspace.rationaleFieldName')] : []),
  ];
  const isCurrentItemComplete = missingFieldLabels.length === 0;

  async function handleSaveAndNext() {
    if (!currentItem) return;
    if (!isEditable) {
      setActiveIndex((i) => Math.min(i + 1, items.length - 1));
      return;
    }
    if (!isCurrentItemComplete) {
      setShowValidation(true);
      return;
    }
    setShowValidation(false);
    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    try {
      await saveMutation.mutateAsync({
        itemId: currentItem.ticketItemId,
        draft: currentDraft,
      });
      setActiveIndex((i) => Math.min(i + 1, items.length - 1));
    } catch {
      // Save error is displayed via saveMutation.onError
    }
  }

  return (
    <div className="space-y-6">
      {/* Header bar */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Button variant="quiet" onClick={() => navigate('/annotate')}>
              <ArrowLeft className="h-3.5 w-3.5" />
              {t('workspace.queue')}
            </Button>
            <Badge variant="outline">
              {t('common.ticketNumber', { num: workspace.ticket.sequenceNumber })}
            </Badge>
            <Badge variant="quiet">{t('common.rev', { rev: workspace.ticket.revision })}</Badge>
            <Status
              state={
                workspace.ticket.status === 'approved'
                  ? 'done'
                  : workspace.ticket.status === 'rejected'
                    ? 'failed'
                    : workspace.ticket.status === 'aborted' ||
                        workspace.ticket.status === 'dropped'
                      ? 'idle'
                      : 'working'
              }
            >
              {tTicketStatus(workspace.ticket.status)}
            </Status>
          </div>
          <h1 className="text-[22px] font-extrabold tracking-[-0.02em] text-ink">
            {workspace.ticket.matchName}
          </h1>
          {(() => {
            if (!workspace.ticket.matchEndsAt) return null;
            if (
              workspace.ticket.status === 'approved' ||
              workspace.ticket.status === 'aborted' ||
              workspace.ticket.status === 'dropped'
            ) {
              return null;
            }
            const deadline = formatDeadlineMeta(
              workspace.ticket.matchEndsAt,
              nowMs,
              t,
              formatDateTime,
            );
            if (!deadline) return null;
            if (workspace.ticket.status === 'rejected' && deadline.expired) {
              return (
                <p className="font-mono text-[11px] text-muted">
                  {t('workspace.revisionAfterDeadlineNotice', {
                    time: formatDateTime(workspace.ticket.matchEndsAt),
                  })}
                </p>
              );
            }
            return (
              <p
                className={[
                  'font-mono text-[11px]',
                  deadline.expired ? 'font-semibold text-ink' : 'text-muted',
                ].join(' ')}
              >
                {deadline.label}
              </p>
            );
          })()}
        </div>

        <div className="flex flex-wrap items-center gap-4">
          <div className="w-48">
            <Progress
              label={t('workspace.ticketProgress')}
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
              ? t('workspace.saving')
              : saveState === 'saved'
                ? t('workspace.draftSaved')
                : saveState === 'error'
                  ? t('workspace.saveFailed')
                  : t('workspace.ready')}
          </Status>

          {isEditable && (
            <Button
              disabled={submitMutation.isPending || completedCount < items.length}
              onClick={() => submitMutation.mutate()}
            >
              {submitMutation.isPending ? t('workspace.submitting') : t('workspace.submitTicket')}
            </Button>
          )}
        </div>
      </div>

      {submitSuccess && (
        <Alert severity="note" title={t('workspace.submittedTitle')}>
          {t('workspace.submittedBody', { rev: workspace.ticket.revision })}
        </Alert>
      )}

      {errorMessage && (
        <Alert severity="critical" role="alert" title={t('workspace.actionRequired')}>
          {errorMessage}
        </Alert>
      )}

      {workspace.latestReview?.decision === 'rejected' && (
        <Alert
          severity="important"
          title={t('workspace.returnedTitle', { rev: workspace.latestReview.revision })}
        >
          {workspace.latestReview.summaryComment}
        </Alert>
      )}

      {workspace.ticket.status === 'aborted' && (
        <Alert severity="note" title={t('workspace.abortedTitle')}>
          {workspace.latestReview?.summaryComment || t('workspace.abortedBody')}
        </Alert>
      )}

      {workspace.ticket.status === 'dropped' && (
        <Alert severity="note" title={t('workspace.droppedTitle')}>
          {t('workspace.droppedBody')}
        </Alert>
      )}

      {deadlinePassedForUnsubmitted && (
        <Alert severity="important" title={t('workspace.deadlinePassedTitle')}>
          {t('workspace.deadlinePassedBody')}
        </Alert>
      )}

      {/* Item stepper pills */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-y border-grid py-3">
        <div
          className="flex flex-wrap items-center gap-1.5"
          role="tablist"
          aria-label={t('workspace.ticketPairsAria')}
        >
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
            {t('workspace.pairs')} <Kbd>[</Kbd> <Kbd>]</Kbd>
          </span>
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
            disabled={activeIndex >= items.length - 1}
            onClick={() => setActiveIndex((i) => i + 1)}
          >
            {t('workspace.nextPair')}
            <ChevronRight className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>

      {/* Collapsible Task & Prompt Brief */}
      <Details
        open
        summary={t('workspace.pairSummary', {
          current: activeIndex + 1,
          total: items.length,
          title: currentItem.task.title,
        })}
        meta={`${currentItem.task.domain} · ${tCategory(currentItem.task.category)}`}
      >
        <p className="max-w-4xl text-[12px] leading-[1.65] text-ink">{currentItem.promptText}</p>
        {currentItem.reviewFeedback?.flagged && (
          <Alert severity="critical" title={t('workspace.reviewerFlaggedTitle')} className="mt-3">
            {currentItem.reviewFeedback.comment.trim() || t('workspace.reviewerFlaggedNoReason')}
          </Alert>
        )}
      </Details>

      {/* Side-by-side Blind Slide Viewer */}
      <DualArtifactCompare
        resetKey={currentItem.ticketItemId}
        left={
          currentItem.leftArtifact
            ? {
                title: t('common.sideLeft'),
                preview: currentItem.leftArtifact.preview,
                highlighted: currentDraft.rawOverallChoice === 'left',
              }
            : null
        }
        right={
          currentItem.rightArtifact
            ? {
                title: t('common.sideRight'),
                preview: currentItem.rightArtifact.preview,
                highlighted: currentDraft.rawOverallChoice === 'right',
              }
            : null
        }
      />

      {/* Multi-Dimensional Rubric & Overall Decision Dock */}
      <Card>
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <CardTitle>{tRubricName(workspace.rubric.name)}</CardTitle>
          <span className="text-[9.5px] font-medium uppercase tracking-[0.08em] text-muted">
            {t('rubric.scaleLegend')}
          </span>
        </div>

        <CardBody className="space-y-6">
          <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
            {workspace.rubric.dimensions.map((dim) => {
              const localizedDim = tRubricDimension(dim.key, dim.label, dim.description);
              const selectedScore = currentDraft.rawDimensionScores[dim.key];
              const isDimMissing = showValidation && dim.required && selectedScore === undefined;
              return (
                <div
                  key={dim.key}
                  className={[
                    'space-y-2 border-b pb-4 transition-colors duration-control',
                    isDimMissing ? 'border-ink' : 'border-grid',
                  ].join(' ')}
                >
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-[12px] font-bold text-ink">
                      {localizedDim.label}
                      {dim.required && <span className="ml-1 text-muted">*</span>}
                    </span>
                    <span
                      className={[
                        'text-[10px] uppercase tracking-[0.08em]',
                        isDimMissing ? 'font-bold text-ink' : 'text-muted',
                      ].join(' ')}
                    >
                      {selectedScore !== undefined
                        ? tRelativeScore(selectedScore).label
                        : isDimMissing
                          ? t('workspace.fieldRequired')
                          : t('common.unscored')}
                    </span>
                  </div>
                  <p className="text-[11px] text-muted">{localizedDim.description}</p>
                  <div
                    className="grid grid-cols-5 gap-1.5 pt-1"
                    role="radiogroup"
                    aria-label={localizedDim.label}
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
                              : isDimMissing
                                ? 'border-dashed border-ink bg-paper text-ink'
                                : 'border-grid bg-paper text-ink hover:border-ink',
                          ].join(' ')}
                        >
                          {tRelativeScore(opt.value).short}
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
                {t('workspace.overallPreference')} *
              </span>
              <div className="flex items-center gap-3">
                {showValidation && missingOverall && (
                  <span className="text-[10px] font-bold uppercase tracking-[0.08em] text-ink">
                    {t('workspace.fieldRequired')}
                  </span>
                )}
                <span className="text-[10.5px] text-muted">
                  {t('workspace.shortcuts')} <Kbd>1</Kbd>–<Kbd>4</Kbd>
                </span>
              </div>
            </div>

            <div
              className="grid grid-cols-2 gap-2.5 sm:grid-cols-4"
              role="radiogroup"
              aria-label={t('workspace.overallPreferenceAria')}
            >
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
                        : showValidation && missingOverall
                          ? 'border-dashed border-ink bg-paper text-ink'
                          : 'border-grid bg-paper text-ink hover:border-ink',
                    ].join(' ')}
                  >
                    <span>{tChoice(opt.value)}</span>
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
                ? t('workspace.rationaleRequired')
                : t('workspace.rationaleOptional')
            }
            placeholder={t('workspace.rationalePlaceholder')}
            rows={3}
            disabled={!isEditable}
            value={currentDraft.note}
            error={showValidation && missingNote ? t('workspace.rationaleRequiredError') : undefined}
            count={`${currentDraft.note.length} / 4000`}
            onChange={(e) =>
              updateCurrentDraft((prev) => ({ ...prev, note: e.target.value }))
            }
          />

          {showValidation && missingFieldLabels.length > 0 && (
            <Alert severity="important" role="alert" title={t('workspace.validationTitle')}>
              {t('workspace.validationBody', {
                fields: missingFieldLabels.join(t('workspace.fieldListSeparator')),
              })}
            </Alert>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <Button
              variant="outline"
              disabled={activeIndex <= 0}
              onClick={() => setActiveIndex((i) => i - 1)}
            >
              {t('workspace.previousPair')}
            </Button>

            <div className="flex items-center gap-2">
              {isEditable && (
                <Button
                  variant="outline"
                  disabled={!currentDraft.rawOverallChoice || saveMutation.isPending}
                  onClick={() => {
                    if (debounceTimerRef.current !== null) {
                      window.clearTimeout(debounceTimerRef.current);
                      debounceTimerRef.current = null;
                    }
                    saveMutation.mutate({ itemId: currentItem.ticketItemId, draft: currentDraft });
                  }}
                >
                  {t('workspace.saveDraft')}
                </Button>
              )}

              {activeIndex < items.length - 1 ? (
                <Button
                  disabled={saveMutation.isPending}
                  onClick={() => void handleSaveAndNext()}
                >
                  {isEditable ? t('workspace.saveAndNextPair') : t('workspace.nextPair')}
                </Button>
              ) : (
                isEditable && (
                  <Button
                    disabled={submitMutation.isPending || completedCount < items.length}
                    onClick={() => submitMutation.mutate()}
                  >
                    {t('workspace.submitCompletedTicket')}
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
