import type { CanonicalOverallChoice } from '@dring/shared';
import { useQuery } from '@tanstack/react-query';
import { ExternalLink, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Alert } from '../../components/nodex/alert/component';
import { Badge } from '../../components/nodex/badge/component';
import { Button } from '../../components/nodex/button/component';
import { Dialog } from '../../components/nodex/dialog/component';
import { Rule } from '../../components/nodex/rule/component';
import { DualArtifactCompare } from '../../components/slide-viewer/DualArtifactCompare';
import { ContestedPairSkeleton } from '../../components/ui/Skeleton';
import {
  apiRequest,
  type AdminPairAnnotationDto,
  type AdminPairInspectResponse,
  type ContestedPairRowDto,
} from '../../lib/api';
import { useI18n } from '../../lib/i18n';

type VoteFilterMode = 'all' | CanonicalOverallChoice;

function formatCanonicalDimScore(score: number): string {
  if (score <= -2) return 'A++';
  if (score === -1) return 'A+';
  if (score === 0) return '=';
  if (score === 1) return 'B+';
  return 'B++';
}

function formatDurationMs(ms: number, locale: 'en' | 'zh'): string {
  const sec = Math.round(ms / 1000);
  if (!sec || sec <= 0) return '—';
  if (sec < 60) return locale === 'zh' ? `${sec}秒` : `${sec}s`;
  const mins = Math.floor(sec / 60);
  const rem = sec % 60;
  if (locale === 'zh') return rem > 0 ? `${mins}分${rem}秒` : `${mins}分`;
  return rem > 0 ? `${mins}m ${rem}s` : `${mins}m`;
}

export interface ContestedPairDialogProps {
  pair: ContestedPairRowDto | null;
  includeUnapproved: boolean;
  onClose: () => void;
}

export function ContestedPairDialog({
  pair,
  includeUnapproved,
  onClose,
}: ContestedPairDialogProps) {
  const { t, locale, tTicketStatus, tRubricDimension } = useI18n();
  const [voteFilter, setVoteFilter] = useState<VoteFilterMode>('all');

  useEffect(() => {
    setVoteFilter('all');
  }, [pair?.matchPairId]);

  const pairQuery = useQuery({
    queryKey: ['admin-analytics-pair', pair?.matchPairId ?? null, includeUnapproved],
    enabled: Boolean(pair),
    queryFn: () => {
      const params = new URLSearchParams();
      params.set('includeUnapproved', String(includeUnapproved));
      return apiRequest<AdminPairInspectResponse>(
        `/api/admin/analytics/pairs/${pair!.matchPairId}?${params.toString()}`,
      );
    },
  });

  const detail = pairQuery.data;

  const annotationCounts = useMemo(() => {
    const list = detail?.annotations ?? [];
    return {
      all: list.length,
      A: list.filter((a) => a.canonicalOverallChoice === 'A').length,
      B: list.filter((a) => a.canonicalOverallChoice === 'B').length,
      tie: list.filter((a) => a.canonicalOverallChoice === 'tie').length,
      both_bad: list.filter((a) => a.canonicalOverallChoice === 'both_bad').length,
    };
  }, [detail?.annotations]);

  const filteredAnnotations = useMemo(() => {
    const list = detail?.annotations ?? [];
    if (voteFilter === 'all') return list;
    return list.filter((a) => a.canonicalOverallChoice === voteFilter);
  }, [detail?.annotations, voteFilter]);

  function voteLabel(choice: CanonicalOverallChoice): string {
    switch (choice) {
      case 'A':
        return t('adminAnalytics.pairInspectVoteA');
      case 'B':
        return t('adminAnalytics.pairInspectVoteB');
      case 'tie':
        return t('choice.tie');
      case 'both_bad':
        return t('choice.both_bad');
    }
  }

  function renderDimensionChips(ann: AdminPairAnnotationDto) {
    const dims = detail?.rubric.dimensions ?? [];
    const entries = dims
      .map((dim) => {
        const val = ann.canonicalDimensionScores[dim.key];
        if (typeof val !== 'number') return null;
        const localized = tRubricDimension(dim.key, dim.label, dim.description);
        return { key: dim.key, label: localized.shortLabel, score: val };
      })
      .filter((x): x is { key: string; label: string; score: number } => x !== null);

    if (entries.length === 0) return null;

    return (
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        {entries.map((e) => (
          <span
            key={e.key}
            className="inline-flex items-center gap-1 rounded-[6px] border border-grid px-2 py-0.5 font-mono text-[10px] text-muted"
          >
            <span>{e.label}</span>
            <span className={e.score !== 0 ? 'font-bold text-ink' : 'text-muted'}>
              {formatCanonicalDimScore(e.score)}
            </span>
          </span>
        ))}
      </div>
    );
  }

  const titleText = pair ? `${pair.modelAName} vs. ${pair.modelBName}` : '';
  const descriptionText = pair
    ? `${pair.domain} · ${pair.matchName} · ${t('adminAnalytics.pairInspectConsensusLabel', {
        pct: `${pair.consensusPct.toFixed(1)}%`,
        raters: pair.raterCount,
      })}`
    : undefined;

  return (
    <Dialog
      open={Boolean(pair)}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      wide
      className="max-h-[92vh] w-[min(1320px,calc(100vw-48px))] max-w-none overflow-y-auto"
      title={titleText}
      description={descriptionText}
      actions={
        <div className="flex w-full flex-wrap items-center justify-between gap-3">
          {detail ? (
            <Link
              to={`/gallery/prompts/${detail.prompt.id}`}
              onClick={onClose}
              className="inline-flex items-center gap-1.5 text-[11px] font-medium text-ink underline underline-offset-4 hover:text-muted"
            >
              <span>{t('adminAnalytics.pairInspectOpenGallery')}</span>
              <ExternalLink className="h-3.5 w-3.5" />
            </Link>
          ) : (
            <div />
          )}
          <Button variant="solid" onClick={onClose}>
            {t('common.close')}
          </Button>
        </div>
      }
    >
      {pair && (
        <div className="mt-2 space-y-5">
          <Button
            variant="outline"
            className="absolute right-6 top-6 h-[30px] w-[30px] p-0"
            aria-label={t('common.close')}
            title={t('common.close')}
            onClick={onClose}
          >
            <X className="h-3.5 w-3.5" />
          </Button>

          {pairQuery.isError && (
            <Alert severity="important" title={t('adminAnalytics.pairInspectErrorTitle')}>
              {pairQuery.error instanceof Error
                ? pairQuery.error.message
                : t('adminAnalytics.pairInspectErrorFallback')}
            </Alert>
          )}

          {pairQuery.isLoading ? (
            <ContestedPairSkeleton label={t('adminAnalytics.pairInspectLoading')} />
          ) : detail ? (
            <>
              {/* Prompt + Canonical Vote Split */}
              <div className="rounded-card border border-grid p-4">
                <div className="space-y-1.5">
                  <p className="text-[9.5px] font-bold uppercase tracking-[0.1em] text-muted">
                    {t('adminAnalytics.pairInspectPromptLabel', {
                      version: detail.prompt.version,
                    })}{' '}
                    · {detail.task.domain}
                  </p>
                  <p className="text-[13px] font-semibold text-ink">{detail.task.title}</p>
                  {detail.prompt.promptText &&
                    detail.prompt.promptText.trim() !== detail.task.title.trim() && (
                      <p className="whitespace-pre-wrap text-[12px] leading-relaxed text-muted">
                        {detail.prompt.promptText}
                      </p>
                    )}
                </div>

                {/* Canonical Vote Split Summary */}
                <div className="mt-4 grid grid-cols-2 gap-2 border-t border-grid pt-3 sm:grid-cols-4">
                  <div className="rounded-[8px] border border-grid px-3 py-2">
                    <p
                      className="truncate text-[9.5px] font-medium uppercase tracking-[0.08em] text-muted"
                      title={detail.artifactA.model.name}
                    >
                      {t('adminAnalytics.pairInspectModelAVotes', {
                        model: detail.artifactA.model.name,
                      })}
                    </p>
                    <p className="mt-0.5 font-mono text-[16px] font-bold text-ink">
                      {detail.voteSummary.votesA}
                    </p>
                  </div>
                  <div className="rounded-[8px] border border-grid px-3 py-2">
                    <p
                      className="truncate text-[9.5px] font-medium uppercase tracking-[0.08em] text-muted"
                      title={detail.artifactB.model.name}
                    >
                      {t('adminAnalytics.pairInspectModelBVotes', {
                        model: detail.artifactB.model.name,
                      })}
                    </p>
                    <p className="mt-0.5 font-mono text-[16px] font-bold text-ink">
                      {detail.voteSummary.votesB}
                    </p>
                  </div>
                  <div className="rounded-[8px] border border-grid px-3 py-2">
                    <p className="text-[9.5px] font-medium uppercase tracking-[0.08em] text-muted">
                      {t('choice.tie')}
                    </p>
                    <p className="mt-0.5 font-mono text-[16px] font-bold text-ink">
                      {detail.voteSummary.votesTie}
                    </p>
                  </div>
                  <div className="rounded-[8px] border border-grid px-3 py-2">
                    <p className="text-[9.5px] font-medium uppercase tracking-[0.08em] text-muted">
                      {t('choice.both_bad')}
                    </p>
                    <p className="mt-0.5 font-mono text-[16px] font-bold text-ink">
                      {detail.voteSummary.votesBothBad}
                    </p>
                  </div>
                </div>
              </div>

              {/* Side-by-Side Artifact A vs. Artifact B Comparison */}
              <DualArtifactCompare
                resetKey={detail.matchPairId}
                enableKeyboardNav={Boolean(pair)}
                left={{
                  title: `A · ${detail.artifactA.model.name}`,
                  badge: t('common.trial', { trial: detail.artifactA.trial }),
                  subtitle: `${detail.artifactA.model.provider} (${detail.artifactA.model.version})`,
                  preview: detail.artifactA.preview,
                  highlighted: detail.voteSummary.votesA > detail.voteSummary.votesB,
                }}
                right={{
                  title: `B · ${detail.artifactB.model.name}`,
                  badge: t('common.trial', { trial: detail.artifactB.trial }),
                  subtitle: `${detail.artifactB.model.provider} (${detail.artifactB.model.version})`,
                  preview: detail.artifactB.preview,
                  highlighted: detail.voteSummary.votesB > detail.voteSummary.votesA,
                }}
              />

              <Rule />

              {/* Annotator Votes & Rationales */}
              <div className="space-y-3">
                <div className="flex flex-wrap items-end justify-between gap-3">
                  <div>
                    <h3 className="text-[14px] font-bold text-ink">
                      {t('adminAnalytics.pairInspectVotesHeading', {
                        count: detail.annotations.length,
                      })}
                    </h3>
                    <p className="mt-0.5 text-[11.5px] text-muted">
                      {t('adminAnalytics.pairInspectVotesSubtitle')}
                    </p>
                  </div>

                  <div
                    role="group"
                    aria-label={t('adminAnalytics.pairInspectVotesHeading', {
                      count: detail.annotations.length,
                    })}
                    className="inline-flex flex-wrap items-center rounded-pill border border-grid p-0.5"
                  >
                    {(
                      [
                        ['all', t('adminAnalytics.pairInspectFilterAll', { count: annotationCounts.all })],
                        ['A', t('adminAnalytics.pairInspectFilterA', { count: annotationCounts.A })],
                        ['B', t('adminAnalytics.pairInspectFilterB', { count: annotationCounts.B })],
                        ['tie', t('adminAnalytics.pairInspectFilterTie', { count: annotationCounts.tie })],
                        [
                          'both_bad',
                          t('adminAnalytics.pairInspectFilterBothBad', {
                            count: annotationCounts.both_bad,
                          }),
                        ],
                      ] as const
                    ).map(([mode, label]) => (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => setVoteFilter(mode)}
                        className={[
                          'rounded-pill px-2.5 py-1 text-[11px] font-semibold transition-colors duration-control',
                          voteFilter === mode ? 'bg-ink text-paper' : 'text-muted hover:text-ink',
                        ].join(' ')}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                {filteredAnnotations.length === 0 ? (
                  <p className="py-3 text-[12px] text-muted">
                    {t('adminAnalytics.pairInspectNoVotesMatch')}
                  </p>
                ) : (
                  <div className="divide-y divide-grid rounded-card border border-grid">
                    {filteredAnnotations.map((ann) => (
                      <div key={ann.id} className="px-4 py-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-[12.5px] font-semibold text-ink">
                              {ann.annotator.name}
                            </span>
                            <Badge
                              variant={
                                ann.canonicalOverallChoice === 'A' ||
                                ann.canonicalOverallChoice === 'B'
                                  ? 'solid'
                                  : 'outline'
                              }
                            >
                              {voteLabel(ann.canonicalOverallChoice)}
                            </Badge>
                            {ann.isConsistencyCheck && (
                              <Badge variant="outline">
                                {t('adminAnalytics.pairInspectSwapCheck')}
                              </Badge>
                            )}
                            <span className="font-mono text-[10.5px] text-muted">
                              {ann.displayOrder === 'AB'
                                ? t('adminAnalytics.pairInspectShownAB')
                                : t('adminAnalytics.pairInspectShownBA')}
                            </span>
                          </div>

                          <div className="flex flex-wrap items-center gap-3 font-mono text-[10.5px] text-muted">
                            <span>{formatDurationMs(ann.timeSpentMs, locale)}</span>
                            <span>{tTicketStatus(ann.ticketStatus)}</span>
                            <Link
                              to={`/review/${ann.ticketId}`}
                              state={{ from: '/admin' }}
                              onClick={onClose}
                              className="text-ink underline underline-offset-4 hover:text-muted"
                            >
                              {t('adminAnalytics.pairInspectOpenTicket', {
                                seq: ann.ticketSequenceNumber,
                                rev: ann.revision,
                              })}
                            </Link>
                          </div>
                        </div>

                        {renderDimensionChips(ann)}

                        <p
                          className={
                            ann.note.trim().length > 0
                              ? 'mt-2 whitespace-pre-wrap text-[12px] leading-relaxed text-ink'
                              : 'mt-2 text-[11.5px] italic text-muted'
                          }
                        >
                          {ann.note.trim().length > 0
                            ? ann.note
                            : t('adminAnalytics.pairInspectNoNote')}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          ) : null}
        </div>
      )}
    </Dialog>
  );
}
