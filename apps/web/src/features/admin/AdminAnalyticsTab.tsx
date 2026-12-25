import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { Alert } from '../../components/nodex/alert/component';
import { Card, CardBody, CardTitle } from '../../components/nodex/card/component';
import { DivergingBar } from '../../components/nodex/diverging-bar/component';
import { EmptyState } from '../../components/nodex/empty-state/component';
import { MatrixHeat } from '../../components/nodex/matrix-heat/component';
import { Rule } from '../../components/nodex/rule/component';
import { RungHistogram } from '../../components/nodex/rung-histogram/component';
import { Select } from '../../components/nodex/select/component';
import { Stat, StatGroup } from '../../components/nodex/stat/component';
import { Switch } from '../../components/nodex/switch/component';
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
  type MatchListItemDto,
  type PositionBiasRowDto,
} from '../../lib/api';
import { useI18n } from '../../lib/i18n';

function fmtMetric(val: number | null, digits = 3): string {
  if (val === null || !Number.isFinite(val)) return '—';
  return val.toFixed(digits);
}

function fmtPct(val: number | null, signed = false): string {
  if (val === null || !Number.isFinite(val)) return '—';
  return `${signed && val > 0 ? '+' : ''}${val.toFixed(1)}%`;
}

function sideShare(row: PositionBiasRowDto, side: 'left' | 'right'): string {
  const decisive = row.leftCount + row.rightCount;
  if (decisive === 0) return '—';
  const count = side === 'left' ? row.leftCount : row.rightCount;
  return `${((count / decisive) * 100).toFixed(1)}%`;
}

export function AdminAnalyticsTab() {
  const { t, locale, tTicketStatus, tRubricDimension } = useI18n();
  const [domain, setDomain] = useState('');
  const [matchId, setMatchId] = useState('');
  const [includeUnapproved, setIncludeUnapproved] = useState(true);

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
  });

  const data = analyticsQuery.data;

  const positionBiasSeries = useMemo(() => {
    if (!data) return [];
    const rows = [
      { ...data.positionBias.overall, label: t('adminAnalytics.overallLabel') },
      ...data.positionBias.byAnnotator,
    ];
    return rows.map((row) => ({
      segment: row.label,
      netAccounts:
        row.leftCount + row.rightCount > 0 ? Math.round(row.leftBiasPct * 10) / 10 : null,
    }));
  }, [data, t]);

  const durationHistogramData = useMemo(() => {
    if (!data) return [];
    const ranges: Array<[number, number]> = [
      [0, 10],
      [10, 20],
      [20, 30],
      [30, 45],
      [45, 60],
      [60, 90],
    ];
    return data.durationBins.map((bin, idx) => ({
      fromHours: ranges[idx]?.[0] ?? idx * 15,
      toHours: ranges[idx]?.[1] ?? (idx + 1) * 15,
      tickets: bin.count,
    }));
  }, [data]);

  const hasDurationObservations = durationHistogramData.some((d) => d.tickets > 0);

  return (
    <div className="space-y-8">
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

          <div className="pb-1">
            <Switch
              label={t('adminAnalytics.includeSubmitted')}
              checked={includeUnapproved}
              onChange={(e) => setIncludeUnapproved(e.target.checked)}
            />
          </div>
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
          <StatGroup variant="ruled">
            <Stat
              label={t('adminAnalytics.statAlpha')}
              value={fmtMetric(data.agreement.krippendorffAlphaNominal)}
              note={t('adminAnalytics.overlappingPairs', {
                count: data.agreement.overlappedPairCount,
              })}
            />
            <Stat
              label={t('adminAnalytics.statFleiss')}
              value={fmtMetric(data.agreement.fleissKappa)}
              note={t('adminAnalytics.multiRaterOverall')}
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
              label={t('adminAnalytics.statNetLeftBias')}
              value={fmtPct(data.positionBias.overall.leftBiasPct, true)}
              note={t('adminAnalytics.lrShare', {
                left: sideShare(data.positionBias.overall, 'left'),
                right: sideShare(data.positionBias.overall, 'right'),
              })}
            />
            <Stat
              label={t('adminAnalytics.statReviewApproval')}
              value={fmtPct(data.overview.approvalRate)}
              note={t('adminAnalytics.approvedRejected', {
                approved: data.overview.approvedReviews,
                rejected: data.overview.rejectedReviews,
              })}
            />
            <Stat
              label={t('adminAnalytics.statMedianPace')}
              value={t('common.secondsShort', { sec: data.overview.medianDurationSec })}
              note={t('adminAnalytics.annotationsCount', {
                count: data.overview.totalAnnotations,
              })}
            />
          </StatGroup>

          {/* Swap Consistency Gauge + Position Bias Diverging Bar */}
          <section className="grid grid-cols-1 gap-grid-gap xl:grid-cols-12">
            <Card className="xl:col-span-5">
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

                {data.swapConsistency.byAnnotator.length > 0 && (
                  <div className="mt-4 border-t border-grid pt-4">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>{t('adminAnalytics.colAnnotator')}</TableHead>
                          <TableHead numeric>{t('adminAnalytics.colConsistent')}</TableHead>
                          <TableHead numeric>{t('adminAnalytics.colRate')}</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {data.swapConsistency.byAnnotator.map((r) => (
                          <TableRow key={r.annotatorId}>
                            <TableCell className="font-medium text-ink">
                              {r.annotatorName}
                            </TableCell>
                            <TableCell numeric>
                              {r.consistentCount}/{r.checkedCount}
                            </TableCell>
                            <TableCell numeric>
                              <span className="font-mono font-bold text-ink">
                                {fmtPct(r.consistencyRate)}
                              </span>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                )}
              </CardBody>
            </Card>

            <Card className="xl:col-span-7">
              <CardTitle>{t('adminAnalytics.positionBiasTitle')}</CardTitle>
              <CardBody className="mt-2">
                {positionBiasSeries.some((s) => s.netAccounts !== null) ? (
                  <DivergingBar
                    data={positionBiasSeries}
                    valueSuffix={t('adminAnalytics.positionBiasSuffix')}
                    yAxisWidth={112}
                    formatValue={(v) => `${v > 0 ? '+' : ''}${v.toFixed(1)}%`}
                    aria-label={t('adminAnalytics.positionBiasAria')}
                  />
                ) : (
                  <EmptyState
                    title={t('adminAnalytics.positionBiasEmptyTitle')}
                    hint={t('adminAnalytics.positionBiasEmptyHint')}
                  />
                )}

                {data.positionBias.byAnnotator.length > 0 && (
                  <div className="mt-4 overflow-x-auto border-t border-grid pt-4">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>{t('adminAnalytics.colAnnotator')}</TableHead>
                          <TableHead numeric>{t('benchmark.colN')}</TableHead>
                          <TableHead numeric>{t('adminAnalytics.colLeftPct')}</TableHead>
                          <TableHead numeric>{t('adminAnalytics.colRightPct')}</TableHead>
                          <TableHead numeric>{t('adminAnalytics.colNetLr')}</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {data.positionBias.byAnnotator.map((r) => (
                          <TableRow key={r.id}>
                            <TableCell className="font-medium text-ink">{r.label}</TableCell>
                            <TableCell numeric>{r.total}</TableCell>
                            <TableCell numeric>{sideShare(r, 'left')}</TableCell>
                            <TableCell numeric>{sideShare(r, 'right')}</TableCell>
                            <TableCell numeric>
                              <span className="font-mono font-bold text-ink">
                                {fmtPct(r.leftBiasPct, true)}
                              </span>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                )}
              </CardBody>
            </Card>
          </section>

          <Rule />

          {/* Inter-Annotator Agreement Matrix + Dimension Alpha + Duration Rung Histogram */}
          <section className="grid grid-cols-1 gap-grid-gap xl:grid-cols-12">
            <Card className="xl:col-span-6">
              <CardTitle>{t('adminAnalytics.agreementTitle')}</CardTitle>
              <CardBody className="mt-2">
                {data.agreement.annotatorMatrix.annotators.length >= 2 &&
                data.agreement.annotatorPairs.some((p) => p.sharedPairs > 0) ? (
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
                ) : (
                  <EmptyState
                    title={t('adminAnalytics.agreementEmptyTitle')}
                    hint={t('adminAnalytics.agreementEmptyHint')}
                  />
                )}

                {data.agreement.annotatorPairs.length > 0 && (
                  <div className="mt-4 overflow-x-auto border-t border-grid pt-4">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>{t('adminAnalytics.colAnnotatorPair')}</TableHead>
                          <TableHead numeric>{t('adminAnalytics.colShared')}</TableHead>
                          <TableHead numeric>{t('adminAnalytics.colAgreePct')}</TableHead>
                          <TableHead numeric>{t('adminAnalytics.colCohensKappa')}</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {data.agreement.annotatorPairs.map((r) => (
                          <TableRow key={`${r.annotatorAId}:${r.annotatorBId}`}>
                            <TableCell className="font-medium text-ink">
                              {r.annotatorAName} × {r.annotatorBName}
                            </TableCell>
                            <TableCell numeric>{r.sharedPairs}</TableCell>
                            <TableCell numeric>{fmtPct(r.rawAgreement)}</TableCell>
                            <TableCell numeric>
                              <span className="font-mono font-bold text-ink">
                                {fmtMetric(r.cohensKappa)}
                              </span>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                )}

                {data.agreement.dimensionAgreement.length > 0 && (
                  <div className="mt-4 overflow-x-auto border-t border-grid pt-4">
                    <p className="mb-2 text-[9.5px] font-medium uppercase tracking-[0.12em] text-muted">
                      {t('adminAnalytics.perDimAlpha')}
                    </p>
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>{t('adminAnalytics.colRubricDimension')}</TableHead>
                          <TableHead numeric>{t('adminAnalytics.colSharedPairs')}</TableHead>
                          <TableHead numeric>{t('adminAnalytics.colOrdinalAlpha')}</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {data.agreement.dimensionAgreement.map((r) => (
                          <TableRow key={r.dimension}>
                            <TableCell className="font-medium capitalize text-ink">
                              {tRubricDimension(
                                r.dimension,
                                r.dimension.replaceAll('_', ' '),
                              ).label}
                            </TableCell>
                            <TableCell numeric>{r.overlappedPairs}</TableCell>
                            <TableCell numeric>
                              <span className="font-mono font-bold text-ink">
                                {fmtMetric(r.krippendorffAlphaOrdinal)}
                              </span>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                )}
              </CardBody>
            </Card>

            <Card className="xl:col-span-6">
              <CardTitle>{t('adminAnalytics.durationTitle')}</CardTitle>
              <CardBody className="mt-2">
                {hasDurationObservations ? (
                  <RungHistogram
                    data={durationHistogramData}
                    unit={locale === 'zh' ? '秒' : 's'}
                    itemLabel={t('adminAnalytics.durationItemLabel')}
                    medianLabel={t('adminAnalytics.durationMedianLabel')}
                    legendNote={t('adminAnalytics.durationLegend')}
                    aria-label={t('adminAnalytics.durationAria')}
                  />
                ) : (
                  <EmptyState
                    title={t('adminAnalytics.durationEmptyTitle')}
                    hint={t('adminAnalytics.durationEmptyHint')}
                  />
                )}

                <div className="mt-4 border-t border-grid pt-4">
                  <p className="mb-2 text-[9.5px] font-medium uppercase tracking-[0.12em] text-muted">
                    {t('adminAnalytics.pipelineBreakdown', {
                      count: data.overview.totalTickets,
                    })}
                  </p>
                  <div className="grid grid-cols-3 gap-2 text-[11px] sm:grid-cols-4 lg:grid-cols-7">
                    {(
                      [
                        'open',
                        'assigned',
                        'in_progress',
                        'submitted',
                        'approved',
                        'rejected',
                        'aborted',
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
          </section>
        </>
      )}
    </div>
  );
}
