import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { Badge } from '../../components/nodex/badge/component';
import { Button } from '../../components/nodex/button/component';
import { Card, CardBody, CardSubtitle, CardTitle } from '../../components/nodex/card/component';
import { EmptyState } from '../../components/nodex/empty-state/component';
import { Rule } from '../../components/nodex/rule/component';
import { Status } from '../../components/nodex/status/component';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '../../components/nodex/table/component';
import { apiRequest, type ReviewQueueTicketDto } from '../../lib/api';
import { useI18n } from '../../lib/i18n';

export function ReviewQueuePage() {
  const navigate = useNavigate();
  const { t, tTicketStatus } = useI18n();

  const queueQuery = useQuery({
    queryKey: ['tickets', 'review'],
    queryFn: () => apiRequest<{ tickets: ReviewQueueTicketDto[] }>('/api/tickets/review'),
  });

  function formatSeconds(ms: number): string {
    if (!ms || ms <= 0) return '—';
    return t('common.secondsShort', { sec: Math.round(ms / 1000) });
  }

  const tickets = queueQuery.data?.tickets ?? [];
  const awaiting = tickets.filter((tk) => ['submitted', 'in_review'].includes(tk.status));
  const completed = tickets.filter((tk) =>
    ['approved', 'rejected', 'aborted'].includes(tk.status),
  );

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-[9.5px] font-medium uppercase tracking-[0.08em] text-muted">
            {t('review.kicker')}
          </p>
          <h1 className="mt-1 text-[22px] font-extrabold tracking-[-0.02em] text-ink">
            {t('review.heading')}
          </h1>
        </div>
        <Button variant="outline" onClick={() => void queueQuery.refetch()}>
          {t('review.refreshQueue')}
        </Button>
      </div>

      {queueQuery.isLoading ? (
        <p className="text-muted">{t('review.loading')}</p>
      ) : tickets.length === 0 ? (
        <EmptyState title={t('review.emptyTitle')} hint={t('review.emptyHint')} />
      ) : (
        <div className="space-y-8">
          <section className="space-y-4">
            <div className="flex items-center gap-2">
              <h2 className="text-[13px] font-bold uppercase tracking-[0.06em] text-ink">
                {t('review.awaitingReview')}
              </h2>
              <Badge variant="solid">{awaiting.length}</Badge>
            </div>

            {awaiting.length === 0 ? (
              <EmptyState quiet title={t('review.allReviewedTitle')} />
            ) : (
              <div className="grid grid-cols-1 gap-grid-gap md:grid-cols-2">
                {awaiting.map((ticket) => (
                  <Card key={ticket.id}>
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <CardTitle>
                          {t('common.ticketNumber', { num: ticket.sequenceNumber })} ·{' '}
                          {ticket.matchName}
                        </CardTitle>
                        <CardSubtitle>
                          {t('review.annotatorRevMeta', {
                            name: ticket.annotator?.name ?? t('common.unknown'),
                            rev: ticket.revision,
                          })}
                        </CardSubtitle>
                      </div>
                      <Status state="working">{tTicketStatus(ticket.status)}</Status>
                    </div>
                    <CardBody className="space-y-4">
                      <div className="flex flex-wrap items-center gap-4 text-[11px] text-muted">
                        <span>{t('review.pairsCount', { count: ticket.totalItems })}</span>
                        <span>
                          {t('review.medianPerPair', {
                            time: formatSeconds(ticket.medianTimeMs),
                          })}
                        </span>
                        <span>
                          {t('review.lrOtherInline', {
                            left: ticket.leftRightRatio.left,
                            right: ticket.leftRightRatio.right,
                            other: ticket.leftRightRatio.other,
                          })}
                        </span>
                      </div>
                      <Button onClick={() => navigate(`/review/${ticket.id}`)}>
                        {t('review.inspectTicket')}
                      </Button>
                    </CardBody>
                  </Card>
                ))}
              </div>
            )}
          </section>

          {completed.length > 0 && (
            <section className="space-y-4">
              <Rule />
              <h2 className="text-[13px] font-bold uppercase tracking-[0.06em] text-muted">
                {t('review.recentlyReviewed')}
              </h2>
              <div className="overflow-x-auto">
                <Table interactive className="min-w-[820px] table-fixed">
                  <colgroup>
                    <col className="w-[8%]" />
                    <col className="w-[24%]" />
                    <col className="w-[18%]" />
                    <col className="w-[7%]" />
                    <col className="w-[11%]" />
                    <col className="w-[12%]" />
                    <col className="w-[12%]" />
                    <col className="w-[8%]" />
                  </colgroup>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t('review.colTicket')}</TableHead>
                      <TableHead>{t('review.colMatch')}</TableHead>
                      <TableHead>{t('review.colAnnotator')}</TableHead>
                      <TableHead numeric>{t('review.colRev')}</TableHead>
                      <TableHead numeric>{t('review.colMedianTime')}</TableHead>
                      <TableHead className="pl-5">{t('review.colLrOther')}</TableHead>
                      <TableHead>{t('review.colStatus')}</TableHead>
                      <TableHead />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {completed.map((tk) => (
                      <TableRow key={tk.id}>
                        <TableCell className="whitespace-nowrap">#{tk.sequenceNumber}</TableCell>
                        <TableCell className="truncate" title={tk.matchName}>
                          {tk.matchName}
                        </TableCell>
                        <TableCell className="truncate" title={tk.annotator?.name ?? undefined}>
                          {tk.annotator?.name ?? '—'}
                        </TableCell>
                        <TableCell numeric className="whitespace-nowrap">
                          {tk.revision}
                        </TableCell>
                        <TableCell numeric className="whitespace-nowrap">
                          {formatSeconds(tk.medianTimeMs)}
                        </TableCell>
                        <TableCell className="whitespace-nowrap pl-5">
                          {tk.leftRightRatio.left} / {tk.leftRightRatio.right} /{' '}
                          {tk.leftRightRatio.other}
                        </TableCell>
                        <TableCell className="whitespace-nowrap">
                          <Status
                            state={
                              tk.status === 'approved'
                                ? 'done'
                                : tk.status === 'rejected'
                                  ? 'failed'
                                  : 'idle'
                            }
                          >
                            {tTicketStatus(tk.status)}
                          </Status>
                        </TableCell>
                        <TableCell numeric className="whitespace-nowrap">
                          <Button variant="quiet" onClick={() => navigate(`/review/${tk.id}`)}>
                            {t('common.view')}
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
