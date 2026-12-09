/**
 * The usage stats page: reads /api/stats and draws the daily users, and the last full day's versions and
 * platforms. Every value goes into the page as text, never as HTML, and a value that is not the expected
 * shape is shown as Other, since versions and platforms come from client User-Agents.
 */

interface Stats {
  threshold: number;
  days: { date: string; users: number | null }[];
  latest: {
    date: string;
    users: number | null;
    versions: { version: string; users: number }[];
    platforms: { platform: string; arch: string; users: number }[];
  };
}

interface Row {
  name: string;
  users: number;
  mono?: boolean;
  tag?: string;
}

const OTHER = 'other';
const VERSION = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/;
const NAME = /^[a-z0-9_]{1,16}$/;
const PLATFORMS: Record<string, string> = {
  darwin: 'macOS',
  linux: 'Linux',
  win32: 'Windows',
  freebsd: 'FreeBSD',
  netbsd: 'NetBSD',
  openbsd: 'OpenBSD',
  dragonfly: 'DragonFly BSD',
  illumos: 'illumos',
  solaris: 'Solaris',
  android: 'Android',
  ios: 'iOS',
};

const numberFormat = new Intl.NumberFormat('en-US');
const shortDate = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const longDate = new Intl.DateTimeFormat('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const day = (date: string) => new Date(`${date}T00:00:00Z`);
const formatNumber = (value: number) => numberFormat.format(value);

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', ...children: (Node | string)[]): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  if (className) element.className = className;
  element.append(...children);
  return element;
}

function find(name: string): HTMLElement {
  const element = document.querySelector<HTMLElement>(`[data-stats-${name}]`);
  if (!element) throw new Error(`Missing data-stats-${name}`);
  return element;
}

/** "52%", "4.5%", "<1%". */
function percent(part: number, whole: number): string {
  const value = (part / whole) * 100;
  if (value < 1) return '<1%';
  return `${value < 10 ? value.toFixed(1) : Math.round(value)}%`;
}

function chart(stats: Stats): void {
  const { days, threshold } = stats;
  const bars = find('chart');
  const axis = find('axis');
  const value = find('value');
  const note = find('note');
  if (!days.length) {
    note.textContent = 'No days counted yet.';
    return;
  }
  const max = Math.max(1, ...days.map((entry) => entry.users ?? 0));
  const shown = days.filter((entry) => entry.users !== null);
  bars.setAttribute('role', 'img');
  bars.setAttribute(
    'aria-label',
    shown.length
      ? `Users per day from ${shortDate.format(day(days[0].date))} to ${shortDate.format(day(days[days.length - 1].date))}: highest ${formatNumber(Math.max(...shown.map((entry) => entry.users ?? 0)))}. The numbers are in the table below.`
      : `Every day had fewer than ${threshold} users.`,
  );
  const rows: HTMLTableRowElement[] = [];
  bars.replaceChildren(
    ...days.map((entry) => {
      const bar = el('span', 'stats-chart__bar');
      const label = entry.users === null ? `fewer than ${threshold}` : formatNumber(entry.users);
      bar.dataset.tip = `${shortDate.format(day(entry.date))}: ${label}`;
      if (entry.users === null) bar.dataset.hidden = '';
      else bar.style.setProperty('--h', `${(entry.users / max) * 100}%`);
      rows.unshift(el('tr', '', el('td', '', longDate.format(day(entry.date))), el('td', '', entry.users === null ? `Fewer than ${threshold}` : formatNumber(entry.users))));
      return bar;
    }),
  );
  axis.replaceChildren(el('span', '', shortDate.format(day(days[0].date))), el('span', '', shortDate.format(day(days[days.length - 1].date))));
  find('days').replaceChildren(...rows);
  find('details').hidden = false;

  const latest = stats.latest;
  value.textContent = latest.users === null ? `<${threshold}` : formatNumber(latest.users);
  note.textContent = `users on ${longDate.format(day(latest.date))}`;
}

function meters(list: HTMLElement, rows: Row[], whole: number): void {
  const scale = Math.max(whole, ...rows.map((row) => row.users));
  list.replaceChildren(
    ...rows.map((row) => {
      const fill = el('span', 'stats-meter__fill');
      fill.style.setProperty('--w', `${(row.users / scale) * 100}%`);
      const track = el('span', 'stats-meter__track', fill);
      track.setAttribute('aria-hidden', 'true');
      const name = el('span', `stats-meter__name${row.mono ? ' stats-meter__name--mono' : ''}`, el('span', '', row.name));
      if (row.tag) name.append(el('span', 'stats-meter__tag', row.tag));
      return el('li', 'stats-meter', name, track, el('span', 'stats-meter__count', formatNumber(row.users)), el('span', 'stats-meter__share', percent(row.users, whole)));
    }),
  );
}

/** Rows in the order given, with anything unexpected added to one Other row at the end. */
function withOther<T extends { users: number }>(items: T[], label: (item: T) => Omit<Row, 'users'> | undefined): Row[] {
  const rows: Row[] = [];
  let other = 0;
  for (const item of items) {
    const users = Number.isSafeInteger(item.users) && item.users > 0 ? item.users : 0;
    const row = label(item);
    if (row) rows.push({ ...row, users });
    else other += users;
  }
  return other ? [...rows, { name: 'Other', users: other }] : rows;
}

function split(root: HTMLElement, stats: Stats): void {
  const { latest, threshold } = stats;
  const date = longDate.format(day(latest.date));
  const versionsNote = find('versions-note');
  const platformsNote = find('platforms-note');
  if (latest.users === null) {
    const text = `${date} had fewer than ${threshold} users, so the split is not shown.`;
    versionsNote.textContent = text;
    platformsNote.textContent = text;
    return;
  }
  const release = root.dataset.release;
  versionsNote.textContent = `Users on ${date}, by the pi-rust version they ran.`;
  platformsNote.textContent = `Users on ${date}, by operating system and architecture.`;
  meters(
    find('versions'),
    withOther(latest.versions, ({ version }) => (VERSION.test(version) ? { name: version, mono: true, tag: version === release ? 'Latest' : undefined } : undefined)),
    latest.users,
  );
  meters(
    find('platforms'),
    withOther(latest.platforms, ({ platform, arch }) =>
      platform !== OTHER && NAME.test(platform) && NAME.test(arch) ? { name: `${Object.hasOwn(PLATFORMS, platform) ? PLATFORMS[platform] : platform} ${arch}` } : undefined,
    ),
    latest.users,
  );
}

async function load(root: HTMLElement): Promise<void> {
  const card = find('card');
  try {
    const response = await fetch('/api/stats', { headers: { Accept: 'application/json' } });
    if (!response.ok) throw new Error(`/api/stats answered ${response.status}`);
    const stats = (await response.json()) as Stats;
    chart(stats);
    split(root, stats);
  } catch (error) {
    console.error(error);
    find('note').textContent = 'The counts could not be loaded. Try again later.';
  } finally {
    card.removeAttribute('aria-busy');
  }
}

const root = document.querySelector<HTMLElement>('[data-stats]');
if (root) void load(root);
