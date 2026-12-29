import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ChevronDown, ChevronRight, RefreshCw } from 'lucide-react';
import { Fragment, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Alert } from '../../components/nodex/alert/component';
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
import { AnnotatorScorecardCard } from './AnnotatorScorecardCard';

type AnnotatorFilterMode = 'all' | 'active' | 'pending';
type TicketStatusFilter =
  | 'all'
  | 'awaiting'
  | 'approved'
  | 'rejected'
  | 'aborted'
  | 'dropped'
  | 'working';

const ANNOTATORS_PAGE_SIZE = 15;
const TICKETS_PAGE_SIZE = 20;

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
  const [scorecardIncludeUnapproved, setScorecardIncludeUnapproved] = useState(true);
  const [scorecardPage, setScorecardPage] = useState(1);
  const [annotatorSearch, setAnnotatorSearch] = useState('');
  const [annotatorFilter, setAnnotatorFilter] = useState<AnnotatorFilterMode>('all');
  const [annotatorPage, setAnnotatorPage] = useState(1);
  const [expandedAnnotatorId, setExpandedAnnotatorId] = useState<string | null>(null);
  const [ticketStatusFilter, setTicketStatusFilter] = useState<TicketStatusFilter>('all');
  const [ticketSearch, setTicketSearch] = useState('');
  const [ticketPage, setTicketPage] = useState(1);

  const overviewQuery = useQuery({
    queryKey: [
      'manager',
      'overview',
      selectedManagerId,
      selectedMatchId,
      scorecardIncludeUnapproved,
    ],
    queryFn: () => {
      const params = new URLSearchParams();
      if (isAdmin && selectedManagerId) params.set('managerId', selectedManagerId);
      if (selectedMatchId) params.set('matchId', selectedMatchId);
      params.set('includeUnapproved', String(scorecardIncludeUnapproved));
      const qs = params.toString();
      return apiRequest<ManagerOverviewResponse>(`/api/manager/overview${qs ? `?${qs}` : ''}`);
    },
    placeholderData: keepPreviousData,
  });

  const data = overviewQuery.data;

  function formatSeconds(ms: number): string {
    if (!ms || ms <= 0) return '—';
    return t('common.secondsShort', { sec: Math.round(ms / 1000) });
  }

  const ticketsByAnnotatorId = useMemo(() => {
    const map = new Map<string, ManagerTicketDto[]>();
    for (const tk of data?.tickets ?? []) {
      const arr = map.get(tk.annotator.id) ?? [];
      arr.push(tk);
      map.set(tk.annotator.id, arr);
    }
    return map;
  }, [data?.tickets]);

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

  const annotatorTotalPages = Math.max(
    1,
    Math.ceil(filteredAnnotators.length / ANNOTATORS_PAGE_SIZE),
  );
  const safeAnnotatorPage = Math.min(annotatorPage, annotatorTotalPages);
  const pagedAnnotators = useMemo(() => {
    const start = (safeAnnotatorPage - 1) * ANNOTATORS_PAGE_SIZE;
    return filteredAnnotators.slice(start, start + ANNOTATORS_PAGE_SIZE);
  }, [filteredAnnotators, safeAnnotatorPage]);

  const ticketsMatchingSearch = useMemo(() => {
    const list = data?.tickets ?? [];
    const q = ticketSearch.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (tk) =>
        tk.annotator.name.toLowerCase().includes(q) ||
        tk.annotator.email.toLowerCase().includes(q) ||
        tk.matchName.toLowerCase().includes(q) ||
        `#${tk.sequenceNumber}`.includes(q) ||
        String(tk.sequenceNumber).includes(q),
    );
  }, [data?.tickets, ticketSearch]);

  const ticketFilterCounts = useMemo(() => {
    const list = ticketsMatchingSearch;
    return {
      all: list.length,
      awaiting: list.filter((tk) => tk.status === 'submitted' || tk.status === 'in_review').length,
      approved: list.filter((tk) => tk.status === 'approved').length,
      rejected: list.filter((tk) => tk.status === 'rejected').length,
      aborted: list.filter((tk) => tk.status === 'aborted').length,
      dropped: list.filter((tk) => tk.status === 'dropped').length,
      working: list.filter((tk) => tk.status === 'assigned' || tk.status === 'in_progress').length,
    };
  }, [ticketsMatchingSearch]);

  const filteredTickets = useMemo(() => {
    return ticketsMatchingSearch.filter((tk) => {
      switch (ticketStatusFilter) {
        case 'awaiting':
          return tk.status === 'submitted' || tk.status === 'in_review';
        case 'approved':
          return tk.status === 'approved';
        case 'rejected':
          return tk.status === 'rejected';
        case 'aborted':
          return tk.status === 'aborted';
        case 'dropped':
          return tk.status === 'dropped';
        case 'working':
          return tk.status === 'assigned' || tk.status === 'in_progress';
        default:
          return true;
      }
    });
  }, [ticketsMatchingSearch, ticketStatusFilter]);

  const ticketTotalPages = Math.max(1, Math.ceil(filteredTickets.length / TICKETS_PAGE_SIZE));
  const safeTicketPage = Math.min(ticketPage, ticketTotalPages);
  const pagedTickets = useMemo(() => {
    const start = (safeTicketPage - 1) * TICKETS_PAGE_SIZE;
    return filteredTickets.slice(start, start + TICKETS_PAGE_SIZE);
  }, [filteredTickets, safeTicketPage]);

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
                setExpandedAnnotatorId(null);
                setAnnotatorPage(1);
                setScorecardPage(1);
                setTicketPage(1);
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
            onChange={(e) => {
              setSelectedMatchId(e.target.value);
              setAnnotatorPage(1);
              setScorecardPage(1);
              setTicketPage(1);
            }}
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
        <p className="text-[12px] text-muted">{t('manager.loading')}</p>
      ) : !data || data.annotators.length === 0 ? (
        <Card>
          <EmptyState title={t('manager.emptyTitle')}>{t('manager.emptyHint')}</EmptyState>
        </Card>
      ) : (
        <>
          {/* Summary KPIs */}
          <StatGroup>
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

          {/* Per-Annotator Stats Table with Inline Expandable Tickets */}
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
                      onClick={() => {
                        setAnnotatorFilter(mode);
                        setAnnotatorPage(1);
                      }}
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
                    onChange={(e) => {
                      setAnnotatorSearch(e.target.value);
                      setAnnotatorPage(1);
                    }}
                  />
                </div>
              </div>
            </div>

            <CardBody className="mt-4">
              {filteredAnnotators.length === 0 ? (
                <p className="py-4 text-[12px] text-muted">{t('manager.noAnnotatorsMatch')}</p>
              ) : (
                <>
                  <div className="overflow-x-auto">
                    <Table interactive className="min-w-[960px] table-fixed">
                      <colgroup>
                        <col className="w-[25%]" />
                        <col className="w-[16%]" />
                        <col className="w-[7%]" />
                        <col className="w-[9%]" />
                        <col className="w-[9%]" />
                        <col className="w-[8%]" />
                        <col className="w-[8%]" />
                        <col className="w-[10%]" />
                        <col className="w-[8%]" />
                      </colgroup>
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
                      {pagedAnnotators.map((ann) => {
                        const expanded = expandedAnnotatorId === ann.id;
                        const awaitingCount = ann.tickets.submitted + ann.tickets.in_review;
                        const workingCount = ann.tickets.assigned + ann.tickets.in_progress;
                        const annotatorTickets = ticketsByAnnotatorId.get(ann.id) ?? [];
                        return (
                          <Fragment key={ann.id}>
                            <TableRow
                              aria-expanded={expanded}
                              onClick={() =>
                                setExpandedAnnotatorId((curr) => (curr === ann.id ? null : ann.id))
                              }
                              className={
                                expanded
                                  ? 'cursor-pointer bg-ink/[0.04]'
                                  : 'cursor-pointer'
                              }
                            >
                              <TableCell>
                                <div className="flex items-center gap-2">
                                  <span
                                    className="shrink-0 text-muted"
                                    aria-hidden="true"
                                  >
                                    {expanded ? (
                                      <ChevronDown className="h-3.5 w-3.5 text-ink" />
                                    ) : (
                                      <ChevronRight className="h-3.5 w-3.5" />
                                    )}
                                  </span>
                                  <div className="min-w-0 space-y-0.5">
                                    <p
                                      className="truncate font-semibold text-ink"
                                      title={ann.name}
                                    >
                                      {ann.name}
                                    </p>
                                    <p
                                      className="truncate font-mono text-[10px] text-muted"
                                      title={ann.email}
                                    >
                                      {ann.email}
                                    </p>
                                    {ann.background && (
                                      <p
                                        className="truncate text-[10.5px] text-muted"
                                        title={ann.background}
                                      >
                                        {ann.background}
                                      </p>
                                    )}
                                  </div>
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
                                <span
                                  className={
                                    awaitingCount > 0
                                      ? 'font-mono font-bold text-ink'
                                      : 'font-mono text-muted'
                                  }
                                >
                                  {awaitingCount}
                                </span>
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

                            {expanded && (
                              <tr className="border-b border-grid bg-ink/[0.02] hover:!bg-ink/[0.02]">
                                <td colSpan={9} className="px-6 py-4">
                                  <div className="space-y-3">
                                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                                      <p className="text-[9.5px] font-bold uppercase tracking-[0.1em] text-muted">
                                        {t('manager.annotatorTicketsInlineTitle', {
                                          count: annotatorTickets.length,
                                        })}
                                      </p>
                                      {ann.background && (
                                        <p className="max-w-2xl text-[11px] text-muted">
                                          {ann.background}
                                        </p>
                                      )}
                                    </div>

                                    {annotatorTickets.length === 0 ? (
                                      <p className="text-[11.5px] text-muted">
                                        {t('manager.noTicketsForAnnotator')}
                                      </p>
                                    ) : (
                                      <div className="divide-y divide-grid rounded-[12px] border border-grid bg-paper">
                                        {annotatorTickets.map((tk) => (
                                          <div
                                            key={tk.id}
                                            className="flex flex-wrap items-center justify-between gap-4 px-4 py-2.5"
                                          >
                                            <div className="flex flex-wrap items-center gap-4">
                                              <span className="font-mono text-[12px] font-bold text-ink">
                                                #{tk.sequenceNumber} (r{tk.revision})
                                              </span>
                                              <span className="text-[12px] text-ink">
                                                {tk.matchName}
                                              </span>
                                              <span className="font-mono text-[11px] text-muted">
                                                {tk.answeredItems} / {tk.totalItems}
                                              </span>
                                              <span className="font-mono text-[11px] text-muted">
                                                {formatSeconds(tk.medianTimeMs)}
                                              </span>
                                              <span className="font-mono text-[11px] text-muted">
                                                {tk.leftRightRatio.left} / {tk.leftRightRatio.right}{' '}
                                                / {tk.leftRightRatio.other}
                                              </span>
                                            </div>

                                            <div className="flex items-center gap-4">
                                              <Status state={ticketStatusState(tk.status)}>
                                                {tTicketStatus(tk.status)}
                                              </Status>
                                              <Button
                                                variant={tk.canSubmitReview ? 'solid' : 'outline'}
                                                onClick={(e) => {
                                                  e.stopPropagation();
                                                  navigate(`/review/${tk.id}`, {
                                                    state: { from: '/manager' },
                                                  });
                                                }}
                                              >
                                                {tk.canSubmitReview
                                                  ? t('manager.quickReviewBtn')
                                                  : t('manager.inspectBtn')}
                                              </Button>
                                            </div>
                                          </div>
                                        ))}
                                      </div>
                                    )}
                                  </div>
                                </td>
                              </tr>
                            )}
                          </Fragment>
                        );
                      })}
                    </TableBody>
                    </Table>
                  </div>

                  {annotatorTotalPages > 1 && (
                    <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-grid pt-4">
                      <p className="font-mono text-[11px] text-muted">
                        {t('manager.paginationRange', {
                          start: (safeAnnotatorPage - 1) * ANNOTATORS_PAGE_SIZE + 1,
                          end: Math.min(
                            safeAnnotatorPage * ANNOTATORS_PAGE_SIZE,
                            filteredAnnotators.length,
                          ),
                          total: filteredAnnotators.length,
                        })}
                      </p>
                      <div className="flex items-center gap-2">
                        <Button
                          variant="outline"
                          disabled={safeAnnotatorPage <= 1}
                          onClick={() => setAnnotatorPage((p) => Math.max(1, p - 1))}
                        >
                          {t('manager.prevPage')}
                        </Button>
                        <span className="px-2 font-mono text-[11px] text-muted">
                          {t('manager.paginationPage', {
                            page: safeAnnotatorPage,
                            totalPages: annotatorTotalPages,
                          })}
                        </span>
                        <Button
                          variant="outline"
                          disabled={safeAnnotatorPage >= annotatorTotalPages}
                          onClick={() =>
                            setAnnotatorPage((p) => Math.min(annotatorTotalPages, p + 1))
                          }
                        >
                          {t('manager.nextPage')}
                        </Button>
                      </div>
                    </div>
                  )}
                </>
              )}
            </CardBody>
          </Card>

          <Rule />

          {/* Annotator Quality & Risk Scorecard */}
          <AnnotatorScorecardCard
            rows={data.annotatorQuality}
            includeUnapproved={scorecardIncludeUnapproved}
            onIncludeUnapprovedChange={setScorecardIncludeUnapproved}
            page={scorecardPage}
            onPageChange={setScorecardPage}
          />

          <Rule />

          {/* Annotator Tickets List for Quick Review */}
          <Card>
            <div className="flex flex-wrap items-end justify-between gap-4">
              <CardTitle>{t('manager.ticketsTitle')}</CardTitle>

              <div className="w-64">
                <Input
                  aria-label={t('manager.ticketSearchPlaceholder')}
                  placeholder={t('manager.ticketSearchPlaceholder')}
                  value={ticketSearch}
                  onChange={(e) => {
                    setTicketSearch(e.target.value);
                    setTicketPage(1);
                  }}
                />
              </div>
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
                    'dropped',
                    t('manager.statusFilterDropped', { count: ticketFilterCounts.dropped }),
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
                  onClick={() => {
                    setTicketStatusFilter(statusKey);
                    setTicketPage(1);
                  }}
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

            <CardBody className="mt-4">
              {filteredTickets.length === 0 ? (
                <p className="py-4 text-[12px] text-muted">{t('manager.noTicketsMatch')}</p>
              ) : (
                <>
                  <div className="overflow-x-auto">
                    <Table interactive className="min-w-[1020px] table-fixed">
                      <colgroup>
                        <col className="w-[8%]" />
                        <col className="w-[17%]" />
                        <col className="w-[18%]" />
                        <col className="w-[8%]" />
                        <col className="w-[9%]" />
                        <col className="w-[10%]" />
                        <col className="w-[9%]" />
                        <col className="w-[10%]" />
                        <col className="w-[11%]" />
                      </colgroup>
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
                      {pagedTickets.map((tk) => (
                        <TableRow key={tk.id}>
                          <TableCell className="whitespace-nowrap">
                            <span className="font-mono font-bold text-ink">
                              #{tk.sequenceNumber} (r{tk.revision})
                            </span>
                          </TableCell>
                          <TableCell className="truncate" title={tk.matchName}>
                            {tk.matchName}
                          </TableCell>
                          <TableCell>
                            <div className="min-w-0 space-y-0.5">
                              <p
                                className="truncate font-medium text-ink"
                                title={tk.annotator.name}
                              >
                                {tk.annotator.name}
                              </p>
                              <p
                                className="truncate font-mono text-[10px] text-muted"
                                title={tk.annotator.email}
                              >
                                {tk.annotator.email}
                              </p>
                            </div>
                          </TableCell>
                          <TableCell numeric className="whitespace-nowrap">
                            <span className="font-mono">
                              {tk.answeredItems} / {tk.totalItems}
                            </span>
                          </TableCell>
                          <TableCell numeric className="whitespace-nowrap">
                            {formatSeconds(tk.medianTimeMs)}
                          </TableCell>
                          <TableCell className="whitespace-nowrap pl-5">
                            <span className="font-mono text-[11px] text-muted">
                              {tk.leftRightRatio.left} / {tk.leftRightRatio.right} /{' '}
                              {tk.leftRightRatio.other}
                            </span>
                          </TableCell>
                          <TableCell quiet className="truncate" title={tk.reviewer?.name ?? undefined}>
                            {tk.reviewer?.name ?? '—'}
                          </TableCell>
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
                  </div>

                  {ticketTotalPages > 1 && (
                    <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-grid pt-4">
                      <p className="font-mono text-[11px] text-muted">
                        {t('manager.paginationRange', {
                          start: (safeTicketPage - 1) * TICKETS_PAGE_SIZE + 1,
                          end: Math.min(safeTicketPage * TICKETS_PAGE_SIZE, filteredTickets.length),
                          total: filteredTickets.length,
                        })}
                      </p>
                      <div className="flex items-center gap-2">
                        <Button
                          variant="outline"
                          disabled={safeTicketPage <= 1}
                          onClick={() => setTicketPage((p) => Math.max(1, p - 1))}
                        >
                          {t('manager.prevPage')}
                        </Button>
                        <span className="px-2 font-mono text-[11px] text-muted">
                          {t('manager.paginationPage', {
                            page: safeTicketPage,
                            totalPages: ticketTotalPages,
                          })}
                        </span>
                        <Button
                          variant="outline"
                          disabled={safeTicketPage >= ticketTotalPages}
                          onClick={() => setTicketPage((p) => Math.min(ticketTotalPages, p + 1))}
                        >
                          {t('manager.nextPage')}
                        </Button>
                      </div>
                    </div>
                  )}
                </>
              )}
            </CardBody>
          </Card>
        </>
      )}
    </div>
  );
}
