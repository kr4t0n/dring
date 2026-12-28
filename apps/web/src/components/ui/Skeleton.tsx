import { Card, CardBody } from '../nodex/card/component';

export function SkeletonBlock({ className = '' }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={`rounded-[6px] bg-plot-track motion-safe:animate-pulse ${className}`.trim()}
    />
  );
}

export interface SlideImageSkeletonProps {
  /** Compact mode renders a clean full-bleed fill for small thumbnails. */
  compact?: boolean;
  className?: string;
  label?: string;
}

/**
 * Monochrome editorial slide wireframe skeleton styled with Mono Editorial tokens.
 * Respects `prefers-reduced-motion` via `motion-safe:animate-pulse`.
 */
export function SlideImageSkeleton({
  compact = false,
  className = '',
  label,
}: SlideImageSkeletonProps) {
  if (compact) {
    return (
      <div
        role={label ? 'status' : undefined}
        aria-label={label}
        aria-hidden={label ? undefined : true}
        className={`h-full w-full bg-plot-track motion-safe:animate-pulse ${className}`.trim()}
      >
        {label && <span className="sr-only">{label}</span>}
      </div>
    );
  }

  return (
    <div
      role={label ? 'status' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className={`flex h-full w-full flex-col justify-between bg-plot-track/55 p-[6%] motion-safe:animate-pulse ${className}`.trim()}
    >
      {label && <span className="sr-only">{label}</span>}

      {/* Editorial slide header placeholder */}
      <div className="space-y-2">
        <div className="h-2 w-1/4 rounded-[4px] bg-grid" />
        <div className="h-3.5 w-3/5 rounded-[4px] bg-plot-floor/85" />
      </div>

      {/* Hairline divider + two-column slide body wireframe */}
      <div className="mt-3 flex flex-1 flex-col border-t border-grid pt-3">
        <div className="grid flex-1 grid-cols-12 gap-3">
          <div className="col-span-5 flex flex-col justify-center space-y-2">
            <div className="h-2.5 w-full rounded-[4px] bg-grid" />
            <div className="h-2.5 w-5/6 rounded-[4px] bg-grid" />
            <div className="h-2.5 w-2/3 rounded-[4px] bg-grid/80" />
          </div>
          <div className="col-span-7 rounded-[8px] border border-grid bg-grid/60" />
        </div>
      </div>
    </div>
  );
}

export function TicketWorkspaceSkeleton({
  label,
  showStats = false,
}: {
  label: string;
  showStats?: boolean;
}) {
  return (
    <div role="status" aria-busy="true" aria-label={label} className="space-y-6">
      <span className="sr-only">{label}</span>

      {/* Header bar */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-2">
          <div className="flex items-center gap-2">
            <SkeletonBlock className="h-6 w-16 rounded-pill" />
            <SkeletonBlock className="h-6 w-20 rounded-pill" />
            <SkeletonBlock className="h-6 w-14 rounded-pill" />
          </div>
          <SkeletonBlock className="h-7 w-72" />
        </div>
        <div className="flex items-center gap-3">
          <SkeletonBlock className="h-8 w-44" />
          <SkeletonBlock className="h-8 w-28 rounded-pill" />
        </div>
      </div>

      {/* Optional reviewer KPI strip */}
      {showStats && (
        <div className="grid grid-cols-2 gap-4 border-y border-grid py-4 sm:grid-cols-4">
          {Array.from({ length: 4 }).map((_, idx) => (
            <div key={idx} className="space-y-2">
              <SkeletonBlock className="h-2.5 w-16" />
              <SkeletonBlock className="h-6 w-20" />
            </div>
          ))}
        </div>
      )}

      {/* Item stepper strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-y border-grid py-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {Array.from({ length: 8 }).map((_, idx) => (
            <SkeletonBlock key={idx} className="h-8 w-9 rounded-pill" />
          ))}
        </div>
        <div className="flex items-center gap-2">
          <SkeletonBlock className="h-8 w-24 rounded-pill" />
          <SkeletonBlock className="h-8 w-24 rounded-pill" />
        </div>
      </div>

      {/* Prompt card */}
      <div className="space-y-2.5 rounded-card border border-grid p-5">
        <SkeletonBlock className="h-3 w-40" />
        <SkeletonBlock className="h-4 w-full" />
        <SkeletonBlock className="h-4 w-4/5" />
      </div>

      {/* Side-by-side slide comparison cards */}
      <div className="grid grid-cols-1 gap-grid-gap lg:grid-cols-2">
        {Array.from({ length: 2 }).map((_, idx) => (
          <div key={idx} className="rounded-card border border-grid p-5">
            <div className="mb-3 flex items-center justify-between gap-2">
              <SkeletonBlock className="h-4 w-28" />
              <SkeletonBlock className="h-6 w-6 rounded-pill" />
            </div>
            <div className="aspect-video w-full overflow-hidden rounded-[12px] border border-grid bg-paper">
              <SlideImageSkeleton />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function GalleryGridSkeleton({
  label,
  count = 6,
}: {
  label: string;
  count?: number;
}) {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label={label}
      className="grid grid-cols-1 gap-x-grid-gap gap-y-7 md:grid-cols-2 xl:grid-cols-3"
    >
      <span className="sr-only">{label}</span>
      {Array.from({ length: count }).map((_, idx) => (
        <div key={idx} className="pb-2.5">
          <Card className="h-full">
            <div className="flex items-center justify-between gap-2">
              <SkeletonBlock className="h-3 w-20" />
              <SkeletonBlock className="h-5 w-24 rounded-pill" />
            </div>

            <div className="mt-2 space-y-2">
              <SkeletonBlock className="h-4 w-5/6" />
              <SkeletonBlock className="h-4 w-3/5" />
            </div>

            <CardBody className="mt-3 flex flex-1 flex-col gap-3">
              <div className="aspect-video w-full overflow-hidden rounded-[10px] border border-grid bg-paper">
                <SlideImageSkeleton />
              </div>

              <div className="space-y-1.5">
                <SkeletonBlock className="h-3 w-full" />
                <SkeletonBlock className="h-3 w-4/5" />
              </div>

              <div className="mt-auto flex items-center justify-between gap-2 border-t border-grid pt-3">
                <SkeletonBlock className="h-3.5 w-32" />
                <SkeletonBlock className="h-3.5 w-20" />
              </div>
            </CardBody>
          </Card>
        </div>
      ))}
    </div>
  );
}

export function GalleryPromptDetailSkeleton({ label }: { label: string }) {
  return (
    <div role="status" aria-busy="true" aria-label={label} className="space-y-8">
      <span className="sr-only">{label}</span>

      {/* Prompt header */}
      <div className="space-y-4 border-b border-grid pb-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 flex-1 space-y-2">
            <SkeletonBlock className="h-3 w-52" />
            <SkeletonBlock className="h-7 w-96 max-w-full" />
          </div>
          <div className="flex items-center gap-2">
            <SkeletonBlock className="h-6 w-20 rounded-pill" />
            <SkeletonBlock className="h-6 w-20 rounded-pill" />
          </div>
        </div>

        <div className="space-y-2.5 rounded-card border border-grid bg-paper px-6 py-4">
          <div className="flex items-center justify-between gap-2">
            <SkeletonBlock className="h-3 w-24" />
            <SkeletonBlock className="h-4 w-36" />
          </div>
          <SkeletonBlock className="h-3.5 w-full" />
          <SkeletonBlock className="h-3.5 w-11/12" />
          <SkeletonBlock className="h-3.5 w-3/4" />
        </div>

        <div className="flex flex-wrap items-center gap-1.5 pt-1">
          {Array.from({ length: 4 }).map((_, idx) => (
            <SkeletonBlock key={idx} className="h-7 w-28 rounded-pill" />
          ))}
        </div>
      </div>

      {/* Model section + trial cards */}
      <div className="space-y-4">
        <div className="flex items-baseline justify-between gap-3">
          <div className="space-y-1.5">
            <SkeletonBlock className="h-5 w-44" />
            <SkeletonBlock className="h-3 w-32" />
          </div>
          <SkeletonBlock className="h-5 w-16 rounded-pill" />
        </div>

        <div className="grid grid-cols-1 gap-grid-gap md:grid-cols-2">
          {Array.from({ length: 4 }).map((_, idx) => (
            <Card key={idx} className="h-full">
              <div className="flex items-center justify-between gap-2">
                <SkeletonBlock className="h-3.5 w-16" />
                <SkeletonBlock className="h-5 w-16 rounded-pill" />
              </div>

              <CardBody className="mt-3 flex flex-1 flex-col gap-3">
                <div className="aspect-video w-full overflow-hidden rounded-[10px] border border-grid bg-paper">
                  <SlideImageSkeleton />
                </div>

                <div className="mt-auto flex items-center justify-between gap-2 border-t border-grid pt-3">
                  <div className="flex items-center gap-1.5">
                    <SkeletonBlock className="h-7 w-20 rounded-pill" />
                    <SkeletonBlock className="h-7 w-24 rounded-pill" />
                  </div>
                  <SkeletonBlock className="h-3.5 w-14" />
                </div>
              </CardBody>
            </Card>
          ))}
        </div>
      </div>
    </div>
  );
}

export function ContestedPairSkeleton({ label }: { label: string }) {
  return (
    <div role="status" aria-busy="true" aria-label={label} className="space-y-5">
      <span className="sr-only">{label}</span>

      <div className="space-y-3 rounded-card border border-grid p-4">
        <SkeletonBlock className="h-3 w-36" />
        <SkeletonBlock className="h-4 w-3/4" />
        <SkeletonBlock className="h-3.5 w-full" />
        <div className="grid grid-cols-2 gap-2 border-t border-grid pt-3 sm:grid-cols-4">
          {Array.from({ length: 4 }).map((_, idx) => (
            <div key={idx} className="space-y-1.5 rounded-[8px] border border-grid px-3 py-2">
              <SkeletonBlock className="h-2.5 w-20" />
              <SkeletonBlock className="h-5 w-12" />
            </div>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-grid-gap lg:grid-cols-2">
        {Array.from({ length: 2 }).map((_, idx) => (
          <div key={idx} className="rounded-card border border-grid p-5">
            <div className="mb-3 flex items-center justify-between gap-2">
              <SkeletonBlock className="h-4 w-32" />
              <SkeletonBlock className="h-6 w-6 rounded-pill" />
            </div>
            <div className="aspect-video w-full overflow-hidden rounded-[12px] border border-grid bg-paper">
              <SlideImageSkeleton />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
