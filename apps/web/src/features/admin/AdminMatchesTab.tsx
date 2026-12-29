import type { ConsistencyCheckScope, MatchStatus, MatchType, TicketStatus } from '@dring/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarClock, ChevronDown, Plus, RefreshCw } from 'lucide-react';
import { useMemo, useState } from 'react';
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
import { useI18n } from '../../lib/i18n';
import { datetimeLocalToIso, isoToDatetimeLocal } from '../../lib/schedule';

const TICKETS_PAGE_SIZE = 20;

const TICKET_STATUS_FILTER_ORDER: ReadonlyArray<TicketStatus> = [
  'open',
  'assigned',
  'in_progress',
  'submitted',
  'in_review',
  'approved',
  'rejected',
  'aborted',
  'dropped',
];

function ticketStatusState(status: string): 'idle' | 'working' | 'done' | 'failed' {
  if (status === 'approved') return 'done';
  if (status === 'rejected') return 'failed';
  if (status === 'submitted' || status === 'in_review' || status === 'in_progress') {
    return 'working';
  }
  return 'idle';
}

function formatUserOption(name: string, background: string): string {
  const trimmed = background.trim();
  if (!trimmed) return name;
  const preview = trimmed.length > 44 ? `${trimmed.slice(0, 44).trimEnd()}…` : trimmed;
  return `${name} — ${preview}`;
}

function formatUserTitle(
  user: { name: string; background: string } | null,
  fallback: string,
): string {
  if (!user) return fallback;
  const trimmed = user.background.trim();
  return trimmed ? `${user.name} — ${trimmed}` : user.name;
}

function formatDomainLabel(domain: string): string {
  return domain.replace(/\b[a-z]/g, (ch) => ch.toUpperCase());
}

export function AdminMatchesTab() {
  const queryClient = useQueryClient();
  const { t, tMatchStatus, tMatchType, tTicketStatus, formatDateTime } = useI18n();

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [startsAt, setStartsAt] = useState('');
  const [endsAt, setEndsAt] = useState('');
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
  const [consistencyCheckScope, setConsistencyCheckScope] =
    useState<ConsistencyCheckScope>('within_ticket');
  const [seed, setSeed] = useState(2026);

  const [preview, setPreview] = useState<MatchPreviewResponse | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [formSuccess, setFormSuccess] = useState<string | null>(null);
  const [selectedMatchId, setSelectedMatchId] = useState<string | null>(null);
  const [assignError, setAssignError] = useState<string | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [editingSchedule, setEditingSchedule] = useState(false);
  const [editStartsAt, setEditStartsAt] = useState('');
  const [editEndsAt, setEditEndsAt] = useState('');
  const [scheduleError, setScheduleError] = useState<string | null>(null);
  const [scheduleSuccess, setScheduleSuccess] = useState<string | null>(null);
  const [ticketStatusFilter, setTicketStatusFilter] = useState<'all' | TicketStatus>('all');
  const [ticketSearch, setTicketSearch] = useState('');
  const [ticketPage, setTicketPage] = useState(1);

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

  const startsAtIso = datetimeLocalToIso(startsAt);
  const endsAtIso = datetimeLocalToIso(endsAt);
  const createWindowInvalid = Boolean(
    startsAtIso && endsAtIso && Date.parse(endsAtIso) <= Date.parse(startsAtIso),
  );

  function buildPayload() {
    const parsedMaxPairs = maxPairs.trim() ? Math.round(Number(maxPairs)) : undefined;
    return {
      name: name.trim() || t('adminMatches.untitledMatch'),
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
        consistencyCheckScope,
        seed: Number.isFinite(Number(seed)) ? Math.round(Number(seed)) : 2026,
      },
      startsAt: startsAtIso ?? undefined,
      endsAt: endsAtIso ?? undefined,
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
      setFormError(err instanceof Error ? err.message : t('adminMatches.previewFailed'));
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
        t('adminMatches.createSuccess', {
          name: created.match.name,
          count: created.pairCount,
        }),
      );
      setName('');
      setDescription('');
      setStartsAt('');
      setEndsAt('');
      setPreview(null);
      setSelectedMatchId(created.match.id);
      setEditingSchedule(false);
      setScheduleError(null);
      setScheduleSuccess(null);
      setStatusError(null);
      setTicketStatusFilter('all');
      setTicketSearch('');
      setTicketPage(1);
      void queryClient.invalidateQueries({ queryKey: ['matches-list'] });
    },
    onError: (err) => {
      setFormSuccess(null);
      setFormError(err instanceof Error ? err.message : t('adminMatches.createFailed'));
    },
  });

  const updateMatchStatusMutation = useMutation({
    mutationFn: ({ id, status }: { id: string; status: MatchStatus }) =>
      apiRequest(`/api/admin/matches/${id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      }),
    onSuccess: () => {
      setStatusError(null);
      setEditingSchedule(false);
      void queryClient.invalidateQueries({ queryKey: ['matches-list'] });
      void queryClient.invalidateQueries({ queryKey: ['admin-match-detail', effectiveMatchId] });
    },
    onError: (err) => {
      setStatusError(err instanceof Error ? err.message : t('adminMatches.statusUpdateFailed'));
    },
  });

  const updateMatchScheduleMutation = useMutation({
    mutationFn: ({
      id,
      startsAt: nextStartsAt,
      endsAt: nextEndsAt,
      lockStart,
    }: {
      id: string;
      startsAt: string | null;
      endsAt: string | null;
      lockStart: boolean;
    }) => {
      const payload: { startsAt?: string | null; endsAt: string | null } = {
        endsAt: nextEndsAt,
      };
      if (!lockStart) {
        payload.startsAt = nextStartsAt;
      }
      return apiRequest(`/api/admin/matches/${id}/schedule`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
    },
    onSuccess: () => {
      setScheduleError(null);
      setScheduleSuccess(t('adminMatches.scheduleUpdated'));
      setEditingSchedule(false);
      void queryClient.invalidateQueries({ queryKey: ['matches-list'] });
      void queryClient.invalidateQueries({ queryKey: ['admin-match-detail', effectiveMatchId] });
    },
    onError: (err) => {
      setScheduleSuccess(null);
      setScheduleError(
        err instanceof Error ? err.message : t('adminMatches.scheduleUpdateFailed'),
      );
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
      setAssignError(err instanceof Error ? err.message : t('adminMatches.assignmentConflict'));
    },
  });

  const annotators = (usersQuery.data?.users ?? []).filter(
    (u) => u.isActive && u.roles.includes('annotator'),
  );
  const reviewers = (usersQuery.data?.users ?? []).filter(
    (u) => u.isActive && u.roles.includes('reviewer'),
  );

  const matchTickets = useMemo(
    () => matchDetailQuery.data?.tickets ?? [],
    [matchDetailQuery.data?.tickets],
  );

  const ticketsMatchingSearch = useMemo(() => {
    const q = ticketSearch.trim().toLowerCase();
    if (!q) return matchTickets;
    return matchTickets.filter((tk) => {
      if (`#${tk.sequenceNumber}`.includes(q) || String(tk.sequenceNumber).includes(q)) return true;
      if (tk.domains.some((d) => d.toLowerCase().includes(q))) return true;
      if (tk.annotator?.name.toLowerCase().includes(q)) return true;
      if (tk.annotator?.background.toLowerCase().includes(q)) return true;
      if (tk.reviewer?.name.toLowerCase().includes(q)) return true;
      if (tk.reviewer?.background.toLowerCase().includes(q)) return true;
      return false;
    });
  }, [matchTickets, ticketSearch]);

  const ticketStatusCounts = useMemo(() => {
    const counts: Partial<Record<TicketStatus, number>> = {};
    for (const tk of ticketsMatchingSearch) {
      counts[tk.status] = (counts[tk.status] ?? 0) + 1;
    }
    return counts;
  }, [ticketsMatchingSearch]);

  const filteredTickets = useMemo(() => {
    if (ticketStatusFilter === 'all') return ticketsMatchingSearch;
    return ticketsMatchingSearch.filter((tk) => tk.status === ticketStatusFilter);
  }, [ticketsMatchingSearch, ticketStatusFilter]);

  const ticketTotalPages = Math.max(1, Math.ceil(filteredTickets.length / TICKETS_PAGE_SIZE));
  const safeTicketPage = Math.min(ticketPage, ticketTotalPages);
  const pagedTickets = useMemo(() => {
    const start = (safeTicketPage - 1) * TICKETS_PAGE_SIZE;
    return filteredTickets.slice(start, start + TICKETS_PAGE_SIZE);
  }, [filteredTickets, safeTicketPage]);

  function toggleValue(list: string[], value: string, setter: (next: string[]) => void) {
    if (list.includes(value)) setter(list.filter((v) => v !== value));
    else setter([...list, value]);
  }

  return (
    <div className="space-y-8">
      <Card>
        <CardTitle>{t('adminMatches.createCardTitle')}</CardTitle>

        <CardBody className="mt-4 space-y-5">
          {formError && (
            <Alert severity="important" title={t('adminMatches.configErrorTitle')}>
              {formError}
            </Alert>
          )}
          {formSuccess && (
            <Alert severity="note" title={t('adminMatches.matchCreatedTitle')}>
              {formSuccess}
            </Alert>
          )}

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <Input
              label={t('adminMatches.matchNameLabel')}
              placeholder={t('adminMatches.matchNamePlaceholder')}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <Select
              label={t('adminMatches.matchTypeLabel')}
              value={matchType}
              onChange={(e) => setMatchType(e.target.value as MatchType)}
            >
              <option value="multi_model_pool">{tMatchType('multi_model_pool')}</option>
              <option value="model_vs_model">{tMatchType('model_vs_model')}</option>
              <option value="same_model_trials">{tMatchType('same_model_trials')}</option>
            </Select>
          </div>

          <Textarea
            label={t('adminMatches.descriptionLabel')}
            rows={2}
            placeholder={t('adminMatches.descriptionPlaceholder')}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />

          <div className="space-y-1.5">
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <Input
                label={t('adminMatches.startsAtLabel')}
                type="datetime-local"
                value={startsAt}
                onChange={(e) => setStartsAt(e.target.value)}
              />
              <Input
                label={t('adminMatches.endsAtLabel')}
                type="datetime-local"
                value={endsAt}
                min={startsAt || undefined}
                error={createWindowInvalid ? t('adminMatches.scheduleInvalidWindow') : undefined}
                onChange={(e) => setEndsAt(e.target.value)}
              />
            </div>
            <p className="text-[11px] leading-relaxed text-muted">
              {t('adminMatches.scheduleHelp')}
            </p>
          </div>

          {(filtersQuery.data?.datasets ?? []).length > 0 && (
            <div>
              <p className="mb-2 text-[9.5px] font-medium uppercase tracking-[0.12em] text-muted">
                {t('adminMatches.datasetsHeading')}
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
                {t('adminMatches.domainsHeading')}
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
                {t('adminMatches.modelsHeading')}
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

          <div className="grid grid-cols-2 gap-4 md:grid-cols-7">
            <Input
              label={t('adminMatches.maxPairsLabel')}
              type="number"
              min={1}
              max={5000}
              placeholder={t('common.all')}
              value={maxPairs}
              onChange={(e) => setMaxPairs(e.target.value)}
            />
            <Input
              label={t('adminMatches.itemsPerTicketLabel')}
              type="number"
              min={1}
              max={200}
              value={ticketSize}
              onChange={(e) => setTicketSize(Number(e.target.value))}
            />
            <Input
              label={t('adminMatches.overlapCountLabel')}
              type="number"
              min={1}
              max={10}
              value={overlapCount}
              onChange={(e) => setOverlapCount(Number(e.target.value))}
            />
            <Input
              label={t('adminMatches.baSwapRatioLabel')}
              type="number"
              min={0}
              max={1}
              step={0.1}
              value={positionSwapRatio}
              onChange={(e) => setPositionSwapRatio(Number(e.target.value))}
            />
            <Input
              label={t('adminMatches.swapCheckRatioLabel')}
              type="number"
              min={0}
              max={0.5}
              step={0.05}
              value={intraRepeatRatio}
              onChange={(e) => setIntraRepeatRatio(Number(e.target.value))}
            />
            <Select
              label={t('adminMatches.swapCheckScopeLabel')}
              value={consistencyCheckScope}
              onChange={(e) => setConsistencyCheckScope(e.target.value as ConsistencyCheckScope)}
            >
              <option value="within_ticket">{t('adminMatches.swapCheckScopeWithin')}</option>
              <option value="cross_ticket">{t('adminMatches.swapCheckScopeCross')}</option>
            </Select>
            <Input
              label={t('adminMatches.seedLabel')}
              type="number"
              value={seed}
              onChange={(e) => setSeed(Number(e.target.value))}
            />
          </div>

          {matchType !== 'same_model_trials' && (
            <Checkbox
              label={t('adminMatches.includeSameModelCheckbox')}
              checked={includeSameModelTrials}
              onChange={(e) => setIncludeSameModelTrials(e.target.checked)}
            />
          )}

          {preview && (
            <div className="rounded-[10px] border border-grid bg-paper p-4 text-[11.5px]">
              <p className="text-[9.5px] font-bold uppercase tracking-[0.12em] text-ink">
                {t('adminMatches.previewTitle')}
              </p>
              {preview.summary ? (
                <div className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-6">
                  <div>
                    <p className="text-[9.5px] text-muted">{t('adminMatches.previewArtifacts')}</p>
                    <p className="font-mono font-bold text-ink">{preview.candidateArtifactCount}</p>
                  </div>
                  <div>
                    <p className="text-[9.5px] text-muted">
                      {t('adminMatches.previewUniquePairs')}
                    </p>
                    <p className="font-mono font-bold text-ink">{preview.summary.pairCount}</p>
                  </div>
                  <div>
                    <p className="text-[9.5px] text-muted">{t('adminMatches.previewTickets')}</p>
                    <p className="font-mono font-bold text-ink">
                      {t('adminMatches.previewPerLayer', {
                        count: preview.summary.ticketCount,
                        perLayer: preview.summary.ticketsPerLayer,
                      })}
                    </p>
                  </div>
                  <div>
                    <p className="text-[9.5px] text-muted">
                      {t('adminMatches.previewTotalItems')}
                    </p>
                    <p className="font-mono font-bold text-ink">{preview.summary.totalItems}</p>
                  </div>
                  <div>
                    <p className="text-[9.5px] text-muted">{t('adminMatches.previewAbBa')}</p>
                    <p className="font-mono font-bold text-ink">
                      {preview.summary.abCount} / {preview.summary.baCount}
                    </p>
                  </div>
                  <div>
                    <p className="text-[9.5px] text-muted">
                      {t('adminMatches.previewSwapChecks')}
                    </p>
                    <p className="font-mono font-bold text-ink">
                      {preview.summary.consistencyCheckItems}
                    </p>
                  </div>
                </div>
              ) : (
                <p className="mt-1 text-muted">
                  {t('adminMatches.previewNoPairs', { count: preview.candidateArtifactCount })}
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
              {previewMutation.isPending
                ? t('adminMatches.calculating')
                : t('adminMatches.previewSplit')}
            </Button>
            <Button
              variant="solid"
              disabled={!name.trim() || createWindowInvalid || createMatchMutation.isPending}
              onClick={() => createMatchMutation.mutate()}
            >
              <Plus className="h-3.5 w-3.5" />
              {createMatchMutation.isPending
                ? t('adminMatches.creating')
                : t('adminMatches.createMatchBtn')}
            </Button>
          </div>
        </CardBody>
      </Card>

      <Rule />

      <section className="grid grid-cols-1 items-start gap-grid-gap xl:grid-cols-12">
        <Card className="xl:col-span-4">
          <CardTitle>{t('adminMatches.evaluationMatchesTitle')}</CardTitle>
          <CardBody className="mt-4">
            {(matchesQuery.data?.matches ?? []).length === 0 ? (
              <EmptyState
                title={t('adminMatches.noMatchesTitle')}
                hint={t('adminMatches.noMatchesHint')}
              />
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
                        setStatusError(null);
                        setEditingSchedule(false);
                        setScheduleError(null);
                        setScheduleSuccess(null);
                        setTicketStatusFilter('all');
                        setTicketSearch('');
                        setTicketPage(1);
                      }}
                      className={[
                        'w-full rounded-[10px] border p-3 text-left transition-colors duration-control',
                        active ? 'border-ink bg-paper' : 'border-grid hover:border-muted',
                      ].join(' ')}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="text-[12.5px] font-bold text-ink">{m.name}</span>
                        <Badge variant={active ? 'solid' : 'outline'}>
                          {tMatchStatus(m.status)}
                        </Badge>
                      </div>
                      <p className="mt-1 font-mono text-[10px] text-muted">
                        {t('adminMatches.matchListMeta', {
                          pairs: m.pairCount,
                          tickets: m.ticketCount,
                          overlap: m.splitConfig.overlapCount,
                        })}
                      </p>
                      {(m.startsAt || m.endsAt) && (
                        <p className="mt-0.5 font-mono text-[10px] text-muted">
                          {[
                            m.startsAt
                              ? t('adminMatches.scheduleStarts', {
                                  time: formatDateTime(m.startsAt),
                                })
                              : null,
                            m.endsAt
                              ? t('adminMatches.scheduleEnds', {
                                  time: formatDateTime(m.endsAt),
                                })
                              : null,
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </p>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </CardBody>
        </Card>

        <Card className="xl:col-span-8">
          <CardTitle>
            {matchDetailQuery.data?.match.name ?? t('adminMatches.selectMatchTitle')}
          </CardTitle>
          {matchDetailQuery.data && (
            <CardSubtitle>
              {t('adminMatches.canonicalPairs', { count: matchDetailQuery.data.pairCount })}
            </CardSubtitle>
          )}

          <CardBody className="mt-4">
            {!matchDetailQuery.data ? (
              <p className="text-muted">{t('adminMatches.selectMatchPrompt')}</p>
            ) : (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-grid pb-3">
                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted">
                    <span>
                      {t('adminMatches.typeMeta', {
                        type: tMatchType(matchDetailQuery.data.match.matchType, true),
                      })}
                    </span>
                    <span>·</span>
                    <span>
                      {t('adminMatches.baSwapMeta', {
                        pct: Math.round(
                          matchDetailQuery.data.match.splitConfig.positionSwapRatio * 100,
                        ),
                      })}
                    </span>
                    <span>·</span>
                    <span>
                      {t('adminMatches.checkRatioMeta', {
                        pct: Math.round(
                          matchDetailQuery.data.match.splitConfig.intraRepeatRatio * 100,
                        ),
                      })}
                      {matchDetailQuery.data.match.splitConfig.consistencyCheckScope ===
                        'cross_ticket' && ` (${t('adminMatches.swapCheckScopeCross')})`}
                    </span>
                  </div>

                  <Select
                    aria-label={t('adminMatches.matchStatusAria')}
                    value={matchDetailQuery.data.match.status}
                    autoWidth
                    onChange={(e) =>
                      updateMatchStatusMutation.mutate({
                        id: matchDetailQuery.data.match.id,
                        status: e.target.value as MatchStatus,
                      })
                    }
                  >
                    <option value="draft">{tMatchStatus('draft')}</option>
                    <option value="scheduled">{tMatchStatus('scheduled')}</option>
                    <option value="active">{tMatchStatus('active')}</option>
                    <option value="completed">{tMatchStatus('completed')}</option>
                    <option value="archived">{tMatchStatus('archived')}</option>
                  </Select>
                </div>

                {/* Match schedule window bar + inline editor */}
                {(() => {
                  const detailMatch = matchDetailQuery.data.match;
                  const canEditSchedule =
                    detailMatch.status !== 'completed' && detailMatch.status !== 'archived';
                  const startLocked = detailMatch.status === 'active';
                  const editStartIso = startLocked
                    ? detailMatch.startsAt
                    : datetimeLocalToIso(editStartsAt);
                  const editEndIso = datetimeLocalToIso(editEndsAt);
                  const editWindowInvalid = Boolean(
                    editStartIso &&
                      editEndIso &&
                      Date.parse(editEndIso) <= Date.parse(editStartIso),
                  );
                  return (
                    <div className="space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-grid px-3.5 py-2.5 text-[11px]">
                        <div className="flex flex-wrap items-center gap-2 font-mono text-muted">
                          <CalendarClock className="h-3.5 w-3.5 shrink-0 text-ink" />
                          {detailMatch.startsAt || detailMatch.endsAt ? (
                            <>
                              {detailMatch.startsAt && (
                                <span>
                                  {t('adminMatches.scheduleStarts', {
                                    time: formatDateTime(detailMatch.startsAt),
                                  })}
                                </span>
                              )}
                              {detailMatch.startsAt && detailMatch.endsAt && <span>·</span>}
                              {detailMatch.endsAt && (
                                <span className="text-ink">
                                  {t('adminMatches.scheduleEnds', {
                                    time: formatDateTime(detailMatch.endsAt),
                                  })}
                                </span>
                              )}
                            </>
                          ) : (
                            <span>{t('adminMatches.scheduleNone')}</span>
                          )}
                        </div>
                        {canEditSchedule && !editingSchedule && (
                          <Button
                            variant="outline"
                            onClick={() => {
                              setEditStartsAt(isoToDatetimeLocal(detailMatch.startsAt));
                              setEditEndsAt(isoToDatetimeLocal(detailMatch.endsAt));
                              setScheduleError(null);
                              setScheduleSuccess(null);
                              setEditingSchedule(true);
                            }}
                          >
                            {t('adminMatches.editScheduleBtn')}
                          </Button>
                        )}
                      </div>

                      {editingSchedule && canEditSchedule && (
                        <div className="space-y-3 rounded-[10px] border border-ink bg-paper p-3.5">
                          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                            <div className="space-y-1">
                              <Input
                                label={t('adminMatches.startsAtLabel')}
                                type="datetime-local"
                                value={editStartsAt}
                                disabled={startLocked}
                                onChange={(e) => setEditStartsAt(e.target.value)}
                              />
                              {!startLocked && editStartsAt && (
                                <Button
                                  variant="quiet"
                                  onClick={() => setEditStartsAt('')}
                                >
                                  {t('adminMatches.clearTimeBtn')}
                                </Button>
                              )}
                            </div>
                            <div className="space-y-1">
                              <Input
                                label={t('adminMatches.endsAtLabel')}
                                type="datetime-local"
                                value={editEndsAt}
                                min={editStartsAt || undefined}
                                error={
                                  editWindowInvalid
                                    ? t('adminMatches.scheduleInvalidWindow')
                                    : undefined
                                }
                                onChange={(e) => setEditEndsAt(e.target.value)}
                              />
                              {editEndsAt && (
                                <Button
                                  variant="quiet"
                                  onClick={() => setEditEndsAt('')}
                                >
                                  {t('adminMatches.clearTimeBtn')}
                                </Button>
                              )}
                            </div>
                          </div>

                          {startLocked && (
                            <p className="text-[11px] text-muted">
                              {t('adminMatches.scheduleStartLockedHint')}
                            </p>
                          )}

                          {scheduleError && (
                            <Alert
                              severity="important"
                              title={t('adminMatches.scheduleUpdateFailed')}
                            >
                              {scheduleError}
                            </Alert>
                          )}

                          <div className="flex flex-wrap items-center gap-2">
                            <Button
                              variant="solid"
                              disabled={editWindowInvalid || updateMatchScheduleMutation.isPending}
                              onClick={() =>
                                updateMatchScheduleMutation.mutate({
                                  id: detailMatch.id,
                                  startsAt: editStartIso,
                                  endsAt: editEndIso,
                                  lockStart: startLocked,
                                })
                              }
                            >
                              {updateMatchScheduleMutation.isPending
                                ? t('adminMatches.savingSchedule')
                                : t('adminMatches.saveScheduleBtn')}
                            </Button>
                            <Button
                              variant="outline"
                              disabled={updateMatchScheduleMutation.isPending}
                              onClick={() => {
                                setEditingSchedule(false);
                                setScheduleError(null);
                              }}
                            >
                              {t('adminMatches.cancelScheduleBtn')}
                            </Button>
                          </div>
                        </div>
                      )}

                      {scheduleSuccess && !editingSchedule && (
                        <Alert severity="note" title={t('adminMatches.scheduleUpdated')}>
                          {scheduleSuccess}
                        </Alert>
                      )}
                    </div>
                  );
                })()}

                {statusError && (
                  <Alert severity="important" title={t('adminMatches.statusUpdateErrorTitle')}>
                    {statusError}
                  </Alert>
                )}

                {assignError && (
                  <Alert severity="important" title={t('adminMatches.assignmentBlockedTitle')}>
                    {assignError}
                  </Alert>
                )}

                {/* Ticket filter & search toolbar */}
                {matchTickets.length > 0 && (
                  <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setTicketStatusFilter('all');
                          setTicketPage(1);
                        }}
                        className={[
                          'rounded-pill border px-2.5 py-1 text-[10.5px] font-semibold transition-colors duration-control',
                          ticketStatusFilter === 'all'
                            ? 'border-ink bg-ink text-paper'
                            : 'border-grid bg-paper text-muted hover:border-ink hover:text-ink',
                        ].join(' ')}
                      >
                        {t('adminMatches.ticketFilterAll', {
                          count: ticketsMatchingSearch.length,
                        })}
                      </button>
                      {TICKET_STATUS_FILTER_ORDER.filter(
                        (st) => (ticketStatusCounts[st] ?? 0) > 0 || ticketStatusFilter === st,
                      ).map((st) => (
                        <button
                          key={st}
                          type="button"
                          onClick={() => {
                            setTicketStatusFilter(st);
                            setTicketPage(1);
                          }}
                          className={[
                            'rounded-pill border px-2.5 py-1 text-[10.5px] font-semibold transition-colors duration-control',
                            ticketStatusFilter === st
                              ? 'border-ink bg-ink text-paper'
                              : 'border-grid bg-paper text-muted hover:border-ink hover:text-ink',
                          ].join(' ')}
                        >
                          {tTicketStatus(st)} ({ticketStatusCounts[st] ?? 0})
                        </button>
                      ))}
                    </div>

                    <div className="w-56">
                      <Input
                        aria-label={t('adminMatches.ticketSearchPlaceholder')}
                        placeholder={t('adminMatches.ticketSearchPlaceholder')}
                        value={ticketSearch}
                        onChange={(e) => {
                          setTicketSearch(e.target.value);
                          setTicketPage(1);
                        }}
                      />
                    </div>
                  </div>
                )}

                {filteredTickets.length === 0 ? (
                  <p className="py-4 text-[12px] text-muted">
                    {t('adminMatches.noTicketsMatchFilter')}
                  </p>
                ) : (
                  <>
                    <div className="overflow-x-auto">
                      <Table className="min-w-[740px] table-fixed">
                        <colgroup>
                          <col className="w-[30%]" />
                          <col className="w-[11%]" />
                          <col className="w-[9%]" />
                          <col className="w-[25%]" />
                          <col className="w-[25%]" />
                        </colgroup>
                        <TableHeader>
                          <TableRow>
                            <TableHead>{t('adminMatches.colTicket')}</TableHead>
                            <TableHead>{t('adminMatches.colStatus')}</TableHead>
                            <TableHead
                              numeric
                              className="pr-6"
                              title={t('adminMatches.colItemsStats')}
                            >
                              {t('adminMatches.colItems')}
                            </TableHead>
                            <TableHead className="pr-3">{t('adminMatches.colAnnotator')}</TableHead>
                            <TableHead>{t('adminMatches.colReviewer')}</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {pagedTickets.map((tk) => {
                            const formattedDomains = tk.domains.map(formatDomainLabel).join(' · ');
                            const isTerminal =
                              tk.status === 'aborted' || tk.status === 'dropped';
                            const annotatorTitle = formatUserTitle(
                              tk.annotator,
                              t('adminMatches.unassignedOpen'),
                            );
                            const reviewerTitle = formatUserTitle(
                              tk.reviewer,
                              t('adminMatches.anyReviewer'),
                            );
                            const breakdownTitle = t('adminMatches.itemsBreakdownTitle', {
                              ab: tk.itemStats.ab,
                              ba: tk.itemStats.ba,
                              checks: tk.itemStats.checks,
                            });
                            return (
                              <TableRow key={tk.id}>
                                <TableCell className="pr-3">
                                  <div className="min-w-0">
                                    <div className="flex items-baseline gap-1.5">
                                      <span className="whitespace-nowrap font-mono text-[12px] font-bold text-ink">
                                        #{tk.sequenceNumber}
                                      </span>
                                      <span className="whitespace-nowrap font-mono text-[10px] text-muted">
                                        r{tk.revision}
                                      </span>
                                    </div>
                                    {formattedDomains && (
                                      <p
                                        className="mt-0.5 truncate text-[10.5px] leading-snug text-muted"
                                        title={formattedDomains}
                                      >
                                        {formattedDomains}
                                      </p>
                                    )}
                                  </div>
                                </TableCell>
                                <TableCell className="whitespace-nowrap pr-3">
                                  <Status state={ticketStatusState(tk.status)}>
                                    {tTicketStatus(tk.status)}
                                  </Status>
                                </TableCell>
                                <TableCell numeric className="whitespace-nowrap pr-6">
                                  <span
                                    className="block font-mono text-[12px] font-semibold leading-tight text-ink"
                                    title={breakdownTitle}
                                  >
                                    {tk.itemStats.total}
                                  </span>
                                  <span
                                    className="mt-0.5 block font-mono text-[10px] leading-snug text-muted"
                                    title={breakdownTitle}
                                  >
                                    {tk.itemStats.ab}/{tk.itemStats.ba}/{tk.itemStats.checks}
                                  </span>
                                </TableCell>
                                <TableCell className="pr-3">
                                  <div className="relative min-w-0">
                                    <select
                                      aria-label={t('adminMatches.assignAnnotatorAria', {
                                        num: tk.sequenceNumber,
                                      })}
                                      title={annotatorTitle}
                                      className="w-full min-w-0 cursor-pointer appearance-none truncate rounded-pill border border-grid bg-paper py-1.5 pl-3 pr-7 text-[11px] leading-[1.35] text-ink transition-colors duration-control hover:border-muted focus:border-ink focus:outline-none focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-ink disabled:cursor-not-allowed disabled:opacity-45"
                                      value={tk.annotatorId ?? ''}
                                      disabled={assignTicketMutation.isPending || isTerminal}
                                      onChange={(e) =>
                                        assignTicketMutation.mutate({
                                          ticketId: tk.id,
                                          annotatorId: e.target.value || null,
                                        })
                                      }
                                    >
                                      <option value="">{t('adminMatches.unassignedOpen')}</option>
                                      {annotators.map((a) => (
                                        <option key={a.id} value={a.id}>
                                          {formatUserOption(a.name, a.background)}
                                        </option>
                                      ))}
                                    </select>
                                    <ChevronDown
                                      aria-hidden="true"
                                      className="pointer-events-none absolute right-2.5 top-1/2 h-3 w-3 -translate-y-1/2 text-muted"
                                    />
                                  </div>
                                </TableCell>
                                <TableCell>
                                  <div className="relative min-w-0">
                                    <select
                                      aria-label={t('adminMatches.assignReviewerAria', {
                                        num: tk.sequenceNumber,
                                      })}
                                      title={reviewerTitle}
                                      className="w-full min-w-0 cursor-pointer appearance-none truncate rounded-pill border border-grid bg-paper py-1.5 pl-3 pr-7 text-[11px] leading-[1.35] text-ink transition-colors duration-control hover:border-muted focus:border-ink focus:outline-none focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-ink disabled:cursor-not-allowed disabled:opacity-45"
                                      value={tk.reviewerId ?? ''}
                                      disabled={assignTicketMutation.isPending || isTerminal}
                                      onChange={(e) =>
                                        assignTicketMutation.mutate({
                                          ticketId: tk.id,
                                          reviewerId: e.target.value || null,
                                        })
                                      }
                                    >
                                      <option value="">{t('adminMatches.anyReviewer')}</option>
                                      {reviewers.map((r) => (
                                        <option key={r.id} value={r.id}>
                                          {formatUserOption(r.name, r.background)}
                                        </option>
                                      ))}
                                    </select>
                                    <ChevronDown
                                      aria-hidden="true"
                                      className="pointer-events-none absolute right-2.5 top-1/2 h-3 w-3 -translate-y-1/2 text-muted"
                                    />
                                  </div>
                                </TableCell>
                              </TableRow>
                            );
                          })}
                        </TableBody>
                      </Table>
                    </div>

                    {filteredTickets.length > TICKETS_PAGE_SIZE && (
                      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-grid pt-3 text-[11px] text-muted">
                        <span className="font-mono">
                          {t('adminMatches.paginationRange', {
                            start: (safeTicketPage - 1) * TICKETS_PAGE_SIZE + 1,
                            end: Math.min(
                              safeTicketPage * TICKETS_PAGE_SIZE,
                              filteredTickets.length,
                            ),
                            total: filteredTickets.length,
                          })}
                        </span>
                        <div className="flex items-center gap-2">
                          <Button
                            variant="outline"
                            disabled={safeTicketPage <= 1}
                            onClick={() => setTicketPage((p) => Math.max(1, p - 1))}
                          >
                            {t('adminMatches.prevPage')}
                          </Button>
                          <span className="font-mono">
                            {t('adminMatches.paginationPage', {
                              page: safeTicketPage,
                              totalPages: ticketTotalPages,
                            })}
                          </span>
                          <Button
                            variant="outline"
                            disabled={safeTicketPage >= ticketTotalPages}
                            onClick={() =>
                              setTicketPage((p) => Math.min(ticketTotalPages, p + 1))
                            }
                          >
                            {t('adminMatches.nextPage')}
                          </Button>
                        </div>
                      </div>
                    )}
                  </>
                )}
              </div>
            )}
          </CardBody>
        </Card>
      </section>
    </div>
  );
}
