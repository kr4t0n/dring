import {
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  RotateCcw,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useI18n } from '../../lib/i18n';
import { Button } from '../nodex/button/component';
import { SlideImageSkeleton } from '../ui/Skeleton';

export interface LightboxCompareSwitcher {
  activeSide: 'left' | 'right';
  leftLabel: string;
  rightLabel: string;
  onSelectSide: (side: 'left' | 'right') => void;
}

export interface ImageLightboxProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  badge?: string;
  subtitle?: string;
  imageUrl: string;
  imageAlt: string;
  /** Optional multi-slide stepping controls. */
  slideNav?: {
    current: number;
    total: number;
    onPrev: () => void;
    onNext: () => void;
  };
  /** Optional Left/Right switcher when inspecting inside DualArtifactCompare. */
  compareSwitcher?: LightboxCompareSwitcher;
}

const MIN_SCALE = 1;
const MAX_SCALE = 4;
const STEP_SCALE = 0.25;
const QUICK_ZOOM_SCALE = 2;

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

export function ImageLightbox({
  open,
  onOpenChange,
  title,
  badge,
  subtitle,
  imageUrl,
  imageAlt,
  slideNav,
  compareSwitcher,
}: ImageLightboxProps) {
  const { t } = useI18n();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);

  const [scale, setScale] = useState(MIN_SCALE);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const [loadedUrl, setLoadedUrl] = useState<string | null>(null);
  const [errorUrl, setErrorUrl] = useState<string | null>(null);

  useLayoutEffect(() => {
    if (!open) return;
    setErrorUrl(null);
    const img = imgRef.current;
    if (img && img.complete && img.naturalWidth > 0) {
      setLoadedUrl(imageUrl);
    }
  }, [open, imageUrl]);

  const scaleRef = useRef(scale);
  const offsetRef = useRef(offset);
  scaleRef.current = scale;
  offsetRef.current = offset;

  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
    moved: boolean;
  } | null>(null);
  const lastZoomInAtRef = useRef(0);

  const computeClampedOffset = useCallback(
    (nextX: number, nextY: number, nextScale: number) => {
      if (nextScale <= MIN_SCALE) {
        return { x: 0, y: 0 };
      }
      const stage = stageRef.current;
      const img = imgRef.current;
      if (!stage || !img) {
        return { x: nextX, y: nextY };
      }

      const stageW = stage.clientWidth;
      const stageH = stage.clientHeight;
      const natW = img.naturalWidth || img.clientWidth || stageW;
      const natH = img.naturalHeight || img.clientHeight || stageH;
      const fitScale = Math.min(stageW / natW, stageH / natH);
      const baseW = natW * fitScale;
      const baseH = natH * fitScale;

      const maxX = Math.max(0, (baseW * nextScale - stageW) / 2);
      const maxY = Math.max(0, (baseH * nextScale - stageH) / 2);
      return {
        x: clamp(nextX, -maxX, maxX),
        y: clamp(nextY, -maxY, maxY),
      };
    },
    [],
  );

  const applyZoom = useCallback(
    (nextScaleRaw: number, clientX?: number, clientY?: number) => {
      const prevScale = scaleRef.current;
      const prevOffset = offsetRef.current;
      const nextScale = clamp(Math.round(nextScaleRaw * 100) / 100, MIN_SCALE, MAX_SCALE);

      if (nextScale <= MIN_SCALE) {
        setScale(MIN_SCALE);
        setOffset({ x: 0, y: 0 });
        return;
      }

      let nextX = prevOffset.x;
      let nextY = prevOffset.y;

      const stage = stageRef.current;
      if (stage && clientX !== undefined && clientY !== undefined) {
        const rect = stage.getBoundingClientRect();
        const cx = clientX - (rect.left + rect.width / 2);
        const cy = clientY - (rect.top + rect.height / 2);
        const ratio = nextScale / prevScale;
        nextX = cx - (cx - prevOffset.x) * ratio;
        nextY = cy - (cy - prevOffset.y) * ratio;
      } else if (prevScale > 0) {
        const ratio = nextScale / prevScale;
        nextX = prevOffset.x * ratio;
        nextY = prevOffset.y * ratio;
      }

      setScale(nextScale);
      setOffset(computeClampedOffset(nextX, nextY, nextScale));
    },
    [computeClampedOffset],
  );

  const resetView = useCallback(() => {
    setScale(MIN_SCALE);
    setOffset({ x: 0, y: 0 });
  }, []);

  // Sync native <dialog> top-layer modal open state
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
    if (!open) {
      setScale(MIN_SCALE);
      setOffset({ x: 0, y: 0 });
      setIsDragging(false);
    }
  }, [open]);

  // Reset zoom/pan when stepping to a different slide index (preserve when toggling Left/Right)
  const slideKey = slideNav?.current ?? 0;
  useEffect(() => {
    setScale(MIN_SCALE);
    setOffset({ x: 0, y: 0 });
  }, [slideKey]);

  // Smooth non-passive wheel & pinch-to-zoom directly on the viewport stage
  useEffect(() => {
    if (!open) return;
    const stage = stageRef.current;
    if (!stage) return;

    function handleWheel(e: WheelEvent) {
      e.preventDefault();
      const intensity = e.ctrlKey ? 0.01 : 0.0025;
      const factor = Math.exp(-e.deltaY * intensity);
      applyZoom(scaleRef.current * factor, e.clientX, e.clientY);
    }

    stage.addEventListener('wheel', handleWheel, { passive: false });
    return () => stage.removeEventListener('wheel', handleWheel);
  }, [open, applyZoom]);

  // Keyboard shortcuts while lightbox is focused
  useEffect(() => {
    if (!open) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        e.stopPropagation();
        applyZoom(scaleRef.current + STEP_SCALE);
      } else if (e.key === '-' || e.key === '_') {
        e.preventDefault();
        e.stopPropagation();
        applyZoom(scaleRef.current - STEP_SCALE);
      } else if (e.key === '0') {
        e.preventDefault();
        e.stopPropagation();
        resetView();
      } else if (e.key === 'ArrowLeft') {
        if (slideNav && slideNav.total > 1) {
          e.preventDefault();
          e.stopPropagation();
          if (slideNav.current > 0) slideNav.onPrev();
        } else if (compareSwitcher) {
          e.preventDefault();
          e.stopPropagation();
          compareSwitcher.onSelectSide('left');
        }
      } else if (e.key === 'ArrowRight') {
        if (slideNav && slideNav.total > 1) {
          e.preventDefault();
          e.stopPropagation();
          if (slideNav.current < slideNav.total - 1) slideNav.onNext();
        } else if (compareSwitcher) {
          e.preventDefault();
          e.stopPropagation();
          compareSwitcher.onSelectSide('right');
        }
      }
    }
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open, applyZoom, resetView, slideNav, compareSwitcher]);

  function handlePointerDown(e: React.PointerEvent<HTMLDivElement>) {
    if (e.button !== 0) return;
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      originX: offsetRef.current.x,
      originY: offsetRef.current.y,
      moved: false,
    };
    if (scaleRef.current > MIN_SCALE) {
      e.currentTarget.setPointerCapture(e.pointerId);
      setIsDragging(true);
    }
  }

  function handlePointerMove(e: React.PointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    if (!drag.moved && Math.hypot(dx, dy) > 4) {
      drag.moved = true;
    }
    if (scaleRef.current > MIN_SCALE && drag.moved) {
      setOffset(computeClampedOffset(drag.originX + dx, drag.originY + dy, scaleRef.current));
    }
  }

  function handlePointerUp(e: React.PointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    dragRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    setIsDragging(false);

    // Clean click at 100% zooms straight to 200% anchored at the clicked point
    if (!drag.moved && scaleRef.current <= MIN_SCALE) {
      lastZoomInAtRef.current = Date.now();
      applyZoom(QUICK_ZOOM_SCALE, e.clientX, e.clientY);
    }
  }

  function handleDoubleClick(e: React.MouseEvent<HTMLDivElement>) {
    if (Date.now() - lastZoomInAtRef.current < 320) return;
    if (scaleRef.current > MIN_SCALE) {
      resetView();
    } else {
      applyZoom(QUICK_ZOOM_SCALE, e.clientX, e.clientY);
    }
  }

  const isZoomed = scale > MIN_SCALE;
  const zoomPercent = Math.round(scale * 100);
  const hasMultiSlide = Boolean(slideNav && slideNav.total > 1);
  const isImageLoaded = loadedUrl === imageUrl;
  const isImageError = errorUrl === imageUrl;
  const isImageLoading = !isImageLoaded && !isImageError;

  return (
    <dialog
      ref={dialogRef}
      aria-label={title}
      className="nx-dialog h-[92vh] max-h-none w-[min(94vw,1520px)] max-w-none overflow-hidden p-0 outline-none focus:outline-none"
      onClick={(e) => {
        // Clicking the outer backdrop closes the lightbox
        if (e.target === dialogRef.current) {
          onOpenChange(false);
        }
      }}
      onClose={() => {
        if (open) onOpenChange(false);
      }}
      onCancel={(e) => {
        e.preventDefault();
        onOpenChange(false);
      }}
    >
      <div className="flex h-full flex-col bg-paper text-ink">
        {/* Top editorial toolbar */}
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-grid px-6 py-3.5">
          <div className="min-w-0">
            <div className="flex items-baseline gap-2">
              <h2 className="truncate text-[15px] font-bold tracking-[-0.015em] text-ink">
                {title}
              </h2>
              {badge && <span className="shrink-0 text-[10.5px] text-muted">{badge}</span>}
            </div>
            {subtitle && <p className="truncate text-[10.5px] text-muted">{subtitle}</p>}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {compareSwitcher && (
              <div
                role="group"
                className="inline-flex items-center rounded-pill border border-grid p-0.5"
              >
                <button
                  type="button"
                  onClick={() => compareSwitcher.onSelectSide('left')}
                  className={[
                    'rounded-pill px-3 py-1 text-[11px] font-semibold transition-colors duration-control focus:outline-none focus-visible:outline focus-visible:outline-[1.5px] focus-visible:outline-offset-2 focus-visible:outline-ink',
                    compareSwitcher.activeSide === 'left'
                      ? 'bg-ink text-paper'
                      : 'text-muted hover:text-ink',
                  ].join(' ')}
                >
                  {compareSwitcher.leftLabel}
                </button>
                <button
                  type="button"
                  onClick={() => compareSwitcher.onSelectSide('right')}
                  className={[
                    'rounded-pill px-3 py-1 text-[11px] font-semibold transition-colors duration-control focus:outline-none focus-visible:outline focus-visible:outline-[1.5px] focus-visible:outline-offset-2 focus-visible:outline-ink',
                    compareSwitcher.activeSide === 'right'
                      ? 'bg-ink text-paper'
                      : 'text-muted hover:text-ink',
                  ].join(' ')}
                >
                  {compareSwitcher.rightLabel}
                </button>
              </div>
            )}

            <div className="inline-flex items-center gap-1 rounded-pill border border-grid px-1.5 py-0.5">
              <Button
                variant="quiet"
                disabled={scale <= MIN_SCALE}
                onClick={() => applyZoom(scale - STEP_SCALE)}
                aria-label={t('viewer.zoomOut')}
                title={t('viewer.zoomOut')}
              >
                <ZoomOut className="h-3.5 w-3.5" />
              </Button>
              <button
                type="button"
                onClick={resetView}
                className="min-w-[46px] rounded-pill px-1 text-center font-mono text-[11px] font-semibold tabular-nums text-ink hover:text-muted focus:outline-none focus-visible:outline focus-visible:outline-[1.5px] focus-visible:outline-offset-2 focus-visible:outline-ink"
                title={t('viewer.resetZoom')}
              >
                {zoomPercent}%
              </button>
              <Button
                variant="quiet"
                disabled={scale >= MAX_SCALE}
                onClick={() => applyZoom(scale + STEP_SCALE)}
                aria-label={t('viewer.zoomIn')}
                title={t('viewer.zoomIn')}
              >
                <ZoomIn className="h-3.5 w-3.5" />
              </Button>
            </div>

            {isZoomed && (
              <Button variant="outline" onClick={resetView}>
                <RotateCcw className="h-3.5 w-3.5" />
                {t('viewer.resetZoom')}
              </Button>
            )}

            <a
              href={imageUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 rounded-pill border border-grid px-3 py-1.5 text-[11px] font-medium text-ink transition-colors duration-control hover:border-ink focus:outline-none focus-visible:outline focus-visible:outline-[1.5px] focus-visible:outline-offset-2 focus-visible:outline-ink"
              title={t('viewer.openOriginal')}
            >
              <ExternalLink className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">{t('viewer.openOriginal')}</span>
            </a>

            <Button
              variant="solid"
              onClick={() => onOpenChange(false)}
              aria-label={t('common.close')}
            >
              <X className="h-3.5 w-3.5" />
              {t('common.close')}
            </Button>
          </div>
        </header>

        {/* Interactive zoom & pan image stage */}
        <div className="flex flex-1 overflow-hidden bg-paper p-3 sm:p-5">
          <div
            ref={stageRef}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            onDoubleClick={handleDoubleClick}
            className={[
              'relative flex h-full w-full select-none items-center justify-center overflow-hidden rounded-[12px] border border-grid bg-paper',
              isZoomed
                ? isDragging
                  ? 'cursor-grabbing'
                  : 'cursor-grab'
                : 'cursor-zoom-in',
            ].join(' ')}
          >
            {isImageLoading && (
              <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center bg-paper p-6">
                <div className="aspect-video max-h-full w-full max-w-[1120px] overflow-hidden rounded-[10px] border border-grid">
                  <SlideImageSkeleton label={t('viewer.loadingImage')} />
                </div>
              </div>
            )}

            {isImageError ? (
              <p className="text-[12px] text-muted">{t('viewer.imageLoadFailed')}</p>
            ) : (
              <img
                key={imageUrl}
                ref={imgRef}
                src={imageUrl}
                alt={imageAlt}
                draggable={false}
                onLoad={() => setLoadedUrl(imageUrl)}
                onError={() => setErrorUrl(imageUrl)}
                style={{
                  transform: `translate3d(${offset.x}px, ${offset.y}px, 0) scale(${scale})`,
                }}
                className={[
                  'h-full w-full object-contain',
                  isImageLoaded ? 'opacity-100' : 'opacity-0',
                  isDragging
                    ? 'transition-opacity duration-surface'
                    : 'transition-[transform,opacity] duration-150 ease-out',
                ].join(' ')}
              />
            )}
          </div>
        </div>

        {/* Bottom bar: multi-slide nav + interaction hint */}
        <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-grid px-6 py-2.5 text-[10.5px] text-muted">
          <span>
            {compareSwitcher && !hasMultiSlide
              ? t('viewer.lightboxCompareHint')
              : t('viewer.lightboxHint')}
          </span>

          {hasMultiSlide && slideNav && (
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                disabled={slideNav.current <= 0}
                onClick={slideNav.onPrev}
              >
                <ChevronLeft className="h-3.5 w-3.5" />
                {t('viewer.prevSlide')}
              </Button>
              <span className="font-mono text-[11px] tabular-nums text-ink">
                {slideNav.current + 1} / {slideNav.total}
              </span>
              <Button
                variant="outline"
                disabled={slideNav.current >= slideNav.total - 1}
                onClick={slideNav.onNext}
              >
                {t('viewer.nextSlide')}
                <ChevronRight className="h-3.5 w-3.5" />
              </Button>
            </div>
          )}
        </footer>
      </div>
    </dialog>
  );
}
