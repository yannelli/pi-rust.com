// GET /api/stats: public pi-rust usage counts, for the /stats/ page and anyone else. They come from the
// daily client count of model catalog requests (worker/catalog-clients.ts), the same count the admin
// overview reads, and from nothing else: no account, share, bug report, or admin data, no Cloudflare
// analytics, and never an IP address, client hash, salt, or User-Agent. Only totals leave the Worker, and
// only when they are large enough that no single client stands out:
//
// - `days`: the users of each of the last 30 full UTC days. A day with fewer than THRESHOLD users is null.
// - `latest`: the last full UTC day, split by version and by platform. A version or platform with fewer
//   than THRESHOLD users that day is added to `other`. Versions and platforms come from the client's
//   User-Agent, so only expected values are listed: release versions up to the latest release (the site's
//   /version.json), and the platform and architecture names pi-rust sends. Anything else is added to
//   `other` too.
//
// Today is left out until it is over. The answer is kept for an hour in the Workers cache, under one key
// whatever the query string, so public traffic does not reach D1. See docs/stats.md.

import type { D1Database } from './accounts/env';
import { catalogUsage, dayOf, type CatalogUsage } from './catalog-clients';

export interface StatsEnv {
  DB: D1Database;
  /** The built site, whose /version.json is the latest pi-rust release. */
  ASSETS: { fetch(request: Request): Promise<Response> };
}

/** The fewest users a day, version, or platform needs before its count is shown. */
export const THRESHOLD = 5;
/** The days of the daily count: the full UTC days before today. */
export const STATS_DAYS = 30;
/** The name that collects small and unexpected versions and platforms. */
export const OTHER = 'other';
/** Seconds the answer is kept, in the Workers cache and by browsers. */
const MAX_AGE = 3600;
const DAY = 24 * 60 * 60 * 1000;

/**
 * The platforms and architectures pi-rust sends: Rust's names, with macOS, Windows, x86_64, aarch64, and x86
 * spelled as Node.js does (`darwin`, `win32`, `x64`, `arm64`, `ia32`; crates/pi-ai/src/identity.rs in pi-rust).
 */
const PLATFORMS = new Set(['darwin', 'linux', 'win32', 'freebsd', 'netbsd', 'openbsd', 'dragonfly', 'illumos', 'solaris', 'android', 'ios']);
const ARCHES = new Set(['x64', 'arm64', 'arm', 'ia32', 'riscv64', 'loongarch64', 'powerpc64', 's390x']);
/** A release version: three numbers without leading zeros. */
const RELEASE = /^(0|[1-9]\d{0,3})\.(0|[1-9]\d{0,3})\.(0|[1-9]\d{0,3})$/;

export interface PublicStats {
  /** When the Worker counted, ISO 8601. The same answer is served for up to an hour after. */
  generatedAt: string;
  threshold: number;
  /** Oldest first, from the first day with a count. */
  days: { date: string; users: number | null }[];
  latest: {
    date: string;
    users: number | null;
    versions: { version: string; users: number }[];
    platforms: { platform: string; arch: string; users: number }[];
  };
}

/** True for a release version at or below `latest`, or for any release version when `latest` is unknown. */
export function isRelease(version: string, latest: string | undefined): boolean {
  const parts = RELEASE.exec(version);
  if (!parts) return false;
  const top = RELEASE.exec(latest ?? '');
  if (!top) return latest === undefined;
  for (let index = 1; index <= 3; index++) {
    if (parts[index] !== top[index]) return Number(parts[index]) < Number(top[index]);
  }
  return true;
}

/** `darwin arm64`, or undefined for a platform or architecture pi-rust does not send. */
const platformKey = (platform: string, arch: string) => (PLATFORMS.has(platform) && ARCHES.has(arch) ? `${platform} ${arch}` : undefined);

/**
 * Adds up `rows` by key, most users first. A key with fewer than THRESHOLD users, and a row without a key,
 * goes to OTHER, which comes last.
 */
function fold<T extends { users: number }>(rows: T[], key: (row: T) => string | undefined, tie: (a: string, b: string) => number): [string, number][] {
  const sums = new Map<string, number>();
  let other = 0;
  for (const row of rows) {
    const name = key(row);
    if (name === undefined) other += row.users;
    else sums.set(name, (sums.get(name) ?? 0) + row.users);
  }
  const listed: [string, number][] = [];
  for (const [name, users] of sums) {
    if (users >= THRESHOLD) listed.push([name, users]);
    else other += users;
  }
  listed.sort(([a, left], [b, right]) => right - left || tie(a, b));
  return other ? [...listed, [OTHER, other]] : listed;
}

const byNumber = (a: string, b: string) => a.localeCompare(b, 'en', { numeric: true });

/** The public answer for `usage`, the counts of the STATS_DAYS full days before `now`, with `latest` the latest release. */
export function publicStats(usage: CatalogUsage, now: number, latest: string | undefined): PublicStats {
  const today = Math.floor(now / DAY) * DAY;
  const dates = Array.from({ length: STATS_DAYS }, (_, index) => dayOf(today - (STATS_DAYS - index) * DAY));
  const shown = (users: number | undefined) => (users !== undefined && users >= THRESHOLD ? users : null);
  // Days before counting began are left out, rather than shown as small.
  const first = dates.findIndex((date) => usage.days.has(date));
  const days = first < 0 ? [] : dates.slice(first).map((date) => ({ date, users: shown(usage.days.get(date)) }));

  const date = dates[dates.length - 1];
  const users = shown(usage.days.get(date));
  const versions =
    users === null
      ? []
      : fold(
          usage.versions.filter((row) => row.day === date),
          (row) => (isRelease(row.version, latest) ? row.version : undefined),
          (a, b) => byNumber(b, a),
        ).map(([version, count]) => ({ version, users: count }));
  const platforms =
    users === null
      ? []
      : fold(
          usage.platforms.filter((row) => row.day === date),
          (row) => platformKey(row.platform, row.arch),
          byNumber,
        ).map(([key, count]) => {
          const [platform, arch] = key === OTHER ? [OTHER, OTHER] : key.split(' ');
          return { platform, arch, users: count };
        });

  return { generatedAt: new Date(now).toISOString(), threshold: THRESHOLD, days, latest: { date, users, versions, platforms } };
}

const HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': `public, max-age=${MAX_AGE}`,
  'Access-Control-Allow-Origin': '*',
  'X-Content-Type-Options': 'nosniff',
};

function fail(status: number, error: string, description: string, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify({ ok: false, error, description }), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers },
  });
}

/** The Workers cache. Undefined outside a Worker. */
const workersCache = () => (globalThis as unknown as { caches?: { default?: Cache } }).caches?.default;

/** One cache key for every request, so a query string cannot skip the cache. */
const cacheKey = (url: string) => new Request(new URL('/api/stats', url).toString());

/** The latest pi-rust release, from the site's /version.json. Undefined when it cannot be read. */
async function latestRelease(env: StatsEnv, url: string): Promise<string | undefined> {
  try {
    const response = await env.ASSETS.fetch(new Request(new URL('/version.json', url).toString()));
    const { version } = (await response.json()) as { version?: unknown };
    if (typeof version === 'string' && RELEASE.test(version)) return version;
  } catch (error) {
    console.error('public stats: no /version.json', (error as Error)?.message ?? error);
  }
  return undefined;
}

/** Drops the cached answer, so the next request counts again. Only the local tests' seed calls it. */
export async function purgeStats(url: string): Promise<void> {
  await workersCache()?.delete(cacheKey(url));
}

export async function handleStats(request: Request, env: StatsEnv): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD') return fail(405, 'method_not_allowed', 'Use GET.', { Allow: 'GET, HEAD' });
  const cache = workersCache();
  const key = cacheKey(request.url);
  let response = await cache?.match(key);
  if (!response) {
    const now = Date.now();
    const today = Math.floor(now / DAY) * DAY;
    let body: PublicStats;
    try {
      const [usage, latest] = await Promise.all([catalogUsage(env.DB, dayOf(today - STATS_DAYS * DAY), dayOf(today)), latestRelease(env, request.url)]);
      body = publicStats(usage, now, latest);
    } catch (error) {
      console.error('public stats failed', (error as Error)?.message ?? error);
      return fail(503, 'stats_unavailable', 'The stats are not available right now. Try again later.', { 'Retry-After': '300' });
    }
    response = new Response(JSON.stringify(body), { headers: HEADERS });
    // Stored before the answer goes out, so the next request is a hit. A failed store still answers.
    await cache?.put(key, response.clone()).catch((error: unknown) => console.error('public stats: cache put failed', (error as Error)?.message ?? error));
  }
  return request.method === 'HEAD' ? new Response(null, { status: response.status, headers: response.headers }) : response;
}
