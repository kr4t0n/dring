/**
 * Computes a shared [min, max] percentage domain (0–100) for the parallel
 * coordinates profile chart so every dimension axis shares the same scale,
 * preserves truthful slopes across dimensions, and always contains all values.
 */
export function computeParallelDomain(
  values: readonly (number | null | undefined)[],
): readonly [number, number] {
  const finite = values.filter(
    (v): v is number => typeof v === 'number' && Number.isFinite(v),
  );
  if (finite.length === 0) return [0, 100];

  const minVal = Math.min(...finite);
  const maxVal = Math.max(...finite);
  let floor = Math.max(0, Math.floor((minVal - 5) / 10) * 10);
  let ceil = Math.min(100, Math.ceil((maxVal + 5) / 10) * 10);

  if (ceil - floor < 20) {
    const mid = Math.round((minVal + maxVal) / 20) * 10;
    floor = Math.max(0, Math.min(80, mid - 10));
    ceil = Math.min(100, floor + 20);
  }

  return [floor, ceil];
}
