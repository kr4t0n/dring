import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { Alert } from '../../components/nodex/alert/component';
import { Badge } from '../../components/nodex/badge/component';
import { Card, CardBody, CardSubtitle, CardTitle } from '../../components/nodex/card/component';
import { EmptyState } from '../../components/nodex/empty-state/component';
import { MatrixHeat } from '../../components/nodex/matrix-heat/component';
import { ParallelCoords } from '../../components/nodex/parallel-coords/component';
import { RangeCapsules } from '../../components/nodex/range-capsules/component';
import { Rule } from '../../components/nodex/rule/component';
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
import {
  apiRequest,
  type ArtifactFiltersResponse,
  type BenchmarkResponse,
  type MatchListItemDto,
} from '../../lib/api';
import { useAuth } from '../../lib/auth-context';

export function BenchmarkPage() {
  const { hasRole } = useAuth();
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
  });

  const data = benchmarkQuery.data;

  const eloCapsulesData = useMemo(() => {
    if (!data) return [];
    return data.leaderboard.map((row) => ({
      day: row.modelName,
      lowK: Math.round(row.eloCiLow),
      highK: Math.round(row.eloCiHigh),
    }));
  }, [data]);

  const eloDomain = useMemo<readonly [number, number]>(() => {
    if (!data || data.leaderboard.length === 0) return [800, 1200];
    const minVal = Math.min(...data.leaderboard.map((r) => r.eloCiLow));
    const maxVal = Math.max(...data.leaderboard.map((r) => r.eloCiHigh));
    const floor = Math.max(0, Math.floor((minVal - 40) / 50) * 50);
    const ceil = Math.ceil((maxVal + 40) / 50) * 50;
    return [floor, Math.max(floor + 100, ceil)];
  }, [data]);

  const parallelDimensions = useMemo(() => {
    if (!data) return [];
    return data.dimensions.map((d) => ({
      label: d.label.split(' ')[0] ?? d.label,
      min: -2,
      max: 2,
      scored: true,
    }));
  }, [data]);

  const parallelData = useMemo(() => {
    if (!data) return [];
    return data.dimensionProfiles.map((profile) => ({
      product: profile.modelName,
      values: data.dimensions.map((d) => profile.dimensionMeans[d.key] ?? null),
    }));
  }, [data]);

  const hasParallelReadings = parallelData.some((row) =>
    row.values.every((v) => typeof v === 'number' && Number.isFinite(v)),
  );

  return (
    <div className="space-y-8">
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-grid pb-5">
        <div>
          <p className="text-[9.5px] font-medium uppercase tracking-[0.14em] text-muted">
            Viewer · Official Benchmark
          </p>
          <h1 className="mt-1 text-[28px] font-bold tracking-[-0.025em] text-ink">
            Model Design Leaderboard
          </h1>
          <p className="mt-1 text-[12px] text-muted">
            Bradley-Terry MLE ratings on the Elo scale with 95% bootstrap confidence intervals, derived from blind human pairwise evaluations.
          </p>
        </div>

        <div className="flex flex-wrap items-end gap-3">
          <Select
            label="Domain"
            value={domain}
            onChange={(e) => setDomain(e.target.value)}
            autoWidth
          >
            <option value="">All domains</option>
            {(filtersQuery.data?.domains ?? []).map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </Select>

          <Select
            label="Match"
            value={matchId}
            onChange={(e) => setMatchId(e.target.value)}
            autoWidth
          >
            <option value="">All matches</option>
            {(matchesQuery.data?.matches ?? []).map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </Select>

          {isAdmin && (
            <div className="pb-1">
              <Switch
                label="Include unapproved"
                checked={includeUnapproved}
                onChange={(e) => setIncludeUnapproved(e.target.checked)}
              />
            </div>
          )}
        </div>
      </header>

      {benchmarkQuery.error && (
        <Alert severity="important" title="Failed to load benchmark">
          {benchmarkQuery.error instanceof Error
            ? benchmarkQuery.error.message
            : 'Unexpected error loading benchmark statistics.'}
        </Alert>
      )}

      {benchmarkQuery.isLoading ? (
        <p className="text-muted">Computing Bradley-Terry ratings and confidence intervals...</p>
      ) : !data || data.leaderboard.length === 0 ? (
        <EmptyState
          title="No approved benchmark evaluations yet"
          hint="Benchmark rankings populate automatically once blind tickets pass reviewer approval."
        />
      ) : (
        <>
          <StatGroup variant="ruled">
            <Stat
              label="Evaluations"
              value={String(data.summary.totalApprovedComparisons)}
              note={
                data.summary.includeUnapproved
                  ? 'Including pending review'
                  : 'Reviewer-approved only'
              }
            />
            <Stat
              label="Unique Pairs"
              value={String(data.summary.uniquePairsEvaluated)}
              note="Canonical A/B pairs"
            />
            <Stat
              label="Models Ranked"
              value={String(data.summary.modelsRanked)}
              note="Bradley-Terry MLE"
            />
            <Stat
              label="Domains"
              value={String(data.summary.domainsCovered)}
              note={domain ? `Filtered: ${domain}` : 'Across all domains'}
            />
          </StatGroup>

          {/* Leaderboard Table + Elo 95% CI Range Capsules */}
          <section className="grid grid-cols-1 gap-grid-gap xl:grid-cols-12">
            <Card className="xl:col-span-7">
              <CardTitle>Bradley-Terry / Elo Standings</CardTitle>
              <CardSubtitle>
                Base scale centered at 1000 Elo; ties contribute 0.5 win credit; both-bad comparisons excluded from strength MLE.
              </CardSubtitle>
              <CardBody className="mt-4 overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead numeric>#</TableHead>
                      <TableHead>Model</TableHead>
                      <TableHead numeric>Elo</TableHead>
                      <TableHead numeric>95% CI</TableHead>
                      <TableHead numeric>Win %</TableHead>
                      <TableHead numeric>W / L / T / BB</TableHead>
                      <TableHead numeric>N</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.leaderboard.map((row, idx) => (
                      <TableRow key={row.modelName} strong={idx === 0}>
                        <TableCell numeric>{idx + 1}</TableCell>
                        <TableCell>
                          <div className="flex items-center gap-2">
                            <span className="font-medium text-ink">{row.modelName}</span>
                            {idx === 0 && <Badge variant="solid">Leader</Badge>}
                          </div>
                        </TableCell>
                        <TableCell numeric>
                          <span className="font-mono font-bold text-ink">
                            {Math.round(row.elo)}
                          </span>
                        </TableCell>
                        <TableCell numeric quiet>
                          {Math.round(row.eloCiLow)}–{Math.round(row.eloCiHigh)}
                        </TableCell>
                        <TableCell numeric>{row.winRate.toFixed(1)}%</TableCell>
                        <TableCell numeric quiet>
                          {row.wins} / {row.losses} / {row.ties} / {row.bothBad}
                        </TableCell>
                        <TableCell numeric>{row.totalMatches}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardBody>
            </Card>

            <Card className="xl:col-span-5">
              <CardTitle>Elo 95% Confidence Intervals</CardTitle>
              <CardSubtitle>
                Capsule spans bootstrap lower to upper 95% Elo bound for each ranked model.
              </CardSubtitle>
              <CardBody className="mt-2">
                <RangeCapsules
                  data={eloCapsulesData}
                  showAllLabels
                  yDomain={eloDomain}
                  yTickFormatter={(v) => String(Math.round(v))}
                  formatTooltip={(point) =>
                    point.lowK !== null && point.highK !== null
                      ? `${point.day} — Elo 95% CI: ${point.lowK} to ${point.highK}`
                      : `${point.day} — Unavailable`
                  }
                  aria-label="Model Elo 95% confidence intervals"
                />
              </CardBody>
            </Card>
          </section>

          <Rule />

          {/* Pairwise Win-Rate Matrix + Multi-Dimensional Rubric Profiles */}
          <section className="grid grid-cols-1 gap-grid-gap xl:grid-cols-12">
            <Card className="xl:col-span-6">
              <CardTitle>Pairwise Win-Rate Matrix</CardTitle>
              <CardSubtitle>
                Percentage of decisive/tie comparisons won by the row model against the column model.
              </CardSubtitle>
              <CardBody className="mt-2">
                <MatrixHeat
                  features={data.winRateMatrix.models}
                  data={data.winRateMatrix.matrix}
                  bandThresholds={[29, 44, 55, 70]}
                  bandLabels={['1–29%', '30–44%', '45–55%', '56–70%', '71%+']}
                  legendNote="DASH = SELF-PAIR · DARKER INK = HIGHER ROW MODEL WIN RATE"
                  formatTooltip={(rowModel, colModel, value) => {
                    const rIdx = data.winRateMatrix.models.indexOf(rowModel);
                    const cIdx = data.winRateMatrix.models.indexOf(colModel);
                    const cell = data.winRateMatrix.cells[rIdx]?.[cIdx];
                    if (!cell) return `${rowModel} vs ${colModel} — ${value}%`;
                    return `${rowModel} vs ${colModel} — ${value}% (${cell.wins}W-${cell.losses}L-${cell.ties}T)`;
                  }}
                  aria-label="Pairwise model win-rate heatmap"
                />

                {data.winRateMatrix.models.length > 0 && (
                  <div className="mt-4 overflow-x-auto border-t border-grid pt-4">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Row vs Col</TableHead>
                          {data.winRateMatrix.models.map((m) => (
                            <TableHead key={m} numeric>
                              {m}
                            </TableHead>
                          ))}
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {data.winRateMatrix.models.map((rowModel, rIdx) => (
                          <TableRow key={rowModel}>
                            <TableCell className="font-medium text-ink">{rowModel}</TableCell>
                            {data.winRateMatrix.models.map((colModel, cIdx) => {
                              const cell = data.winRateMatrix.cells[rIdx]?.[cIdx];
                              return (
                                <TableCell key={colModel} numeric quiet>
                                  {rIdx === cIdx
                                    ? '—'
                                    : cell && cell.total > 0
                                      ? `${cell.winRatePct?.toFixed(0) ?? '0'}% (${cell.wins}-${cell.losses}-${cell.ties})`
                                      : '·'}
                                </TableCell>
                              );
                            })}
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                )}
              </CardBody>
            </Card>

            <Card className="xl:col-span-6">
              <CardTitle>Multi-Dimensional Design Profile</CardTitle>
              <CardSubtitle>
                Mean relative advantage per rubric dimension (−2 to +2). Drag any axis to brush and filter models.
              </CardSubtitle>
              <CardBody className="mt-2">
                {hasParallelReadings ? (
                  <ParallelCoords
                    data={parallelData}
                    dimensions={parallelDimensions}
                    entityLabel="MODEL"
                    heroLabel="HIGHEST COMPOSITE"
                    aria-label="Model multi-dimensional rubric profile"
                  />
                ) : (
                  <EmptyState
                    title="Incomplete dimensional profile"
                    hint="Requires evaluations covering all rubric dimensions across at least one model."
                  />
                )}

                <div className="mt-4 overflow-x-auto border-t border-grid pt-4">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Model</TableHead>
                        {data.dimensions.map((d) => (
                          <TableHead key={d.key} numeric>
                            {d.label}
                          </TableHead>
                        ))}
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {data.dimensionProfiles.map((profile) => (
                        <TableRow key={profile.modelName}>
                          <TableCell className="font-medium text-ink">
                            {profile.modelName}
                          </TableCell>
                          {data.dimensions.map((d) => {
                            const val = profile.dimensionMeans[d.key];
                            return (
                              <TableCell key={d.key} numeric quiet>
                                {val === null || val === undefined
                                  ? '—'
                                  : `${val > 0 ? '+' : ''}${val.toFixed(2)}`}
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
                Domain Stratification
              </p>
              <h2 className="mt-0.5 text-[18px] font-bold tracking-[-0.02em] text-ink">
                Rankings by Domain
              </h2>
            </div>

            <div className="grid grid-cols-1 gap-grid-gap md:grid-cols-2">
              {data.domainRankings.map((group) => (
                <Card key={group.domain}>
                  <CardTitle>{group.domain}</CardTitle>
                  <CardSubtitle>{group.totalComparisons} evaluations</CardSubtitle>
                  <CardBody className="mt-3 overflow-x-auto">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead numeric>#</TableHead>
                          <TableHead>Model</TableHead>
                          <TableHead numeric>Elo</TableHead>
                          <TableHead numeric>Win %</TableHead>
                          <TableHead numeric>N</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {group.leaderboard.map((row, idx) => (
                          <TableRow key={`${group.domain}-${row.modelName}`} strong={idx === 0}>
                            <TableCell numeric>{idx + 1}</TableCell>
                            <TableCell className="font-medium text-ink">{row.modelName}</TableCell>
                            <TableCell numeric>
                              <span className="font-mono font-bold text-ink">
                                {Math.round(row.elo)}
                              </span>
                            </TableCell>
                            <TableCell numeric>{row.winRate.toFixed(1)}%</TableCell>
                            <TableCell numeric quiet>
                              {row.totalMatches}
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
                <CardTitle>Same-Model Trial Variance</CardTitle>
                <CardSubtitle>
                  Pairwise evaluations comparing independent generation trials from the same model on identical prompts. High decisive rates indicate elevated output variance.
                </CardSubtitle>
                <CardBody className="mt-4 overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Model</TableHead>
                        <TableHead numeric>Trial Pairs</TableHead>
                        <TableHead numeric>Decisive Split</TableHead>
                        <TableHead numeric>Ties (Consistent)</TableHead>
                        <TableHead numeric>Both Bad</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {data.sameModelTrialVariance.map((row) => (
                        <TableRow key={row.modelName}>
                          <TableCell className="font-medium text-ink">{row.modelName}</TableCell>
                          <TableCell numeric>{row.total}</TableCell>
                          <TableCell numeric>
                            {row.decisive} (
                            {row.total > 0 ? ((row.decisive / row.total) * 100).toFixed(0) : 0}%)
                          </TableCell>
                          <TableCell numeric>{row.ties}</TableCell>
                          <TableCell numeric>{row.bothBad}</TableCell>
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
