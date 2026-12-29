import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Alert } from '../../components/nodex/alert/component';
import { Badge } from '../../components/nodex/badge/component';
import { Button } from '../../components/nodex/button/component';
import { Card, CardBody, CardCaption, CardSubtitle, CardTitle } from '../../components/nodex/card/component';
import { EmptyState } from '../../components/nodex/empty-state/component';
import { Progress } from '../../components/nodex/progress/component';
import { Rule } from '../../components/nodex/rule/component';
import { Status } from '../../components/nodex/status/component';
import { ApiError, apiRequest, type AnnotateQueueTicketDto } from '../../lib/api';
import { useI18n } from '../../lib/i18n';
import { formatDeadlineMeta } from '../../lib/schedule';

function statusState(
  status: AnnotateQueueTicketDto['status'],
): 'idle' | 'working' | 'done' | 'failed' {
  if (status === 'approved') return 'done';
  if (status === 'rejected') return 'failed';
  if (status === 'in_progress' || status === 'submitted' || status === 'in_review') {
    return 'working';
  }
  return 'idle';
}

export function AnnotateQueuePage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { t, tTicketStatus, tCategory, formatDateTime } = useI18n();
  const [claimError, setClaimError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 60_000);
    return () => window.clearInterval(id);
  }, []);

  const queueQuery = useQuery({
    queryKey: ['tickets', 'annotate'],
    queryFn: () => apiRequest<{ tickets: AnnotateQueueTicketDto[] }>('/api/tickets/annotate'),
  });

  const claimMutation = useMutation({
    mutationFn: (ticketId: string) =>
      apiRequest(`/api/tickets/${ticketId}/claim`, { method: 'POST' }),
    onSuccess: (_data, ticketId) => {
      setClaimError(null);
      void queryClient.invalidateQueries({ queryKey: ['tickets', 'annotate'] });
      navigate(`/annotate/${ticketId}`);
    },
    onError: (err) => {
      setClaimError(err instanceof ApiError ? err.message : t('annotate.claimErrorFallback'));
    },
  });

  const tickets = queueQuery.data?.tickets ?? [];
  const rejected = tickets.filter((tk) => tk.isMine && tk.status === 'rejected');
  const activeMine = tickets.filter(
    (tk) => tk.isMine && ['assigned', 'in_progress'].includes(tk.status),
  );
  const submittedOrDone = tickets.filter(
    (tk) =>
      tk.isMine &&
      ['submitted', 'in_review', 'approved', 'aborted', 'dropped'].includes(tk.status),
  );
  const openPool = tickets.filter((tk) => !tk.isMine && tk.status === 'open');

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-[9.5px] font-medium uppercase tracking-[0.08em] text-muted">
            {t('annotate.kicker')}
          </p>
          <h1 className="mt-1 text-[22px] font-extrabold tracking-[-0.02em] text-ink">
            {t('annotate.heading')}
          </h1>
        </div>
        <Button variant="outline" onClick={() => void queueQuery.refetch()}>
          {t('annotate.refreshQueue')}
        </Button>
      </div>

      {claimError && (
        <Alert severity="critical" role="alert" title={t('annotate.claimErrorTitle')}>
          {claimError}
        </Alert>
      )}

      {queueQuery.isLoading ? (
        <p className="text-muted">{t('annotate.loadingTickets')}</p>
      ) : tickets.length === 0 ? (
        <EmptyState title={t('annotate.emptyTitle')} hint={t('annotate.emptyHint')} />
      ) : (
        <div className="space-y-8">
          {rejected.length > 0 && (
            <section className="space-y-4">
              <div className="flex items-center gap-2">
                <h2 className="text-[13px] font-bold uppercase tracking-[0.06em] text-ink">
                  {t('annotate.needsRevision')}
                </h2>
                <Badge variant="solid">{rejected.length}</Badge>
              </div>
              <div className="grid grid-cols-1 gap-grid-gap md:grid-cols-2">
                {rejected.map((ticket) => {
                  const deadline = formatDeadlineMeta(ticket.endsAt, nowMs, t, formatDateTime);
                  return (
                    <Card key={ticket.id}>
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <CardTitle>
                            {t('common.ticketNumber', { num: ticket.sequenceNumber })} ·{' '}
                            {ticket.matchName}
                          </CardTitle>
                          <CardSubtitle>
                            {t('annotate.revisionReturned', { rev: ticket.revision })}
                            {deadline ? ` · ${deadline.label}` : ''}
                          </CardSubtitle>
                        </div>
                        <Status state="failed">{tTicketStatus('rejected')}</Status>
                      </div>
                      <CardBody className="space-y-3">
                        {ticket.latestReviewSummary && (
                          <Alert
                            severity="important"
                            title={t('annotate.reviewerFeedbackTitle', {
                              count: ticket.latestReviewSummary.flaggedCount,
                            })}
                          >
                            {ticket.latestReviewSummary.summaryComment}
                          </Alert>
                        )}
                        <Progress
                          label={t('annotate.itemsLabeled')}
                          value={ticket.completedItems}
                          max={Math.max(1, ticket.totalItems)}
                          valueLabel={`${ticket.completedItems} / ${ticket.totalItems}`}
                        />
                        <div className="pt-1">
                          <Button onClick={() => navigate(`/annotate/${ticket.id}`)}>
                            {t('annotate.reviseTicket')}
                          </Button>
                        </div>
                      </CardBody>
                    </Card>
                  );
                })}
              </div>
            </section>
          )}

          {activeMine.length > 0 && (
            <section className="space-y-4">
              <div className="flex items-center gap-2">
                <h2 className="text-[13px] font-bold uppercase tracking-[0.06em] text-ink">
                  {t('annotate.myActiveTickets')}
                </h2>
                <Badge variant="outline">{activeMine.length}</Badge>
              </div>
              <div className="grid grid-cols-1 gap-grid-gap md:grid-cols-2">
                {activeMine.map((ticket) => {
                  const deadline = formatDeadlineMeta(ticket.endsAt, nowMs, t, formatDateTime);
                  return (
                    <Card key={ticket.id}>
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <CardTitle>
                            {t('common.ticketNumber', { num: ticket.sequenceNumber })} ·{' '}
                            {ticket.matchName}
                          </CardTitle>
                          <CardSubtitle>
                            {tCategory(ticket.category)} · {t('common.rev', { rev: ticket.revision })}
                          </CardSubtitle>
                        </div>
                        <Status state={statusState(ticket.status)}>
                          {tTicketStatus(ticket.status)}
                        </Status>
                      </div>
                      <CardBody className="space-y-4">
                        {deadline && (
                          <p
                            className={[
                              'font-mono text-[10.5px]',
                              deadline.expired ? 'font-semibold text-ink' : 'text-muted',
                            ].join(' ')}
                          >
                            {deadline.label}
                          </p>
                        )}
                        <Progress
                          label={t('annotate.completion')}
                          value={ticket.completedItems}
                          max={Math.max(1, ticket.totalItems)}
                          valueLabel={`${ticket.completedItems} / ${ticket.totalItems}`}
                        />
                        <div>
                          <Button onClick={() => navigate(`/annotate/${ticket.id}`)}>
                            {ticket.completedItems > 0
                              ? t('annotate.continueLabeling')
                              : t('annotate.startLabeling')}
                          </Button>
                        </div>
                      </CardBody>
                    </Card>
                  );
                })}
              </div>
            </section>
          )}

          {openPool.length > 0 && (
            <section className="space-y-4">
              <Rule />
              <div className="flex items-center gap-2">
                <h2 className="text-[13px] font-bold uppercase tracking-[0.06em] text-ink">
                  {t('annotate.openPool')}
                </h2>
                <Badge variant="dashed">{openPool.length}</Badge>
              </div>
              <div className="grid grid-cols-1 gap-grid-gap md:grid-cols-2 lg:grid-cols-3">
                {openPool.map((ticket) => {
                  const deadline = formatDeadlineMeta(ticket.endsAt, nowMs, t, formatDateTime);
                  return (
                    <Card key={ticket.id}>
                      <CardTitle>
                        {t('common.ticketNumber', { num: ticket.sequenceNumber })}
                      </CardTitle>
                      <CardSubtitle>{ticket.matchName}</CardSubtitle>
                      <CardBody className="space-y-3">
                        <CardCaption>
                          {t('annotate.blindPairsMeta', {
                            count: ticket.totalItems,
                            category: tCategory(ticket.category),
                          })}
                          {deadline ? ` · ${deadline.label}` : ''}
                        </CardCaption>
                        <Button
                          variant="outline"
                          disabled={claimMutation.isPending}
                          onClick={() => claimMutation.mutate(ticket.id)}
                        >
                          {t('annotate.claimTicket')}
                        </Button>
                      </CardBody>
                    </Card>
                  );
                })}
              </div>
            </section>
          )}

          {submittedOrDone.length > 0 && (
            <section className="space-y-4">
              <Rule />
              <div className="flex items-center gap-2">
                <h2 className="text-[13px] font-bold uppercase tracking-[0.06em] text-muted">
                  {t('annotate.submittedAndApproved')}
                </h2>
                <Badge variant="quiet">{submittedOrDone.length}</Badge>
              </div>
              <div className="grid grid-cols-1 gap-grid-gap md:grid-cols-2 lg:grid-cols-3">
                {submittedOrDone.map((ticket) => (
                  <Card key={ticket.id} variant="plain" className="border border-grid">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <CardTitle>
                          {t('common.ticketNumber', { num: ticket.sequenceNumber })}
                        </CardTitle>
                        <CardSubtitle>{ticket.matchName}</CardSubtitle>
                      </div>
                      <Status state={statusState(ticket.status)}>
                        {tTicketStatus(ticket.status)}
                      </Status>
                    </div>
                    <CardBody className="space-y-2">
                      {ticket.status === 'dropped' && (ticket.droppedAt || ticket.endsAt) && (
                        <CardCaption>
                          {t('annotate.endedMeta', {
                            time: formatDateTime((ticket.droppedAt ?? ticket.endsAt) as string),
                          })}
                        </CardCaption>
                      )}
                      <Button variant="quiet" onClick={() => navigate(`/annotate/${ticket.id}`)}>
                        {t('annotate.inspectSubmission')}
                      </Button>
                    </CardBody>
                  </Card>
                ))}
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
