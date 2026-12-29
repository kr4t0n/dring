'use client';

import { useId, useMemo } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  LabelList,
  Rectangle,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  useXAxisScale,
  useYAxisScale,
  type BarShapeProps,
  type LabelProps,
} from 'recharts';
import { useChartMotion } from "../_shared/use-chart-motion";

export interface DivergingBarDatum {
  segment: string;
  netAccounts: number | null;
  emphasis?: boolean;
}
export interface DivergingBarProps {
  data: readonly DivergingBarDatum[];
  height?: number;
  width?: number;
  animate?: boolean;
  className?: string;
  'aria-label'?: string;
  valueSuffix?: string;
  yAxisWidth?: number;
  formatValue?: (value: number) => string;
  formatAxisTick?: (value: number) => string;
  showAxisTicks?: boolean;
  framed?: boolean;
}
interface SegmentPoint extends DivergingBarDatum {
  index: number;
}

function niceSymmetricBound(maxAbs: number): number {
  if (!Number.isFinite(maxAbs) || maxAbs <= 0) return 10;
  if (maxAbs <= 10) return Math.max(5, Math.ceil(maxAbs / 5) * 5);
  if (maxAbs <= 50) return Math.ceil(maxAbs / 10) * 10;
  if (maxAbs <= 100) return Math.min(100, Math.ceil(maxAbs / 20) * 20);
  const mag = 10 ** Math.floor(Math.log10(maxAbs));
  return Math.ceil(maxAbs / mag) * mag;
}

function SignedBar({ x, y, width, height, payload }: BarShapeProps) {
  const point = payload as SegmentPoint;
  const val = point.netAccounts ?? 0;
  return (
    <g data-nx-observation={point.index}>
      {width !== 0 ? (
        <Rectangle
          data-nx-bar={point.index}
          x={Math.min(x, x + width)}
          y={y}
          width={Math.abs(width)}
          height={height}
          radius={val > 0 ? [0, 4, 4, 0] : [4, 0, 0, 4]}
          fill={val > 0 ? 'var(--nx-ink)' : 'var(--nx-markQuiet)'}
          stroke="none"
        />
      ) : point.netAccounts === 0 ? (
        <Rectangle
          data-nx-bar={point.index}
          x={x - 1}
          y={y + 2}
          width={2}
          height={Math.max(4, height - 4)}
          fill="var(--nx-muted)"
          stroke="none"
        />
      ) : null}
    </g>
  );
}

function NetLabel({
  value,
  observations,
  formatValue,
}: LabelProps & {
  observations: readonly SegmentPoint[];
  formatValue?: (v: number) => string;
}) {
  const xScale = useXAxisScale();
  const yScale = useYAxisScale();
  const point = typeof value === 'number' ? observations[value] : undefined;
  const numericVal = point?.netAccounts ?? 0;
  const x = xScale?.(numericVal);
  const y = yScale?.(value, { position: 'middle' });
  const positive = numericVal >= 0;
  const isZero = point?.netAccounts === 0;
  return point && x !== undefined && y !== undefined ? (
    <text
      data-nx-total={point.index}
      x={x + (positive ? 6 : -6)}
      y={y}
      dominantBaseline="central"
      textAnchor={positive ? 'start' : 'end'}
      fill={isZero ? 'var(--nx-muted)' : 'var(--nx-ink)'}
      fontSize="calc(var(--nx-type-plotValue-size) * 10.5 / 17)"
      fontWeight={point.emphasis ? 700 : 'var(--nx-type-plotValue-weight)'}
      style={{ fontVariantNumeric: 'tabular-nums' }}
    >
      {point.netAccounts === null
        ? '—'
        : formatValue
          ? formatValue(point.netAccounts)
          : `${point.netAccounts > 0 ? '+' : ''}${point.netAccounts}`}
    </text>
  ) : (
    <g />
  );
}

/** Gains and losses extend from the same zero rule, with tone reinforcing sign. */
export function DivergingBar({
  data,
  height,
  width,
  animate = true,
  className = '',
  'aria-label': label = 'Net accounts by segment',
  valueSuffix = ' accounts',
  yAxisWidth = 112,
  formatValue,
  formatAxisTick,
  showAxisTicks = true,
  framed = true,
}: DivergingBarProps) {
  const { ref, ...motion } = useChartMotion(animate);
  const id = useId();
  const points = useMemo(
    () =>
      data.map((point, index): SegmentPoint => ({
        segment: point.segment,
        emphasis: point.emphasis,
        index,
        netAccounts:
          point.netAccounts !== null && Number.isFinite(point.netAccounts)
            ? point.netAccounts
            : null,
      })),
    [data],
  );
  const maxAbs = Math.max(0, ...points.map((point) => Math.abs(point.netAccounts ?? 0)));
  const bound = niceSymmetricBound(maxAbs);
  const halfBound = Math.round((bound / 2) * 10) / 10;
  const xTicks = [-bound, -halfBound, 0, halfBound, bound];
  const axisTickFormatter =
    formatAxisTick ?? ((v: number) => `${v > 0 ? '+' : ''}${v}`);

  return (
    <div
      ref={ref}
      className={`nx-diverging-bar flex min-w-0 flex-col [font-family:var(--nx-font-sans)] text-[var(--nx-ink)] ${
        framed
          ? 'rounded-[var(--nx-radius-card)] bg-[var(--nx-bg)] [padding:var(--nx-space-cardPadding)]'
          : ''
      } ${className}`}
      style={{ width: width ?? '100%', height, boxSizing: 'border-box' }}
      data-nx-chart="diverging-bar"
      data-nx-animated={motion.isAnimationActive}
    >
      {!points.some((point) => point.netAccounts !== null) ? (
        <div
          className="flex min-h-0 flex-1 items-center text-[var(--nx-muted)]"
          role="status"
        >
          No observations available.
        </div>
      ) : (
        <div
          className={
            height === undefined
              ? 'aspect-[580/320] min-h-[256px] w-full'
              : 'min-h-0 flex-1'
          }
        >
          <ResponsiveContainer
            width="100%"
            height="100%"
            initialDimension={{ width: 540, height: 298 }}
          >
            <BarChart
              layout="vertical"
              data={points}
              accessibilityLayer
              title={label}
              desc="Growth extends right of zero; churn extends left. Use ArrowLeft to advance to the next segment and ArrowRight to return."
              className="[&_[tabindex]:focus-visible]:[outline:var(--nx-stroke-mark)_solid_var(--nx-ink)] [&_[tabindex]:focus:not(:focus-visible)]:outline-none"
              margin={{ top: 4, right: 8, bottom: showAxisTicks ? 4 : 4, left: 4 }}
            >
              <CartesianGrid
                horizontal={false}
                stroke="var(--nx-plotGrid)"
                strokeWidth="var(--nx-stroke-hairline)"
              />
              <XAxis
                type="number"
                hide={!showAxisTicks}
                domain={[-bound, bound]}
                ticks={xTicks}
                padding={{ left: 60, right: 60 }}
                axisLine={false}
                tickLine={false}
                tickMargin={6}
                tick={({ x, y, payload }) => {
                  const val = typeof payload.value === 'number' ? payload.value : 0;
                  return (
                    <text
                      x={x}
                      y={Number(y) + 8}
                      textAnchor="middle"
                      fill={val === 0 ? 'var(--nx-ink)' : 'var(--nx-faint)'}
                      fontSize="calc(var(--nx-type-axis-size) * 9 / 8)"
                      fontWeight={val === 0 ? 600 : 'var(--nx-type-axis-weight)'}
                      style={{ fontVariantNumeric: 'tabular-nums' }}
                    >
                      {axisTickFormatter(val)}
                    </text>
                  );
                }}
              />
              <YAxis
                dataKey="index"
                type="category"
                width={yAxisWidth}
                interval={0}
                axisLine={false}
                tickLine={false}
                tickMargin={10}
                tick={({ x, y, payload }) => {
                  const pt =
                    typeof payload.value === 'number' ? points[payload.value] : undefined;
                  return (
                    <text
                      x={x}
                      y={y}
                      textAnchor="end"
                      dominantBaseline="central"
                      fill={pt?.emphasis ? 'var(--nx-ink)' : 'var(--nx-markMuted)'}
                      fontSize="calc(var(--nx-type-axis-size) * 10 / 8)"
                      fontWeight={pt?.emphasis ? 600 : 'var(--nx-type-axis-weight)'}
                    >
                      {pt?.segment ?? ''}
                    </text>
                  );
                }}
              />
              <ReferenceLine
                x={0}
                stroke="var(--nx-muted)"
                strokeWidth="var(--nx-stroke-emphasis)"
                strokeDasharray="3.5 2.5"
              />
              <Tooltip
                filterNull={false}
                cursor={{ fill: 'var(--nx-plotTrack)', fillOpacity: 0.45 }}
                isAnimationActive={false}
                content={({ active, label: index }) => {
                  const point =
                    typeof index === 'number' ? points[index] : undefined;
                  return active && point ? (
                    <div
                      role="status"
                      className="rounded-[var(--nx-radius-tooltip)] bg-[var(--nx-ink)] px-3 py-2 text-[length:calc(var(--nx-type-note-size)*11.5/11)] whitespace-nowrap text-[var(--nx-paper)]"
                    >
                      {point.segment} —{' '}
                      {point.netAccounts === null
                        ? 'Unavailable'
                        : formatValue
                          ? `${formatValue(point.netAccounts)}${valueSuffix}`
                          : `${point.netAccounts > 0 ? '+' : ''}${point.netAccounts}${valueSuffix}`}
                    </div>
                  ) : null;
                }}
              />
              <Bar
                id={`${id}-net`}
                dataKey="netAccounts"
                name="Net accounts"
                barSize={14}
                fill="var(--nx-ink)"
                stroke="none"
                shape={SignedBar}
                activeBar={false}
                {...motion}
              >
                <LabelList
                  dataKey="index"
                  content={<NetLabel observations={points} formatValue={formatValue} />}
                />
              </Bar>
              {points
                .filter((point) => point.netAccounts === null)
                .map((point) => (
                  <NetLabel
                    key={point.index}
                    value={point.index}
                    observations={points}
                    formatValue={formatValue}
                  />
                ))}
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
    </div>
  );
}
