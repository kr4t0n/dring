export interface ProgressSnapshot {
  completed: number;
  total: number;
  uploadedAssets?: number;
  skippedAssets?: number;
  batchesCompleted?: number;
  totalBatches?: number;
  phase?: string;
}

export interface ProgressBarOptions {
  label: string;
  total: number;
  unit?: string;
  stream?: NodeJS.WriteStream;
  barWidth?: number;
  /** Minimum ms between non-TTY log lines (ignored when batch completes or finishes). */
  nonTtyIntervalMs?: number;
}

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '--';
  const rounded = Math.round(seconds);
  const h = Math.floor(rounded / 3600);
  const m = Math.floor((rounded % 3600) / 60);
  const s = rounded % 60;
  if (h > 0) return `${h}h ${String(m).padStart(2, '0')}m`;
  if (m > 0) return `${m}m ${String(s).padStart(2, '0')}s`;
  return `${s}s`;
}

export function renderProgressLine(
  label: string,
  unit: string,
  snap: ProgressSnapshot,
  elapsedMs: number,
  barWidth = 26,
): string {
  const total = Math.max(0, snap.total);
  const completed = Math.min(total > 0 ? total : snap.completed, Math.max(0, snap.completed));
  const ratio = total > 0 ? completed / total : 1;
  const filled = Math.round(ratio * barWidth);
  const bar = `${'█'.repeat(filled)}${'░'.repeat(Math.max(0, barWidth - filled))}`;
  const pct = (ratio * 100).toFixed(1).padStart(5, ' ');
  const elapsedSec = Math.max(elapsedMs / 1000, 0.001);
  const rate = completed / elapsedSec;
  const etaSec = total > completed && rate > 0 ? (total - completed) / rate : 0;

  const parts: string[] = [
    `${label} [${bar}] ${completed.toLocaleString('en-US')}/${total.toLocaleString('en-US')} (${pct}%)`,
    `${rate.toFixed(1)} ${unit}/s`,
  ];

  if (completed < total && rate > 0) {
    parts.push(`ETA ${formatDuration(etaSec)}`);
  } else {
    parts.push(`elapsed ${formatDuration(elapsedSec)}`);
  }

  if (snap.uploadedAssets !== undefined || snap.skippedAssets !== undefined) {
    parts.push(
      `up:${(snap.uploadedAssets ?? 0).toLocaleString('en-US')} skip:${(snap.skippedAssets ?? 0).toLocaleString('en-US')}`,
    );
  }

  if (snap.batchesCompleted !== undefined && snap.totalBatches !== undefined && snap.totalBatches > 0) {
    parts.push(`batch ${snap.batchesCompleted}/${snap.totalBatches}`);
  }

  if (snap.phase) {
    parts.push(snap.phase);
  }

  return parts.join(' | ');
}

export class TerminalProgressBar {
  private readonly label: string;
  private readonly unit: string;
  private readonly stream: NodeJS.WriteStream;
  private readonly isTty: boolean;
  private readonly barWidth: number;
  private readonly nonTtyIntervalMs: number;
  private readonly startedAt = Date.now();
  private total: number;
  private lastRenderAt = 0;
  private lastBatchesLogged = -1;
  private lastLineVisible = false;

  constructor(options: ProgressBarOptions) {
    this.label = options.label;
    this.total = options.total;
    this.unit = options.unit ?? 'rec';
    this.stream = options.stream ?? process.stderr;
    this.isTty = Boolean(this.stream.isTTY);
    this.barWidth = options.barWidth ?? 26;
    this.nonTtyIntervalMs = options.nonTtyIntervalMs ?? 2000;
  }

  setTotal(total: number): void {
    this.total = total;
  }

  update(snapshot: Omit<ProgressSnapshot, 'total'> & { total?: number }, force = false): void {
    const now = Date.now();
    const total = snapshot.total ?? this.total;
    const snap: ProgressSnapshot = { ...snapshot, total };

    if (this.isTty) {
      if (!force && now - this.lastRenderAt < 80 && snap.completed < total) {
        return;
      }
      const line = renderProgressLine(
        this.label,
        this.unit,
        snap,
        now - this.startedAt,
        this.barWidth,
      );
      const cols = this.stream.columns ?? 140;
      const truncated = line.length >= cols ? `${line.slice(0, Math.max(10, cols - 2))}…` : line;
      this.stream.write(`\r\x1b[2K${truncated}`);
      this.lastRenderAt = now;
      this.lastLineVisible = true;
      return;
    }

    const batchChanged =
      snap.batchesCompleted !== undefined && snap.batchesCompleted !== this.lastBatchesLogged;
    if (
      !force &&
      !batchChanged &&
      now - this.lastRenderAt < this.nonTtyIntervalMs &&
      snap.completed < total
    ) {
      return;
    }
    const line = renderProgressLine(
      this.label,
      this.unit,
      snap,
      now - this.startedAt,
      this.barWidth,
    );
    this.stream.write(`${line}\n`);
    this.lastRenderAt = now;
    if (snap.batchesCompleted !== undefined) {
      this.lastBatchesLogged = snap.batchesCompleted;
    }
  }

  log(message: string): void {
    if (this.isTty && this.lastLineVisible) {
      this.stream.write('\r\x1b[2K');
      this.lastLineVisible = false;
    }
    this.stream.write(`${message}\n`);
  }

  finish(snapshot: Omit<ProgressSnapshot, 'total'> & { total?: number }): void {
    this.update(snapshot, true);
    if (this.isTty && this.lastLineVisible) {
      this.stream.write('\n');
      this.lastLineVisible = false;
    }
  }
}
