import { test, expect, type Page } from '@playwright/test';

async function jsonLd(page: Page) {
  const blocks = await page.locator('script[type="application/ld+json"]').allTextContents();
  return blocks.flatMap((text) => (JSON.parse(text)['@graph'] ?? []) as Record<string, unknown>[]);
}

const hasType = (node: Record<string, unknown>, type: string) => [node['@type']].flat().includes(type);

test('home renders the hero, install line, and software schema without errors', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('The pi coding agent, ported to Rust.');
  // The drop-in section shows the parity report rows synced from the repo.
  await expect(page.locator('#drop-in .parity dt')).toHaveText(['CLI flags', 'Slash commands', 'Built-in tools', 'Extension API']);
  await expect(page.locator('[data-picker] code').first()).toContainText('pi-rust.com/install');
  const nodes = await jsonLd(page);
  const software = nodes.find((node) => hasType(node, 'SoftwareApplication'));
  expect(software).toMatchObject({ name: 'pi-rust', codeRepository: 'https://github.com/yannelli/pi-rust', programmingLanguage: 'Rust' });
  expect(software?.author).toMatchObject({ '@id': 'https://ryanyannelli.com/#person', name: 'Ryan Yannelli' });
  expect(software?.featureList).toEqual(expect.arrayContaining([expect.stringContaining('Drop-in replacement for pi')]));
  expect(errors).toEqual([]);
});

test('benchmark controls compare the values in the report', async ({ page }) => {
  await page.goto('/benchmarks/');
  const tables = page.locator('.prose table');
  const numbers = page.locator('[data-number]');
  const workload = (name: string) => page.locator('.bench-tabs label').filter({ has: page.locator(`[value="${name}"]`) });
  const row = async (name: string) =>
    (await tables.first().getByRole('row').filter({ hasText: name }).locator('td').allTextContents()).slice(1);
  await workload('sessions').click();
  const totals = await row('Peak memory of all sessions');
  await expect(numbers).toHaveText(totals);
  await page.locator('.bench-metrics label', { hasText: 'First request' }).click();
  await expect(numbers).toHaveText(await row('Time to first request'));
  await page.locator('.bench-metrics label', { hasText: 'CPU time' }).click();
  await expect(numbers).toHaveText(await row('CPU time per session'));

  const selected = page.locator('[data-series="sessions"] input:checked');
  await selected.focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('[data-scenario]')).toHaveText(`${await selected.inputValue()} sessions`);
  await page.keyboard.press('ArrowLeft');
  await expect(numbers).toHaveText(await row('CPU time per session'));
  await page.locator('.bench-metrics label', { hasText: 'Peak memory' }).click();
  await workload('extensions').click();
  const tiers = tables.nth(1).locator('tbody tr');
  const columns = page.locator('[data-series="extensions"] label');
  await expect(columns).toHaveCount(await tiers.count());
  for (let i = 0; i < await tiers.count(); i++) {
    const [label, ...values] = await tiers.nth(i).locator('td').allTextContents();
    await columns.nth(i).click();
    await expect(page.locator('[data-scenario]')).toHaveText(`${label === 'None' ? '0' : label} extensions`);
    await expect(numbers).toHaveText(values);
  }
  await expect(page.getByLabel('Next count')).toBeDisabled();
  await workload('sessions').click();
  await expect(numbers).toHaveText(totals);
  await page.goto('/');
  await expect(page.locator('.chart__value')).toHaveText(totals.map((value) => `${value} MiB`));
  await page.getByRole('link', { name: 'Compare memory and timing' }).click();
  await expect(page).toHaveURL(/\/benchmarks\/$/);
});

test('benchmark table, chart and download use the same workload', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/benchmarks/');
  const chart = page.locator('[data-explorer]');
  await expect(chart).toHaveAttribute('data-ready', '');
  const series = chart.locator('[data-series]:visible');
  const first = await series.locator('input').first().inputValue();
  const workload = await series.getAttribute('data-series');
  const count = await series.locator('input').count();
  await page.getByRole('button', { name: 'Show table' }).click();
  const rows = chart.locator('tbody tr');
  await expect(rows).toHaveCount(count);
  await rows.first().getByRole('button').click();
  await expect(page.getByLabel('Previous count')).toBeDisabled();
  await page.getByRole('button', { name: 'Show chart' }).click();
  await expect(series.locator('input:checked')).toHaveValue(first);
  await page.getByRole('button', { name: 'Next count' }).click();
  await expect(series.locator('input:checked')).not.toHaveValue(first);
  expect(await chart.evaluate((el) => el.getAnimations({ subtree: true }).length)).toBe(0);
  const download = page.waitForEvent('download');
  await chart.getByRole('button', { name: 'Download CSV' }).click();
  const csv = await download;
  expect(csv.suggestedFilename()).toBe(`pi-rust-${workload}.csv`);
  const data = await (await csv.createReadStream()).toArray();
  const records = Buffer.concat(data).toString().trim().split(/\r?\n/).slice(1);
  expect(records.every((r) => r.startsWith(workload + ','))).toBeTruthy();
  expect(records).toHaveLength(await series.locator('.bench-pair i:not([hidden])').count());
  if (workload === 'sync') {
    const results = page.locator('#synchronized-replay ~ * table, #synchronized-replay ~ table').first();
    for (const n of [25, 50, 100, 250]) {
      await series.locator('label').filter({ has: page.locator(`[value="${n}"]`) }).click();
      const matches = results.locator('tbody tr').filter({ has: page.locator('td:first-child', { hasText: new RegExp('^' + n + '$') }) });
      await expect(chart.locator('[data-number]')).toHaveText(await matches.locator('td:nth-child(3)').allTextContents());
    }
    await series.locator('label').last().click();
    await expect(chart.locator('[data-number]').last()).toHaveText('Not tested');
    await expect(chart.locator('[data-unit]').first()).toHaveText('GiB');
    await chart.locator('.bench-tabs label', { has: page.locator('[value="scale"]') }).click();
    await expect(chart.locator('[data-note-text]')).toContainText('Peak overlap');
  }
});

test('workload rows fit a phone without the site scripts', async ({ browser }) => {
  test.skip(test.info().project.name !== 'mobile', 'phone layout only');
  const page = await browser.newPage({ javaScriptEnabled: false, colorScheme: 'dark' });
  try {
    await page.goto('/benchmarks/');
    const table = page.locator('#workload ~ .table').first();
    await expect(table.getByRole('columnheader').first()).toHaveText('Task');
    await expect(table.locator('tbody tr')).toHaveCount(4);
    for (const width of [320, 390, 430]) {
      await page.setViewportSize({ width, height: 850 });
      const layout = await table.evaluate((frame) => {
        const rows = [...frame.querySelectorAll<HTMLTableRowElement>('tbody tr')];
        return {
          overflow: frame.scrollWidth - frame.clientWidth,
          singleLine: rows.every((tr) => tr.querySelector('code')!.getClientRects().length === 1),
          fullPrompt: rows.every((tr) => tr.cells[1].clientWidth > frame.clientWidth * 0.8),
          labels: [...rows[0].cells].slice(2).map((td) => getComputedStyle(td, '::before').content),
          aligned: rows.every((tr) => tr.cells[2].offsetTop === tr.cells[4].offsetTop),
        };
      });
      expect(layout, `viewport: ${width}px`).toEqual({
        overflow: 0, singleLine: true, fullPrompt: true, aligned: true,
        labels: ['"Requests"', '"Tool calls"', '"Time (s)"'],
      });
    }
  } finally {
    await page.close();
  }
});

test('every page credits and links ryanyannelli.com', async ({ page }) => {
  for (const path of ['/', '/docs/cli/', '/install/', '/faq/']) {
    await page.goto(path);
    await expect(page.locator('footer a[href="https://ryanyannelli.com/"]').first()).toBeAttached();
    await expect(page.locator('footer a[href="https://ryanyannelli.com/projects/pi-rust/"]')).toBeAttached();
  }
});

test('every sitemap URL is its own canonical, indexable, and has a social card', async ({ request }) => {
  test.skip(test.info().project.name !== 'desktop', 'once is enough');
  const index = await (await request.get('/sitemap-index.xml')).text();
  const child = index.match(/https:\/\/pi-rust\.com\/(sitemap-\d+\.xml)/)![1];
  const xml = await (await request.get(`/${child}`)).text();
  const locs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  expect(locs.length).toBeGreaterThan(20);
  const failures: string[] = [];
  for (const loc of locs) {
    const html = await (await request.get(new URL(loc).pathname)).text();
    if (html.match(/<link rel="canonical" href="([^"]+)"/)?.[1] !== loc) failures.push(`${loc}: canonical`);
    if (/noindex/.test(html)) failures.push(`${loc}: noindex`);
    const image = html.match(/<meta property="og:image" content="([^"]+)"/)?.[1];
    if (!image || !(await request.get(new URL(image).pathname)).ok()) failures.push(`${loc}: social card ${image}`);
    // Link previews on X, Facebook, LinkedIn, Slack, and Discord read these.
    for (const tag of ['property="og:title"', 'property="og:description"', 'property="og:image:alt"', 'name="twitter:image:alt"', 'name="twitter:site"']) {
      if (!new RegExp(`<meta ${tag} content="[^"]+"`).test(html)) failures.push(`${loc}: missing ${tag}`);
    }
    if (!html.includes('<meta name="twitter:card" content="summary_large_image"')) failures.push(`${loc}: twitter:card`);
    if (html.match(/<meta name="twitter:image" content="([^"]+)"/)?.[1] !== image) failures.push(`${loc}: twitter:image differs from og:image`);
    const description = html.match(/<meta name="description" content="([^"]*)"/)?.[1] ?? '';
    if (description.length < 50 || description.length > 170) failures.push(`${loc}: description length ${description.length}`);
  }
  expect(failures, failures.join('\n')).toEqual([]);
});

test('no word runs into an inline code, link, or bold tag', async ({ request }) => {
  test.skip(test.info().project.name !== 'desktop', 'once is enough');
  // Astro drops the space when a line of text wraps onto an inline element (JSX rules): "asANTHROPIC_API_KEY".
  // A plural on code ("`$ref`s") is written that way on purpose, so a closing tag followed by "s" passes.
  const index = await (await request.get('/sitemap-index.xml')).text();
  const child = index.match(/https:\/\/pi-rust\.com\/(sitemap-\d+\.xml)/)![1];
  const locs = [...(await (await request.get(`/${child}`)).text()).matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  const glued: string[] = [];
  for (const loc of [...locs, 'https://pi-rust.com/no-such-page/']) {
    const html = (await (await request.get(new URL(loc).pathname)).text()).replace(/<(script|style|pre)\b[\s\S]*?<\/\1>/g, '');
    for (const m of html.matchAll(/[A-Za-z,;:)]<(code|a|strong)\b[^>]*>([^<]{0,20})/g)) glued.push(`${loc}: …${m[0]}`);
    for (const m of html.matchAll(/<\/(code|a|strong)>([A-Za-rt-z(][^<]{0,12})/g)) glued.push(`${loc}: ${m[0]}…`);
  }
  expect(glued, glued.join('\n')).toEqual([]);
});

test('the docs page shows the menu, breadcrumb, and source note', async ({ page }) => {
  await page.goto('/docs/rpc/');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('RPC mode');
  await expect(page.getByRole('navigation', { name: 'Breadcrumb' })).toContainText('Editors and tools');
  await expect(page.locator('.docs__source a')).toHaveAttribute('href', /github\.com\/yannelli\/pi-rust\/blob\/(v[\d.]+|main)\/crates\/pi-coding-agent\/docs\/rpc\.md/);
});

test('search finds a flag from the docs', async ({ page }) => {
  await page.goto('/docs/');
  await page.keyboard.press('/');
  const input = page.getByRole('combobox');
  await expect(input).toBeFocused();
  await input.fill('max-cost');
  await expect(page.getByRole('option').first()).toBeVisible();
  await expect(page.getByRole('listbox')).toContainText(/CLI commands and flags/);
  // Rows are styled (the styles reach markup built in the browser) and link to the matching section.
  const options = page.getByRole('option');
  await expect(options.first()).toHaveCSS('text-decoration-line', 'none');
  await expect(options.first()).toHaveAttribute('aria-selected', 'true');
  expect(await options.evaluateAll((links) => links.some((a) => (a as HTMLAnchorElement).hash))).toBe(true);
  await input.press('ArrowDown');
  await expect(options.nth(1)).toHaveAttribute('aria-selected', 'true');
});

test('the install picker switches platform and remembers it', async ({ page }) => {
  await page.goto('/install/');
  // Each tab shows its OS icon and name; the stacked labels for no-JS visitors are hidden.
  await expect(page.getByRole('tab', { name: 'macOS' }).locator('svg')).toBeVisible();
  await expect(page.locator('[data-picker-label]').first()).toBeHidden();
  await page.getByRole('tab', { name: 'Linux' }).click();
  await expect(page.getByRole('tabpanel')).toContainText('brew install yannelli/tap/pi');
  await page.getByRole('tab', { name: 'Windows' }).click();
  await expect(page.getByRole('tabpanel')).toContainText('irm https://pi-rust.com/install.ps1 | iex');
  await page.reload();
  await expect(page.getByRole('tab', { name: 'Windows' })).toHaveAttribute('aria-selected', 'true');
});

test('the FAQ carries FAQPage schema that matches the page', async ({ page }) => {
  await page.goto('/faq/');
  const faq = (await jsonLd(page)).find((node) => hasType(node, 'FAQPage'));
  const questions = (faq?.mainEntity ?? []) as { name: string }[];
  expect(questions.length).toBeGreaterThan(10);
  for (const { name } of questions) await expect(page.getByRole('heading', { name, exact: true })).toBeAttached();
});

test('llms.txt and robots.txt are served for crawlers', async ({ request }) => {
  const llms = await (await request.get('/llms.txt')).text();
  expect(llms).toContain('# pi-rust');
  expect(llms).toContain('https://pi-rust.com/docs/quick-start/');
  const robots = await (await request.get('/robots.txt')).text();
  expect(robots).toContain('Sitemap: https://pi-rust.com/sitemap-index.xml');
});

test('configuration schemas are served at their $id', async ({ request }) => {
  for (const name of ['settings', 'models', 'keybindings', 'theme', 'appearance', 'mcp']) {
    const response = await request.get(`/schemas/${name}.schema.json`);
    expect(response.status(), name).toBe(200);
    expect(response.headers()['content-type']).toContain('json');
    expect(response.headers()['access-control-allow-origin']).toBe('*');
    const schema = await response.json();
    expect(schema.$id).toBe(`https://pi-rust.com/schemas/${name}.schema.json`);
    expect(schema.$schema).toBe('https://json-schema.org/draft/2020-12/schema');
  }
});

test('unknown pages are noindex', async ({ page }) => {
  await page.goto('/no-such-page/');
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex, follow');
});

test('no page scrolls sideways on a phone', async ({ page }) => {
  test.skip(test.info().project.name !== 'mobile', 'phone layout only');
  for (const path of ['/', '/install/', '/docs/providers/', '/benchmarks/', '/changelog/', '/faq/', '/stats/', '/privacy/', '/terms/']) {
    await page.goto(path);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow, path).toBeLessThanOrEqual(0);
  }
});

test('docs show keyboard keys as kbd, and only where they are keys', async ({ page }) => {
  await page.goto('/docs/commands/');
  // "press Ctrl+Enter" becomes one group of two keys.
  const combo = page.locator('.prose .kbd-group', { hasText: 'Ctrl+Enter' }).first();
  await expect(combo.locator('.kbd')).toHaveText(['Ctrl', 'Enter']);
  // The key table's first column is keys; code and headings never are.
  await expect(page.locator('.prose td:first-child .kbd', { hasText: /^Page Down$/ })).toHaveCount(1);
  await expect(page.locator('.prose :is(h2, h3, code, pre) .kbd')).toHaveCount(0);
});
