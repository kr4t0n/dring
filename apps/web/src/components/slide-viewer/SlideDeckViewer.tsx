import { ChevronLeft, ChevronRight, Maximize2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { SignedPreviewSlide } from '../../lib/api';
import { useI18n } from '../../lib/i18n';
import { Button } from '../nodex/button/component';
import { ImageLightbox } from './ImageLightbox';
import { SlideImage } from './SlideImage';

export interface SlideDeckViewerProps {
  title: string;
  badge?: string;
  subtitle?: string;
  slides: SignedPreviewSlide[];
  activeSlideIndex: number;
  onSlideIndexChange: (nextIndex: number) => void;
  viewMode: 'stage' | 'grid';
  highlighted?: boolean;
  /** Optional external lightbox trigger (used by DualArtifactCompare for Left/Right switching). */
  onRequestLightbox?: () => void;
}

export function SlideDeckViewer({
  title,
  badge,
  subtitle,
  slides,
  activeSlideIndex,
  onSlideIndexChange,
  viewMode,
  highlighted = false,
  onRequestLightbox,
}: SlideDeckViewerProps) {
  const { t } = useI18n();
  const [lightboxOpen, setLightboxOpen] = useState(false);

  const safeIndex = Math.min(Math.max(0, activeSlideIndex), Math.max(0, slides.length - 1));
  const currentSlide = slides[safeIndex];
  const isSingleSlide = slides.length <= 1;

  // Preload adjacent slide images so stepping feels instantaneous
  useEffect(() => {
    const next = slides[safeIndex + 1];
    const prev = slides[safeIndex - 1];
    if (next) {
      const img = new Image();
      img.src = next.imageUrl;
    }
    if (prev) {
      const img = new Image();
      img.src = prev.imageUrl;
    }
  }, [slides, safeIndex]);

  function openLightbox() {
    if (onRequestLightbox) {
      onRequestLightbox();
    } else {
      setLightboxOpen(true);
    }
  }

  if (!currentSlide) {
    return (
      <div className="rounded-card border border-grid p-6 text-muted">
        {t('viewer.noSlides')}
      </div>
    );
  }

  return (
    <section
      className={[
        'rounded-card border p-5 transition-colors duration-control',
        highlighted ? 'border-ink' : 'border-grid',
      ].join(' ')}
    >
      <div className="mb-3 flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-baseline gap-2">
            <h3 className="text-[14px] font-bold tracking-[-0.015em] text-ink">{title}</h3>
            {badge && <span className="text-[10.5px] text-muted">{badge}</span>}
          </div>
          {subtitle && <p className="text-[10.5px] text-muted">{subtitle}</p>}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {!isSingleSlide && (
            <span className="font-mono text-[10.5px] text-muted">
              {safeIndex + 1} / {slides.length}
            </span>
          )}
          <Button
            variant="quiet"
            onClick={openLightbox}
            aria-label={t('viewer.zoomSlideAria', { title, num: safeIndex + 1 })}
          >
            <Maximize2 className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>

      {viewMode === 'stage' || isSingleSlide ? (
        <>
          <div className="relative overflow-hidden rounded-[12px] border border-grid bg-paper">
            <button
              type="button"
              onClick={openLightbox}
              className="block w-full cursor-zoom-in focus-visible:outline focus-visible:outline-2 focus-visible:outline-ink"
              aria-label={t('viewer.inspectSlideAria', { title, num: safeIndex + 1 })}
            >
              <SlideImage
                src={currentSlide.imageUrl}
                alt={t('viewer.slideAlt', { title, num: safeIndex + 1 })}
              />
            </button>
          </div>

          {!isSingleSlide && (
            <div className="mt-3 flex items-center justify-between gap-2">
              <Button
                variant="outline"
                disabled={safeIndex <= 0}
                onClick={() => onSlideIndexChange(safeIndex - 1)}
                aria-label={t('viewer.prevSlideAria', { title })}
              >
                <ChevronLeft className="h-3.5 w-3.5" />
                {t('common.prev')}
              </Button>

              <div className="flex items-center gap-1.5 overflow-x-auto py-0.5">
                {slides.map((slide, idx) => (
                  <button
                    key={slide.index}
                    type="button"
                    onClick={() => onSlideIndexChange(idx)}
                    aria-label={t('viewer.jumpToSlideAria', { title, num: idx + 1 })}
                    aria-current={idx === safeIndex ? 'true' : undefined}
                    className={[
                      'h-9 w-16 shrink-0 overflow-hidden rounded-[6px] border transition-colors duration-control',
                      idx === safeIndex
                        ? 'border-ink ring-1 ring-ink'
                        : 'border-grid opacity-75 hover:opacity-100',
                    ].join(' ')}
                  >
                    <SlideImage
                      src={slide.imageUrl}
                      alt={t('viewer.thumbnailAlt', { title, num: idx + 1 })}
                      containerClassName="h-full w-full"
                      imgClassName="h-full w-full object-cover"
                      loading="lazy"
                      compactSkeleton
                    />
                  </button>
                ))}
              </div>

              <Button
                variant="outline"
                disabled={safeIndex >= slides.length - 1}
                onClick={() => onSlideIndexChange(safeIndex + 1)}
                aria-label={t('viewer.nextSlideAria', { title })}
              >
                {t('common.next')}
                <ChevronRight className="h-3.5 w-3.5" />
              </Button>
            </div>
          )}
        </>
      ) : (
        <div className="grid grid-cols-2 gap-3">
          {slides.map((slide, idx) => (
            <button
              key={slide.index}
              type="button"
              onClick={() => {
                onSlideIndexChange(idx);
                openLightbox();
              }}
              className={[
                'group overflow-hidden rounded-[10px] border text-left transition-colors duration-control',
                idx === safeIndex ? 'border-ink' : 'border-grid hover:border-muted',
              ].join(' ')}
            >
              <SlideImage
                src={slide.imageUrl}
                alt={t('viewer.slideAlt', { title, num: idx + 1 })}
                loading="lazy"
              />
              <div className="flex items-center justify-between border-t border-grid px-2.5 py-1 text-[9.5px] uppercase tracking-[0.08em] text-muted">
                <span>{t('viewer.slideLabel', { num: idx + 1 })}</span>
                <span>{t('viewer.zoom')}</span>
              </div>
            </button>
          ))}
        </div>
      )}

      {!onRequestLightbox && (
        <ImageLightbox
          open={lightboxOpen}
          onOpenChange={setLightboxOpen}
          title={
            isSingleSlide
              ? title
              : t('viewer.slideOfTitle', {
                  title,
                  current: safeIndex + 1,
                  total: slides.length,
                })
          }
          badge={badge}
          subtitle={subtitle}
          imageUrl={currentSlide.imageUrl}
          imageAlt={t('viewer.zoomedAlt', { title, num: safeIndex + 1 })}
          slideNav={
            !isSingleSlide
              ? {
                  current: safeIndex,
                  total: slides.length,
                  onPrev: () => onSlideIndexChange(Math.max(0, safeIndex - 1)),
                  onNext: () => onSlideIndexChange(Math.min(slides.length - 1, safeIndex + 1)),
                }
              : undefined
          }
        />
      )}
    </section>
  );
}
