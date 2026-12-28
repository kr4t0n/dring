import { useLayoutEffect, useRef, useState } from 'react';
import { useI18n } from '../../lib/i18n';
import { SlideImageSkeleton } from '../ui/Skeleton';

export interface SlideImageProps {
  src: string;
  alt: string;
  /** Layout classes for the outer wrapper (defaults to `aspect-video w-full`). */
  containerClassName?: string;
  /** Classes applied to the underlying `<img>` once visible. */
  imgClassName?: string;
  /** Additional classes applied to the `<img>` only after it has finished loading. */
  loadedImgClassName?: string;
  loading?: 'eager' | 'lazy';
  /** Render a minimal full-bleed fill skeleton (ideal for small thumbnails). */
  compactSkeleton?: boolean;
}

/**
 * Progressive slide/artifact image with a Mono Editorial loading skeleton.
 * Uses `key={src}` + synchronous `img.complete` check so:
 * - Switching pairs/slides immediately clears stale bitmaps and displays the skeleton.
 * - Already-cached or preloaded images appear on first paint with zero skeleton flash.
 * - Broken URLs settle into a calm monochrome fallback instead of loading indefinitely.
 */
export function SlideImage({
  src,
  alt,
  containerClassName = 'aspect-video w-full',
  imgClassName = 'h-full w-full object-contain',
  loadedImgClassName = '',
  loading,
  compactSkeleton = false,
}: SlideImageProps) {
  const { t } = useI18n();
  const imgRef = useRef<HTMLImageElement>(null);
  const [loadedSrc, setLoadedSrc] = useState<string | null>(null);
  const [errorSrc, setErrorSrc] = useState<string | null>(null);

  useLayoutEffect(() => {
    setErrorSrc(null);
    const img = imgRef.current;
    if (img && img.complete && img.naturalWidth > 0) {
      setLoadedSrc(src);
    }
  }, [src]);

  const isLoaded = loadedSrc === src;
  const isError = errorSrc === src;
  const isLoading = !isLoaded && !isError;

  return (
    <div className={`relative overflow-hidden bg-paper ${containerClassName}`.trim()}>
      {isLoading && (
        <div className="pointer-events-none absolute inset-0 z-10 bg-paper">
          <SlideImageSkeleton
            compact={compactSkeleton}
            label={compactSkeleton ? undefined : t('viewer.loadingImage')}
          />
        </div>
      )}

      {isError ? (
        <div className="flex h-full w-full items-center justify-center px-3 text-center text-[11px] text-muted">
          {compactSkeleton ? '—' : t('viewer.imageLoadFailed')}
        </div>
      ) : (
        <img
          key={src}
          ref={imgRef}
          src={src}
          alt={alt}
          loading={loading}
          onLoad={() => setLoadedSrc(src)}
          onError={() => setErrorSrc(src)}
          className={[
            'block transition-opacity duration-surface',
            isLoaded ? `opacity-100 ${loadedImgClassName}`.trim() : 'opacity-0',
            imgClassName,
          ].join(' ')}
        />
      )}
    </div>
  );
}
