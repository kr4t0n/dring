import { useQuery } from '@tanstack/react-query';
import { RefreshCw, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Alert } from '../../components/nodex/alert/component';
import { Badge } from '../../components/nodex/badge/component';
import { Button } from '../../components/nodex/button/component';
import { Card, CardBody, CardSubtitle, CardTitle } from '../../components/nodex/card/component';
import { EmptyState } from '../../components/nodex/empty-state/component';
import { Input } from '../../components/nodex/input/component';
import { Rule } from '../../components/nodex/rule/component';
import { Select } from '../../components/nodex/select/component';
import { Stat, StatGroup } from '../../components/nodex/stat/component';
import { Status } from '../../components/nodex/status/component';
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
  type ManagerOverviewResponse,
  type ManagerTicketDto,
} from '../../lib/api';
import { useAuth } from '../../lib/auth-context';
import { useI18n } from '../../lib/i18n';

type AnnotatorFilterMode = 'all' | 'active' | 'pending';
type TicketStatusFilter = 'all' | 'awaiting' | 'approved' | 'rejected' | 'aborted' | 'working';

function ticketStatusState(
  status: ManagerTicketDto['status'],
): 'idle' | 'working' | 'done' | 'failed' {
  if (status === 'approved') return 'done';
  if (status === 'rejected') return 'failed';
  if (status === 'submitted' || status === 'in_review' || status === 'in_progress') {
    return 'working';
  }
  return 'idle';
}

export function ManagerDashboardPage() {
  const navigate = useNavigate();
  const { hasRole } = useAuth();
  const isAdmin = hasRole('admin');
  const { t, locale, tTicketStatus } = useI18n();

  const [selectedManagerId, setSelectedManagerId] = useState('');
  const [selectedMatchId, setSelectedMatchId] = useState('');
  const [annotatorSearch, setAnnotatorSearch] = useState('');
  const [annotatorFilter, setAnnotatorFilter] = useState<AnnotatorFilterMode>('all');
  const [focusedAnnotatorId, setFocusedAnnotatorId] = useState<string | null>(null);
  const [ticketStatusFilter, setTicketStatusFilter] = useState<TicketStatusFilter>('all');

  const overviewQuery = useQuery({
    queryKey: ['manager', 'overview', selectedManagerId, selectedMatchId],
    queryFn: () => {
      const params = new URLSearchParams();
      if (isAdmin && selectedManagerId) params.set('managerId', selectedManagerId);
      if (selectedMatchId) params.set('matchId', selectedMatchId);
      const qs = params.toString();
      return apiRequest<ManagerOverviewResponse>(`/api/manager/overview${qs ? `?${qs}` : ''}`);
    },
  });

  const data = overviewQuery.data;

  function formatSeconds(ms: number): string {
    if (!ms || ms <= 0) return '—';
    return t('common.secondsShort', { sec: Math.round(ms / 1000) });
  }

  const filteredAnnotators = useMemo(() => {
    const list = data?.annotators ?? [];
    const q = annotatorSearch.trim().toLowerCase();
    return list.filter((a) => {
      if (annotatorFilter === 'active' && a.tickets.total === 0) return false;
      if (annotatorFilter === 'pending' && a.tickets.submitted + a.tickets.in_review === 0) {
        return false;
      }
      if (!q) return true;
      return (
        a.name.toLowerCase().includes(q) ||
        a.email.toLowerCase().includes(q) ||
        a.background.toLowerCase().includes(q)
      );
    });
  }, [data?.annotators, annotatorSearch, annotatorFilter]);

  const focusedAnnotator = useMemo(
    () => (data?.annotators ?? []).find((a) => a.id === focusedAnnotatorId) ?? null,
    [data?.annotators, focusedAnnotatorId],
  );

  const ticketsByFocusedAnnotator = useMemo(() => {
    const list = data?.tickets ?? [];
    if (!focusedAnnotatorId) return list;
    return list.filter((tk) => tk.annotator.id === focusedAnnotatorId);
  }, [data?.tickets, focusedAnnotatorId]);

  const ticketFilterCounts = useMemo(() => {
    const list = ticketsByFocusedAnnotator;
    return {
      all: list.length,
      awaiting: list.filter((tk) => tk.status === 'submitted' || tk.status === 'in_review').length,
      approved: list.filter((tk) => tk.status === 'approved').length,
      rejected: list.filter((tk) => tk.status === 'rejected').length,
      aborted: list.filter((tk) => tk.status === 'aborted').length,
      working: list.filter((tk) => tk.status === 'assigned' || tk.status === 'in_progress').length,
    };
  }, [ticketsByFocusedAnnotator]);

  const filteredTickets = useMemo(() => {
    return ticketsByFocusedAnnotator.filter((tk) => {
      switch (ticketStatusFilter) {
        case 'awaiting':
          return tk.status === 'submitted' || tk.status === 'in_review';
        case 'approved':
          return tk.status === 'approved';
        case 'rejected':
          return tk.status === 'rejected';
        case 'aborted':
          return tk.status === 'aborted';
        case 'working':
          return tk.status === 'assigned' || tk.status === 'in_progress';
        default:
          return true;
      }
    });
  }, [ticketsByFocusedAnnotator, ticketStatusFilter]);

  return (
    <div className="space-y-8">
      {/* Header & Filters */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-grid pb-5">
        <div>
          <p className="text-[9.5px] font-medium uppercase tracking-[0.08em] text-muted">
            {t('manager.kicker')}
          </p>
          <h1 className="mt-1 text-[22px] font-extrabold tracking-[-0.02em] text-ink">
            {t('manager.heading')}
          </h1>
        </div>

        <div className="flex flex-wrap items-end gap-3">
          {isAdmin && (data?.managers ?? []).length > 0 && (
            <Select
              label={t('manager.managerFilterLabel')}
              value={selectedManagerId}
              autoWidth
              onChange={(e) => {
                setSelectedManagerId(e.target.value);
                setSelectedMatchId('');
                setFocusedAnnotatorId(null);
              }}
            >
              <option value="">{t('manager.allManagers')}</option>
              {(data?.managers ?? []).map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name} ({m.annotatorCount})
                </option>
              ))}
            </Select>
          )}

          <Select
            label={t('common.match')}
            value={selectedMatchId}
            autoWidth
            onChange={(e) => setSelectedMatchId(e.target.value)}
          >
            <option value="">{t('common.allMatches')}</option>
            {(data?.matches ?? []).map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </Select>

          <Button
            variant="outline"
            className="h-[33px] w-[33px] shrink-0 p-0"
            aria-label={t('manager.refresh')}
            title={t('manager.refresh')}
            disabled={overviewQuery.isFetching}
            onClick={() => void overviewQuery.refetch()}
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${overviewQuery.isFetching ? 'animate-spin' : ''}`}
            />
          </Button>
        </div>
      </div>

      {overviewQuery.isError && (
        <Alert severity="critical" title={t('manager.loadErrorTitle')}>
          {overviewQuery.error instanceof Error
            ? overviewQuery.error.message
            : t('manager.loadErrorFallback')}
        </Alert>
      )}

      {overviewQuery.isLoading ? (
        <p className="text-muted">{t('manager.loading')}</p>
      ) : !data || data.summary.managedAnnotators === 0 ? (
        <EmptyState title={t('manager.emptyTitle')} hint={t('manager.emptyHint')} />
      ) : (
        <div className="space-y-8">
          {/* Top KPI Strip */}
          <StatGroup variant="ruled">
            <Stat
              label={t('manager.statAnnotators')}
              value={data.summary.managedAnnotators}
              note={t('manager.statActiveWithTickets', { count: data.summary.activeAnnotators })}
            />
            <Stat
              label={t('manager.statQuestionsConsumed')}
              value={data.summary.questionsConsumed}
              note={t('manager.statQuestionsDetail', {
                approved: data.summary.questionsApproved,
                aborted: data.summary.questionsAborted,
              })}
            />
            <Stat
              label={t('manager.statApprovedTickets')}
              value={data.summary.ticketCounts.approved}
              note={
                data.summary.approvalRate !== null
                  ? t('manager.statApprovalRate', { rate: data.summary.approvalRate.toFixed(1) })
                  : t('manager.statNoDecisions')
              }
            />
            <Stat
              label={t('manager.statAwaitingReview')}
              value={
                data.summary.ticketCounts.submitted + data.summary.ticketCounts.in_review
              }
              note={t('manager.statInProgressNote', {
                count:
                  data.summary.ticketCounts.assigned + data.summary.ticketCounts.in_progress,
              })}
            />
            <Stat
              label={t('manager.statRejectedAborted')}
              value={`${data.summary.ticketCounts.rejected} / ${data.summary.ticketCounts.aborted}`}
              note={t('manager.statRejectedAbortedNote', {
                rejected: data.summary.ticketCounts.rejected,
                aborted: data.summary.ticketCounts.aborted,
              })}
            />
            <Stat
              label={t('manager.statMedianPace')}
              value={
                data.summary.medianTimeMs > 0
                  ? Math.round(data.summary.medianTimeMs / 1000)
                  : '—'
              }
              unit={data.summary.medianTimeMs > 0 ? (locale === 'zh' ? '秒' : 's') : undefined}
              note={t('manager.statAssignedQuestions', {
                count: data.summary.questionsAssigned,
              })}
            />
          </StatGroup>

          {/* Per-Annotator Stats Table */}
          <Card>
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <CardTitle>{t('manager.annotatorsTitle')}</CardTitle>
                <CardSubtitle>{t('manager.annotatorsSubtitle')}</CardSubtitle>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <div
                  role="group"
                  aria-label={t('manager.annotatorsTitle')}
                  className="inline-flex items-center rounded-pill border border-grid p-0.5"
                >
                  {(
                    [
                      ['all', t('manager.filterAll')],
                      ['active', t('manager.filterActive')],
                      ['pending', t('manager.filterPending')],
                    ] as const
                  ).map(([mode, label]) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => setAnnotatorFilter(mode)}
                      className={[
                        'rounded-pill px-3 py-1 text-[11px] font-semibold transition-colors duration-control',
                        annotatorFilter === mode
                          ? 'bg-ink text-paper'
                          : 'text-muted hover:text-ink',
                      ].join(' ')}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <div className="w-64">
                  <Input
                    aria-label={t('manager.searchPlaceholder')}
                    placeholder={t('manager.searchPlaceholder')}
                    value={annotatorSearch}
                    onChange={(e) => setAnnotatorSearch(e.target.value)}
                  />
                </div>
              </div>
            </div>

            <CardBody className="mt-4 overflow-x-auto">
              {filteredAnnotators.length === 0 ? (
                <p className="py-4 text-[12px] text-muted">{t('manager.noAnnotatorsMatch')}</p>
              ) : (
                <Table interactive>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t('manager.colAnnotator')}</TableHead>
                      <TableHead numeric>{t('manager.colQuestions')}</TableHead>
                      <TableHead numeric>{t('manager.colInProgress')}</TableHead>
                      <TableHead numeric>{t('manager.colSubmitted')}</TableHead>
                      <TableHead numeric>{t('manager.colApproved')}</TableHead>
                      <TableHead numeric>{t('manager.colRejected')}</TableHead>
                      <TableHead numeric>{t('manager.colAborted')}</TableHead>
                      <TableHead numeric>{t('manager.colMedianTime')}</TableHead>
                      <TableHead numeric>{t('manager.colLrSplit')}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filteredAnnotators.map((ann) => {
                      const selected = focusedAnnotatorId === ann.id;
                      const awaitingCount = ann.tickets.submitted + ann.tickets.in_review;
                      const workingCount = ann.tickets.assigned + ann.tickets.in_progress;
                      return (
                        <TableRow
                          key={ann.id}
                          onClick={() =>
                            setFocusedAnnotatorId((curr) => (curr === ann.id ? null : ann.id))
                          }
                          className={
                            selected
                              ? 'cursor-pointer bg-ink/[0.04] outline outline-1 outline-ink'
                              : 'cursor-pointer'
                          }
                        >
                          <TableCell>
                            <div className="space-y-0.5">
                              <div className="flex items-center gap-1.5">
                                <span className="font-semibold text-ink">{ann.name}</span>
                                {selected && <Badge variant="solid">✓</Badge>}
                              </div>
                              <p className="font-mono text-[10px] text-muted">{ann.email}</p>
                              {ann.background && (
                                <p className="max-w-[240px] truncate text-[10.5px] text-muted">
                                  {ann.background}
                                </p>
                              )}
                            </div>
                          </TableCell>
                          <TableCell numeric>
                            <div className="space-y-0.5">
                              <p className="font-mono text-[13px] font-bold text-ink">
                                {ann.questionsConsumed}
                              </p>
                              <p className="text-[10px] text-muted">
                                {t('manager.questionsRowMeta', {
                                  approved: ann.questionsApproved,
                                  assigned: ann.questionsAssigned,
                                })}
                              </p>
                              {ann.questionsAborted > 0 && (
                                <p className="text-[10px] text-muted">
                                  {t('manager.questionsAbortedMeta', {
                                    count: ann.questionsAborted,
                                  })}
                                </p>
                              )}
                            </div>
                          </TableCell>
                          <TableCell numeric quiet>
                            {workingCount}
                          </TableCell>
                          <TableCell numeric>
                            {awaitingCount > 0 ? (
                              <Badge variant="solid">{awaitingCount}</Badge>
                            ) : (
                              <span className="text-muted">0</span>
                            )}
                          </TableCell>
                          <TableCell numeric>
                            <span className="font-mono font-semibold text-ink">
                              {ann.tickets.approved}
                            </span>
                          </TableCell>
                          <TableCell numeric>
                            <span
                              className={
                                ann.tickets.rejected > 0
                                  ? 'font-mono font-bold text-ink'
                                  : 'font-mono text-muted'
                              }
                            >
                              {ann.tickets.rejected}
                            </span>
                          </TableCell>
                          <TableCell numeric quiet>
                            {ann.tickets.aborted}
                          </TableCell>
                          <TableCell numeric>{formatSeconds(ann.medianTimeMs)}</TableCell>
                          <TableCell numeric>
                            <span className="font-mono text-[11px] text-muted">
                              {ann.leftRightRatio.left} / {ann.leftRightRatio.right}
                            </span>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              )}
            </CardBody>
          </Card>

          <Rule />

          {/* Tickets List for Quick Review */}
          <Card>
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <CardTitle>{t('manager.ticketsTitle')}</CardTitle>
                  <Badge variant="outline">{filteredTickets.length}</Badge>
                  {focusedAnnotator && (
                    <Badge variant="solid">
                      {t('manager.ticketsFilteredBy', { name: focusedAnnotator.name })}
                    </Badge>
                  )}
                </div>
              </div>

              {focusedAnnotator && (
                <Button variant="quiet" onClick={() => setFocusedAnnotatorId(null)}>
                  <X className="h-3.5 w-3.5" />
                  {t('manager.clearAnnotatorFilter')}
                </Button>
              )}
            </div>

            <div className="mt-4 flex flex-wrap items-center gap-1.5">
              {(
                [
                  ['all', t('manager.statusFilterAll', { count: ticketFilterCounts.all })],
                  [
                    'awaiting',
                    t('manager.statusFilterAwaiting', { count: ticketFilterCounts.awaiting }),
                  ],
                  [
                    'approved',
                    t('manager.statusFilterApproved', { count: ticketFilterCounts.approved }),
                  ],
                  [
                    'rejected',
                    t('manager.statusFilterRejected', { count: ticketFilterCounts.rejected }),
                  ],
                  [
                    'aborted',
                    t('manager.statusFilterAborted', { count: ticketFilterCounts.aborted }),
                  ],
                  [
                    'working',
                    t('manager.statusFilterWorking', { count: ticketFilterCounts.working }),
                  ],
                ] as const
              ).map(([statusKey, label]) => (
                <button
                  key={statusKey}
                  type="button"
                  onClick={() => setTicketStatusFilter(statusKey)}
                  className={[
                    'rounded-pill border px-3 py-1 text-[11px] font-semibold transition-colors duration-control',
                    ticketStatusFilter === statusKey
                      ? 'border-ink bg-ink text-paper'
                      : 'border-grid bg-paper text-muted hover:border-ink hover:text-ink',
                  ].join(' ')}
                >
                  {label}
                </button>
              ))}
            </div>

            <CardBody className="mt-4 overflow-x-auto">
              {filteredTickets.length === 0 ? (
                <p className="py-4 text-[12px] text-muted">{t('manager.noTicketsMatch')}</p>
              ) : (
                <Table interactive>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t('manager.colTicket')}</TableHead>
                      <TableHead>{t('manager.colMatch')}</TableHead>
                      <TableHead>{t('manager.colAnnotator')}</TableHead>
                      <TableHead numeric>{t('manager.colProgress')}</TableHead>
                      <TableHead numeric>{t('manager.colMedianTime')}</TableHead>
                      <TableHead className="pl-5">{t('manager.colLrSplit')}</TableHead>
                      <TableHead>{t('manager.colReviewer')}</TableHead>
                      <TableHead>{t('manager.colStatus')}</TableHead>
                      <TableHead />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filteredTickets.map((tk) => (
                      <TableRow key={tk.id}>
                        <TableCell>
                          <span className="font-mono font-bold text-ink">
                            #{tk.sequenceNumber} (r{tk.revision})
                          </span>
                        </TableCell>
                        <TableCell>{tk.matchName}</TableCell>
                        <TableCell>
                          <div className="space-y-0.5">
                            <p className="font-medium text-ink">{tk.annotator.name}</p>
                            <p className="font-mono text-[10px] text-muted">
                              {tk.annotator.email}
                            </p>
                          </div>
                        </TableCell>
                        <TableCell numeric>
                          <span className="font-mono">
                            {tk.answeredItems} / {tk.totalItems}
                          </span>
                        </TableCell>
                        <TableCell numeric>{formatSeconds(tk.medianTimeMs)}</TableCell>
                        <TableCell className="pl-5">
                          <span className="font-mono text-[11px] text-muted">
                            {tk.leftRightRatio.left} / {tk.leftRightRatio.right} /{' '}
                            {tk.leftRightRatio.other}
                          </span>
                        </TableCell>
                        <TableCell quiet>{tk.reviewer?.name ?? '—'}</TableCell>
                        <TableCell>
                          <Status state={ticketStatusState(tk.status)}>
                            {tTicketStatus(tk.status)}
                          </Status>
                        </TableCell>
                        <TableCell numeric>
                          <Button
                            variant={tk.canSubmitReview ? 'solid' : 'outline'}
                            onClick={() =>
                              navigate(`/review/${tk.id}`, { state: { from: '/manager' } })
                            }
                          >
                            {tk.canSubmitReview
                              ? t('manager.quickReviewBtn')
                              : t('manager.inspectBtn')}
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardBody>
          </Card>
        </div>
      )}
    </div>
  );
}
