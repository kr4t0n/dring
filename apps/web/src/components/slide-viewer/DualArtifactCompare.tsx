import { useEffect, useState } from 'react';
import type { SignedPreviewManifest } from '../../lib/api';
import { useI18n, type I18nContextValue } from '../../lib/i18n';
import { Button } from '../nodex/button/component';
import { Kbd } from '../nodex/code/component';
import { Switch } from '../nodex/switch/component';
import { SlideDeckViewer } from './SlideDeckViewer';

export interface CompareSide {
  title: string;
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
          subtitle={side.subtitle}
          slides={side.preview.slides}
          activeSlideIndex={activeIndex}
          onSlideIndexChange={onIndexChange}
          viewMode={viewMode}
          highlighted={side.highlighted}
        />
      );
    case 'sheet':
      return (
        <div className="rounded-card border border-grid p-5">
          <h3 className="text-[14px] font-bold text-ink">{side.title}</h3>
          <div className="mt-3 space-y-3">
            {side.preview.sheets.map((s) => (
              <figure key={s.name} className="overflow-hidden rounded-[10px] border border-grid">
                <img src={s.previewImageUrl} alt={s.name} className="w-full object-contain" />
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
          <h3 className="text-[14px] font-bold text-ink">{side.title}</h3>
          <div className="mt-3 space-y-3">
            {side.preview.screenshotUrls.map((url, idx) => (
              <img
                key={url}
                src={url}
                alt={t('viewer.captureAlt', { title: side.title, num: idx + 1 })}
                className="w-full rounded-[10px] border border-grid object-contain"
              />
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

  useEffect(() => {
    setLeftIndex(0);
    setRightIndex(0);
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
    if (!enableKeyboardNav || !hasMultiSlide) return;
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
  }, [enableKeyboardNav, hasMultiSlide, syncSlides, leftMax, rightMax]);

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
        {renderArtifactPreview(left, leftIndex, handleLeftChange, effectiveViewMode, t)}
        {renderArtifactPreview(right, rightIndex, handleRightChange, effectiveViewMode, t)}
      </div>
    </div>
  );
}
