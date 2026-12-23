import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { Alert } from '../../components/nodex/alert/component';
import { Card, CardBody, CardSubtitle, CardTitle } from '../../components/nodex/card/component';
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
} from '../../lib/api';

function fmtMetric(val: number | null, digits = 3): string {
  if (val === null || !Number.isFinite(val)) return '—';
  return val.toFixed(digits);
}

function fmtPct(val: number | null, signed = false): string {
  if (val === null || !Number.isFinite(val)) return '—';
  return `${signed && val > 0 ? '+' : ''}${val.toFixed(1)}%`;
}

export function AdminAnalyticsTab() {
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

  const agreementHeat = useMemo(() => {
    if (!data) return { names: [] as string[], matrix: [] as (number | null)[][] };
    const names = data.agreement.annotators.map((a) => a.name);
    const ids = data.agreement.annotators.map((a) => a.id);
    const matrix: (number | null)[][] = ids.map(() => ids.map(() => null));
    for (const pair of data.agreement.pairwiseMatrix) {
      const r = ids.indexOf(pair.annotatorAId);
      const c = ids.indexOf(pair.annotatorBId);
      if (r >= 0 && c >= 0 && pair.rawAgreementPct !== null) {
        matrix[r]![c] = Math.round(pair.rawAgreementPct);
        matrix[c]![r] = Math.round(pair.rawAgreementPct);
      }
    }
    return { names, matrix };
  }, [data]);

  const positionBiasSeries = useMemo(() => {
    if (!data) return [];
    return [
      {
        segment: 'Global',
        netAccounts:
          data.positionBias.global.netLeftBiasPct !== null
            ? Math.round(data.positionBias.global.netLeftBiasPct * 10) / 10
            : null,
      },
      ...data.positionBias.perAnnotator.map((a) => ({
        segment: a.annotatorName,
        netAccounts:
          a.netLeftBiasPct !== null ? Math.round(a.netLeftBiasPct * 10) / 10 : null,
      })),
    ];
  }, [data]);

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
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-grid pb-4">
        <p className="max-w-xl text-[11px] text-muted">
          Monitor inter-annotator reliability (Cohen&apos;s κ, Fleiss&apos; κ, Krippendorff&apos;s α), intra-annotator swap consistency, and Left/Right position bias.
        </p>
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

          <div className="pb-1">
            <Switch
              label="Include submitted/unapproved"
              checked={includeUnapproved}
              onChange={(e) => setIncludeUnapproved(e.target.checked)}
            />
          </div>
        </div>
      </div>

      {analyticsQuery.error && (
        <Alert severity="important" title="Failed to load quality analytics">
          {analyticsQuery.error instanceof Error
            ? analyticsQuery.error.message
            : 'Unexpected error loading analytics.'}
        </Alert>
      )}

      {analyticsQuery.isLoading ? (
        <p className="text-muted">
          Computing agreement, consistency, and position-bias diagnostics...
        </p>
      ) : !data ? null : (
        <>
          <StatGroup variant="ruled">
            <Stat
              label="Krippendorff α"
              value={fmtMetric(data.agreement.krippendorffAlphaOverall)}
              note={`${data.agreement.overlappingPairCount} overlapping pairs`}
            />
            <Stat
              label="Fleiss κ"
              value={fmtMetric(data.agreement.fleissKappa)}
              note="Multi-rater overall"
            />
            <Stat
              label="Swap Consistency"
              value={fmtPct(data.swapConsistency.overallRatePct)}
              note={`${data.swapConsistency.consistentChecks}/${data.swapConsistency.totalChecks} checks`}
            />
            <Stat
              label="Net Left Bias"
              value={fmtPct(data.positionBias.global.netLeftBiasPct, true)}
              note={`L ${fmtPct(data.positionBias.global.leftRatePct)} · R ${fmtPct(data.positionBias.global.rightRatePct)}`}
            />
            <Stat
              label="Review Approval"
              value={fmtPct(data.overview.approvalRate)}
              note={`${data.overview.approvedReviews} approved · ${data.overview.rejectedReviews} rejected`}
            />
            <Stat
              label="Median Pace"
              value={`${data.overview.medianDurationSec}s`}
              note={`${data.overview.totalAnnotations} annotations`}
            />
          </StatGroup>

          {/* Swap Consistency Gauge + Position Bias Diverging Bar */}
          <section className="grid grid-cols-1 gap-grid-gap xl:grid-cols-12">
            <Card className="xl:col-span-5">
              <CardTitle>Swap Consistency Rate</CardTitle>
              <CardSubtitle>
                Agreement between original and opposite-order consistency checks within the same ticket.
              </CardSubtitle>
              <CardBody className="mt-2">
                <TickGauge
                  data={
                    data.swapConsistency.overallRatePct !== null
                      ? {
                          percent: Math.round(data.swapConsistency.overallRatePct),
                          goalLabel: `${data.swapConsistency.consistentChecks} OF ${data.swapConsistency.totalChecks} SWAP CHECKS CONSISTENT`,
                        }
                      : null
                  }
                  aria-label="Intra-annotator swap consistency rate"
                />

                {data.swapConsistency.perAnnotator.length > 0 && (
                  <div className="mt-4 border-t border-grid pt-4">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Annotator</TableHead>
                          <TableHead numeric>Consistent</TableHead>
                          <TableHead numeric>Rate</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {data.swapConsistency.perAnnotator.map((r) => (
                          <TableRow key={r.annotatorId}>
                            <TableCell className="font-medium text-ink">
                              {r.annotatorName}
                            </TableCell>
                            <TableCell numeric>
                              {r.consistentChecks}/{r.totalChecks}
                            </TableCell>
                            <TableCell numeric>
                              <span className="font-mono font-bold text-ink">
                                {fmtPct(r.ratePct)}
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
              <CardTitle>Left vs. Right Screen Selection Skew</CardTitle>
              <CardSubtitle>
                Net percentage point skew (Left % − Right %) on decisive votes. Positive leans Left; negative leans Right; zero is unbiased.
              </CardSubtitle>
              <CardBody className="mt-2">
                {positionBiasSeries.some((s) => s.netAccounts !== null) ? (
                  <DivergingBar
                    data={positionBiasSeries}
                    valueSuffix=" pp Left bias"
                    yAxisWidth={112}
                    formatValue={(v) => `${v > 0 ? '+' : ''}${v.toFixed(1)}%`}
                    aria-label="Position bias diverging bar chart"
                  />
                ) : (
                  <EmptyState
                    title="No decisive position-bias readings yet"
                    hint="Position bias populates once annotators submit Left or Right selections."
                  />
                )}

                {data.positionBias.perAnnotator.length > 0 && (
                  <div className="mt-4 overflow-x-auto border-t border-grid pt-4">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Annotator</TableHead>
                          <TableHead numeric>N</TableHead>
                          <TableHead numeric>Left %</TableHead>
                          <TableHead numeric>Right %</TableHead>
                          <TableHead numeric>Net L−R</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {data.positionBias.perAnnotator.map((r) => (
                          <TableRow key={r.annotatorId}>
                            <TableCell className="font-medium text-ink">
                              {r.annotatorName}
                            </TableCell>
                            <TableCell numeric>{r.total}</TableCell>
                            <TableCell numeric>{fmtPct(r.leftRatePct)}</TableCell>
                            <TableCell numeric>{fmtPct(r.rightRatePct)}</TableCell>
                            <TableCell numeric>
                              <span className="font-mono font-bold text-ink">
                                {fmtPct(r.netLeftBiasPct, true)}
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
              <CardTitle>Pairwise Annotator Agreement &amp; Cohen&apos;s κ</CardTitle>
              <CardSubtitle>
                Computed over canonical A/B outcomes for overlapping pairs evaluated by multiple annotators.
              </CardSubtitle>
              <CardBody className="mt-2">
                {agreementHeat.names.length >= 2 &&
                data.agreement.pairwiseMatrix.some((p) => p.sharedPairs > 0) ? (
                  <MatrixHeat
                    features={agreementHeat.names}
                    data={agreementHeat.matrix}
                    bandThresholds={[49, 64, 74, 84]}
                    bandLabels={['1–49%', '50–64%', '65–74%', '75–84%', '85%+']}
                    legendNote="RAW AGREEMENT % ON SHARED CANONICAL PAIRS · SEE TABLE FOR COHEN'S κ"
                    formatTooltip={(a, b, val) => `${a} × ${b} — ${val}% raw agreement`}
                    aria-label="Pairwise annotator agreement matrix"
                  />
                ) : (
                  <EmptyState
                    title="No overlapping multi-annotator pairs yet"
                    hint="Assign overlapped tickets from the same match to distinct annotators to measure Cohen's κ and Krippendorff's α."
                  />
                )}

                {data.agreement.pairwiseMatrix.length > 0 && (
                  <div className="mt-4 overflow-x-auto border-t border-grid pt-4">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Annotator Pair</TableHead>
                          <TableHead numeric>Shared</TableHead>
                          <TableHead numeric>Agree %</TableHead>
                          <TableHead numeric>Cohen&apos;s κ</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {data.agreement.pairwiseMatrix.map((r) => (
                          <TableRow key={`${r.annotatorAId}:${r.annotatorBId}`}>
                            <TableCell className="font-medium text-ink">
                              {r.annotatorAName} × {r.annotatorBName}
                            </TableCell>
                            <TableCell numeric>{r.sharedPairs}</TableCell>
                            <TableCell numeric>{fmtPct(r.rawAgreementPct)}</TableCell>
                            <TableCell numeric>
                              <span className="font-mono font-bold text-ink">
                                {fmtMetric(r.cohenKappa)}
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
                      Per-Dimension Ordinal Krippendorff&apos;s α
                    </p>
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Rubric Dimension</TableHead>
                          <TableHead numeric>Shared Pairs</TableHead>
                          <TableHead numeric>Ordinal α</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {data.agreement.dimensionAgreement.map((r) => (
                          <TableRow key={r.dimension}>
                            <TableCell className="font-medium capitalize text-ink">
                              {r.dimension.replaceAll('_', ' ')}
                            </TableCell>
                            <TableCell numeric>{r.sharedPairCount}</TableCell>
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
              <CardTitle>Annotation Time Distribution</CardTitle>
              <CardSubtitle>
                Seconds spent per pair across submitted evaluations; detects speed-clicking outliers.
              </CardSubtitle>
              <CardBody className="mt-2">
                {hasDurationObservations ? (
                  <RungHistogram
                    data={durationHistogramData}
                    unit="s"
                    itemLabel="annotations"
                    medianLabel="MEDIAN DURATION BIN"
                    legendNote="ONE RUNG = ONE ANNOTATION · BINS IN SECONDS · DOT MARKS EVERY FIFTH"
                    aria-label="Annotation duration distribution histogram"
                  />
                ) : (
                  <EmptyState
                    title="No duration telemetry yet"
                    hint="Annotation timing histograms appear once tickets are submitted."
                  />
                )}

                <div className="mt-4 border-t border-grid pt-4">
                  <p className="mb-2 text-[9.5px] font-medium uppercase tracking-[0.12em] text-muted">
                    Ticket Pipeline Breakdown ({data.overview.totalTickets} total)
                  </p>
                  <div className="grid grid-cols-3 gap-2 text-[11px] sm:grid-cols-6">
                    {(
                      ['open', 'assigned', 'in_progress', 'submitted', 'approved', 'rejected'] as const
                    ).map((status) => (
                      <div key={status} className="rounded-[8px] border border-grid px-2.5 py-2">
                        <p className="text-[9px] uppercase tracking-[0.08em] text-muted">
                          {status.replace('_', ' ')}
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
