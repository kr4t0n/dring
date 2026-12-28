import { useEffect, useState } from 'react';
import type { SignedPreviewManifest } from '../../lib/api';
import { useI18n, type I18nContextValue } from '../../lib/i18n';
import { Button } from '../nodex/button/component';
import { Kbd } from '../nodex/code/component';
import { Switch } from '../nodex/switch/component';
import { ImageLightbox } from './ImageLightbox';
import { SlideDeckViewer } from './SlideDeckViewer';
import { SlideImage } from './SlideImage';

export interface CompareSide {
  title: string;
  badge?: string;
  subtitle?: string;
  preview: SignedPreviewManifest;
  highlighted?: boolean;
}

export interface DualArtifactCompareProps {
  left: CompareSide | null;
  right: CompareSide | null;
  resetKey: string;
  enableKeyboardNav?: boolean;
}

function renderArtifactPreview(
  side: CompareSide | null,
  activeIndex: number,
  onIndexChange: (next: number) => void,
  viewMode: 'stage' | 'grid',
  t: I18nContextValue['t'],
  onRequestLightbox?: () => void,
) {
  if (!side) {
    return (
      <div className="rounded-card border border-grid p-6 text-muted">
        {t('viewer.artifactUnavailable')}
      </div>
    );
  }

  // Category renderer registry: Phase 1 handles slides; Phase 2 plugs in sheet & html renderers.
  switch (side.preview.kind) {
    case 'slides':
      return (
        <SlideDeckViewer
          title={side.title}
          badge={side.badge}
          subtitle={side.subtitle}
          slides={side.preview.slides}
          activeSlideIndex={activeIndex}
          onSlideIndexChange={onIndexChange}
          viewMode={viewMode}
          highlighted={side.highlighted}
          onRequestLightbox={onRequestLightbox}
        />
      );
    case 'sheet':
      return (
        <div className="rounded-card border border-grid p-5">
          <div className="flex flex-wrap items-baseline gap-2">
            <h3 className="text-[14px] font-bold text-ink">{side.title}</h3>
            {side.badge && <span className="text-[10.5px] text-muted">{side.badge}</span>}
          </div>
          <div className="mt-3 space-y-3">
            {side.preview.sheets.map((s) => (
              <figure key={s.name} className="overflow-hidden rounded-[10px] border border-grid">
                <SlideImage src={s.previewImageUrl} alt={s.name} />
                <figcaption className="border-t border-grid px-3 py-1.5 text-[10px] uppercase tracking-[0.08em] text-muted">
                  {s.name}
                </figcaption>
              </figure>
            ))}
          </div>
        </div>
      );
    case 'html':
      return (
        <div className="rounded-card border border-grid p-5">
          <div className="flex flex-wrap items-baseline gap-2">
            <h3 className="text-[14px] font-bold text-ink">{side.title}</h3>
            {side.badge && <span className="text-[10.5px] text-muted">{side.badge}</span>}
          </div>
          <div className="mt-3 space-y-3">
            {side.preview.screenshotUrls.map((url, idx) => (
              <div key={url} className="overflow-hidden rounded-[10px] border border-grid">
                <SlideImage
                  src={url}
                  alt={t('viewer.captureAlt', { title: side.title, num: idx + 1 })}
                />
              </div>
            ))}
          </div>
        </div>
      );
  }
}

export function DualArtifactCompare({
  left,
  right,
  resetKey,
  enableKeyboardNav = true,
}: DualArtifactCompareProps) {
  const { t } = useI18n();
  const [syncSlides, setSyncSlides] = useState(true);
  const [viewMode, setViewMode] = useState<'stage' | 'grid'>('stage');
  const [leftIndex, setLeftIndex] = useState(0);
  const [rightIndex, setRightIndex] = useState(0);
  const [lightboxSide, setLightboxSide] = useState<'left' | 'right' | null>(null);

  useEffect(() => {
    setLeftIndex(0);
    setRightIndex(0);
    setLightboxSide(null);
  }, [resetKey]);

  const leftMax = left?.preview.kind === 'slides' ? left.preview.slides.length - 1 : 0;
  const rightMax = right?.preview.kind === 'slides' ? right.preview.slides.length - 1 : 0;
  const hasMultiSlide = leftMax > 0 || rightMax > 0;
  const effectiveViewMode = hasMultiSlide ? viewMode : 'stage';

  function handleLeftChange(next: number) {
    const clampedLeft = Math.min(Math.max(0, next), leftMax);
    setLeftIndex(clampedLeft);
    if (syncSlides) {
      setRightIndex(Math.min(Math.max(0, next), rightMax));
    }
  }

  function handleRightChange(next: number) {
    const clampedRight = Math.min(Math.max(0, next), rightMax);
    setRightIndex(clampedRight);
    if (syncSlides) {
      setLeftIndex(Math.min(Math.max(0, next), leftMax));
    }
  }

  useEffect(() => {
    if (!enableKeyboardNav || !hasMultiSlide || lightboxSide !== null) return;
    function onKeyDown(e: KeyboardEvent) {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')
      ) {
        return;
      }
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        setLeftIndex((prev) => Math.min(prev + 1, leftMax));
        if (syncSlides) {
          setRightIndex((prev) => Math.min(prev + 1, rightMax));
        }
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setLeftIndex((prev) => Math.max(prev - 1, 0));
        if (syncSlides) {
          setRightIndex((prev) => Math.max(prev - 1, 0));
        }
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [enableKeyboardNav, hasMultiSlide, lightboxSide, syncSlides, leftMax, rightMax]);

  const activeSideData = lightboxSide === 'left' ? left : lightboxSide === 'right' ? right : null;
  const activeSlides =
    activeSideData?.preview.kind === 'slides' ? activeSideData.preview.slides : [];
  const activeSlideIdx = lightboxSide === 'left' ? leftIndex : rightIndex;
  const safeActiveIdx = Math.min(
    Math.max(0, activeSlideIdx),
    Math.max(0, activeSlides.length - 1),
  );
  const activeSlide = activeSlides[safeActiveIdx];
  const canSwitchSides =
    left?.preview.kind === 'slides' &&
    left.preview.slides.length > 0 &&
    right?.preview.kind === 'slides' &&
    right.preview.slides.length > 0;

  return (
    <div>
      {hasMultiSlide && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-4">
            <Switch
              label={t('viewer.syncStepping')}
              checked={syncSlides}
              onChange={(e) => {
                const checked = e.target.checked;
                setSyncSlides(checked);
                if (checked) {
                  setRightIndex(Math.min(leftIndex, rightMax));
                }
              }}
            />
            <span className="hidden items-center gap-1.5 text-[10.5px] text-muted md:inline-flex">
              {t('viewer.stepSlides')} <Kbd>←</Kbd> <Kbd>→</Kbd>
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            <Button
              variant={viewMode === 'stage' ? 'solid' : 'outline'}
              onClick={() => setViewMode('stage')}
            >
              {t('viewer.singleStage')}
            </Button>
            <Button
              variant={viewMode === 'grid' ? 'solid' : 'outline'}
              onClick={() => setViewMode('grid')}
            >
              {t('viewer.deckGrid')}
            </Button>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 gap-grid-gap lg:grid-cols-2">
        {renderArtifactPreview(
          left,
          leftIndex,
          handleLeftChange,
          effectiveViewMode,
          t,
          left?.preview.kind === 'slides' ? () => setLightboxSide('left') : undefined,
        )}
        {renderArtifactPreview(
          right,
          rightIndex,
          handleRightChange,
          effectiveViewMode,
          t,
          right?.preview.kind === 'slides' ? () => setLightboxSide('right') : undefined,
        )}
      </div>

      {activeSideData && activeSlide && (
        <ImageLightbox
          open={lightboxSide !== null}
          onOpenChange={(nextOpen) => {
            if (!nextOpen) setLightboxSide(null);
          }}
          title={
            activeSlides.length <= 1
              ? activeSideData.title
              : t('viewer.slideOfTitle', {
                  title: activeSideData.title,
                  current: safeActiveIdx + 1,
                  total: activeSlides.length,
                })
          }
          badge={activeSideData.badge}
          subtitle={activeSideData.subtitle}
          imageUrl={activeSlide.imageUrl}
          imageAlt={t('viewer.zoomedAlt', {
            title: activeSideData.title,
            num: safeActiveIdx + 1,
          })}
          compareSwitcher={
            canSwitchSides && lightboxSide && left && right
              ? {
                  activeSide: lightboxSide,
                  leftLabel: left.title,
                  rightLabel: right.title,
                  onSelectSide: setLightboxSide,
                }
              : undefined
          }
          slideNav={
            activeSlides.length > 1
              ? {
                  current: safeActiveIdx,
                  total: activeSlides.length,
                  onPrev: () =>
                    lightboxSide === 'left'
                      ? handleLeftChange(safeActiveIdx - 1)
                      : handleRightChange(safeActiveIdx - 1),
                  onNext: () =>
                    lightboxSide === 'left'
                      ? handleLeftChange(safeActiveIdx + 1)
                      : handleRightChange(safeActiveIdx + 1),
                }
              : undefined
          }
        />
      )}
    </div>
  );
}
