import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { Alert } from '../../components/nodex/alert/component';
import { Card, CardBody, CardSubtitle, CardTitle } from '../../components/nodex/card/component';
import { EmptyState } from '../../components/nodex/empty-state/component';
import { MatrixHeat } from '../../components/nodex/matrix-heat/component';
import { ParallelCoords } from '../../components/nodex/parallel-coords/component';
import { RangeCapsules } from '../../components/nodex/range-capsules/component';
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
import {
  apiRequest,
  type ArtifactFiltersResponse,
  type BenchmarkResponse,
  type MatchListItemDto,
} from '../../lib/api';
import { useAuth } from '../../lib/auth-context';
import { useI18n } from '../../lib/i18n';
import { computePairwiseSummaries, computeParallelDomain } from './benchmark-helpers';

const COMPARISON_CHART_HEIGHT = 380;

export function BenchmarkPage() {
  const { hasRole } = useAuth();
  const { t, tRubricDimension } = useI18n();
  const isAdmin = hasRole('admin');

  const [domain, setDomain] = useState('');
  const [matchId, setMatchId] = useState('');
  const [includeUnapproved, setIncludeUnapproved] = useState(false);

  const filtersQuery = useQuery({
    queryKey: ['artifact-filters'],
    queryFn: () => apiRequest<ArtifactFiltersResponse>('/api/artifacts/filters'),
  });

  const matchesQuery = useQuery({
    queryKey: ['matches-list'],
    queryFn: () => apiRequest<{ matches: MatchListItemDto[] }>('/api/admin/matches'),
  });

  const benchmarkQuery = useQuery({
    queryKey: ['benchmark', domain, matchId, includeUnapproved],
    queryFn: () => {
      const params = new URLSearchParams();
      if (domain) params.set('domain', domain);
      if (matchId) params.set('matchId', matchId);
      if (isAdmin && includeUnapproved) params.set('includeUnapproved', 'true');
      const qs = params.toString();
      return apiRequest<BenchmarkResponse>(`/api/benchmark${qs ? `?${qs}` : ''}`);
    },
    placeholderData: keepPreviousData,
  });

  const data = benchmarkQuery.data;

  const eloCapsulesData = useMemo(() => {
    if (!data) return [];
    return data.leaderboard.map((row) => ({
      day: row.modelName,
      lowK: Math.round(row.ciLow),
      highK: Math.round(row.ciHigh),
    }));
  }, [data]);

  const eloDomain = useMemo<readonly [number, number]>(() => {
    if (!data || data.leaderboard.length === 0) return [800, 1200];
    const minVal = Math.min(...data.leaderboard.map((r) => r.ciLow));
    const maxVal = Math.max(...data.leaderboard.map((r) => r.ciHigh));
    const floor = Math.max(0, Math.floor((minVal - 40) / 50) * 50);
    const ceil = Math.ceil((maxVal + 40) / 50) * 50;
    return [floor, Math.max(floor + 100, ceil)];
  }, [data]);

  const parallelDomain = useMemo<readonly [number, number]>(() => {
    if (!data) return [0, 100];
    return computeParallelDomain(
      data.dimensionProfiles.flatMap((profile) =>
        data.dimensions.map((d) => profile.scores[d.key]),
      ),
    );
  }, [data]);

  const parallelDimensions = useMemo(() => {
    if (!data) return [];
    return data.dimensions.map((d) => ({
      label: tRubricDimension(d.key, d.label).shortLabel,
      min: parallelDomain[0],
      max: parallelDomain[1],
      scored: true,
    }));
  }, [data, parallelDomain, tRubricDimension]);

  const parallelData = useMemo(() => {
    if (!data) return [];
    return data.dimensionProfiles.map((profile) => ({
      product: profile.modelName,
      values: data.dimensions.map((d) => profile.scores[d.key] ?? null),
    }));
  }, [data]);

  const pairwiseSummaries = useMemo(
    () => (data ? computePairwiseSummaries(data.winRateMatrix) : []),
    [data],
  );

  const hasParallelReadings = parallelData.some((row) =>
    row.values.every((v) => typeof v === 'number' && Number.isFinite(v)),
  );

  return (
    <div className="space-y-8">
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-grid pb-5">
        <div>
          <p className="text-[9.5px] font-medium uppercase tracking-[0.14em] text-muted">
            {t('benchmark.kicker')}
          </p>
          <h1 className="mt-1 text-[28px] font-bold tracking-[-0.025em] text-ink">
            {t('benchmark.heading')}
          </h1>
        </div>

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

          {isAdmin && (
            <ReviewScopeToggle
              includeUnapproved={includeUnapproved}
              onChange={setIncludeUnapproved}
            />
          )}
        </div>
      </header>

      {benchmarkQuery.error && (
        <Alert severity="important" title={t('benchmark.loadErrorTitle')}>
          {benchmarkQuery.error instanceof Error
            ? benchmarkQuery.error.message
            : t('benchmark.loadErrorFallback')}
        </Alert>
      )}

      {benchmarkQuery.isLoading ? (
        <p className="text-muted">{t('benchmark.loading')}</p>
      ) : !data || data.leaderboard.length === 0 ? (
        <EmptyState title={t('benchmark.emptyTitle')} hint={t('benchmark.emptyHint')} />
      ) : (
        <>
          <StatGroup variant="ruled">
            <Stat
              label={t('benchmark.statEvaluations')}
              value={String(data.summary.totalApprovedComparisons)}
              note={
                data.summary.includeUnapproved
                  ? t('benchmark.statIncludingPending')
                  : t('benchmark.statApprovedOnly')
              }
            />
            <Stat
              label={t('benchmark.statUniquePairs')}
              value={String(data.summary.uniquePairsEvaluated)}
              note={t('benchmark.statCanonicalPairs')}
            />
            <Stat
              label={t('benchmark.statModelsRanked')}
              value={String(data.summary.modelsRanked)}
              note={t('benchmark.statBradleyTerry')}
            />
            <Stat
              label={t('benchmark.statDomains')}
              value={String(data.summary.domainsCovered)}
              note={
                domain
                  ? t('benchmark.statFilteredDomain', { domain })
                  : t('benchmark.statAcrossDomains')
              }
            />
          </StatGroup>

          {/* Leaderboard Table + Elo 95% CI Range Capsules */}
          <section className="grid grid-cols-1 gap-grid-gap xl:grid-cols-12">
            <Card className="xl:col-span-6">
              <CardTitle>{t('benchmark.standingsTitle')}</CardTitle>
              <CardBody className="mt-4 overflow-x-auto">
                <Table className="min-w-[520px] table-fixed">
                  <colgroup>
                    <col className="w-[6%]" />
                    <col className="w-[35%]" />
                    <col className="w-[11%]" />
                    <col className="w-[12%]" />
                    <col className="w-[26%]" />
                    <col className="w-[10%]" />
                  </colgroup>
                  <TableHeader>
                    <TableRow>
                      <TableHead>#</TableHead>
                      <TableHead>{t('benchmark.colModel')}</TableHead>
                      <TableHead numeric>{t('benchmark.colElo')}</TableHead>
                      <TableHead numeric>{t('benchmark.colWinPct')}</TableHead>
                      <TableHead numeric>{t('benchmark.colWltbb')}</TableHead>
                      <TableHead numeric>{t('benchmark.colN')}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.leaderboard.map((row, idx) => (
                      <TableRow key={row.modelName} strong={idx === 0}>
                        <TableCell className="whitespace-nowrap tabular-nums">{idx + 1}</TableCell>
                        <TableCell
                          className="truncate font-medium text-ink"
                          title={row.modelName}
                        >
                          {row.modelName}
                        </TableCell>
                        <TableCell numeric className="whitespace-nowrap">
                          <span className="font-mono font-bold text-ink">
                            {Math.round(row.elo)}
                          </span>
                        </TableCell>
                        <TableCell numeric className="whitespace-nowrap">
                          {row.winRate.toFixed(1)}%
                        </TableCell>
                        <TableCell numeric quiet className="whitespace-nowrap">
                          {row.wins} / {row.losses} / {row.ties} / {row.bothBad}
                        </TableCell>
                        <TableCell numeric className="whitespace-nowrap">
                          {row.totalComparisons}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardBody>
            </Card>

            <Card className="xl:col-span-6">
              <CardTitle>{t('benchmark.ciTitle')}</CardTitle>
              <CardBody className="mt-2">
                <RangeCapsules
                  data={eloCapsulesData}
                  showAllLabels
                  yDomain={eloDomain}
                  yTickFormatter={(v) => String(Math.round(v))}
                  formatTooltip={(point) =>
                    point.lowK !== null && point.highK !== null
                      ? t('benchmark.ciTooltip', {
                          model: point.day,
                          low: point.lowK,
                          high: point.highK,
                        })
                      : t('benchmark.ciTooltipUnavailable', { model: point.day })
                  }
                  aria-label={t('benchmark.ciAria')}
                />
              </CardBody>
            </Card>
          </section>

          <Rule />

          {/* Pairwise Win-Rate Matrix + Multi-Dimensional Rubric Profiles */}
          <section className="grid grid-cols-1 gap-grid-gap xl:grid-cols-12">
            <Card className="xl:col-span-6">
              <CardTitle>{t('benchmark.matrixTitle')}</CardTitle>
              <CardSubtitle>{t('benchmark.matrixSubtitle')}</CardSubtitle>
              <CardBody className="mt-2 flex flex-1 flex-col">
                <MatrixHeat
                  features={data.winRateMatrix.models}
                  data={data.winRateMatrix.matrix}
                  height={COMPARISON_CHART_HEIGHT}
                  padded={false}
                  bandThresholds={[29, 44, 55, 70]}
                  bandLabels={['1–29%', '30–44%', '45–55%', '56–70%', '71%+']}
                  legendNote={t('benchmark.matrixLegendNote')}
                  formatTooltip={(rowModel, colModel, value) => {
                    const rIdx = data.winRateMatrix.models.indexOf(rowModel);
                    const cIdx = data.winRateMatrix.models.indexOf(colModel);
                    const cell = data.winRateMatrix.counts[rIdx]?.[cIdx];
                    if (!cell) {
                      return t('benchmark.matrixTooltipShort', {
                        row: rowModel,
                        col: colModel,
                        value,
                      });
                    }
                    return t('benchmark.matrixTooltip', {
                      row: rowModel,
                      col: colModel,
                      value,
                      wins: cell.wins,
                      losses: cell.losses,
                      ties: cell.ties,
                    });
                  }}
                  aria-label={t('benchmark.matrixAria')}
                />

                {pairwiseSummaries.length > 0 && (
                  <div className="mt-4 flex-1 overflow-x-auto border-t border-grid pt-4">
                    <Table className="min-w-[480px] table-fixed">
                      <colgroup>
                        <col className="w-[30%]" />
                        <col className="w-[16%]" />
                        <col className="w-[27%]" />
                        <col className="w-[27%]" />
                      </colgroup>
                      <TableHeader>
                        <TableRow>
                          <TableHead>{t('benchmark.colModel')}</TableHead>
                          <TableHead numeric>{t('benchmark.colH2h')}</TableHead>
                          <TableHead className="pl-4">{t('benchmark.colBestMatchup')}</TableHead>
                          <TableHead className="pl-3">{t('benchmark.colToughestMatchup')}</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {pairwiseSummaries.map((row) => (
                          <TableRow key={row.modelName}>
                            <TableCell
                              className="truncate font-medium text-ink"
                              title={row.modelName}
                            >
                              {row.modelName}
                            </TableCell>
                            <TableCell
                              numeric
                              quiet
                              className="whitespace-nowrap"
                              title={
                                row.faced > 0
                                  ? t('benchmark.h2hTooltip', {
                                      leads: row.leads,
                                      trails: row.trails,
                                      splits: row.splits,
                                      faced: row.faced,
                                      total: row.totalOpponents,
                                    })
                                  : undefined
                              }
                            >
                              {row.faced > 0
                                ? `${row.leads}-${row.trails}-${row.splits}`
                                : '—'}
                            </TableCell>
                            <TableCell
                              className="truncate pl-4"
                              title={
                                row.best
                                  ? t('benchmark.matchupCellTooltip', {
                                      winRate: row.best.winRate.toFixed(0),
                                      opponent: row.best.opponent,
                                      wins: row.best.wins,
                                      losses: row.best.losses,
                                      ties: row.best.ties,
                                    })
                                  : undefined
                              }
                            >
                              {row.best ? (
                                <>
                                  <span className="font-semibold tabular-nums text-ink">
                                    {row.best.winRate.toFixed(0)}%
                                  </span>{' '}
                                  <span className="text-muted">· {row.best.opponent}</span>
                                </>
                              ) : (
                                <span className="text-muted">—</span>
                              )}
                            </TableCell>
                            <TableCell
                              className="truncate pl-3"
                              title={
                                row.toughest
                                  ? t('benchmark.matchupCellTooltip', {
                                      winRate: row.toughest.winRate.toFixed(0),
                                      opponent: row.toughest.opponent,
                                      wins: row.toughest.wins,
                                      losses: row.toughest.losses,
                                      ties: row.toughest.ties,
                                    })
                                  : undefined
                              }
                            >
                              {row.toughest ? (
                                <>
                                  <span className="font-semibold tabular-nums text-ink">
                                    {row.toughest.winRate.toFixed(0)}%
                                  </span>{' '}
                                  <span className="text-muted">· {row.toughest.opponent}</span>
                                </>
                              ) : (
                                <span className="text-muted">—</span>
                              )}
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
              <CardTitle>{t('benchmark.profileTitle')}</CardTitle>
              <CardSubtitle>{t('benchmark.profileSubtitle')}</CardSubtitle>
              <CardBody className="mt-2 flex flex-1 flex-col">
                {hasParallelReadings ? (
                  <ParallelCoords
                    data={parallelData}
                    dimensions={parallelDimensions}
                    height={COMPARISON_CHART_HEIGHT}
                    padded={false}
                    entityLabel={t('benchmark.entityLabel')}
                    heroLabel={t('benchmark.heroLabel')}
                    formatValue={(v) => `${v}%`}
                    aria-label={t('benchmark.profileAria')}
                  />
                ) : (
                  <div
                    className="flex items-center justify-center"
                    style={{ height: COMPARISON_CHART_HEIGHT }}
                  >
                    <EmptyState
                      title={t('benchmark.profileEmptyTitle')}
                      hint={t('benchmark.profileEmptyHint')}
                    />
                  </div>
                )}

                <div className="mt-4 flex-1 overflow-x-auto border-t border-grid pt-4">
                  <Table
                    className="table-fixed"
                    style={{
                      minWidth: `${Math.max(480, 152 + data.dimensions.length * 82)}px`,
                    }}
                  >
                    <colgroup>
                      <col className="w-[30%]" />
                      {data.dimensions.map((d) => (
                        <col key={d.key} />
                      ))}
                    </colgroup>
                    <TableHeader>
                      <TableRow>
                        <TableHead>{t('benchmark.colModel')}</TableHead>
                        {data.dimensions.map((d) => {
                          const dimLabel = tRubricDimension(d.key, d.label).label;
                          return (
                            <TableHead
                              key={d.key}
                              numeric
                              className="truncate pl-3"
                              title={dimLabel}
                            >
                              {dimLabel}
                            </TableHead>
                          );
                        })}
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {data.dimensionProfiles.map((profile) => (
                        <TableRow key={profile.modelName}>
                          <TableCell
                            className="truncate font-medium text-ink"
                            title={profile.modelName}
                          >
                            {profile.modelName}
                          </TableCell>
                          {data.dimensions.map((d) => {
                            const val = profile.scores[d.key];
                            return (
                              <TableCell
                                key={d.key}
                                numeric
                                quiet
                                className="whitespace-nowrap pl-3"
                              >
                                {val === null || val === undefined
                                  ? '—'
                                  : `${val.toFixed(1)}%`}
                              </TableCell>
                            );
                          })}
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              </CardBody>
            </Card>
          </section>

          <Rule />

          {/* Per-Domain Breakdown */}
          <section className="space-y-4">
            <div>
              <p className="text-[9.5px] font-medium uppercase tracking-[0.14em] text-muted">
                {t('benchmark.domainKicker')}
              </p>
              <h2 className="mt-0.5 text-[18px] font-bold tracking-[-0.02em] text-ink">
                {t('benchmark.domainHeading')}
              </h2>
            </div>

            <div className="grid grid-cols-1 gap-grid-gap md:grid-cols-2">
              {data.domainRankings.map((group) => (
                <Card key={group.domain}>
                  <CardTitle>{group.domain}</CardTitle>
                  <CardSubtitle>
                    {t('benchmark.modelsEvaluated', { count: group.rankings.length })}
                  </CardSubtitle>
                  <CardBody className="mt-3 overflow-x-auto">
                    <Table className="min-w-[360px] table-fixed">
                      <colgroup>
                        <col className="w-[10%]" />
                        <col className="w-[56%]" />
                        <col className="w-[20%]" />
                        <col className="w-[14%]" />
                      </colgroup>
                      <TableHeader>
                        <TableRow>
                          <TableHead>#</TableHead>
                          <TableHead>{t('benchmark.colModel')}</TableHead>
                          <TableHead numeric>{t('benchmark.colWinPct')}</TableHead>
                          <TableHead numeric>{t('benchmark.colN')}</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {group.rankings.map((row, idx) => (
                          <TableRow key={`${group.domain}-${row.modelName}`} strong={idx === 0}>
                            <TableCell className="whitespace-nowrap tabular-nums">
                              {idx + 1}
                            </TableCell>
                            <TableCell
                              className="truncate font-medium text-ink"
                              title={row.modelName}
                            >
                              {row.modelName}
                            </TableCell>
                            <TableCell numeric className="whitespace-nowrap">
                              <span className="font-mono font-bold text-ink">
                                {row.winRate.toFixed(1)}%
                              </span>
                            </TableCell>
                            <TableCell numeric quiet className="whitespace-nowrap">
                              {row.comparisons}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </CardBody>
                </Card>
              ))}
            </div>
          </section>

          {/* Same-Model Trial Variance */}
          {data.sameModelTrialVariance.length > 0 && (
            <section className="space-y-4">
              <Rule />
              <Card>
                <CardTitle>{t('benchmark.trialVarianceTitle')}</CardTitle>
                <CardBody className="mt-4 overflow-x-auto">
                  <Table className="min-w-[580px] table-fixed">
                    <colgroup>
                      <col className="w-[32%]" />
                      <col className="w-[16%]" />
                      <col className="w-[20%]" />
                      <col className="w-[18%]" />
                      <col className="w-[14%]" />
                    </colgroup>
                    <TableHeader>
                      <TableRow>
                        <TableHead>{t('benchmark.colModel')}</TableHead>
                        <TableHead numeric>{t('benchmark.colTrialPairs')}</TableHead>
                        <TableHead numeric>{t('benchmark.colDecisiveSplit')}</TableHead>
                        <TableHead numeric>{t('benchmark.colTiesConsistent')}</TableHead>
                        <TableHead numeric>{t('benchmark.colBothBad')}</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {data.sameModelTrialVariance.map((row) => (
                        <TableRow key={row.modelName}>
                          <TableCell
                            className="truncate font-medium text-ink"
                            title={row.modelName}
                          >
                            {row.modelName}
                          </TableCell>
                          <TableCell numeric className="whitespace-nowrap">
                            {row.total}
                          </TableCell>
                          <TableCell numeric className="whitespace-nowrap">
                            {row.decisive} (
                            {row.total > 0 ? ((row.decisive / row.total) * 100).toFixed(0) : 0}%)
                          </TableCell>
                          <TableCell numeric className="whitespace-nowrap">
                            {row.ties}
                          </TableCell>
                          <TableCell numeric className="whitespace-nowrap">
                            {row.bothBad}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </CardBody>
              </Card>
            </section>
          )}
        </>
      )}
    </div>
  );
}
