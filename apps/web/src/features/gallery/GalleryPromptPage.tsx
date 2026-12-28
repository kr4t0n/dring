import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Columns2, Download, Eye, X } from 'lucide-react';
import { useState } from 'react';
import { Link, useLocation, useParams, useSearchParams } from 'react-router-dom';
import { Alert } from '../../components/nodex/alert/component';
import { Badge } from '../../components/nodex/badge/component';
import { Button } from '../../components/nodex/button/component';
import { Card, CardBody } from '../../components/nodex/card/component';
import { Code } from '../../components/nodex/code/component';
import { Dialog } from '../../components/nodex/dialog/component';
import { EmptyState } from '../../components/nodex/empty-state/component';
import { Rule } from '../../components/nodex/rule/component';
import { DualArtifactCompare } from '../../components/slide-viewer/DualArtifactCompare';
import { SlideDeckViewer } from '../../components/slide-viewer/SlideDeckViewer';
import { SlideImage } from '../../components/slide-viewer/SlideImage';
import { GalleryPromptDetailSkeleton } from '../../components/ui/Skeleton';
import {
  apiRequest,
  type GalleryArtifactDto,
  type PromptDetailResponse,
} from '../../lib/api';
import { useI18n } from '../../lib/i18n';

function getCoverSlideUrl(artifact: GalleryArtifactDto): string | null {
  if (artifact.preview.kind === 'slides') {
    return artifact.preview.slides[0]?.imageUrl ?? null;
  }
  if (artifact.preview.kind === 'sheet') {
    return artifact.preview.sheets[0]?.previewImageUrl ?? null;
  }
  return artifact.preview.screenshotUrls[0] ?? null;
}

export function GalleryPromptPage() {
  const { promptId } = useParams<{ promptId: string }>();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const { t, formatDateTime } = useI18n();

  const initialModelId = searchParams.get('modelId') ?? '';
  const [selectedModelId, setSelectedModelId] = useState(initialModelId);
  const [inspectArtifact, setInspectArtifact] = useState<GalleryArtifactDto | null>(null);
  const [inspectSlideIdx, setInspectSlideIdx] = useState(0);
  const [compareArtifacts, setCompareArtifacts] = useState<GalleryArtifactDto[]>([]);
  const [compareOpen, setCompareOpen] = useState(false);

  const returnSearch =
    typeof (location.state as { returnSearch?: unknown } | null)?.returnSearch === 'string'
      ? (location.state as { returnSearch: string }).returnSearch
      : '';
  const backToGalleryUrl = returnSearch ? `/gallery?${returnSearch}` : '/gallery';

  const detailQuery = useQuery({
    queryKey: ['gallery-prompt-detail', promptId],
    enabled: Boolean(promptId),
    queryFn: () => apiRequest<PromptDetailResponse>(`/api/artifacts/prompts/${promptId}`),
  });

  function toggleCompare(artifact: GalleryArtifactDto) {
    setCompareArtifacts((prev) => {
      if (prev.some((item) => item.id === artifact.id)) {
        return prev.filter((item) => item.id !== artifact.id);
      }
      if (prev.length >= 2) return [prev[1]!, artifact];
      return [...prev, artifact];
    });
  }

  const data = detailQuery.data;
  const effectiveModelId =
    selectedModelId && data?.models.some((g) => g.model.id === selectedModelId)
      ? selectedModelId
      : '';
  const visibleModels = data
    ? effectiveModelId
      ? data.models.filter((g) => g.model.id === effectiveModelId)
      : data.models
    : [];

  return (
    <div className="space-y-6">
      <div>
        <Link
          to={backToGalleryUrl}
          className="inline-flex items-center gap-1.5 text-[11.5px] font-medium text-muted transition-colors duration-control hover:text-ink"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          {t('gallery.backToGallery')}
        </Link>
      </div>

      {detailQuery.error && (
        <Alert severity="important" title={t('gallery.promptLoadErrorTitle')}>
          {detailQuery.error instanceof Error
            ? detailQuery.error.message
            : t('gallery.promptLoadErrorFallback')}
        </Alert>
      )}

      {detailQuery.isLoading ? (
        <GalleryPromptDetailSkeleton label={t('gallery.promptLoading')} />
      ) : !data || data.models.length === 0 ? (
        <EmptyState
          title={t('gallery.promptEmptyTitle')}
          hint={t('gallery.promptEmptyHint')}
        />
      ) : (
        <div className="space-y-8">
          {/* Prompt Header */}
          <header className="space-y-4 border-b border-grid pb-6">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="min-w-0 flex-1">
                <p className="text-[9.5px] font-medium uppercase tracking-[0.14em] text-muted">
                  {[
                    data.task.domain,
                    data.task.dataset,
                    t('gallery.promptVersion', { version: data.prompt.version }),
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
                <h1 className="mt-1 text-[24px] font-bold tracking-[-0.025em] text-ink">
                  {data.task.title}
                </h1>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="outline">
                  {data.models.length === 1
                    ? t('gallery.modelCountOne', { count: data.models.length })
                    : t('gallery.modelCountMany', { count: data.models.length })}
                </Badge>
                <Badge variant="outline">
                  {data.totalArtifacts === 1
                    ? t('gallery.trialCountOne', { count: data.totalArtifacts })
                    : t('gallery.trialCountMany', { count: data.totalArtifacts })}
                </Badge>
              </div>
            </div>

            <div className="rounded-card border border-grid bg-paper px-6 py-4 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[9.5px] font-medium uppercase tracking-[0.12em] text-muted">
                  {t('gallery.promptVersion', { version: data.prompt.version })}
                </span>
                <span className="text-[10px] text-muted">
                  {t('gallery.taskKeyLabel')} <Code>{data.task.externalKey}</Code>
                </span>
              </div>
              <p className="text-[12px] leading-[1.7] text-ink whitespace-pre-wrap">
                {data.prompt.promptText}
              </p>
            </div>

            {data.models.length > 1 && (
              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                <button
                  type="button"
                  onClick={() => setSelectedModelId('')}
                  className={[
                    'rounded-pill px-3.5 py-1.5 text-[11px] font-semibold transition-colors duration-control',
                    effectiveModelId === ''
                      ? 'bg-ink text-paper'
                      : 'border border-grid text-muted hover:border-ink hover:text-ink',
                  ].join(' ')}
                >
                  {t('gallery.allModelsCount', { count: data.totalArtifacts })}
                </button>
                {data.models.map((group) => (
                  <button
                    key={group.model.id}
                    type="button"
                    onClick={() => setSelectedModelId(group.model.id)}
                    className={[
                      'rounded-pill px-3.5 py-1.5 text-[11px] font-semibold transition-colors duration-control',
                      effectiveModelId === group.model.id
                        ? 'bg-ink text-paper'
                        : 'border border-grid text-muted hover:border-ink hover:text-ink',
                    ].join(' ')}
                  >
                    {t('gallery.modelTrialsCount', {
                      name: group.model.name,
                      count: group.artifacts.length,
                    })}
                  </button>
                ))}
              </div>
            )}
          </header>

          {/* Comparison Tray */}
          {compareArtifacts.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-ink bg-paper px-4 py-3">
              <div className="flex flex-wrap items-center gap-2 text-[11px]">
                <span className="font-bold uppercase tracking-[0.1em] text-ink">
                  {t('gallery.compareCount', { count: compareArtifacts.length })}
                </span>
                {compareArtifacts.map((a) => (
                  <Badge key={a.id} variant="solid">
                    {a.model.name} ({t('common.trialShort', { trial: a.trial })})
                  </Badge>
                ))}
              </div>
              <div className="flex items-center gap-2">
                <Button
                  variant="solid"
                  disabled={compareArtifacts.length !== 2}
                  onClick={() => setCompareOpen(true)}
                >
                  <Columns2 className="h-3.5 w-3.5" />
                  {t('gallery.compareSideBySide')}
                </Button>
                <Button variant="quiet" onClick={() => setCompareArtifacts([])}>
                  <X className="h-3.5 w-3.5" />
                  {t('common.clear')}
                </Button>
              </div>
            </div>
          )}

          {/* Per-Model Sections -> Trials */}
          <div className="space-y-10">
            {visibleModels.map((group, groupIdx) => (
              <section key={group.model.id} className="space-y-4">
                {groupIdx > 0 && <Rule />}

                <div className="flex flex-wrap items-baseline justify-between gap-3">
                  <div>
                    <h2 className="text-[18px] font-bold tracking-[-0.02em] text-ink">
                      {group.model.name}
                    </h2>
                    <p className="mt-0.5 text-[11px] text-muted">
                      {[
                        ...new Set(
                          [
                            group.model.provider,
                            group.model.version,
                            group.model.reasoningEffort,
                          ].filter(Boolean),
                        ),
                      ].join(' · ')}
                    </p>
                  </div>
                  <Badge variant="outline">
                    {group.artifacts.length === 1
                      ? t('gallery.trialCountOne', { count: group.artifacts.length })
                      : t('gallery.trialCountMany', { count: group.artifacts.length })}
                  </Badge>
                </div>

                <div className="grid grid-cols-1 gap-grid-gap md:grid-cols-2">
                  {group.artifacts.map((artifact) => {
                    const cover = getCoverSlideUrl(artifact);
                    const selectedForCompare = compareArtifacts.some((a) => a.id === artifact.id);
                    const slideCount =
                      artifact.preview.kind === 'slides' ? artifact.preview.slideCount : 0;

                    return (
                      <Card
                        key={artifact.id}
                        className={selectedForCompare ? 'h-full border-ink' : 'h-full'}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[10px] font-semibold uppercase tracking-[0.12em] text-ink">
                            {t('common.trial', { trial: artifact.trial })}
                          </span>
                          <Badge variant="outline">
                            {slideCount === 1
                              ? t('gallery.slideCountOne', { count: slideCount })
                              : t('gallery.slideCountMany', { count: slideCount })}
                          </Badge>
                        </div>

                        <CardBody className="mt-3 flex flex-1 flex-col gap-3">
                          <button
                            type="button"
                            onClick={() => {
                              setInspectArtifact(artifact);
                              setInspectSlideIdx(0);
                            }}
                            className="group relative block w-full overflow-hidden rounded-[10px] border border-grid bg-paper focus-visible:outline focus-visible:outline-2 focus-visible:outline-ink"
                            aria-label={t('gallery.inspectDeckAria', {
                              model: `${artifact.model.name} (${t('common.trial', { trial: artifact.trial })})`,
                              task: artifact.task.title,
                            })}
                          >
                            {cover ? (
                              <SlideImage
                                src={cover}
                                alt={`${artifact.model.name} — ${t('common.trial', { trial: artifact.trial })}`}
                                loadedImgClassName="group-hover:opacity-90"
                                loading="lazy"
                              />
                            ) : (
                              <div className="flex aspect-video items-center justify-center text-muted">
                                {t('gallery.noPreview')}
                              </div>
                            )}
                          </button>

                          <div className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-grid pt-3">
                            <div className="flex items-center gap-1.5">
                              <Button
                                variant="outline"
                                onClick={() => {
                                  setInspectArtifact(artifact);
                                  setInspectSlideIdx(0);
                                }}
                              >
                                <Eye className="h-3.5 w-3.5" />
                                {t('gallery.inspect')}
                              </Button>
                              <Button
                                variant={selectedForCompare ? 'solid' : 'outline'}
                                onClick={() => toggleCompare(artifact)}
                              >
                                <Columns2 className="h-3.5 w-3.5" />
                                {selectedForCompare
                                  ? t('gallery.selected')
                                  : t('gallery.compare')}
                              </Button>
                            </div>

                            {artifact.sourceDownloadUrl ? (
                              <a
                                href={artifact.sourceDownloadUrl}
                                target="_blank"
                                rel="noreferrer"
                                download
                                className="inline-flex items-center gap-1 text-[10.5px] font-medium text-ink underline underline-offset-4 hover:text-muted"
                              >
                                <Download className="h-3.5 w-3.5" />
                                {t('gallery.source')}
                              </a>
                            ) : cover ? (
                              <a
                                href={cover}
                                target="_blank"
                                rel="noreferrer"
                                download
                                className="inline-flex items-center gap-1 text-[10.5px] font-medium text-ink underline underline-offset-4 hover:text-muted"
                              >
                                <Download className="h-3.5 w-3.5" />
                                {t('gallery.slide')}
                              </a>
                            ) : null}
                          </div>
                        </CardBody>
                      </Card>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        </div>
      )}

      {/* Single Deck Inspection Dialog */}
      <Dialog
        open={Boolean(inspectArtifact)}
        onOpenChange={(open) => {
          if (!open) setInspectArtifact(null);
        }}
        wide
        className="w-[min(1080px,calc(100vw-48px))] max-w-none"
        title={
          inspectArtifact
            ? `${inspectArtifact.model.name} · ${t('common.trial', { trial: inspectArtifact.trial })}`
            : t('gallery.deckInspector')
        }
        description={
          inspectArtifact
            ? `${inspectArtifact.domain} · ${inspectArtifact.model.provider} (${inspectArtifact.model.version})`
            : undefined
        }
        actions={
          inspectArtifact ? (
            <div className="flex w-full flex-wrap items-center justify-between gap-2">
              {inspectArtifact.sourceDownloadUrl ? (
                <a
                  href={inspectArtifact.sourceDownloadUrl}
                  target="_blank"
                  rel="noreferrer"
                  download
                  className="inline-flex items-center gap-1.5 text-[11px] font-medium text-ink underline underline-offset-4"
                >
                  <Download className="h-3.5 w-3.5" />
                  {t('gallery.downloadSource')}
                  {inspectArtifact.sourceMimeType ? ` (${inspectArtifact.sourceMimeType})` : ''}
                </a>
              ) : getCoverSlideUrl(inspectArtifact) ? (
                <a
                  href={getCoverSlideUrl(inspectArtifact)!}
                  target="_blank"
                  rel="noreferrer"
                  download
                  className="inline-flex items-center gap-1.5 text-[11px] font-medium text-ink underline underline-offset-4"
                >
                  <Download className="h-3.5 w-3.5" />
                  {t('gallery.downloadSlide')}
                </a>
              ) : (
                <div />
              )}
              <Button variant="solid" onClick={() => setInspectArtifact(null)}>
                {t('common.close')}
              </Button>
            </div>
          ) : null
        }
      >
        {inspectArtifact && (
          <div className="mt-4 space-y-4">
            {inspectArtifact.preview.kind === 'slides' && (
              <SlideDeckViewer
                title={`${inspectArtifact.model.name} (${t('common.trial', { trial: inspectArtifact.trial })})`}
                subtitle={`${inspectArtifact.task.externalKey} · ${inspectArtifact.domain}`}
                slides={inspectArtifact.preview.slides}
                activeSlideIndex={inspectSlideIdx}
                onSlideIndexChange={setInspectSlideIdx}
                viewMode="stage"
              />
            )}
            <Rule />
            <div className="space-y-2 text-[11px]">
              <p className="text-[9.5px] font-medium uppercase tracking-[0.12em] text-muted">
                {t('gallery.promptVersion', { version: inspectArtifact.prompt.version })}
              </p>
              <p className="text-ink">{inspectArtifact.prompt.promptText}</p>
              <div className="flex flex-wrap items-center gap-3 pt-1 text-[10px] text-muted">
                <span>
                  {t('gallery.artifactUuid')} <Code>{inspectArtifact.id}</Code>
                </span>
                {inspectArtifact.externalId && (
                  <span>
                    {t('gallery.rolloutId')} <Code>{inspectArtifact.externalId}</Code>
                  </span>
                )}
                {inspectArtifact.dataset && (
                  <span>
                    {t('gallery.datasetLabel')} <Code>{inspectArtifact.dataset}</Code>
                  </span>
                )}
                {inspectArtifact.trialRunId && (
                  <span>
                    {t('gallery.trialRunLabel')} <Code>{inspectArtifact.trialRunId}</Code>
                  </span>
                )}
                <span>
                  {t('gallery.generatedLabel')} {formatDateTime(inspectArtifact.generatedAt)}
                </span>
              </div>
              {typeof inspectArtifact.metadata['packageUri'] === 'string' &&
                inspectArtifact.metadata['packageUri'].length > 0 && (
                  <p className="break-all text-[10px] text-muted">
                    {t('gallery.packageUri')}{' '}
                    <Code>{inspectArtifact.metadata['packageUri']}</Code>
                  </p>
                )}
            </div>
          </div>
        )}
      </Dialog>

      {/* Non-Blind Side-by-Side Comparison Dialog */}
      <Dialog
        open={compareOpen && compareArtifacts.length === 2}
        onOpenChange={setCompareOpen}
        wide
        className="w-[min(1320px,calc(100vw-48px))] max-w-none"
        title={t('gallery.compareDialogTitle')}
        description={
          compareArtifacts.length === 2
            ? `${compareArtifacts[0]!.model.name} (${t('common.trialShort', { trial: compareArtifacts[0]!.trial })}) vs ${compareArtifacts[1]!.model.name} (${t('common.trialShort', { trial: compareArtifacts[1]!.trial })})`
            : undefined
        }
        actions={
          <Button variant="solid" onClick={() => setCompareOpen(false)}>
            {t('common.close')}
          </Button>
        }
      >
        {compareArtifacts.length === 2 && (
          <div className="mt-4">
            <DualArtifactCompare
              resetKey={`${compareArtifacts[0]!.id}-${compareArtifacts[1]!.id}`}
              enableKeyboardNav={compareOpen}
              left={{
                title: `${compareArtifacts[0]!.model.name} (${t('common.trial', { trial: compareArtifacts[0]!.trial })})`,
                subtitle: `${compareArtifacts[0]!.task.title} · ${compareArtifacts[0]!.domain}`,
                preview: compareArtifacts[0]!.preview,
              }}
              right={{
                title: `${compareArtifacts[1]!.model.name} (${t('common.trial', { trial: compareArtifacts[1]!.trial })})`,
                subtitle: `${compareArtifacts[1]!.task.title} · ${compareArtifacts[1]!.domain}`,
                preview: compareArtifacts[1]!.preview,
              }}
            />
          </div>
        )}
      </Dialog>
    </div>
  );
}
