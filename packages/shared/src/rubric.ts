import { z } from 'zod';
import {
  ArtifactCategorySchema,
  type CanonicalOverallChoice,
  type DisplayOrder,
  type RawOverallChoice,
} from './enums.js';

export const RubricScaleTypeSchema = z.enum(['relative_5pt']);
export type RubricScaleType = z.infer<typeof RubricScaleTypeSchema>;

export const RubricDimensionSchema = z.object({
  key: z.string().min(1).max(64).regex(/^[a-z][a-z0-9_]*$/),
  label: z.string().min(1).max(120),
  description: z.string().min(1).max(400),
  scaleType: RubricScaleTypeSchema.default('relative_5pt'),
  required: z.boolean().default(true),
});
export type RubricDimension = z.infer<typeof RubricDimensionSchema>;

export const RubricTemplateConfigSchema = z.object({
  name: z.string().min(1).max(120),
  category: ArtifactCategorySchema,
  version: z.number().int().positive().default(1),
  requireNote: z.boolean().default(false),
  dimensions: z.array(RubricDimensionSchema).min(1),
});
export type RubricTemplateConfig = z.infer<typeof RubricTemplateConfigSchema>;

/**
 * Relative 5-point score on screen:
 * -2 = Left Much Better
 * -1 = Left Better
 *  0 = Tie / Equal
 * +1 = Right Better
 * +2 = Right Much Better
 *
 * Canonical score (A vs B):
 * -2 = A Much Better
 * -1 = A Better
 *  0 = Tie / Equal
 * +1 = B Better
 * +2 = B Much Better
 */
export const RelativeScoreSchema = z.number().int().min(-2).max(2);
export type RelativeScore = z.infer<typeof RelativeScoreSchema>;

export const DimensionScoresSchema = z.record(z.string(), RelativeScoreSchema);
export type DimensionScores = z.infer<typeof DimensionScoresSchema>;

export const RELATIVE_5PT_LABELS: ReadonlyArray<{ value: RelativeScore; short: string; label: string }> = [
  { value: -2, short: 'L++', label: 'Left Much Better' },
  { value: -1, short: 'L+', label: 'Left Better' },
  { value: 0, short: 'Tie', label: 'Equal' },
  { value: 1, short: 'R+', label: 'Right Better' },
  { value: 2, short: 'R++', label: 'Right Much Better' },
];

export const DEFAULT_SLIDES_RUBRIC_DIMENSIONS: RubricDimension[] = [
  {
    key: 'visual_aesthetics',
    label: 'Visual Aesthetics',
    description: 'Color harmony, typography, visual polish, and overall editorial craft.',
    scaleType: 'relative_5pt',
    required: true,
  },
  {
    key: 'layout_hierarchy',
    label: 'Layout & Hierarchy',
    description: 'Slide composition, whitespace balance, alignment, and scannable information hierarchy.',
    scaleType: 'relative_5pt',
    required: true,
  },
  {
    key: 'content_fidelity',
    label: 'Content Fidelity',
    description: 'Adherence to the prompt brief, factual clarity, completeness, and domain appropriateness.',
    scaleType: 'relative_5pt',
    required: true,
  },
  {
    key: 'coherence_flow',
    label: 'Coherence & Flow',
    description: 'Cross-slide visual consistency, pacing, and logical narrative progression.',
    scaleType: 'relative_5pt',
    required: true,
  },
];

export function mapRawToCanonicalChoice(
  rawChoice: RawOverallChoice,
  displayOrder: DisplayOrder,
): CanonicalOverallChoice {
  if (rawChoice === 'tie' || rawChoice === 'both_bad') {
    return rawChoice;
  }
  if (displayOrder === 'AB') {
    return rawChoice === 'left' ? 'A' : 'B';
  }
  return rawChoice === 'left' ? 'B' : 'A';
}

export function mapCanonicalToRawChoice(
  canonicalChoice: CanonicalOverallChoice,
  displayOrder: DisplayOrder,
): RawOverallChoice {
  if (canonicalChoice === 'tie' || canonicalChoice === 'both_bad') {
    return canonicalChoice;
  }
  if (displayOrder === 'AB') {
    return canonicalChoice === 'A' ? 'left' : 'right';
  }
  return canonicalChoice === 'A' ? 'right' : 'left';
}

export function mapRawToCanonicalDimensions(
  rawScores: DimensionScores,
  displayOrder: DisplayOrder,
): DimensionScores {
  if (displayOrder === 'AB') {
    return { ...rawScores };
  }
  const canonical: DimensionScores = {};
  for (const [key, score] of Object.entries(rawScores)) {
    canonical[key] = score === 0 ? 0 : -score;
  }
  return canonical;
}
