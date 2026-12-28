import { useQuery } from '@tanstack/react-query';
import { ArrowRight, Layers } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { Alert } from '../../components/nodex/alert/component';
import { Badge } from '../../components/nodex/badge/component';
import { Button } from '../../components/nodex/button/component';
import { Card, CardBody, CardTitle } from '../../components/nodex/card/component';
import { EmptyState } from '../../components/nodex/empty-state/component';
import { Select } from '../../components/nodex/select/component';
import { SlideImage } from '../../components/slide-viewer/SlideImage';
import { GalleryGridSkeleton } from '../../components/ui/Skeleton';
import {
  apiRequest,
  type ArtifactFiltersResponse,
  type PromptStackDto,
  type PromptStacksResponse,
} from '../../lib/api';
import { useI18n } from '../../lib/i18n';

const PAGE_SIZE = 24;

function formatStackBadge(
  stack: PromptStackDto,
  t: ReturnType<typeof useI18n>['t'],
): string {
  if (stack.modelCount > 1) {
    return t('gallery.modelsAndTrials', {
      models: stack.modelCount,
      trials: stack.artifactCount,
    });
  }
  return stack.artifactCount === 1
    ? t('gallery.trialCountOne', { count: stack.artifactCount })
    : t('gallery.trialCountMany', { count: stack.artifactCount });
}

function formatModelSummary(
  stack: PromptStackDto,
  t: ReturnType<typeof useI18n>['t'],
): string {
  const first = stack.models[0]?.name ?? stack.cover.modelName;
  if (stack.models.length <= 1) return first;
  return `${first} ${t('gallery.moreModels', { count: stack.models.length - 1 })}`;
}

export function GalleryPage() {
  const { t } = useI18n();
  const [searchParams, setSearchParams] = useSearchParams();

  const dataset = searchParams.get('dataset') ?? '';
  const domain = searchParams.get('domain') ?? '';
  const modelId = searchParams.get('modelId') ?? '';
  const parsedPage = Number.parseInt(searchParams.get('page') ?? '0', 10);
  const page = Number.isFinite(parsedPage) && parsedPage > 0 ? parsedPage : 0;

  function updateFilters(next: {
    dataset?: string;
    domain?: string;
    modelId?: string;
    page?: number;
  }) {
    const params = new URLSearchParams();
    const nextDataset = next.dataset !== undefined ? next.dataset : dataset;
    const nextDomain = next.domain !== undefined ? next.domain : domain;
    const nextModelId = next.modelId !== undefined ? next.modelId : modelId;
    const nextPage = next.page !== undefined ? next.page : page;

    if (nextDataset) params.set('dataset', nextDataset);
    if (nextDomain) params.set('domain', nextDomain);
    if (nextModelId) params.set('modelId', nextModelId);
    if (nextPage > 0) params.set('page', String(nextPage));
    setSearchParams(params);
  }

  const filtersQuery = useQuery({
    queryKey: ['artifact-filters'],
    queryFn: () => apiRequest<ArtifactFiltersResponse>('/api/artifacts/filters'),
  });

  const promptsQuery = useQuery({
    queryKey: ['gallery-prompts', dataset, domain, modelId, page],
    queryFn: () => {
      const params = new URLSearchParams();
      if (dataset) params.set('dataset', dataset);
      if (domain) params.set('domain', domain);
      if (modelId) params.set('modelId', modelId);
      params.set('limit', String(PAGE_SIZE));
      params.set('offset', String(page * PAGE_SIZE));
      return apiRequest<PromptStacksResponse>(`/api/artifacts/prompts?${params.toString()}`);
    },
  });

  const promptStacks = promptsQuery.data?.prompts ?? [];
  const totalPrompts = promptsQuery.data?.total ?? promptStacks.length;
  const totalPages = Math.max(1, Math.ceil(totalPrompts / PAGE_SIZE));
  const currentSearch = searchParams.toString();

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-grid pb-5">
        <div>
          <p className="text-[9.5px] font-medium uppercase tracking-[0.14em] text-muted">
            {t('gallery.kicker')}
          </p>
          <h1 className="mt-1 text-[28px] font-bold tracking-[-0.025em] text-ink">
            {t('gallery.heading')}
          </h1>
        </div>

        <div className="flex flex-wrap items-end gap-3">
          {(filtersQuery.data?.datasets ?? []).length > 0 && (
            <Select
              label={t('common.dataset')}
              value={dataset}
              onChange={(e) => updateFilters({ dataset: e.target.value, page: 0 })}
              autoWidth
            >
              <option value="">{t('common.allDatasets')}</option>
              {(filtersQuery.data?.datasets ?? []).map((ds) => (
                <option key={ds} value={ds}>
                  {ds}
                </option>
              ))}
            </Select>
          )}

          <Select
            label={t('common.domain')}
            value={domain}
            onChange={(e) => updateFilters({ domain: e.target.value, page: 0 })}
            autoWidth
          >
            <option value="">{t('common.allDomains')}</option>
            {(filtersQuery.data?.domains ?? []).map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </Select>

          <Select
            label={t('common.model')}
            value={modelId}
            onChange={(e) => updateFilters({ modelId: e.target.value, page: 0 })}
            autoWidth
          >
            <option value="">{t('common.allModels')}</option>
            {(filtersQuery.data?.models ?? []).map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </Select>
        </div>
      </header>

      {promptsQuery.error && (
        <Alert severity="important" title={t('gallery.loadErrorTitle')}>
          {promptsQuery.error instanceof Error
            ? promptsQuery.error.message
            : t('gallery.loadErrorFallback')}
        </Alert>
      )}

      {promptsQuery.isLoading ? (
        <GalleryGridSkeleton label={t('gallery.loading')} />
      ) : promptStacks.length === 0 ? (
        <EmptyState title={t('gallery.emptyTitle')} hint={t('gallery.emptyHint')} />
      ) : (
        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-x-grid-gap gap-y-7 md:grid-cols-2 xl:grid-cols-3">
            {promptStacks.map((stack) => {
              const targetPath = modelId
                ? `/gallery/prompts/${stack.prompt.id}?modelId=${encodeURIComponent(modelId)}`
                : `/gallery/prompts/${stack.prompt.id}`;

              return (
                <Link
                  key={stack.prompt.id}
                  to={targetPath}
                  state={{ returnSearch: currentSearch }}
                  aria-label={t('gallery.openPromptAria', { task: stack.task.title })}
                  className="group relative block h-full pb-2.5 rounded-card focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
                >
                  {/* Subtle monochrome stacked card edges when multiple rollouts exist */}
                  {stack.artifactCount >= 3 && (
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-x-7 bottom-0 h-5 rounded-b-card border border-t-0 border-grid bg-paper transition-colors duration-control group-hover:border-muted"
                    />
                  )}
                  {stack.artifactCount >= 2 && (
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-x-3.5 bottom-[5px] h-5 rounded-b-card border border-t-0 border-grid bg-paper transition-colors duration-control group-hover:border-muted"
                    />
                  )}

                  <Card className="relative z-10 h-full transition-colors duration-control group-hover:border-muted">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[9.5px] font-medium uppercase tracking-[0.12em] text-muted">
                        {stack.task.domain}
                      </span>
                      <Badge variant="outline">{formatStackBadge(stack, t)}</Badge>
                    </div>

                    <CardTitle
                      className="mt-1.5 line-clamp-2 min-h-[2.7em] leading-[1.35]"
                      title={stack.task.title}
                    >
                      {stack.task.title}
                    </CardTitle>

                    <CardBody className="mt-3 flex flex-1 flex-col gap-3">
                      <div className="overflow-hidden rounded-[10px] border border-grid bg-paper">
                        {stack.cover.imageUrl ? (
                          <SlideImage
                            src={stack.cover.imageUrl}
                            alt={`${stack.cover.modelName} — ${stack.task.title}`}
                            loadedImgClassName="group-hover:opacity-90"
                            loading="lazy"
                          />
                        ) : (
                          <div className="flex aspect-video items-center justify-center text-muted">
                            {t('gallery.noPreview')}
                          </div>
                        )}
                      </div>

                      <p className="line-clamp-2 text-[11px] leading-[1.65] text-muted">
                        {stack.prompt.promptText}
                      </p>

                      <div className="mt-auto flex items-center justify-between gap-2 border-t border-grid pt-3">
                        <span
                          className="inline-flex min-w-0 items-center gap-1.5 text-[11px] font-medium text-ink"
                          title={stack.models.map((m) => m.name).join(', ')}
                        >
                          <Layers className="h-3.5 w-3.5 shrink-0 text-muted" />
                          <span className="truncate">{formatModelSummary(stack, t)}</span>
                        </span>

                        <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-semibold text-ink">
                          {t('gallery.viewResults')}
                          <ArrowRight className="h-3.5 w-3.5" />
                        </span>
                      </div>
                    </CardBody>
                  </Card>
                </Link>
              );
            })}
          </div>

          {totalPages > 1 && (
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-grid pt-4">
              <p className="text-[11px] tabular-nums text-muted">
                {t('gallery.showingPromptRange', {
                  from: page * PAGE_SIZE + 1,
                  to: Math.min((page + 1) * PAGE_SIZE, totalPrompts),
                  total: totalPrompts,
                })}
              </p>
              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  disabled={page === 0}
                  onClick={() => updateFilters({ page: Math.max(0, page - 1) })}
                >
                  {t('common.previous')}
                </Button>
                <span className="px-2 text-[11px] font-medium tabular-nums text-ink">
                  {page + 1} / {totalPages}
                </span>
                <Button
                  variant="outline"
                  disabled={page + 1 >= totalPages}
                  onClick={() => updateFilters({ page: Math.min(totalPages - 1, page + 1) })}
                >
                  {t('common.next')}
                </Button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
