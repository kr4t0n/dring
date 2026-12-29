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
  if (name.length <= 28) return name;
  return `${name.slice(0, 27)}…`;
}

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

    return sourceRows.map((row) => ({
      segment: row.label,
      netAccounts:
        row.leftCount + row.rightCount > 0 ? Math.round(row.leftBiasPct * 10) / 10 : null,
    }));
  }, [data, positionBiasIsByMatch, t]);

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
                      <TableHead numeric>{t('adminAnalytics.colAlpha')}</TableHead>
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

          {/* 2. Diagnostics Grid: Swap + Rubric Dimensions (Left) | Position Bias + Duration & Pipeline (Right) */}
          <section className="grid grid-cols-1 gap-grid-gap xl:grid-cols-12">
            {/* Left Column: Swap Consistency + Rubric Dimension Agreement */}
            <div className="space-y-grid-gap xl:col-span-5">
              <Card>
                <CardTitle>{t('adminAnalytics.swapRateTitle')}</CardTitle>
                <CardBody className="mt-2">
                  <TickGauge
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
                    aria-label={t('adminAnalytics.swapAria')}
                  />

                  <div className="mt-4 border-t border-grid pt-4">
                    {swapFailures.length > 0 ? (
                      <>
                        <p className="mb-2 text-[9.5px] font-semibold uppercase tracking-[0.1em] text-muted">
                          {t('adminAnalytics.swapFailuresHeading', {
                            count: swapFailures.length,
                          })}
                        </p>
                        <div className="overflow-x-auto">
                          <Table className="min-w-[320px] table-fixed">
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
                                  <TableCell numeric className="whitespace-nowrap">
                                    {r.consistentCount}/{r.checkedCount}
                                  </TableCell>
                                  <TableCell numeric className="whitespace-nowrap">
                                    <span className="font-mono font-bold text-ink">
                                      {fmtPct(r.consistencyRate)}
                                    </span>
                                  </TableCell>
                                </TableRow>
                              ))}
                            </TableBody>
                          </Table>
                        </div>
                      </>
                    ) : data.swapConsistency.byAnnotator.length > 0 ? (
                      <p className="text-[11.5px] text-muted">
                        {t('adminAnalytics.swapAllPassed', {
                          count: data.swapConsistency.byAnnotator.length,
                        })}
                      </p>
                    ) : null}
                  </div>
                </CardBody>
              </Card>

              <Card>
                <CardTitle>{t('adminAnalytics.perDimAlpha')}</CardTitle>
                <CardBody className="mt-3 overflow-x-auto">
                  <Table className="min-w-[320px] table-fixed">
                    <colgroup>
                      <col className="w-[52%]" />
                      <col className="w-[24%]" />
                      <col className="w-[24%]" />
                    </colgroup>
                    <TableHeader>
                      <TableRow>
                        <TableHead>{t('adminAnalytics.colRubricDimension')}</TableHead>
                        <TableHead numeric>{t('adminAnalytics.colAgreePct')}</TableHead>
                        <TableHead numeric>{t('adminAnalytics.colOrdinalAlpha')}</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {data.agreement.dimensionAgreement.map((r) => {
                        const dimLabel = tRubricDimension(
                          r.dimension,
                          r.dimension.replaceAll('_', ' '),
                        ).label;
                        return (
                          <TableRow key={r.dimension}>
                            <TableCell
                              className="truncate font-medium capitalize text-ink"
                              title={dimLabel}
                            >
                              {dimLabel}
                            </TableCell>
                            <TableCell numeric className="whitespace-nowrap">
                              {fmtPct(r.rawAgreement)}
                            </TableCell>
                            <TableCell numeric className="whitespace-nowrap">
                              <span className="font-mono font-bold text-ink">
                                {fmtMetric(r.krippendorffAlphaOrdinal)}
                              </span>
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>

                  {/* Choice Decisiveness Breakdown */}
                  {data.choiceBreakdown.total > 0 && (
                    <div className="mt-5 space-y-2.5 border-t border-grid pt-4">
                      <p className="text-[9.5px] font-semibold uppercase tracking-[0.1em] text-muted">
                        {t('adminAnalytics.choiceMixHeading', {
                          total: data.choiceBreakdown.total,
                        })}
                      </p>
                      <Progress
                        label={t('adminAnalytics.choiceDecisive')}
                        value={data.choiceBreakdown.decisive}
                        max={data.choiceBreakdown.total}
                        valueLabel={`${data.choiceBreakdown.decisive} (${data.choiceBreakdown.decisivePct.toFixed(1)}%)`}
                      />
                      <Progress
                        label={t('adminAnalytics.choiceTie')}
                        value={data.choiceBreakdown.tie}
                        max={data.choiceBreakdown.total}
                        valueLabel={`${data.choiceBreakdown.tie} (${data.choiceBreakdown.tiePct.toFixed(1)}%)`}
                        quiet
                      />
                      <Progress
                        label={t('adminAnalytics.choiceBothBad')}
                        value={data.choiceBreakdown.bothBad}
                        max={data.choiceBreakdown.total}
                        valueLabel={`${data.choiceBreakdown.bothBad} (${data.choiceBreakdown.bothBadPct.toFixed(1)}%)`}
                        quiet
                      />
                    </div>
                  )}
                </CardBody>
              </Card>
            </div>

            {/* Right Column: Position Bias by Match + Realistic Duration Distribution & Ticket Pipeline */}
            <div className="space-y-grid-gap xl:col-span-7">
              <Card>
                <CardTitle>
                  {positionBiasIsByMatch
                    ? t('adminAnalytics.positionBiasByMatchTitle')
                    : t('adminAnalytics.positionBiasTopAnnotatorsTitle')}
                </CardTitle>
                <CardBody className="mt-2">
                  {positionBiasSeries.some((s) => s.netAccounts !== null) ? (
                    <DivergingBar
                      data={positionBiasSeries}
                      valueSuffix={t('adminAnalytics.positionBiasSuffix')}
                      yAxisWidth={168}
                      formatValue={(v) => `${v > 0 ? '+' : ''}${v.toFixed(1)}%`}
                      aria-label={t('adminAnalytics.positionBiasAria')}
                    />
                  ) : (
                    <EmptyState title={t('adminAnalytics.positionBiasEmptyTitle')}>
                      {t('adminAnalytics.positionBiasEmptyHint')}
                    </EmptyState>
                  )}
                </CardBody>
              </Card>

              <Card>
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <CardTitle>{t('adminAnalytics.durationTitle')}</CardTitle>
                  {data.durationStats.count > 0 && (
                    <p className="font-mono text-[10.5px] text-muted">
                      {t('adminAnalytics.durationPercentiles', {
                        p25: fmtDuration(data.durationStats.p25Sec, locale),
                        median: fmtDuration(data.durationStats.medianSec, locale),
                        p75: fmtDuration(data.durationStats.p75Sec, locale),
                        p90: fmtDuration(data.durationStats.p90Sec, locale),
                      })}
                    </p>
                  )}
                </div>

                <CardBody className="mt-4">
                  {data.durationStats.count > 0 ? (
                    <div className="space-y-2.5">
                      {data.durationStats.bins.map((bin) => {
                        const pct =
                          data.durationStats.count > 0
                            ? ((bin.count / data.durationStats.count) * 100).toFixed(1)
                            : '0.0';
                        const isFastBin = bin.minSec === 0;
                        const labelKey = DURATION_BIN_LABEL_KEYS[bin.label];
                        return (
                          <Progress
                            key={bin.label}
                            label={labelKey ? t(labelKey) : bin.label}
                            value={bin.count}
                            max={maxDurationBin}
                            valueLabel={t('adminAnalytics.durationBinCount', {
                              count: bin.count,
                              pct,
                            })}
                            quiet={isFastBin && bin.count === 0}
                          />
                        );
                      })}
                      {data.durationStats.fastCount > 0 && (
                        <p className="pt-1 font-mono text-[10.5px] text-muted">
                          {t('adminAnalytics.durationFastWarning', {
                            count: data.durationStats.fastCount,
                            pct: data.durationStats.fastPct.toFixed(1),
                          })}
                        </p>
                      )}
                    </div>
                  ) : (
                    <EmptyState title={t('adminAnalytics.durationEmptyTitle')}>
                      {t('adminAnalytics.durationEmptyHint')}
                    </EmptyState>
                  )}

                  <div className="mt-5 border-t border-grid pt-4">
                    <p className="mb-2 text-[9.5px] font-medium uppercase tracking-[0.12em] text-muted">
                      {t('adminAnalytics.pipelineBreakdown', {
                        count: data.overview.totalTickets,
                      })}
                    </p>
                    <div className="grid grid-cols-2 gap-2 text-[11px] sm:grid-cols-4 lg:grid-cols-8">
                      {(
                        [
                          'open',
                          'assigned',
                          'in_progress',
                          'submitted',
                          'approved',
                          'rejected',
                          'aborted',
                          'dropped',
                        ] as const
                      ).map((status) => (
                        <div key={status} className="rounded-[8px] border border-grid px-2.5 py-2">
                          <p className="text-[9px] uppercase tracking-[0.08em] text-muted">
                            {tTicketStatus(status)}
                          </p>
                          <p className="mt-0.5 font-mono text-[15px] font-bold text-ink">
                            {data.overview.ticketStatusCounts[status] ?? 0}
                          </p>
                        </div>
                      ))}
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
