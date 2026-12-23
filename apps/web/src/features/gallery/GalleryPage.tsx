import { useQuery } from '@tanstack/react-query';
import { Columns2, Download, Eye, X } from 'lucide-react';
import { useState } from 'react';
import { Alert } from '../../components/nodex/alert/component';
import { Badge } from '../../components/nodex/badge/component';
import { Button } from '../../components/nodex/button/component';
import { Card, CardBody, CardSubtitle, CardTitle } from '../../components/nodex/card/component';
import { Code } from '../../components/nodex/code/component';
import { Dialog } from '../../components/nodex/dialog/component';
import { EmptyState } from '../../components/nodex/empty-state/component';
import { Rule } from '../../components/nodex/rule/component';
import { Select } from '../../components/nodex/select/component';
import { DualArtifactCompare } from '../../components/slide-viewer/DualArtifactCompare';
import { SlideDeckViewer } from '../../components/slide-viewer/SlideDeckViewer';
import {
  apiRequest,
  type ArtifactFiltersResponse,
  type GalleryArtifactDto,
} from '../../lib/api';

function getCoverSlideUrl(artifact: GalleryArtifactDto): string | null {
  if (artifact.preview.kind === 'slides') {
    return artifact.preview.slides[0]?.imageUrl ?? null;
  }
  if (artifact.preview.kind === 'sheet') {
    return artifact.preview.sheets[0]?.previewImageUrl ?? null;
  }
  return artifact.preview.screenshotUrls[0] ?? null;
}

const PAGE_SIZE = 24;

export function GalleryPage() {
  const [dataset, setDataset] = useState('');
  const [domain, setDomain] = useState('');
  const [modelId, setModelId] = useState('');
  const [taskId, setTaskId] = useState('');
  const [page, setPage] = useState(0);
  const [inspectArtifact, setInspectArtifact] = useState<GalleryArtifactDto | null>(null);
  const [inspectSlideIdx, setInspectSlideIdx] = useState(0);
  const [compareArtifacts, setCompareArtifacts] = useState<GalleryArtifactDto[]>([]);
  const [compareOpen, setCompareOpen] = useState(false);

  const filtersQuery = useQuery({
    queryKey: ['artifact-filters'],
    queryFn: () => apiRequest<ArtifactFiltersResponse>('/api/artifacts/filters'),
  });

  const artifactsQuery = useQuery({
    queryKey: ['gallery-artifacts', dataset, domain, modelId, taskId, page],
    queryFn: () => {
      const params = new URLSearchParams();
      if (dataset) params.set('dataset', dataset);
      if (domain) params.set('domain', domain);
      if (modelId) params.set('modelId', modelId);
      if (taskId) params.set('taskId', taskId);
      params.set('limit', String(PAGE_SIZE));
      params.set('offset', String(page * PAGE_SIZE));
      return apiRequest<{
        artifacts: GalleryArtifactDto[];
        total: number;
        limit: number;
        offset: number;
      }>(`/api/artifacts?${params.toString()}`);
    },
  });

  const artifacts = artifactsQuery.data?.artifacts ?? [];
  const totalArtifacts = artifactsQuery.data?.total ?? artifacts.length;
  const totalPages = Math.max(1, Math.ceil(totalArtifacts / PAGE_SIZE));

  const visibleTasks = (filtersQuery.data?.tasks ?? []).filter((t) => {
    if (dataset && t.dataset !== dataset) return false;
    if (domain && t.domain !== domain) return false;
    return true;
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

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-grid pb-5">
        <div>
          <p className="text-[9.5px] font-medium uppercase tracking-[0.14em] text-muted">
            Viewer · Non-Blind Archive
          </p>
          <h1 className="mt-1 text-[28px] font-bold tracking-[-0.025em] text-ink">
            Artifact Gallery
          </h1>
        </div>

        <div className="flex flex-wrap items-end gap-3">
          {(filtersQuery.data?.datasets ?? []).length > 0 && (
            <Select
              label="Dataset"
              value={dataset}
              onChange={(e) => {
                setDataset(e.target.value);
                setTaskId('');
                setPage(0);
              }}
              autoWidth
            >
              <option value="">All datasets</option>
              {(filtersQuery.data?.datasets ?? []).map((ds) => (
                <option key={ds} value={ds}>
                  {ds}
                </option>
              ))}
            </Select>
          )}

          <Select
            label="Domain"
            value={domain}
            onChange={(e) => {
              setDomain(e.target.value);
              setTaskId('');
              setPage(0);
            }}
            autoWidth
          >
            <option value="">All domains</option>
            {(filtersQuery.data?.domains ?? []).map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </Select>

          <Select
            label="Model"
            value={modelId}
            onChange={(e) => {
              setModelId(e.target.value);
              setPage(0);
            }}
            autoWidth
          >
            <option value="">All models</option>
            {(filtersQuery.data?.models ?? []).map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </Select>

          <Select
            label="Task"
            value={taskId}
            onChange={(e) => {
              setTaskId(e.target.value);
              setPage(0);
            }}
            autoWidth
          >
            <option value="">All tasks</option>
            {visibleTasks.map((t) => (
              <option key={t.id} value={t.id}>
                {t.title}
              </option>
            ))}
          </Select>
        </div>
      </header>

      {/* Comparison Tray */}
      {compareArtifacts.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-ink bg-paper px-4 py-3">
          <div className="flex flex-wrap items-center gap-2 text-[11px]">
            <span className="font-bold uppercase tracking-[0.1em] text-ink">
              Compare ({compareArtifacts.length}/2)
            </span>
            {compareArtifacts.map((a) => (
              <Badge key={a.id} variant="solid">
                {a.model.name} · {a.task.title} (T{a.trial})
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
              Compare Side by Side
            </Button>
            <Button variant="quiet" onClick={() => setCompareArtifacts([])}>
              <X className="h-3.5 w-3.5" />
              Clear
            </Button>
          </div>
        </div>
      )}

      {artifactsQuery.error && (
        <Alert severity="important" title="Failed to load artifacts">
          {artifactsQuery.error instanceof Error
            ? artifactsQuery.error.message
            : 'Unexpected error loading gallery artifacts.'}
        </Alert>
      )}

      {artifactsQuery.isLoading ? (
        <p className="text-muted">Loading slide deck previews...</p>
      ) : artifacts.length === 0 ? (
        <EmptyState
          title="No artifacts match the selected filters"
          hint="Clear a filter or ingest new design artifacts via the Admin console."
        />
      ) : (
        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-grid-gap md:grid-cols-2 xl:grid-cols-3">
            {artifacts.map((artifact) => {
              const cover = getCoverSlideUrl(artifact);
              const selectedForCompare = compareArtifacts.some((a) => a.id === artifact.id);
              const slideCount =
                artifact.preview.kind === 'slides' ? artifact.preview.slideCount : 0;

              return (
                <Card
                  key={artifact.id}
                  className={selectedForCompare ? 'border-ink' : ''}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[9.5px] font-medium uppercase tracking-[0.12em] text-muted">
                      {artifact.domain} · Trial {artifact.trial}
                    </span>
                    <Badge variant="outline">
                      {slideCount} {slideCount === 1 ? 'slide' : 'slides'}
                    </Badge>
                  </div>
                  <CardTitle className="mt-1">{artifact.model.name}</CardTitle>
                  <CardSubtitle>{artifact.task.title}</CardSubtitle>

                  <CardBody className="mt-3 space-y-3">
                    <button
                      type="button"
                      onClick={() => {
                        setInspectArtifact(artifact);
                        setInspectSlideIdx(0);
                      }}
                      className="group relative block w-full overflow-hidden rounded-[10px] border border-grid bg-paper focus-visible:outline focus-visible:outline-2 focus-visible:outline-ink"
                      aria-label={`Inspect ${artifact.model.name} deck for ${artifact.task.title}`}
                    >
                      {cover ? (
                        <img
                          src={cover}
                          alt={`${artifact.model.name} — ${artifact.task.title}`}
                          className="aspect-video w-full object-contain transition-opacity duration-control group-hover:opacity-90"
                          loading="lazy"
                        />
                      ) : (
                        <div className="flex aspect-video items-center justify-center text-muted">
                          No preview
                        </div>
                      )}
                    </button>

                    <p className="line-clamp-2 text-[11px] text-muted">
                      {artifact.prompt.promptText}
                    </p>

                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-grid pt-3">
                      <div className="flex items-center gap-1.5">
                        <Button
                          variant="outline"
                          onClick={() => {
                            setInspectArtifact(artifact);
                            setInspectSlideIdx(0);
                          }}
                        >
                          <Eye className="h-3.5 w-3.5" />
                          Inspect
                        </Button>
                        <Button
                          variant={selectedForCompare ? 'solid' : 'outline'}
                          onClick={() => toggleCompare(artifact)}
                        >
                          <Columns2 className="h-3.5 w-3.5" />
                          {selectedForCompare ? 'Selected' : 'Compare'}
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
                          Source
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
                          Slide
                        </a>
                      ) : null}
                    </div>
                  </CardBody>
                </Card>
              );
            })}
          </div>

          {totalPages > 1 && (
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-grid pt-4">
              <p className="text-[11px] tabular-nums text-muted">
                Showing {page * PAGE_SIZE + 1}–{Math.min((page + 1) * PAGE_SIZE, totalArtifacts)} of{' '}
                {totalArtifacts} artifacts
              </p>
              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  disabled={page === 0}
                  onClick={() => setPage((p) => Math.max(0, p - 1))}
                >
                  Previous
                </Button>
                <span className="px-2 text-[11px] font-medium tabular-nums text-ink">
                  {page + 1} / {totalPages}
                </span>
                <Button
                  variant="outline"
                  disabled={page + 1 >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
                >
                  Next
                </Button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Single Deck Inspection Dialog */}
      <Dialog
        open={Boolean(inspectArtifact)}
        onOpenChange={(open) => {
          if (!open) setInspectArtifact(null);
        }}
        wide
        title={
          inspectArtifact
            ? `${inspectArtifact.model.name} — ${inspectArtifact.task.title}`
            : 'Deck Inspector'
        }
        description={
          inspectArtifact
            ? `${inspectArtifact.domain} · ${inspectArtifact.model.provider} (${inspectArtifact.model.version}) · Trial ${inspectArtifact.trial}`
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
                  Download Original Source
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
                  Download Slide Image
                </a>
              ) : (
                <div />
              )}
              <Button variant="solid" onClick={() => setInspectArtifact(null)}>
                Close
              </Button>
            </div>
          ) : null
        }
      >
        {inspectArtifact && (
          <div className="mt-4 space-y-4">
            {inspectArtifact.preview.kind === 'slides' && (
              <SlideDeckViewer
                title={`${inspectArtifact.model.name} (Trial ${inspectArtifact.trial})`}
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
                Prompt (v{inspectArtifact.prompt.version})
              </p>
              <p className="text-ink">{inspectArtifact.prompt.promptText}</p>
              <div className="flex flex-wrap items-center gap-3 pt-1 text-[10px] text-muted">
                <span>
                  Artifact UUID: <Code>{inspectArtifact.id}</Code>
                </span>
                {inspectArtifact.externalId && (
                  <span>
                    Rollout ID: <Code>{inspectArtifact.externalId}</Code>
                  </span>
                )}
                {inspectArtifact.dataset && (
                  <span>
                    Dataset: <Code>{inspectArtifact.dataset}</Code>
                  </span>
                )}
                {inspectArtifact.trialRunId && (
                  <span>
                    Trial Run: <Code>{inspectArtifact.trialRunId}</Code>
                  </span>
                )}
                <span>
                  Generated: {new Date(inspectArtifact.generatedAt).toLocaleString()}
                </span>
              </div>
              {typeof inspectArtifact.metadata['packageUri'] === 'string' &&
                inspectArtifact.metadata['packageUri'].length > 0 && (
                  <p className="break-all text-[10px] text-muted">
                    Package URI: <Code>{inspectArtifact.metadata['packageUri']}</Code>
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
        title="Side-by-Side Deck Comparison"
        description={
          compareArtifacts.length === 2
            ? `${compareArtifacts[0]!.model.name} (T${compareArtifacts[0]!.trial}) vs ${compareArtifacts[1]!.model.name} (T${compareArtifacts[1]!.trial})`
            : undefined
        }
        actions={
          <Button variant="solid" onClick={() => setCompareOpen(false)}>
            Close
          </Button>
        }
      >
        {compareArtifacts.length === 2 && (
          <div className="mt-4">
            <DualArtifactCompare
              resetKey={`${compareArtifacts[0]!.id}-${compareArtifacts[1]!.id}`}
              enableKeyboardNav={compareOpen}
              left={{
                title: `${compareArtifacts[0]!.model.name} (Trial ${compareArtifacts[0]!.trial})`,
                subtitle: `${compareArtifacts[0]!.task.title} · ${compareArtifacts[0]!.domain}`,
                preview: compareArtifacts[0]!.preview,
              }}
              right={{
                title: `${compareArtifacts[1]!.model.name} (Trial ${compareArtifacts[1]!.trial})`,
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
