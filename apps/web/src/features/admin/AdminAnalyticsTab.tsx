import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ChevronRight, RefreshCw } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Alert } from '../../components/nodex/alert/component';
import { Button } from '../../components/nodex/button/component';
import { Card, CardBody, CardSubtitle, CardTitle } from '../../components/nodex/card/component';
import { Details } from '../../components/nodex/details/component';
import { DivergingBar } from '../../components/nodex/diverging-bar/component';
import { EmptyState } from '../../components/nodex/empty-state/component';
import { MatrixHeat } from '../../components/nodex/matrix-heat/component';
import { Progress } from '../../components/nodex/progress/component';
import { Rule } from '../../components/nodex/rule/component';
import { Select } from '../../components/nodex/select/component';
import { Stat, StatGroup } from '../../components/nodex/stat/component';
import { ReviewScopeToggle } from '../../components/layout/ReviewScopeToggle';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '../../components/nodex/table/component';
import { TickGauge } from '../../components/nodex/tick-gauge/component';
import {
  apiRequest,
  type AdminAnalyticsResponse,
  type ArtifactFiltersResponse,
  type ContestedPairRowDto,
  type MatchListItemDto,
  type PositionBiasRowDto,
} from '../../lib/api';
import { useI18n, type TranslationKey } from '../../lib/i18n';
import { ContestedPairDialog } from './ContestedPairDialog';

const DURATION_BIN_LABEL_KEYS: Record<string, TranslationKey> = {
  '<20s': 'adminAnalytics.durationBinUnder20s',
  '20-60s': 'adminAnalytics.durationBin20to60s',
  '1-2m': 'adminAnalytics.durationBin1to2m',
  '2-4m': 'adminAnalytics.durationBin2to4m',
  '4-8m': 'adminAnalytics.durationBin4to8m',
  '8m+': 'adminAnalytics.durationBin8mPlus',
};

function fmtMetric(val: number | null, digits = 3): string {
  if (val === null || !Number.isFinite(val)) return '—';
  return val.toFixed(digits);
}

function fmtPct(val: number | null, signed = false): string {
  if (val === null || !Number.isFinite(val)) return '—';
  return `${signed && val > 0 ? '+' : ''}${val.toFixed(1)}%`;
}

function fmtDuration(sec: number, locale: 'en' | 'zh'): string {
  if (!sec || sec <= 0) return '—';
  if (sec < 60) return locale === 'zh' ? `${sec}秒` : `${sec}s`;
  const mins = Math.floor(sec / 60);
  const rem = sec % 60;
  if (locale === 'zh') return rem > 0 ? `${mins}分${rem}秒` : `${mins}分`;
  return rem > 0 ? `${mins}m ${rem}s` : `${mins}m`;
}

function sideShare(row: PositionBiasRowDto, side: 'left' | 'right'): string {
  const decisive = row.leftCount + row.rightCount;
  if (decisive === 0) return '—';
  const count = side === 'left' ? row.leftCount : row.rightCount;
  return `${((count / decisive) * 100).toFixed(1)}%`;
}

function shortMatchLabel(name: string): string {
  if (name.length <= 18) return name;
  return `${name.slice(0, 17)}…`;
}

function formatHeaderWithGreek(text: string) {
  const parts = text.split(/([ακ])/g);
  if (parts.length === 1) return text;
  return parts.map((part, idx) =>
    part === 'α' || part === 'κ' ? (
      <span key={idx} className="normal-case">
        {part}
      </span>
    ) : (
      <span key={idx}>{part}</span>
    ),
  );
}

const PIPELINE_STATUSES = [
  'open',
  'assigned',
  'in_progress',
  'submitted',
  'approved',
  'rejected',
  'aborted',
  'dropped',
] as const;

const PIPELINE_TONES: Record<(typeof PIPELINE_STATUSES)[number], string> = {
  open: 'bg-mark-soft',
  assigned: 'bg-mark-medium',
  in_progress: 'bg-mark-medium',
  submitted: 'bg-mark-strong',
  approved: 'bg-ink',
  rejected: 'bg-mark-quiet',
  aborted: 'bg-mark-pale',
  dropped: 'bg-mark-pale',
};

export function AdminAnalyticsTab() {
  const { t, locale, tTicketStatus, tRubricDimension } = useI18n();
  const [domain, setDomain] = useState('');
  const [matchId, setMatchId] = useState('');
  const [includeUnapproved, setIncludeUnapproved] = useState(true);
  const [selectedContestedPair, setSelectedContestedPair] =
    useState<ContestedPairRowDto | null>(null);

  const filtersQuery = useQuery({
    queryKey: ['artifact-filters'],
    queryFn: () => apiRequest<ArtifactFiltersResponse>('/api/artifacts/filters'),
  });

  const matchesQuery = useQuery({
    queryKey: ['matches-list'],
    queryFn: () => apiRequest<{ matches: MatchListItemDto[] }>('/api/admin/matches'),
  });

  const analyticsQuery = useQuery({
    queryKey: ['admin-analytics', domain, matchId, includeUnapproved],
    queryFn: () => {
      const params = new URLSearchParams();
      if (domain) params.set('domain', domain);
      if (matchId) params.set('matchId', matchId);
      if (includeUnapproved) params.set('includeUnapproved', 'true');
      const qs = params.toString();
      return apiRequest<AdminAnalyticsResponse>(`/api/admin/analytics${qs ? `?${qs}` : ''}`);
    },
    placeholderData: keepPreviousData,
  });

  const data = analyticsQuery.data;

  // Position bias chart: by Match across all matches (clean 8-bar chart), or top 10 skewed annotators when filtered to 1 match
  const positionBiasIsByMatch = !matchId && (data?.positionBias.byMatch.length ?? 0) > 1;
  const positionBiasSeries = useMemo(() => {
    if (!data) return [];
    const sourceRows = positionBiasIsByMatch
      ? [
          { ...data.positionBias.overall, label: t('adminAnalytics.overallLabel') },
          ...data.positionBias.byMatch.map((m) => ({ ...m, label: shortMatchLabel(m.label) })),
        ]
      : [
          { ...data.positionBias.overall, label: t('adminAnalytics.overallLabel') },
          ...data.positionBias.byAnnotator.filter((a) => a.total >= 5).slice(0, 10),
        ];

    return sourceRows.map((row, idx) => ({
      segment: row.label,
      emphasis: idx === 0,
      netAccounts:
        row.leftCount + row.rightCount > 0 ? Math.round(row.leftBiasPct * 10) / 10 : null,
    }));
  }, [data, positionBiasIsByMatch, t]);

  const positionBiasHeight = Math.max(264, positionBiasSeries.length * 30 + 36);

  // Swap failures only (spotlight the failing raters instead of burying them under 60 rows of 100%)
  const swapFailures = useMemo(() => {
    if (!data) return [];
    return data.swapConsistency.byAnnotator
      .filter((r) => r.consistentCount < r.checkedCount)
      .sort(
        (a, b) =>
          (a.consistencyRate ?? 100) - (b.consistencyRate ?? 100) ||
          b.checkedCount - a.checkedCount,
      );
  }, [data]);

  const swapFailAnnotatorsCount = useMemo(
    () => (data?.annotatorQuality ?? []).filter((a) => a.flags.includes('swap_fail')).length,
    [data?.annotatorQuality],
  );

  const maxDurationBin = useMemo(() => {
    const bins = data?.durationStats.bins ?? [];
    return Math.max(1, ...bins.map((b) => b.count));
  }, [data?.durationStats.bins]);

  return (
    <div className="space-y-8">
      {/* Filter Bar */}
      <div className="flex flex-wrap items-end justify-end gap-4 border-b border-grid pb-4">
        <div className="flex flex-wrap items-end gap-3">
          <Select
            label={t('common.domain')}
            value={domain}
            onChange={(e) => setDomain(e.target.value)}
            autoWidth
          >
            <option value="">{t('common.allDomains')}</option>
            {(filtersQuery.data?.domains ?? []).map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </Select>

          <Select
            label={t('common.match')}
            value={matchId}
            onChange={(e) => setMatchId(e.target.value)}
            autoWidth
          >
            <option value="">{t('common.allMatches')}</option>
            {(matchesQuery.data?.matches ?? []).map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </Select>

          <ReviewScopeToggle
            includeUnapproved={includeUnapproved}
            onChange={setIncludeUnapproved}
          />

          <Button
            variant="outline"
            className="h-[33px] w-[33px] shrink-0 p-0"
            aria-label={t('adminAnalytics.refresh')}
            title={t('adminAnalytics.refresh')}
            disabled={analyticsQuery.isFetching}
            onClick={() => void analyticsQuery.refetch()}
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${analyticsQuery.isFetching ? 'animate-spin' : ''}`}
            />
          </Button>
        </div>
      </div>

      {analyticsQuery.error && (
        <Alert severity="important" title={t('adminAnalytics.loadErrorTitle')}>
          {analyticsQuery.error instanceof Error
            ? analyticsQuery.error.message
            : t('adminAnalytics.loadErrorFallback')}
        </Alert>
      )}

      {analyticsQuery.isLoading ? (
        <p className="text-muted">{t('adminAnalytics.loading')}</p>
      ) : !data ? null : (
        <>
          {/* Executive KPI Strip */}
          <StatGroup variant="ruled">
            <Stat
              label={t('adminAnalytics.statCompletion')}
              value={fmtPct(data.overview.completionPct)}
              note={t('adminAnalytics.statCompletionNote', {
                completed: data.overview.completedTickets,
                active: data.overview.activeTickets,
                approved: data.overview.ticketStatusCounts.approved ?? 0,
              })}
            />
            <Stat
              label={t('adminAnalytics.statAgreement')}
              value={fmtPct(data.agreement.rawAgreement)}
              note={t('adminAnalytics.statAgreementNote', {
                alpha: fmtMetric(data.agreement.krippendorffAlphaNominal),
                kappa: fmtMetric(data.agreement.fleissKappa),
                pairs: data.agreement.overlappedPairCount,
              })}
            />
            <Stat
              label={t('adminAnalytics.statSwapConsistency')}
              value={fmtPct(data.swapConsistency.consistencyRate)}
              note={t('adminAnalytics.checksCount', {
                consistent: data.swapConsistency.consistentCount,
                total: data.swapConsistency.checkedPairCount,
              })}
            />
            <Stat
              label={t('adminAnalytics.statFlaggedAnnotators')}
              value={data.overview.flaggedAnnotatorsCount}
              note={t('adminAnalytics.statFlaggedNote', {
                total: data.overview.activeAnnotatorsCount,
                swapFails: swapFailAnnotatorsCount,
              })}
            />
            <Stat
              label={t('adminAnalytics.statNetLeftBias')}
              value={fmtPct(data.positionBias.overall.leftBiasPct, true)}
              note={t('adminAnalytics.lrShareDecisive', {
                left: sideShare(data.positionBias.overall, 'left'),
                right: sideShare(data.positionBias.overall, 'right'),
                decisive: data.choiceBreakdown.decisivePct.toFixed(1),
              })}
            />
            <Stat
              label={t('adminAnalytics.statMedianPace')}
              value={fmtDuration(data.durationStats.medianSec, locale)}
              note={t('adminAnalytics.statPaceNote', {
                p25: fmtDuration(data.durationStats.p25Sec, locale),
                p75: fmtDuration(data.durationStats.p75Sec, locale),
                fast: data.durationStats.fastCount,
              })}
            />
          </StatGroup>

          {/* 1. Match Progress & Calibration Health */}
          {data.matchSummaries.length > 0 && (
            <Card>
              <div className="flex flex-wrap items-end justify-between gap-4">
                <div>
                  <CardTitle>{t('adminAnalytics.matchHealthTitle')}</CardTitle>
                  <CardSubtitle>{t('adminAnalytics.matchHealthSubtitle')}</CardSubtitle>
                </div>
                <p className="font-mono text-[11px] text-muted">
                  {t('adminAnalytics.annotationsCount', { count: data.overview.totalAnnotations })}
                </p>
              </div>

              <CardBody className="mt-4 overflow-x-auto">
                <Table interactive className="min-w-[960px] table-fixed">
                  <colgroup>
                    <col className="w-[24%]" />
                    <col className="w-[18%]" />
                    <col className="w-[8%]" />
                    <col className="w-[8%]" />
                    <col className="w-[8%]" />
                    <col className="w-[7%]" />
                    <col className="w-[8%]" />
                    <col className="w-[9%]" />
                    <col className="w-[10%]" />
                  </colgroup>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t('adminAnalytics.colMatch')}</TableHead>
                      <TableHead>{t('adminAnalytics.colCompletion')}</TableHead>
                      <TableHead numeric>{t('adminAnalytics.colAwaiting')}</TableHead>
                      <TableHead numeric>{t('adminAnalytics.colApproved')}</TableHead>
                      <TableHead numeric>{t('adminAnalytics.colAgreePct')}</TableHead>
                      <TableHead numeric>{formatHeaderWithGreek(t('adminAnalytics.colAlpha'))}</TableHead>
                      <TableHead numeric>{t('adminAnalytics.colSwap')}</TableHead>
                      <TableHead numeric>{t('adminAnalytics.colNetLr')}</TableHead>
                      <TableHead numeric>{t('adminAnalytics.colMedianPace')}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.matchSummaries.map((m) => {
                      const isSelected = matchId === m.matchId;
                      return (
                        <TableRow
                          key={m.matchId}
                          onClick={() =>
                            setMatchId((curr) => (curr === m.matchId ? '' : m.matchId))
                          }
                          className={
                            isSelected ? 'cursor-pointer bg-ink/[0.04]' : 'cursor-pointer'
                          }
                        >
                          <TableCell>
                            <p className="truncate font-semibold text-ink" title={m.matchName}>
                              {m.matchName}
                            </p>
                            <p className="truncate font-mono text-[10px] text-muted">
                              {t('adminAnalytics.matchMeta', {
                                annotations: m.annotationsCount,
                                overlap: m.overlappedPairs,
                              })}
                              {m.aborted > 0
                                ? t('adminAnalytics.matchMetaAborted', { aborted: m.aborted })
                                : ''}
                              {m.dropped > 0
                                ? t('adminAnalytics.matchMetaDropped', { dropped: m.dropped })
                                : ''}
                            </p>
                          </TableCell>
                          <TableCell>
                            <Progress
                              label={`${m.completedTickets}/${m.activeTickets}`}
                              value={m.completedTickets}
                              max={Math.max(1, m.activeTickets)}
                              valueLabel={`${m.completionPct.toFixed(0)}%`}
                            />
                          </TableCell>
                          <TableCell numeric className="whitespace-nowrap">
                            <span
                              className={
                                m.awaitingReview > 0
                                  ? 'font-mono font-bold text-ink'
                                  : 'font-mono text-muted'
                              }
                            >
                              {m.awaitingReview}
                            </span>
                          </TableCell>
                          <TableCell numeric quiet={m.approved === 0} className="whitespace-nowrap">
                            {m.approved}
                          </TableCell>
                          <TableCell numeric className="whitespace-nowrap">
                            {fmtPct(m.rawAgreement)}
                          </TableCell>
                          <TableCell numeric className="whitespace-nowrap">
                            <span className="font-mono font-bold text-ink">
                              {fmtMetric(m.krippendorffAlpha)}
                            </span>
                          </TableCell>
                          <TableCell numeric className="whitespace-nowrap">
                            {m.swapChecked > 0 ? fmtPct(m.swapConsistencyRate) : '—'}
                          </TableCell>
                          <TableCell numeric className="whitespace-nowrap">
                            {m.annotationsCount > 0 ? fmtPct(m.leftBiasPct, true) : '—'}
                          </TableCell>
                          <TableCell numeric className="whitespace-nowrap">
                            {fmtDuration(m.medianDurationSec, locale)}
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </CardBody>
            </Card>
          )}

          <Rule />

          {/* 2. Diagnostics Grid: Paired 2x2 Rows for Aligned Baselines & Clean Proportions */}
          <section className="space-y-grid-gap">
            {/* Row 1: Swap Consistency (Left) | Left vs. Right Position Bias (Right) */}
            <div className="grid grid-cols-1 gap-grid-gap xl:grid-cols-12">
              <Card className="flex h-full flex-col xl:col-span-5">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <CardTitle>{t('adminAnalytics.swapRateTitle')}</CardTitle>
                  {data.swapConsistency.byAnnotator.length > 0 && (
                    <span className="font-mono text-[10.5px] text-muted">
                      {swapFailures.length > 0
                        ? t('adminAnalytics.swapHeaderFailed', { count: swapFailures.length })
                        : t('adminAnalytics.swapHeaderClean')}
                    </span>
                  )}
                </div>
                <CardBody className="mt-2 flex flex-1 flex-col">
                  <div className="flex flex-1 items-center justify-center py-1">
                    <TickGauge
                      framed={false}
                      height={244}
                      data={
                        data.swapConsistency.consistencyRate !== null
                          ? {
                              percent: Math.round(data.swapConsistency.consistencyRate),
                              goalLabel: t('adminAnalytics.swapGoalLabel', {
                                consistent: data.swapConsistency.consistentCount,
                                total: data.swapConsistency.checkedPairCount,
                              }),
                            }
                          : null
                      }
                      footnote={t('adminAnalytics.swapGaugeFootnote')}
                      emptyLabel={t('adminAnalytics.swapEmptyLabel')}
                      aria-label={t('adminAnalytics.swapAria')}
                    />
                  </div>

                  {(swapFailures.length > 0 || data.swapConsistency.byAnnotator.length > 0) && (
                    <div className="mt-4 border-t border-grid pt-4">
                      {swapFailures.length > 0 ? (
                        <>
                          <p className="mb-2 text-[9.5px] font-semibold uppercase tracking-[0.1em] text-muted">
                            {t('adminAnalytics.swapFailuresHeading', {
                              count: swapFailures.length,
                            })}
                          </p>
                          <div className="overflow-x-auto">
                            <Table className="min-w-[300px] table-fixed">
                              <colgroup>
                                <col className="w-[52%]" />
                                <col className="w-[24%]" />
                                <col className="w-[24%]" />
                              </colgroup>
                              <TableHeader>
                                <TableRow>
                                  <TableHead>{t('adminAnalytics.colAnnotator')}</TableHead>
                                  <TableHead numeric>{t('adminAnalytics.colConsistent')}</TableHead>
                                  <TableHead numeric>{t('adminAnalytics.colRate')}</TableHead>
                                </TableRow>
                              </TableHeader>
                              <TableBody>
                                {swapFailures.map((r) => (
                                  <TableRow key={r.annotatorId}>
                                    <TableCell
                                      className="truncate font-medium text-ink"
                                      title={r.annotatorName}
                                    >
                                      {r.annotatorName}
                                    </TableCell>
                                    <TableCell numeric className="whitespace-nowrap font-mono tabular-nums">
                                      {r.consistentCount}/{r.checkedCount}
                                    </TableCell>
                                    <TableCell numeric className="whitespace-nowrap">
                                      <span className="font-mono font-bold tabular-nums text-ink">
                                        {fmtPct(r.consistencyRate)}
                                      </span>
                                    </TableCell>
                                  </TableRow>
                                ))}
                              </TableBody>
                            </Table>
                          </div>
                        </>
                      ) : (
                        <p className="text-[11.5px] text-muted">
                          {t('adminAnalytics.swapAllPassed', {
                            count: data.swapConsistency.byAnnotator.length,
                          })}
                        </p>
                      )}
                    </div>
                  )}
                </CardBody>
              </Card>

              <Card className="flex h-full flex-col xl:col-span-7">
                <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1.5">
                  <CardTitle>
                    {positionBiasIsByMatch
                      ? t('adminAnalytics.positionBiasByMatchTitle')
                      : t('adminAnalytics.positionBiasTopAnnotatorsTitle')}
                  </CardTitle>
                  {positionBiasSeries.some((s) => s.netAccounts !== null) && (
                    <div className="flex items-center gap-3.5 font-mono text-[10px] text-muted">
                      <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                        <span
                          className="h-2 w-2 rounded-[2px] bg-mark-quiet"
                          aria-hidden="true"
                        />
                        ← {t('adminAnalytics.positionBiasLegendRight')}
                      </span>
                      <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                        <span className="h-2 w-2 rounded-[2px] bg-ink" aria-hidden="true" />
                        {t('adminAnalytics.positionBiasLegendLeft')} →
                      </span>
                    </div>
                  )}
                </div>
                <CardBody className="mt-3 flex flex-1 flex-col justify-center">
                  {positionBiasSeries.some((s) => s.netAccounts !== null) ? (
                    <DivergingBar
                      framed={false}
                      data={positionBiasSeries}
                      height={positionBiasHeight}
                      valueSuffix={t('adminAnalytics.positionBiasSuffix')}
                      yAxisWidth={positionBiasIsByMatch ? 128 : 96}
                      formatValue={(v) => `${v > 0 ? '+' : ''}${v.toFixed(1)}%`}
                      formatAxisTick={(v) => `${v > 0 ? '+' : ''}${v}%`}
                      aria-label={t('adminAnalytics.positionBiasAria')}
                    />
                  ) : (
                    <EmptyState title={t('adminAnalytics.positionBiasEmptyTitle')}>
                      {t('adminAnalytics.positionBiasEmptyHint')}
                    </EmptyState>
                  )}
                </CardBody>
              </Card>
            </div>

            {/* Row 2: Per-Dimension Alpha & Choice Mix (Left) | Duration Histogram & Ticket Pipeline (Right) */}
            <div className="grid grid-cols-1 gap-grid-gap xl:grid-cols-12">
              <Card className="flex h-full flex-col xl:col-span-5">
                <CardTitle>{t('adminAnalytics.perDimAlpha')}</CardTitle>
                <CardBody className="mt-3 flex flex-1 flex-col">
                  <div className="overflow-x-auto">
                    <Table className="min-w-[300px] table-fixed">
                      <colgroup>
                        <col className="w-[42%]" />
                        <col className="w-[20%]" />
                        <col className="w-[38%]" />
                      </colgroup>
                      <TableHeader>
                        <TableRow>
                          <TableHead>{t('adminAnalytics.colRubricDimension')}</TableHead>
                          <TableHead numeric>{t('adminAnalytics.colAgreePct')}</TableHead>
                          <TableHead numeric>
                            {formatHeaderWithGreek(t('adminAnalytics.colOrdinalAlpha'))}
                          </TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {data.agreement.dimensionAgreement.map((r) => {
                          const dimLabel = tRubricDimension(
                            r.dimension,
                            r.dimension.replaceAll('_', ' '),
                          ).label;
                          const clampedAlpha =
                            r.krippendorffAlphaOrdinal !== null &&
                            Number.isFinite(r.krippendorffAlphaOrdinal)
                              ? Math.max(0, Math.min(1, r.krippendorffAlphaOrdinal))
                              : 0;
                          return (
                            <TableRow key={r.dimension}>
                              <TableCell
                                className="truncate font-medium capitalize text-ink"
                                title={dimLabel}
                              >
                                {dimLabel}
                              </TableCell>
                              <TableCell numeric className="whitespace-nowrap font-mono tabular-nums">
                                {fmtPct(r.rawAgreement)}
                              </TableCell>
                              <TableCell numeric className="whitespace-nowrap">
                                <div className="flex items-center justify-end gap-2">
                                  <span
                                    className="h-1.5 w-10 shrink-0 overflow-hidden rounded-full bg-plot-track"
                                    aria-hidden="true"
                                  >
                                    <span
                                      className="block h-full rounded-full bg-ink"
                                      style={{ width: `${Math.round(clampedAlpha * 100)}%` }}
                                    />
                                  </span>
                                  <span className="min-w-[3.25rem] shrink-0 text-right font-mono font-bold tabular-nums text-ink">
                                    {fmtMetric(r.krippendorffAlphaOrdinal)}
                                  </span>
                                </div>
                              </TableCell>
                            </TableRow>
                          );
                        })}
                      </TableBody>
                    </Table>
                  </div>

                  {/* Choice Decisiveness Breakdown */}
                  {data.choiceBreakdown.total > 0 && (
                    <div className="mt-auto border-t border-grid pt-4">
                      <p className="text-[9.5px] font-semibold uppercase tracking-[0.1em] text-muted">
                        {t('adminAnalytics.choiceMixHeading', {
                          total: data.choiceBreakdown.total,
                        })}
                      </p>

                      {/* 100% Monochrome Stacked Proportion Bar */}
                      <div
                        className="mt-2.5 flex h-2.5 w-full gap-[2px] overflow-hidden rounded-full bg-plot-track"
                        aria-hidden="true"
                      >
                        {data.choiceBreakdown.decisive > 0 && (
                          <div
                            className="h-full bg-ink"
                            style={{ width: `${data.choiceBreakdown.decisivePct}%` }}
                            title={`${t('adminAnalytics.choiceDecisive')}: ${data.choiceBreakdown.decisive} (${data.choiceBreakdown.decisivePct.toFixed(1)}%)`}
                          />
                        )}
                        {data.choiceBreakdown.tie > 0 && (
                          <div
                            className="h-full bg-mark-medium"
                            style={{ width: `${data.choiceBreakdown.tiePct}%` }}
                            title={`${t('adminAnalytics.choiceTie')}: ${data.choiceBreakdown.tie} (${data.choiceBreakdown.tiePct.toFixed(1)}%)`}
                          />
                        )}
                        {data.choiceBreakdown.bothBad > 0 && (
                          <div
                            className="h-full bg-mark-pale"
                            style={{ width: `${data.choiceBreakdown.bothBadPct}%` }}
                            title={`${t('adminAnalytics.choiceBothBad')}: ${data.choiceBreakdown.bothBad} (${data.choiceBreakdown.bothBadPct.toFixed(1)}%)`}
                          />
                        )}
                      </div>

                      <div className="mt-3 grid grid-cols-3 gap-2">
                        {(
                          [
                            {
                              key: 'decisive',
                              label: t('adminAnalytics.choiceDecisive'),
                              count: data.choiceBreakdown.decisive,
                              pct: data.choiceBreakdown.decisivePct,
                              tone: 'bg-ink',
                            },
                            {
                              key: 'tie',
                              label: t('adminAnalytics.choiceTie'),
                              count: data.choiceBreakdown.tie,
                              pct: data.choiceBreakdown.tiePct,
                              tone: 'bg-mark-medium',
                            },
                            {
                              key: 'bothBad',
                              label: t('adminAnalytics.choiceBothBad'),
                              count: data.choiceBreakdown.bothBad,
                              pct: data.choiceBreakdown.bothBadPct,
                              tone: 'bg-mark-pale',
                            },
                          ] as const
                        ).map((item) => {
                          const active = item.count > 0;
                          return (
                            <div
                              key={item.key}
                              className={`rounded-[8px] border px-2.5 py-2 ${
                                active ? 'border-border bg-paper' : 'border-grid'
                              }`}
                            >
                              <div className="flex items-center gap-1.5">
                                <span
                                  className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                                    active ? item.tone : 'bg-plot-track'
                                  }`}
                                  aria-hidden="true"
                                />
                                <p
                                  className={`truncate text-[9.5px] tracking-[0.04em] ${
                                    active ? 'text-muted' : 'text-mark-light'
                                  }`}
                                  title={item.label}
                                >
                                  {item.label}
                                </p>
                              </div>
                              <div className="mt-1 flex items-baseline justify-between gap-1 font-mono tabular-nums">
                                <span
                                  className={`text-[14px] ${
                                    active ? 'font-bold text-ink' : 'font-normal text-mark-quiet'
                                  }`}
                                >
                                  {item.count}
                                </span>
                                <span
                                  className={`text-[10px] ${
                                    active ? 'text-muted' : 'text-mark-quiet'
                                  }`}
                                >
                                  {item.pct.toFixed(1)}%
                                </span>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </CardBody>
              </Card>

              <Card className="flex h-full flex-col xl:col-span-7">
                <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1.5">
                  <CardTitle>{t('adminAnalytics.durationTitle')}</CardTitle>
                  {data.durationStats.count > 0 && (
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[10.5px] tabular-nums text-muted">
                      <span>
                        {t('adminAnalytics.durationP25')}{' '}
                        {fmtDuration(data.durationStats.p25Sec, locale)}
                      </span>
                      <span className="font-semibold text-ink">
                        {t('adminAnalytics.durationMedianShort')}{' '}
                        {fmtDuration(data.durationStats.medianSec, locale)}
                      </span>
                      <span>
                        {t('adminAnalytics.durationP75')}{' '}
                        {fmtDuration(data.durationStats.p75Sec, locale)}
                      </span>
                      <span>
                        {t('adminAnalytics.durationP90')}{' '}
                        {fmtDuration(data.durationStats.p90Sec, locale)}
                      </span>
                    </div>
                  )}
                </div>

                <CardBody className="mt-4 flex flex-1 flex-col">
                  {data.durationStats.count > 0 ? (
                    <div className="mb-5">
                      <div className="space-y-2">
                        {data.durationStats.bins.map((bin) => {
                          const pctNum =
                            data.durationStats.count > 0
                              ? (bin.count / data.durationStats.count) * 100
                              : 0;
                          const widthPct =
                            maxDurationBin > 0 ? (bin.count / maxDurationBin) * 100 : 0;
                          const isMedianBin =
                            data.durationStats.medianSec > 0 &&
                            bin.minSec <= data.durationStats.medianSec &&
                            (bin.maxSec === null || data.durationStats.medianSec < bin.maxSec);
                          const labelKey = DURATION_BIN_LABEL_KEYS[bin.label];
                          const binLabel = labelKey ? t(labelKey) : bin.label;
                          const isEmpty = bin.count === 0;
                          return (
                            <div
                              key={bin.label}
                              className="grid grid-cols-[5.75rem_1fr_6.5rem] items-center gap-3"
                            >
                              <span
                                className={`whitespace-nowrap font-mono text-[11px] tabular-nums ${
                                  isMedianBin
                                    ? 'font-semibold text-ink'
                                    : isEmpty
                                      ? 'text-mark-quiet'
                                      : 'text-muted'
                                }`}
                              >
                                {binLabel}
                              </span>
                              <div className="h-2.5 w-full overflow-hidden rounded-full bg-plot-track">
                                {bin.count > 0 && (
                                  <div
                                    className={`h-full rounded-full ${
                                      isMedianBin ? 'bg-ink' : 'bg-mark-medium'
                                    }`}
                                    style={{ width: `${Math.max(2, widthPct)}%` }}
                                  />
                                )}
                              </div>
                              <div className="flex items-baseline justify-end gap-1.5 whitespace-nowrap font-mono text-[11px] tabular-nums">
                                <span
                                  className={
                                    isEmpty
                                      ? 'font-normal text-mark-quiet'
                                      : isMedianBin
                                        ? 'font-bold text-ink'
                                        : 'font-semibold text-ink'
                                  }
                                >
                                  {bin.count}
                                </span>
                                <span
                                  className={`w-[3.5rem] text-right text-[10.5px] ${
                                    isEmpty ? 'text-mark-quiet' : 'text-muted'
                                  }`}
                                >
                                  ({pctNum.toFixed(1)}%)
                                </span>
                              </div>
                            </div>
                          );
                        })}
                      </div>

                      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 font-mono text-[10px] text-muted">
                        <span className="inline-flex items-center gap-1.5">
                          <span
                            className="h-2 w-2 rounded-[2px] bg-ink"
                            aria-hidden="true"
                          />
                          {t('adminAnalytics.durationMedianBinLegend')}
                        </span>
                        {data.durationStats.fastCount > 0 && (
                          <span>
                            {t('adminAnalytics.durationFastWarning', {
                              count: data.durationStats.fastCount,
                              pct: data.durationStats.fastPct.toFixed(1),
                            })}
                          </span>
                        )}
                      </div>
                    </div>
                  ) : (
                    <EmptyState title={t('adminAnalytics.durationEmptyTitle')}>
                      {t('adminAnalytics.durationEmptyHint')}
                    </EmptyState>
                  )}

                  <div className="mt-auto border-t border-grid pt-4">
                    <p className="text-[9.5px] font-semibold uppercase tracking-[0.1em] text-muted">
                      {t('adminAnalytics.pipelineBreakdown', {
                        count: data.overview.totalTickets,
                      })}
                    </p>

                    {data.overview.totalTickets > 0 && (
                      <div
                        className="mt-2.5 flex h-2 w-full gap-[2px] overflow-hidden rounded-full bg-plot-track"
                        aria-hidden="true"
                      >
                        {PIPELINE_STATUSES.map((status) => {
                          const count = data.overview.ticketStatusCounts[status] ?? 0;
                          if (count <= 0) return null;
                          const share = (count / data.overview.totalTickets) * 100;
                          return (
                            <div
                              key={status}
                              className={`h-full ${PIPELINE_TONES[status]}`}
                              style={{ width: `${share}%` }}
                              title={`${tTicketStatus(status)}: ${count} (${share.toFixed(1)}%)`}
                            />
                          );
                        })}
                      </div>
                    )}

                    <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
                      {PIPELINE_STATUSES.map((status) => {
                        const count = data.overview.ticketStatusCounts[status] ?? 0;
                        const active = count > 0;
                        const share =
                          data.overview.totalTickets > 0
                            ? (count / data.overview.totalTickets) * 100
                            : 0;
                        return (
                          <div
                            key={status}
                            className={`rounded-[8px] border px-2.5 py-2 ${
                              active ? 'border-border bg-paper' : 'border-grid'
                            }`}
                          >
                            <div className="flex items-center gap-1.5">
                              <span
                                className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                                  active ? PIPELINE_TONES[status] : 'bg-plot-track'
                                }`}
                                aria-hidden="true"
                              />
                              <p
                                className={`truncate whitespace-nowrap text-[9.5px] uppercase tracking-[0.06em] ${
                                  active ? 'text-muted' : 'text-mark-light'
                                }`}
                              >
                                {tTicketStatus(status)}
                              </p>
                            </div>
                            <div className="mt-1 flex items-baseline justify-between gap-1 font-mono tabular-nums">
                              <span
                                className={`text-[15px] ${
                                  active ? 'font-bold text-ink' : 'font-normal text-mark-quiet'
                                }`}
                              >
                                {count}
                              </span>
                              {active && (
                                <span className="text-[10px] text-muted">
                                  {share.toFixed(1)}%
                                </span>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </CardBody>
              </Card>
            </div>
          </section>

          {/* 3. Most Contested Pairs (Disagreement Hotspots) */}
          <Card>
            <CardTitle>{t('adminAnalytics.contestedTitle')}</CardTitle>
            <CardSubtitle>{t('adminAnalytics.contestedSubtitle')}</CardSubtitle>
            <CardBody className="mt-4 overflow-x-auto">
              {data.contestedPairs.length === 0 ? (
                <EmptyState title={t('adminAnalytics.contestedEmptyTitle')}>
                  {t('adminAnalytics.contestedEmptyHint')}
                </EmptyState>
              ) : (
                <Table interactive className="min-w-[820px] table-fixed">
                  <colgroup>
                    <col className="w-[36%]" />
                    <col className="w-[32%]" />
                    <col className="w-[17%]" />
                    <col className="w-[11%]" />
                    <col className="w-[4%]" />
                  </colgroup>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t('adminAnalytics.colPrompt')}</TableHead>
                      <TableHead>{t('adminAnalytics.colModels')}</TableHead>
                      <TableHead numeric>{t('adminAnalytics.colVoteSplit')}</TableHead>
                      <TableHead numeric>{t('adminAnalytics.colConsensus')}</TableHead>
                      <TableHead />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.contestedPairs.map((pair) => (
                      <TableRow
                        key={pair.matchPairId}
                        tabIndex={0}
                        role="button"
                        aria-label={`${t('adminAnalytics.pairInspectAction')}: ${pair.promptTitle}`}
                        onClick={() => setSelectedContestedPair(pair)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            setSelectedContestedPair(pair);
                          }
                        }}
                        className="cursor-pointer focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-[-1px] focus-visible:outline-ink"
                      >
                        <TableCell>
                          <p
                            className="truncate font-medium text-ink"
                            title={pair.promptTitle}
                          >
                            {pair.promptTitle}
                          </p>
                          <p
                            className="truncate text-[10px] text-muted"
                            title={`${pair.domain} · ${pair.matchName}`}
                          >
                            {pair.domain} · {pair.matchName}
                          </p>
                        </TableCell>
                        <TableCell
                          className="truncate font-mono text-[11px] text-muted"
                          title={`${pair.modelAName} vs. ${pair.modelBName}`}
                        >
                          {pair.modelAName} vs. {pair.modelBName}
                        </TableCell>
                        <TableCell numeric className="whitespace-nowrap">
                          <span className="font-mono text-[11.5px] text-ink">
                            {pair.votesA} / {pair.votesB} / {pair.votesTie} / {pair.votesBothBad}
                          </span>
                        </TableCell>
                        <TableCell numeric className="whitespace-nowrap">
                          <span className="font-mono font-bold text-ink">
                            {fmtPct(pair.consensusPct)}
                          </span>
                        </TableCell>
                        <TableCell numeric>
                          <ChevronRight
                            className="ml-auto h-3.5 w-3.5 text-muted"
                            aria-hidden="true"
                          />
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardBody>
          </Card>

          <ContestedPairDialog
            pair={selectedContestedPair}
            includeUnapproved={includeUnapproved}
            onClose={() => setSelectedContestedPair(null)}
          />

          {/* Optional Pairwise Matrix for Small Cohorts (collapsed by default so large batches stay clean) */}
          {data.agreement.annotatorMatrix.annotators.length >= 2 &&
            data.agreement.annotatorMatrix.annotators.length <= 16 &&
            data.agreement.annotatorPairs.some((p) => p.sharedPairs > 0) && (
              <Card>
                <Details
                  summary={t('adminAnalytics.matrixDisclosureSummary', {
                    count: data.agreement.annotatorMatrix.annotators.length,
                  })}
                  meta={t('adminAnalytics.matrixDisclosureMeta')}
                >
                  <div className="mt-4">
                    <MatrixHeat
                      features={data.agreement.annotatorMatrix.annotators}
                      data={data.agreement.annotatorMatrix.matrix}
                      bandThresholds={[49, 64, 74, 84]}
                      bandLabels={['1–49%', '50–64%', '65–74%', '75–84%', '85%+']}
                      legendNote={t('adminAnalytics.agreementLegend')}
                      formatTooltip={(a, b, val) =>
                        t('adminAnalytics.agreementTooltip', { a, b, val })
                      }
                      aria-label={t('adminAnalytics.agreementAria')}
                    />
                  </div>
                </Details>
              </Card>
            )}
        </>
      )}
    </div>
  );
}
