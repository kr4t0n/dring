import { useMemo, useState } from 'react';
import { ReviewScopeToggle } from '../../components/layout/ReviewScopeToggle';
import { Badge } from '../../components/nodex/badge/component';
import { Button } from '../../components/nodex/button/component';
import { Card, CardBody, CardSubtitle, CardTitle } from '../../components/nodex/card/component';
import { Input } from '../../components/nodex/input/component';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '../../components/nodex/table/component';
import type { AnnotatorQualityFlagDto, AnnotatorQualityRowDto } from '../../lib/api';
import { useI18n, type TranslationKey } from '../../lib/i18n';

type ScorecardFilter = 'all' | 'flagged' | 'swap_fail' | 'low_consensus';

const SCORECARD_PAGE_SIZE = 15;

const FLAG_LABEL_KEYS: Record<AnnotatorQualityFlagDto, TranslationKey> = {
  swap_fail: 'adminAnalytics.flagSwapFail',
  low_consensus: 'adminAnalytics.flagLowConsensus',
  fast_clicker: 'adminAnalytics.flagFastClicker',
  position_bias: 'adminAnalytics.flagPositionBias',
  high_tie: 'adminAnalytics.flagHighTie',
};

function fmtPct(val: number | null, signed = false): string {
  if (val === null || !Number.isFinite(val)) return '—';
  return `${signed && val > 0 ? '+' : ''}${val.toFixed(1)}%`;
}

function fmtDuration(sec: number, locale: 'en' | 'zh'): string {
  if (!sec || sec <= 0) return '—';
  if (sec < 60) return locale === 'zh' ? `${sec}秒` : `${sec}s`;
  const mins = Math.floor(sec / 60);
  const rem = sec % 60;
  if (locale === 'zh') return rem > 0 ? `${mins}分${rem}秒` : `${mins}分`;
  return rem > 0 ? `${mins}m ${rem}s` : `${mins}m`;
}

export interface AnnotatorScorecardCardProps {
  rows: AnnotatorQualityRowDto[];
  includeUnapproved: boolean;
  onIncludeUnapprovedChange: (includeUnapproved: boolean) => void;
  page: number;
  onPageChange: (page: number) => void;
}

export function AnnotatorScorecardCard({
  rows,
  includeUnapproved,
  onIncludeUnapprovedChange,
  page,
  onPageChange,
}: AnnotatorScorecardCardProps) {
  const { t, locale } = useI18n();
  const [filter, setFilter] = useState<ScorecardFilter>('all');
  const [search, setSearch] = useState('');

  const counts = useMemo(
    () => ({
      all: rows.length,
      flagged: rows.filter((a) => a.flags.length > 0).length,
      swap_fail: rows.filter((a) => a.flags.includes('swap_fail')).length,
      low_consensus: rows.filter((a) => a.flags.includes('low_consensus')).length,
    }),
    [rows],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((a) => {
      if (filter === 'flagged' && a.flags.length === 0) return false;
      if (filter === 'swap_fail' && !a.flags.includes('swap_fail')) return false;
      if (filter === 'low_consensus' && !a.flags.includes('low_consensus')) return false;
      if (!q) return true;
      return a.annotatorName.toLowerCase().includes(q);
    });
  }, [rows, filter, search]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / SCORECARD_PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const paged = useMemo(() => {
    const start = (safePage - 1) * SCORECARD_PAGE_SIZE;
    return filtered.slice(start, start + SCORECARD_PAGE_SIZE);
  }, [filtered, safePage]);

  return (
    <Card>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <CardTitle>{t('adminAnalytics.scorecardTitle')}</CardTitle>
          <CardSubtitle>{t('adminAnalytics.scorecardSubtitle')}</CardSubtitle>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <ReviewScopeToggle
            includeUnapproved={includeUnapproved}
            onChange={(next) => {
              onIncludeUnapprovedChange(next);
              onPageChange(1);
            }}
            showLabel={false}
          />

          <div className="w-56">
            <Input
              aria-label={t('adminAnalytics.searchAnnotatorPlaceholder')}
              placeholder={t('adminAnalytics.searchAnnotatorPlaceholder')}
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                onPageChange(1);
              }}
            />
          </div>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-1.5">
        <div
          role="group"
          aria-label={t('adminAnalytics.scorecardTitle')}
          className="inline-flex flex-wrap items-center rounded-pill border border-grid p-0.5"
        >
          {(
            [
              ['all', t('adminAnalytics.filterAllAnnotators', { count: counts.all })],
              ['flagged', t('adminAnalytics.filterFlagged', { count: counts.flagged })],
              ['swap_fail', t('adminAnalytics.filterSwapFails', { count: counts.swap_fail })],
              [
                'low_consensus',
                t('adminAnalytics.filterLowConsensus', { count: counts.low_consensus }),
              ],
            ] as const
          ).map(([mode, label]) => (
            <button
              key={mode}
              type="button"
              onClick={() => {
                setFilter(mode);
                onPageChange(1);
              }}
              className={[
                'rounded-pill px-3 py-1 text-[11px] font-semibold transition-colors duration-control',
                filter === mode ? 'bg-ink text-paper' : 'text-muted hover:text-ink',
              ].join(' ')}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <CardBody className="mt-4">
        {filtered.length === 0 ? (
          <p className="py-4 text-[12px] text-muted">{t('adminAnalytics.noScorecardMatch')}</p>
        ) : (
          <>
            <div className="overflow-x-auto">
              <Table className="min-w-[960px] table-fixed">
                <colgroup>
                  <col className="w-[18%]" />
                  <col className="w-[6%]" />
                  <col className="w-[15%]" />
                  <col className="w-[7%]" />
                  <col className="w-[9%]" />
                  <col className="w-[9%]" />
                  <col className="w-[9%]" />
                  <col className="w-[9%]" />
                  <col className="w-[18%]" />
                </colgroup>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t('adminAnalytics.colAnnotator')}</TableHead>
                    <TableHead numeric>{t('benchmark.colN')}</TableHead>
                    <TableHead numeric>{t('adminAnalytics.colPeerConsensus')}</TableHead>
                    <TableHead numeric>{t('adminAnalytics.colSwap')}</TableHead>
                    <TableHead numeric>{t('adminAnalytics.colNetLr')}</TableHead>
                    <TableHead numeric>{t('adminAnalytics.colTieBothBad')}</TableHead>
                    <TableHead numeric>{t('adminAnalytics.colMedianPace')}</TableHead>
                    <TableHead numeric>{t('adminAnalytics.colNoteLen')}</TableHead>
                    <TableHead className="pl-8">{t('adminAnalytics.colFlags')}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {paged.map((row) => (
                    <TableRow key={row.annotatorId}>
                      <TableCell
                        className="truncate font-semibold text-ink"
                        title={row.annotatorName}
                      >
                        {row.annotatorName}
                      </TableCell>
                      <TableCell numeric>{row.annotationsCount}</TableCell>
                      <TableCell numeric>
                        {row.consensusRate !== null ? (
                          <span
                            className={
                              row.flags.includes('low_consensus')
                                ? 'font-mono font-bold text-ink underline decoration-ink underline-offset-2'
                                : 'font-mono text-ink'
                            }
                          >
                            {fmtPct(row.consensusRate)}{' '}
                            <span className="text-[10px] text-muted">
                              ({row.consensusAgreed}/{row.consensusTotal})
                            </span>
                          </span>
                        ) : (
                          <span className="text-muted">—</span>
                        )}
                      </TableCell>
                      <TableCell numeric>
                        {row.swapChecked > 0 ? (
                          <span
                            className={
                              row.flags.includes('swap_fail')
                                ? 'font-mono font-bold text-ink underline decoration-ink underline-offset-2'
                                : 'font-mono text-ink'
                            }
                          >
                            {row.swapConsistent}/{row.swapChecked}
                          </span>
                        ) : (
                          <span className="text-muted">—</span>
                        )}
                      </TableCell>
                      <TableCell numeric>
                        <span
                          className={
                            row.flags.includes('position_bias')
                              ? 'font-mono font-bold text-ink'
                              : 'font-mono text-muted'
                          }
                        >
                          {row.decisiveCount > 0 ? fmtPct(row.leftBiasPct, true) : '—'}
                        </span>
                      </TableCell>
                      <TableCell numeric quiet={!row.flags.includes('high_tie')}>
                        {fmtPct(row.tieBothBadPct)}
                      </TableCell>
                      <TableCell numeric>
                        <span
                          className={
                            row.flags.includes('fast_clicker')
                              ? 'font-mono font-bold text-ink'
                              : 'font-mono text-ink'
                          }
                        >
                          {fmtDuration(row.medianDurationSec, locale)}
                        </span>
                      </TableCell>
                      <TableCell numeric quiet>
                        {row.medianNoteChars > 0
                          ? t('adminAnalytics.noteCharsShort', { n: row.medianNoteChars })
                          : '—'}
                      </TableCell>
                      <TableCell className="pl-8">
                        {row.flags.length === 0 ? (
                          <span className="text-[11px] text-muted">
                            {t('adminAnalytics.flagClear')}
                          </span>
                        ) : (
                          <div className="flex flex-wrap items-center gap-1">
                            {row.flags.map((flag) => (
                              <Badge
                                key={flag}
                                variant={flag === 'swap_fail' ? 'solid' : 'outline'}
                              >
                                {t(FLAG_LABEL_KEYS[flag])}
                              </Badge>
                            ))}
                          </div>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>

            {totalPages > 1 && (
              <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-grid pt-4">
                <p className="font-mono text-[11px] text-muted">
                  {t('manager.paginationRange', {
                    start: (safePage - 1) * SCORECARD_PAGE_SIZE + 1,
                    end: Math.min(safePage * SCORECARD_PAGE_SIZE, filtered.length),
                    total: filtered.length,
                  })}
                </p>
                <div className="flex items-center gap-2">
                  <Button
                    variant="outline"
                    disabled={safePage <= 1}
                    onClick={() => onPageChange(Math.max(1, safePage - 1))}
                  >
                    {t('manager.prevPage')}
                  </Button>
                  <span className="px-2 font-mono text-[11px] text-muted">
                    {t('manager.paginationPage', {
                      page: safePage,
                      totalPages,
                    })}
                  </span>
                  <Button
                    variant="outline"
                    disabled={safePage >= totalPages}
                    onClick={() => onPageChange(Math.min(totalPages, safePage + 1))}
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
  );
}
