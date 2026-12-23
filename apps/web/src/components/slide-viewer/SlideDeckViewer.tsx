import { ChevronLeft, ChevronRight, Maximize2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { SignedPreviewSlide } from '../../lib/api';
import { useI18n } from '../../lib/i18n';
import { Button } from '../nodex/button/component';
import { Dialog } from '../nodex/dialog/component';

export interface SlideDeckViewerProps {
  title: string;
  subtitle?: string;
  slides: SignedPreviewSlide[];
  activeSlideIndex: number;
  onSlideIndexChange: (nextIndex: number) => void;
  viewMode: 'stage' | 'grid';
  highlighted?: boolean;
}

export function SlideDeckViewer({
  title,
  subtitle,
  slides,
  activeSlideIndex,
  onSlideIndexChange,
  viewMode,
  highlighted = false,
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
      <div className="mb-3 flex items-baseline justify-between gap-2">
        <div>
          <h3 className="text-[14px] font-bold tracking-[-0.015em] text-ink">{title}</h3>
          {subtitle && <p className="text-[10.5px] text-muted">{subtitle}</p>}
        </div>
        <div className="flex items-center gap-2">
          {!isSingleSlide && (
            <span className="font-mono text-[10.5px] text-muted">
              {safeIndex + 1} / {slides.length}
            </span>
          )}
          <Button
            variant="quiet"
            onClick={() => setLightboxOpen(true)}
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
              onClick={() => setLightboxOpen(true)}
              className="block w-full cursor-zoom-in focus-visible:outline focus-visible:outline-2 focus-visible:outline-ink"
              aria-label={t('viewer.inspectSlideAria', { title, num: safeIndex + 1 })}
            >
              <img
                src={currentSlide.imageUrl}
                alt={t('viewer.slideAlt', { title, num: safeIndex + 1 })}
                className="aspect-video w-full object-contain"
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
                    <img
                      src={slide.imageUrl}
                      alt={t('viewer.thumbnailAlt', { title, num: idx + 1 })}
                      className="h-full w-full object-cover"
                      loading="lazy"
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
                setLightboxOpen(true);
              }}
              className={[
                'group overflow-hidden rounded-[10px] border text-left transition-colors duration-control',
                idx === safeIndex ? 'border-ink' : 'border-grid hover:border-muted',
              ].join(' ')}
            >
              <img
                src={slide.imageUrl}
                alt={t('viewer.slideAlt', { title, num: idx + 1 })}
                className="aspect-video w-full object-contain"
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

      <Dialog
        open={lightboxOpen}
        onOpenChange={setLightboxOpen}
        wide
        title={
          isSingleSlide
            ? title
            : t('viewer.slideOfTitle', {
                title,
                current: safeIndex + 1,
                total: slides.length,
              })
        }
        description={subtitle}
        actions={
          <div className="flex w-full items-center justify-between gap-2">
            {!isSingleSlide ? (
              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  disabled={safeIndex <= 0}
                  onClick={() => onSlideIndexChange(safeIndex - 1)}
                >
                  {t('viewer.prevSlide')}
                </Button>
                <Button
                  variant="outline"
                  disabled={safeIndex >= slides.length - 1}
                  onClick={() => onSlideIndexChange(safeIndex + 1)}
                >
                  {t('viewer.nextSlide')}
                </Button>
              </div>
            ) : (
              <div />
            )}
            <Button variant="solid" onClick={() => setLightboxOpen(false)}>
              {t('common.close')}
            </Button>
          </div>
        }
      >
        <div className="mt-3 overflow-hidden rounded-[10px] border border-grid">
          <img
            src={currentSlide.imageUrl}
            alt={t('viewer.zoomedAlt', { title, num: safeIndex + 1 })}
            className="aspect-video w-full object-contain"
          />
        </div>
      </Dialog>
    </section>
  );
}
