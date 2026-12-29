/** Read the published tables and the individual runs at the same revision. */
export async function benchmarkData(benchmarkSource, raw, ref) {
  /** The first table under the `## ` heading that matches `pattern`: the heading's match and the table's rows of cells. */
  function benchmarkTable(pattern) {
    const lines = benchmarkSource.split('\n');
    const start = lines.findIndex((line) => pattern.test(line));
    if (start < 0) throw new Error(`benchmark: no heading matches ${pattern}`);
    const rows = [];
    for (const line of lines.slice(start + 1)) {
      if (line.startsWith('## ')) break;
      if (line.startsWith('| ---')) continue;
      if (line.startsWith('| ')) rows.push(line.split('|').slice(1, -1).map((cell) => cell.trim()));
      else if (rows.length) break;
    }
    return { match: lines[start].match(pattern), rows };
  }
  const number = (cell) => Number(cell.replace(/,/g, ''));
  const headline = benchmarkTable(/^## Peak memory of (\d+) concurrent sessions$/);
  const [columns, ...rows] = headline.rows;
  const measurement = (prefix) => {
    const row = rows.find((cells) => cells[0].startsWith(prefix));
    if (!row) throw new Error(`benchmark: no "${prefix}" row`);
    return row;
  };
  const harnesses = columns.slice(1).map((name, index) => ({
    name,
    peakMiB: number(measurement('Peak memory of all sessions')[index + 1]),
    perSessionMiB: number(measurement('Peak memory per session')[index + 1]),
    firstRequestSeconds: number(measurement('Time to first request')[index + 1]),
  }));
  const tiers = benchmarkTable(/^## Peak memory of (\d+) sessions with extensions$/);
  const extensions = {
    sessions: Number(tiers.match[1]),
    tiers: tiers.rows.slice(1).map(([label, ...values]) => ({ label, peakMiB: values.map(number) })),
  };

  const main = JSON.parse(await raw('docs/benchmarks/data/results.json', ref));
  const scale = benchmarkSource.includes('](data/scale.json)')
    ? JSON.parse(await raw('docs/benchmarks/data/scale.json', ref))
    : {};
  const sessions = Number(headline.match[1]);
  const comparisons = series(main, 'main');
  const larger = series(scale, 'scale');
  const synchronized = series(scale, 'sync');
  const baseline = comparisons.find((p) => !p.extensions && p.sessions === sessions);
  if (!baseline || harnesses.some((h, i) => h.peakMiB !== Math.round(baseline.values[i].memory))) {
    throw new Error('benchmark: session peaks disagree with the report');
  }
  for (const tier of extensions.tiers) {
    const count = tier.label === 'None' ? 0 : Number(tier.label);
    const row = comparisons.find((p) => p.sessions === extensions.sessions && p.extensions === count);
    if (!row || tier.peakMiB.some((value, i) => value !== Math.round(row.values[i].memory))) {
      throw new Error(`benchmark: extension peaks disagree with the report for ${tier.label}`);
    }
  }
  return { sessions, harnesses, extensions, comparisons, larger, synchronized };
}

function series(data, suite) {
  const points = new Map();
  for (const [key, rounds] of Object.entries(data)) {
    const [name, harness, , count] = key.split('/');
    if (name !== suite) continue;
    const index = ['pi-rust', 'node-pi'].indexOf(harness);
    if (index < 0) continue;
    const sessions = Number(count);
    const extensions = rounds[0].extensions;
    const id = `${sessions}/${extensions}`;
    if (!points.has(id)) points.set(id, { sessions, extensions, values: [null, null] });
    const point = points.get(id);
    if (point.values[index] || rounds.some((r) => r.valid !== sessions || r.sessions !== sessions || r.extensions !== extensions)) {
      throw new Error(`benchmark: invalid batches for ${key}`);
    }
    const median = (field) => {
      const sorted = rounds.map((r) => r[field]).sort((a, b) => a - b);
      if (!sorted.every((n) => Number.isFinite(n) && n > 0)) throw new Error(`benchmark: invalid ${field} for ${key}`);
      return (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.floor(sorted.length / 2)]) / 2;
    };
    point.values[index] = {
      memory: median('batch_peak_mib'),
      first: median('first_request_s'),
      cpu: median('cpu_s'),
      runs: rounds.length,
      ...(suite === 'scale' ? { overlap: median('peak_in_replay') } : {}),
    };
  }
  return [...points.values()].sort((a, b) => a.extensions - b.extensions || a.sessions - b.sessions);
}
