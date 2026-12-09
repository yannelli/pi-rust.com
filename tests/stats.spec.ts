// The public usage stats: the counting rules (small and unexpected values go to "other"), /api/stats on
// seeded rows of the daily client count, and the /stats/ page.

import { test, expect, type Page } from '@playwright/test';
import { createHash } from 'node:crypto';
import { devState } from './helpers/accounts';
import type { CatalogUsage } from '../worker/catalog-clients';
import { isRelease, publicStats, THRESHOLD, type PublicStats } from '../worker/stats';

const DAY = 24 * 60 * 60 * 1000;
const dayOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const desktopOnly = (reason = 'API tests need one browser project') => test.skip(test.info().project.name !== 'desktop', reason);

test('only release versions up to the latest release count as versions', () => {
  desktopOnly();
  for (const version of ['0.12.42', '0.12.9', '0.1.0', '0.0.0']) expect(isRelease(version, '0.12.42'), version).toBe(true);
  for (const version of ['0.12.43', '0.13.0', '1.0.0', '0.012.1', '0.12.1-beta.1', '0.12.1+build', 'unknown', '', '<b>1.0.0</b>']) {
    expect(isRelease(version, '0.12.42'), version).toBe(false);
  }
  // Without the latest release, any release version passes, and nothing else.
  expect(isRelease('1.0.0', undefined)).toBe(true);
  expect(isRelease('1.0.0-rc.1', undefined)).toBe(false);
});

test('small days are hidden, and small or unexpected versions and platforms go to other', () => {
  desktopOnly();
  // 2026-12-09, mid-day: the last full day is 2026-12-08, and the 30 days start on 2026-11-09.
  const now = Date.UTC(2026, 11, 9, 15);
  const yesterday = '2026-12-08';
  const usage: CatalogUsage = {
    days: new Map([
      ['2026-11-20', 2],
      ['2026-11-21', 7],
      ['2026-12-07', 4],
      [yesterday, 20],
    ]),
    versions: [
      { day: yesterday, version: '0.12.42', users: 12 },
      { day: yesterday, version: '0.12.41', users: THRESHOLD },
      { day: yesterday, version: '0.12.40', users: THRESHOLD - 1 },
      // Newer than the latest release, a prerelease, an unreadable version, and markup: all "other".
      { day: yesterday, version: '0.13.0', users: 6 },
      { day: yesterday, version: '0.12.42-beta.1', users: 5 },
      { day: yesterday, version: 'unknown', users: 1 },
      { day: yesterday, version: '<img src=x>', users: 9 },
      { day: '2026-12-07', version: '0.12.40', users: 4 },
    ],
    platforms: [
      { day: yesterday, platform: 'darwin', arch: 'arm64', users: 10 },
      { day: yesterday, platform: 'linux', arch: 'x64', users: 6 },
      { day: yesterday, platform: 'win32', arch: 'x64', users: 2 },
      { day: yesterday, platform: 'pwned', arch: 'x64', users: 1 },
      { day: yesterday, platform: 'linux', arch: 'unknown', users: 1 },
      { day: '2026-12-07', platform: 'linux', arch: 'x64', users: 4 },
    ],
  };
  const stats = publicStats(usage, now, '0.12.42');
  expect(stats.threshold).toBe(5);
  expect(stats.generatedAt).toBe('2026-12-09T15:00:00.000Z');
  // From the first day with a count to the last full day; today is never in it.
  expect(stats.days[0]).toEqual({ date: '2026-11-20', users: null });
  expect(stats.days[1]).toEqual({ date: '2026-11-21', users: 7 });
  expect(stats.days).toHaveLength(19);
  expect(stats.days.at(-2)).toEqual({ date: '2026-12-07', users: null });
  expect(stats.days.at(-1)).toEqual({ date: yesterday, users: 20 });
  expect(stats.days.filter((day) => day.users !== null && day.users < THRESHOLD)).toEqual([]);
  expect(stats.latest).toEqual({
    date: yesterday,
    users: 20,
    versions: [
      { version: '0.12.42', users: 12 },
      { version: '0.12.41', users: 5 },
      { version: 'other', users: 4 + 6 + 5 + 1 + 9 },
    ],
    platforms: [
      { platform: 'darwin', arch: 'arm64', users: 10 },
      { platform: 'linux', arch: 'x64', users: 6 },
      { platform: 'other', arch: 'other', users: 4 },
    ],
  });

  // A last full day under the threshold shows no split at all.
  const quiet = publicStats({ ...usage, days: new Map([[yesterday, THRESHOLD - 1]]) }, now, '0.12.42');
  expect(quiet.days).toEqual([{ date: yesterday, users: null }]);
  expect(quiet.latest).toEqual({ date: yesterday, users: null, versions: [], platforms: [] });
  expect(publicStats({ days: new Map(), versions: [], platforms: [] }, now, '0.12.42').days).toEqual([]);
});

/** A fake client hash: 32 hex characters, the same for the same day and name on every run. */
const hash = (day: string, name: string) => createHash('sha256').update(`stats-test ${day} ${name}`).digest('hex').slice(0, 32);

test('/api/stats returns only totals, folds small and unexpected buckets into other, and is cached', async ({ request }) => {
  desktopOnly();
  const yesterday = dayOf(Date.now() - DAY);
  const before = dayOf(Date.now() - 2 * DAY);
  const rows = [
    // Listed: 6 clients on a version and a platform no other test uses.
    ...Array.from({ length: 6 }, (_, n) => ({ day: yesterday, client: hash(yesterday, `listed-${n}`), version: '0.1.0', platform: 'openbsd', arch: 'x64' })),
    // Under the threshold: 2 clients.
    ...Array.from({ length: 2 }, (_, n) => ({ day: yesterday, client: hash(yesterday, `small-${n}`), version: '0.1.1', platform: 'netbsd', arch: 'arm64' })),
    // Over the threshold, but not a version or platform pi-rust sends (a row written before the checks, say).
    ...Array.from({ length: 5 }, (_, n) => ({ day: yesterday, client: hash(yesterday, `odd-${n}`), version: '<img src=x onerror=alert(1)>', platform: '"><svg onload=alert(1)>', arch: 'x64' })),
    // A day before, with 3 clients.
    ...Array.from({ length: 3 }, (_, n) => ({ day: before, client: hash(before, `quiet-${n}`), version: '0.1.0', platform: 'openbsd', arch: 'x64' })),
  ];
  const fetchStats = async () => {
    const response = await request.get('/api/stats');
    expect(response.status()).toBe(200);
    return { response, text: await response.text() };
  };
  // Seeding drops the cached answer. A page test that counted just before can still store its answer
  // after the drop, so seed (the rows are the same each time) until the answer has them.
  let found: { response: Awaited<ReturnType<typeof request.get>>; text: string } | undefined;
  await expect
    .poll(async () => {
      await devState(request, { action: 'catalog-clients', rows });
      found = await fetchStats();
      return (JSON.parse(found.text) as PublicStats).latest.versions.some((row) => row.version === '0.1.0');
    })
    .toBe(true);
  const { response, text } = found!;
  const stats = JSON.parse(text) as PublicStats;

  expect(response.headers()['content-type']).toBe('application/json; charset=utf-8');
  expect(response.headers()['cache-control']).toBe('public, max-age=3600');
  expect(response.headers()['access-control-allow-origin']).toBe('*');

  // Only the documented keys, at every level.
  expect(Object.keys(stats).sort()).toEqual(['days', 'generatedAt', 'latest', 'threshold']);
  expect(Object.keys(stats.latest).sort()).toEqual(['date', 'platforms', 'users', 'versions']);
  for (const day of stats.days) {
    expect(Object.keys(day).sort()).toEqual(['date', 'users']);
    expect(day.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    // Never a count under the threshold.
    if (day.users !== null) expect(day.users).toBeGreaterThanOrEqual(THRESHOLD);
  }
  for (const row of stats.latest.versions) {
    expect(Object.keys(row).sort()).toEqual(['users', 'version']);
    expect(row.version).toMatch(/^(\d+\.\d+\.\d+|other)$/);
  }
  for (const row of stats.latest.platforms) {
    expect(Object.keys(row).sort()).toEqual(['arch', 'platform', 'users']);
    expect(`${row.platform} ${row.arch}`).toMatch(/^([a-z0-9]+ [a-z0-9]+)$/);
  }
  expect(stats.threshold).toBe(THRESHOLD);
  expect(stats.days.at(-1)?.date).toBe(yesterday);
  expect(stats.days.map((day) => day.date)).toContain(before);
  expect(stats.days.map((day) => day.date)).not.toContain(dayOf(Date.now()));
  expect(stats.latest.date).toBe(yesterday);
  expect(stats.latest.users).toBeGreaterThanOrEqual(6 + 2 + 5);

  // The listed version and platform; the small and unexpected ones are only in "other".
  expect(stats.latest.versions).toContainEqual({ version: '0.1.0', users: 6 });
  expect(stats.latest.versions.map((row) => row.version)).not.toContain('0.1.1');
  expect(stats.latest.versions.at(-1)).toEqual({ version: 'other', users: expect.any(Number) });
  expect(stats.latest.versions.at(-1)!.users).toBeGreaterThanOrEqual(2 + 5);
  expect(stats.latest.platforms).toContainEqual({ platform: 'openbsd', arch: 'x64', users: 6 });
  expect(stats.latest.platforms.map((row) => row.platform)).not.toContain('netbsd');
  expect(stats.latest.platforms.at(-1)).toEqual({ platform: 'other', arch: 'other', users: expect.any(Number) });
  expect(stats.latest.platforms.at(-1)!.users).toBeGreaterThanOrEqual(2 + 5);

  // Nothing that looks like an address, a hash, a salt, or a User-Agent, and none of the seeded markup.
  for (const row of rows) expect(text).not.toContain(row.client);
  expect(text).not.toMatch(/\b\d{1,3}(\.\d{1,3}){3}\b/);
  expect(text).not.toMatch(/([0-9a-f]{1,4}:){4,}/i);
  expect(text).not.toMatch(/[0-9a-f]{16,}/i);
  expect(text).not.toMatch(/pi(-rust)?\/|rust;|mozilla|salt|client|email|share/i);
  expect(text).not.toMatch(/[<>]|img|svg|alert/);

  // The Workers cache answers the next requests, whatever the query string.
  const again = JSON.parse((await fetchStats()).text) as PublicStats;
  expect(again.generatedAt).toBe(stats.generatedAt);
  expect(JSON.parse(await (await request.get('/api/stats?nocache=1')).text()).generatedAt).toBe(stats.generatedAt);

  const head = await request.head('/api/stats');
  expect(head.status()).toBe(200);
  expect(await head.text()).toBe('');
  const post = await request.post('/api/stats', { data: {} });
  expect(post.status()).toBe(405);
  expect(post.headers()['allow']).toBe('GET, HEAD');
  expect(await post.json()).toMatchObject({ ok: false, error: 'method_not_allowed' });
});

/** Answers the page's /api/stats request with `stats`. */
async function mockStats(page: Page, stats: Omit<PublicStats, 'generatedAt'>): Promise<void> {
  await page.route('**/api/stats', (route) => route.fulfill({ json: { generatedAt: new Date().toISOString(), ...stats } }));
}

test('the stats page draws the daily users, versions, and platforms as text', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/stats/');
  const release = await page.locator('[data-stats]').getAttribute('data-release');
  await mockStats(page, {
    threshold: 5,
    days: [
      { date: '2026-12-06', users: 41 },
      { date: '2026-12-07', users: null },
      { date: '2026-12-08', users: 1234 },
    ],
    latest: {
      date: '2026-12-08',
      users: 1234,
      versions: [
        { version: release!, users: 1000 },
        { version: '0.12.30', users: 200 },
        // Not a version: the page adds it to Other as text, and runs nothing.
        { version: '<img src=x onerror="window.pwned=1">', users: 9 },
        { version: 'other', users: 25 },
      ],
      platforms: [
        { platform: 'darwin', arch: 'arm64', users: 700 },
        { platform: 'linux', arch: 'x64', users: 500 },
        { platform: 'other', arch: 'other', users: 34 },
      ],
    },
  });
  await page.reload();

  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Usage stats');
  await expect(page.locator('[data-stats-value]')).toHaveText('1,234');
  await expect(page.locator('[data-stats-note]')).toHaveText('users on December 8, 2026');
  const bars = page.locator('.stats-chart__bar');
  await expect(bars).toHaveCount(3);
  await expect(bars.nth(1)).toHaveAttribute('data-hidden', '');
  await expect(bars.nth(1)).toHaveAttribute('data-tip', 'Dec 7: fewer than 5');
  await expect(page.locator('[data-stats-chart]')).toHaveAttribute('role', 'img');
  await page.getByText('Show the numbers').click();
  await expect(page.locator('[data-stats-days] tr')).toHaveText(['December 8, 20261,234', 'December 7, 2026Fewer than 5', 'December 6, 202641']);

  const versions = page.locator('[data-stats-versions] li');
  await expect(versions).toHaveCount(3);
  await expect(versions.nth(0)).toContainText(release!);
  await expect(versions.nth(0).locator('.stats-meter__tag')).toHaveText('Latest');
  await expect(versions.nth(0).locator('.stats-meter__count')).toHaveText('1,000');
  await expect(versions.nth(0).locator('.stats-meter__share')).toHaveText('81%');
  await expect(versions.nth(2)).toContainText('Other');
  await expect(versions.nth(2).locator('.stats-meter__count')).toHaveText('34');
  await expect(page.locator('[data-stats-versions] img')).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as { pwned?: number }).pwned)).toBeUndefined();

  await expect(page.locator('[data-stats-platforms] li .stats-meter__name')).toHaveText(['macOS arm64', 'Linux x64', 'Other']);
  await expect(page.locator('[data-stats-versions-note]')).toHaveText('Users on December 8, 2026, by the pi-rust version they ran.');
  expect(errors).toEqual([]);
});

test('the stats page says when the last full day is under the threshold', async ({ page }) => {
  await mockStats(page, {
    threshold: 5,
    days: [{ date: '2026-12-08', users: null }],
    latest: { date: '2026-12-08', users: null, versions: [], platforms: [] },
  });
  await page.goto('/stats/');
  await expect(page.locator('[data-stats-value]')).toHaveText('<5');
  await expect(page.locator('[data-stats-versions-note]')).toHaveText('December 8, 2026 had fewer than 5 users, so the split is not shown.');
  await expect(page.locator('[data-stats-versions] li')).toHaveCount(0);
});

test('the stats page loads the real counts and is linked from the footer', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  const answer = page.waitForResponse((response) => new URL(response.url()).pathname === '/api/stats');
  await page.locator('footer a[href="/stats/"]').click();
  await expect(page).toHaveURL(/\/stats\/$/);
  // The counts the page received, which another test's seed may change right after.
  const stats = (await (await answer).json()) as PublicStats;
  await expect(page.locator('[data-stats-card]')).not.toHaveAttribute('aria-busy', 'true');
  await expect(page.locator('[data-stats-note]')).not.toHaveText(/could not be loaded/);
  await expect(page.locator('.stats-chart__bar')).toHaveCount(stats.days.length);
  await expect(page.locator('footer a[href="https://ryanyannelli.com/"]').first()).toBeAttached();
  expect(errors).toEqual([]);
});
