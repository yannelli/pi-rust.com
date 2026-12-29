export interface Measurement {
  memory: number;
  first: number;
  cpu: number;
  runs: number;
  overlap?: number;
}

export interface Point {
  sessions: number;
  extensions: number;
  values: (Measurement | null)[];
}

export const metrics = {
  memory: { title: 'Peak memory', unit: 'MiB', detail: 'Peak memory for the whole batch' },
  first: { title: 'First request', unit: 's', detail: 'Time from launch to the first request' },
  cpu: { title: 'CPU time', unit: 's', detail: 'CPU time per session, including tools' },
} as const;
export type Metric = keyof typeof metrics;

export function valueLabel(value: number, metric: Metric, gib = false): string {
  if (gib) return (value / 1024).toFixed(2);
  return value.toLocaleString('en-US', { maximumFractionDigits: metric === 'memory' ? 0 : 3 });
}

export function axis(points: Point[], metric: Metric, gib = false) {
  const divisor = gib ? 1024 : 1;
  const peak = Math.max(...points.flatMap((p) => p.values.map((m) => m?.[metric] ?? 0))) / divisor;
  const magnitude = 10 ** Math.floor(Math.log10(peak / 4));
  const step = gib ? Math.ceil(peak / 4) : Math.ceil(peak / 2 / magnitude) * magnitude / 2;
  return { max: step * 4 * divisor, labels: [4, 3, 2, 1, 0].map((n) => valueLabel(step * n, metric)) };
}

export function scenario(point: Point): string {
  return `${point.sessions.toLocaleString('en-US')} sessions`;
}

export function comparison(point: Point, metric: Metric): string {
  const [rust, node] = point.values;
  if (!rust || !node) {
    const overlap = (rust ?? node)?.overlap ?? point.sessions;
    return `${overlap.toLocaleString('en-US')} sessions overlapped in replay`;
  }
  const difference = (1 - rust[metric] / node[metric]) * 100;
  const percentage = Math.abs(difference).toLocaleString('en-US', { maximumFractionDigits: 1 });
  if (percentage === '0') return 'Within 0.1%';
  const direction = difference > 0 ? 'less' : 'more';
  if (metric === 'first') return `${percentage}% ${direction === 'less' ? 'shorter' : 'longer'} startup for pi-rust`;
  return `${percentage}% ${direction} ${metric === 'cpu' ? 'CPU time' : 'memory'} for pi-rust`;
}
