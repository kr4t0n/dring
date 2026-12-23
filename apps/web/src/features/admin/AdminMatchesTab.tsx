import type { MatchStatus, MatchType } from '@dring/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { Alert } from '../../components/nodex/alert/component';
import { Badge } from '../../components/nodex/badge/component';
import { Button } from '../../components/nodex/button/component';
import { Card, CardBody, CardSubtitle, CardTitle } from '../../components/nodex/card/component';
import { Checkbox, CheckboxGroup } from '../../components/nodex/checkbox/component';
import { EmptyState } from '../../components/nodex/empty-state/component';
import { Input } from '../../components/nodex/input/component';
import { Rule } from '../../components/nodex/rule/component';
import { Select } from '../../components/nodex/select/component';
import { Status } from '../../components/nodex/status/component';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '../../components/nodex/table/component';
import { Textarea } from '../../components/nodex/textarea/component';
import {
  apiRequest,
  type AdminUserDto,
  type ArtifactFiltersResponse,
  type MatchDetailResponse,
  type MatchListItemDto,
  type MatchPreviewResponse,
} from '../../lib/api';

function ticketStatusState(status: string): 'idle' | 'working' | 'done' | 'failed' {
  if (status === 'approved') return 'done';
  if (status === 'rejected') return 'failed';
  if (status === 'submitted' || status === 'in_review' || status === 'in_progress') {
    return 'working';
  }
  return 'idle';
}

export function AdminMatchesTab() {
  const queryClient = useQueryClient();

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [matchType, setMatchType] = useState<MatchType>('multi_model_pool');
  const [includeSameModelTrials, setIncludeSameModelTrials] = useState(false);
  const [selectedDatasets, setSelectedDatasets] = useState<string[]>([]);
  const [selectedDomains, setSelectedDomains] = useState<string[]>([]);
  const [selectedModelIds, setSelectedModelIds] = useState<string[]>([]);
  const [maxPairs, setMaxPairs] = useState('');
  const [ticketSize, setTicketSize] = useState(8);
  const [overlapCount, setOverlapCount] = useState(2);
  const [positionSwapRatio, setPositionSwapRatio] = useState(0.5);
  const [intraRepeatRatio, setIntraRepeatRatio] = useState(0.15);
  const [seed, setSeed] = useState(2026);

  const [preview, setPreview] = useState<MatchPreviewResponse | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [formSuccess, setFormSuccess] = useState<string | null>(null);
  const [selectedMatchId, setSelectedMatchId] = useState<string | null>(null);
  const [assignError, setAssignError] = useState<string | null>(null);

  const filtersQuery = useQuery({
    queryKey: ['artifact-filters'],
    queryFn: () => apiRequest<ArtifactFiltersResponse>('/api/artifacts/filters'),
  });

  const matchesQuery = useQuery({
    queryKey: ['matches-list'],
    queryFn: () => apiRequest<{ matches: MatchListItemDto[] }>('/api/admin/matches'),
  });

  const usersQuery = useQuery({
    queryKey: ['admin-users'],
    queryFn: () => apiRequest<{ users: AdminUserDto[] }>('/api/admin/users'),
  });

  const effectiveMatchId = selectedMatchId ?? matchesQuery.data?.matches[0]?.id ?? null;

  const matchDetailQuery = useQuery({
    queryKey: ['admin-match-detail', effectiveMatchId],
    enabled: Boolean(effectiveMatchId),
    queryFn: () => apiRequest<MatchDetailResponse>(`/api/admin/matches/${effectiveMatchId}`),
  });

  function buildPayload() {
    const parsedMaxPairs = maxPairs.trim() ? Math.round(Number(maxPairs)) : undefined;
    return {
      name: name.trim() || 'Untitled Evaluation Match',
      description: description.trim(),
      category: 'slides' as const,
      matchType,
      includeSameModelTrials: matchType === 'same_model_trials' || includeSameModelTrials,
      datasets: selectedDatasets.length > 0 ? selectedDatasets : undefined,
      domains: selectedDomains.length > 0 ? selectedDomains : undefined,
      modelIds: selectedModelIds.length > 0 ? selectedModelIds : undefined,
      maxPairs:
        parsedMaxPairs && Number.isFinite(parsedMaxPairs) && parsedMaxPairs > 0
          ? parsedMaxPairs
          : undefined,
      splitConfig: {
        ticketSize: Math.max(1, Math.round(Number(ticketSize) || 8)),
        overlapCount: Math.max(1, Math.min(10, Math.round(Number(overlapCount) || 2))),
        positionSwapRatio: Math.max(0, Math.min(1, Number(positionSwapRatio))),
        intraRepeatRatio: Math.max(0, Math.min(0.5, Number(intraRepeatRatio))),
        seed: Number.isFinite(Number(seed)) ? Math.round(Number(seed)) : 2026,
      },
      generateTicketsNow: true,
    };
  }

  const previewMutation = useMutation({
    mutationFn: () =>
      apiRequest<MatchPreviewResponse>('/api/admin/matches/preview', {
        method: 'POST',
        body: JSON.stringify(buildPayload()),
      }),
    onSuccess: (data) => {
      setFormError(null);
      setPreview(data);
    },
    onError: (err) => {
      setFormError(err instanceof Error ? err.message : 'Preview failed');
    },
  });

  const createMatchMutation = useMutation({
    mutationFn: () =>
      apiRequest<{ match: { id: string; name: string }; pairCount: number }>(
        '/api/admin/matches',
        {
          method: 'POST',
          body: JSON.stringify(buildPayload()),
        },
      ),
    onSuccess: (created) => {
      setFormError(null);
      setFormSuccess(
        `Created match "${created.match.name}" with ${created.pairCount} canonical pairs.`,
      );
      setName('');
      setDescription('');
      setPreview(null);
      setSelectedMatchId(created.match.id);
      void queryClient.invalidateQueries({ queryKey: ['matches-list'] });
    },
    onError: (err) => {
      setFormSuccess(null);
      setFormError(err instanceof Error ? err.message : 'Failed to create match');
    },
  });

  const updateMatchStatusMutation = useMutation({
    mutationFn: ({ id, status }: { id: string; status: MatchStatus }) =>
      apiRequest(`/api/admin/matches/${id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['matches-list'] });
      void queryClient.invalidateQueries({ queryKey: ['admin-match-detail', effectiveMatchId] });
    },
  });

  const assignTicketMutation = useMutation({
    mutationFn: ({
      ticketId,
      annotatorId,
      reviewerId,
    }: {
      ticketId: string;
      annotatorId?: string | null;
      reviewerId?: string | null;
    }) =>
      apiRequest(`/api/admin/tickets/${ticketId}/assign`, {
        method: 'PATCH',
        body: JSON.stringify({ annotatorId, reviewerId }),
      }),
    onSuccess: () => {
      setAssignError(null);
      void queryClient.invalidateQueries({ queryKey: ['admin-match-detail', effectiveMatchId] });
      void queryClient.invalidateQueries({ queryKey: ['matches-list'] });
    },
    onError: (err) => {
      setAssignError(err instanceof Error ? err.message : 'Assignment conflict');
    },
  });

  const annotators = (usersQuery.data?.users ?? []).filter(
    (u) => u.isActive && u.roles.includes('annotator'),
  );
  const reviewers = (usersQuery.data?.users ?? []).filter(
    (u) => u.isActive && u.roles.includes('reviewer'),
  );

  function toggleValue(list: string[], value: string, setter: (next: string[]) => void) {
    if (list.includes(value)) setter(list.filter((v) => v !== value));
    else setter([...list, value]);
  }

  return (
    <div className="space-y-8">
      <Card>
        <CardTitle>Create Evaluation Match &amp; Split Tickets</CardTitle>

        <CardBody className="mt-4 space-y-5">
          {formError && (
            <Alert severity="important" title="Match configuration error">
              {formError}
            </Alert>
          )}
          {formSuccess && (
            <Alert severity="note" title="Match created">
              {formSuccess}
            </Alert>
          )}

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <Input
              label="Match Name"
              placeholder="e.g. Slides Arena Wave 2 — Q4 Models"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <Select
              label="Match Type"
              value={matchType}
              onChange={(e) => setMatchType(e.target.value as MatchType)}
            >
              <option value="multi_model_pool">Multi-Model Pool (all pairs across models)</option>
              <option value="model_vs_model">Model vs. Model (head-to-head pair)</option>
              <option value="same_model_trials">Same-Model Trials (trial variance check)</option>
            </Select>
          </div>

          <Textarea
            label="Description"
            rows={2}
            placeholder="Evaluation scope, cohort notes, or rubric guidance..."
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />

          {(filtersQuery.data?.datasets ?? []).length > 0 && (
            <div>
              <p className="mb-2 text-[9.5px] font-medium uppercase tracking-[0.12em] text-muted">
                Datasets (empty = all datasets)
              </p>
              <CheckboxGroup>
                {(filtersQuery.data?.datasets ?? []).map((ds) => (
                  <Checkbox
                    key={ds}
                    label={ds}
                    checked={selectedDatasets.includes(ds)}
                    onChange={() => toggleValue(selectedDatasets, ds, setSelectedDatasets)}
                  />
                ))}
              </CheckboxGroup>
            </div>
          )}

          <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
            <div>
              <p className="mb-2 text-[9.5px] font-medium uppercase tracking-[0.12em] text-muted">
                Domains (empty = all domains)
              </p>
              <CheckboxGroup>
                {(filtersQuery.data?.domains ?? []).map((d) => (
                  <Checkbox
                    key={d}
                    label={d}
                    checked={selectedDomains.includes(d)}
                    onChange={() => toggleValue(selectedDomains, d, setSelectedDomains)}
                  />
                ))}
              </CheckboxGroup>
            </div>

            <div>
              <p className="mb-2 text-[9.5px] font-medium uppercase tracking-[0.12em] text-muted">
                Models (empty = all models)
              </p>
              <CheckboxGroup>
                {(filtersQuery.data?.models ?? []).map((m) => (
                  <Checkbox
                    key={m.id}
                    label={`${m.name} (${m.provider})`}
                    checked={selectedModelIds.includes(m.id)}
                    onChange={() => toggleValue(selectedModelIds, m.id, setSelectedModelIds)}
                  />
                ))}
              </CheckboxGroup>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4 md:grid-cols-6">
            <Input
              label="Max Pairs"
              type="number"
              min={1}
              max={5000}
              placeholder="All"
              value={maxPairs}
              onChange={(e) => setMaxPairs(e.target.value)}
            />
            <Input
              label="Items / Ticket"
              type="number"
              min={1}
              max={200}
              value={ticketSize}
              onChange={(e) => setTicketSize(Number(e.target.value))}
            />
            <Input
              label="Overlap Count"
              type="number"
              min={1}
              max={10}
              value={overlapCount}
              onChange={(e) => setOverlapCount(Number(e.target.value))}
            />
            <Input
              label="BA Swap Ratio (0–1)"
              type="number"
              min={0}
              max={1}
              step={0.1}
              value={positionSwapRatio}
              onChange={(e) => setPositionSwapRatio(Number(e.target.value))}
            />
            <Input
              label="Swap Check Ratio"
              type="number"
              min={0}
              max={0.5}
              step={0.05}
              value={intraRepeatRatio}
              onChange={(e) => setIntraRepeatRatio(Number(e.target.value))}
            />
            <Input
              label="Deterministic Seed"
              type="number"
              value={seed}
              onChange={(e) => setSeed(Number(e.target.value))}
            />
          </div>

          {matchType !== 'same_model_trials' && (
            <Checkbox
              label="Also include same-model multi-trial pairs in this match"
              checked={includeSameModelTrials}
              onChange={(e) => setIncludeSameModelTrials(e.target.checked)}
            />
          )}

          {preview && (
            <div className="rounded-[10px] border border-grid bg-paper p-4 text-[11.5px]">
              <p className="text-[9.5px] font-bold uppercase tracking-[0.12em] text-ink">
                Live Ticket Split Preview
              </p>
              {preview.summary ? (
                <div className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-6">
                  <div>
                    <p className="text-[9.5px] text-muted">Artifacts</p>
                    <p className="font-mono font-bold text-ink">{preview.candidateArtifactCount}</p>
                  </div>
                  <div>
                    <p className="text-[9.5px] text-muted">Unique Pairs</p>
                    <p className="font-mono font-bold text-ink">{preview.summary.pairCount}</p>
                  </div>
                  <div>
                    <p className="text-[9.5px] text-muted">Tickets</p>
                    <p className="font-mono font-bold text-ink">
                      {preview.summary.ticketCount} ({preview.summary.ticketsPerLayer}/layer)
                    </p>
                  </div>
                  <div>
                    <p className="text-[9.5px] text-muted">Total Items</p>
                    <p className="font-mono font-bold text-ink">{preview.summary.totalItems}</p>
                  </div>
                  <div>
                    <p className="text-[9.5px] text-muted">AB / BA Split</p>
                    <p className="font-mono font-bold text-ink">
                      {preview.summary.abCount} / {preview.summary.baCount}
                    </p>
                  </div>
                  <div>
                    <p className="text-[9.5px] text-muted">Swap Checks</p>
                    <p className="font-mono font-bold text-ink">
                      {preview.summary.consistencyCheckItems}
                    </p>
                  </div>
                </div>
              ) : (
                <p className="mt-1 text-muted">
                  Found {preview.candidateArtifactCount} candidate artifacts, but 0 eligible pairs for this filter &amp; match type.
                </p>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-3">
            <Button
              variant="outline"
              disabled={previewMutation.isPending}
              onClick={() => previewMutation.mutate()}
            >
              <RefreshCw className="h-3.5 w-3.5" />
              {previewMutation.isPending ? 'Calculating...' : 'Preview Split'}
            </Button>
            <Button
              variant="solid"
              disabled={!name.trim() || createMatchMutation.isPending}
              onClick={() => createMatchMutation.mutate()}
            >
              <Plus className="h-3.5 w-3.5" />
              {createMatchMutation.isPending ? 'Creating...' : 'Create Match & Generate Tickets'}
            </Button>
          </div>
        </CardBody>
      </Card>

      <Rule />

      <section className="grid grid-cols-1 gap-grid-gap xl:grid-cols-12">
        <Card className="xl:col-span-4">
          <CardTitle>Evaluation Matches</CardTitle>
          <CardBody className="mt-4">
            {(matchesQuery.data?.matches ?? []).length === 0 ? (
              <EmptyState title="No matches yet" hint="Create your first match above." />
            ) : (
              <div className="space-y-2">
                {(matchesQuery.data?.matches ?? []).map((m) => {
                  const active = m.id === effectiveMatchId;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => {
                        setSelectedMatchId(m.id);
                        setAssignError(null);
                      }}
                      className={[
                        'w-full rounded-[10px] border p-3 text-left transition-colors duration-control',
                        active ? 'border-ink bg-paper' : 'border-grid hover:border-muted',
                      ].join(' ')}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="text-[12.5px] font-bold text-ink">{m.name}</span>
                        <Badge variant={active ? 'solid' : 'outline'}>{m.status}</Badge>
                      </div>
                      <p className="mt-1 font-mono text-[10px] text-muted">
                        {m.pairCount} pairs · {m.ticketCount} tickets · {m.splitConfig.overlapCount}
                        × overlap
                      </p>
                    </button>
                  );
                })}
              </div>
            )}
          </CardBody>
        </Card>

        <Card className="xl:col-span-8">
          <CardTitle>{matchDetailQuery.data?.match.name ?? 'Select a Match'}</CardTitle>
          {matchDetailQuery.data && (
            <CardSubtitle>{matchDetailQuery.data.pairCount} canonical pairs</CardSubtitle>
          )}

          <CardBody className="mt-4">
            {!matchDetailQuery.data ? (
              <p className="text-muted">
                Select a match on the left to inspect and assign its tickets.
              </p>
            ) : (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-grid pb-3">
                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted">
                    <span>Type: {matchDetailQuery.data.match.matchType}</span>
                    <span>·</span>
                    <span>
                      BA swap:{' '}
                      {Math.round(matchDetailQuery.data.match.splitConfig.positionSwapRatio * 100)}%
                    </span>
                    <span>·</span>
                    <span>
                      Check ratio:{' '}
                      {Math.round(matchDetailQuery.data.match.splitConfig.intraRepeatRatio * 100)}%
                    </span>
                  </div>

                  <Select
                    aria-label="Match status"
                    value={matchDetailQuery.data.match.status}
                    autoWidth
                    onChange={(e) =>
                      updateMatchStatusMutation.mutate({
                        id: matchDetailQuery.data.match.id,
                        status: e.target.value as MatchStatus,
                      })
                    }
                  >
                    <option value="draft">draft</option>
                    <option value="active">active</option>
                    <option value="completed">completed</option>
                    <option value="archived">archived</option>
                  </Select>
                </div>

                {assignError && (
                  <Alert severity="important" title="Assignment blocked">
                    {assignError}
                  </Alert>
                )}

                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Ticket</TableHead>
                        <TableHead>Status</TableHead>
                        <TableHead numeric>Items (AB/BA/Chk)</TableHead>
                        <TableHead>Annotator</TableHead>
                        <TableHead>Reviewer</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {matchDetailQuery.data.tickets.map((t) => (
                        <TableRow key={t.id}>
                          <TableCell>
                            <span className="font-mono font-bold text-ink">
                              #{t.sequenceNumber} (r{t.revision})
                            </span>
                          </TableCell>
                          <TableCell>
                            <Status state={ticketStatusState(t.status)}>
                              {t.status.replace('_', ' ')}
                            </Status>
                          </TableCell>
                          <TableCell numeric quiet>
                            {t.itemStats.total} ({t.itemStats.ab}/{t.itemStats.ba}/
                            {t.itemStats.checks})
                          </TableCell>
                          <TableCell>
                            <select
                              aria-label={`Assign annotator for ticket #${t.sequenceNumber}`}
                              className="nx-select nx-select--auto text-[11px]"
                              value={t.annotatorId ?? ''}
                              disabled={assignTicketMutation.isPending}
                              onChange={(e) =>
                                assignTicketMutation.mutate({
                                  ticketId: t.id,
                                  annotatorId: e.target.value || null,
                                })
                              }
                            >
                              <option value="">Unassigned (open)</option>
                              {annotators.map((a) => (
                                <option key={a.id} value={a.id}>
                                  {a.name}
                                </option>
                              ))}
                            </select>
                          </TableCell>
                          <TableCell>
                            <select
                              aria-label={`Assign reviewer for ticket #${t.sequenceNumber}`}
                              className="nx-select nx-select--auto text-[11px]"
                              value={t.reviewerId ?? ''}
                              disabled={assignTicketMutation.isPending}
                              onChange={(e) =>
                                assignTicketMutation.mutate({
                                  ticketId: t.id,
                                  reviewerId: e.target.value || null,
                                })
                              }
                            >
                              <option value="">Any reviewer</option>
                              {reviewers.map((r) => (
                                <option key={r.id} value={r.id}>
                                  {r.name}
                                </option>
                              ))}
                            </select>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              </div>
            )}
          </CardBody>
        </Card>
      </section>
    </div>
  );
}
