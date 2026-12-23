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

function formatSeconds(ms: number): string {
  if (!ms || ms <= 0) return '—';
  return `${Math.round(ms / 1000)}s`;
}

export function ReviewQueuePage() {
  const navigate = useNavigate();

  const queueQuery = useQuery({
    queryKey: ['tickets', 'review'],
    queryFn: () => apiRequest<{ tickets: ReviewQueueTicketDto[] }>('/api/tickets/review'),
  });

  const tickets = queueQuery.data?.tickets ?? [];
  const awaiting = tickets.filter((t) => ['submitted', 'in_review'].includes(t.status));
  const completed = tickets.filter((t) => ['approved', 'rejected'].includes(t.status));

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-[9.5px] font-medium uppercase tracking-[0.08em] text-muted">
            Quality Assurance · Blind Review
          </p>
          <h1 className="mt-1 text-[22px] font-extrabold tracking-[-0.02em] text-ink">
            Ticket Review Queue
          </h1>
          <p className="mt-1 text-[12px] text-muted">
            Approve clean tickets into the official benchmark, or reject with item-level notes for annotator revision. Direct overrides are disabled.
          </p>
        </div>
        <Button variant="outline" onClick={() => void queueQuery.refetch()}>
          Refresh Queue
        </Button>
      </div>

      {queueQuery.isLoading ? (
        <p className="text-muted">Loading review queue...</p>
      ) : tickets.length === 0 ? (
        <EmptyState
          title="No submitted tickets to review"
          hint="Tickets appear here as soon as annotators complete and submit their assigned pairs."
        />
      ) : (
        <div className="space-y-8">
          <section className="space-y-4">
            <div className="flex items-center gap-2">
              <h2 className="text-[13px] font-bold uppercase tracking-[0.06em] text-ink">
                Awaiting Review
              </h2>
              <Badge variant="solid">{awaiting.length}</Badge>
            </div>

            {awaiting.length === 0 ? (
              <EmptyState quiet title="All submitted tickets have been reviewed" />
            ) : (
              <div className="grid grid-cols-1 gap-grid-gap md:grid-cols-2">
                {awaiting.map((ticket) => (
                  <Card key={ticket.id}>
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <CardTitle>
                          Ticket #{ticket.sequenceNumber} · {ticket.matchName}
                        </CardTitle>
                        <CardSubtitle>
                          Annotator: {ticket.annotator?.name ?? 'Unknown'} · Rev {ticket.revision}
                        </CardSubtitle>
                      </div>
                      <Status state="working">{ticket.status}</Status>
                    </div>
                    <CardBody className="space-y-4">
                      <div className="flex flex-wrap items-center gap-4 text-[11px] text-muted">
                        <span>{ticket.totalItems} pairs</span>
                        <span>Median {formatSeconds(ticket.medianTimeMs)}/pair</span>
                        <span>
                          L/R/Other: {ticket.leftRightRatio.left}/{ticket.leftRightRatio.right}/
                          {ticket.leftRightRatio.other}
                        </span>
                      </div>
                      <Button onClick={() => navigate(`/review/${ticket.id}`)}>
                        Inspect Ticket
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
                Recently Reviewed
              </h2>
              <div className="overflow-x-auto">
                <Table interactive>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Ticket</TableHead>
                      <TableHead>Match</TableHead>
                      <TableHead>Annotator</TableHead>
                      <TableHead numeric>Rev</TableHead>
                      <TableHead numeric>Median Time</TableHead>
                      <TableHead>L / R / Other</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {completed.map((t) => (
                      <TableRow key={t.id}>
                        <TableCell>#{t.sequenceNumber}</TableCell>
                        <TableCell>{t.matchName}</TableCell>
                        <TableCell>{t.annotator?.name ?? '—'}</TableCell>
                        <TableCell numeric>{t.revision}</TableCell>
                        <TableCell numeric>{formatSeconds(t.medianTimeMs)}</TableCell>
                        <TableCell>
                          {t.leftRightRatio.left} / {t.leftRightRatio.right} /{' '}
                          {t.leftRightRatio.other}
                        </TableCell>
                        <TableCell>
                          <Status state={t.status === 'approved' ? 'done' : 'failed'}>
                            {t.status}
                          </Status>
                        </TableCell>
                        <TableCell numeric>
                          <Button variant="quiet" onClick={() => navigate(`/review/${t.id}`)}>
                            View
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
