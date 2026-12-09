# Usage Stats

- [Introduction](#introduction)
- [What Is Counted](#what-is-counted)
- [Privacy Rules](#privacy-rules)
- [API](#api)
  - [Response](#response)
  - [Example](#example)
- [Caching](#caching)
- [Testing](#testing)

## Introduction

`https://pi-rust.com/stats/` shows how many pi-rust clients download the model catalog each day, and which versions and platforms they run. The page is static (`src/pages/stats.astro`); its script (`src/scripts/stats.ts`) reads `GET /api/stats` (`worker/stats.ts`) when it loads. Both are public and show totals only.

`/api/stats` is not part of the admin area: it has no sign-in, and it uses no admin code.

## What Is Counted

The counts are the daily client count of [model catalog](model-catalog.md) requests, which the [admin area](admin.md#users-and-versions) also shows. `catalogUsage` in `worker/catalog-clients.ts` reads them from `catalog_clients` for both. The endpoint reads nothing else: no accounts, shares, bug reports, admin events, install telemetry, or Cloudflare analytics.

| Count | Meaning |
| --- | --- |
| Users of a day | Distinct client hashes that UTC day. A client is one IP address, platform, and architecture that downloaded the catalog with a pi-rust `User-Agent` |
| Users of a version | Distinct clients that ran it that day. A client that updated during the day counts for each version, so the versions can add up to more than the users |
| Users of a platform | Distinct clients with that platform and architecture that day. They add up to the users |

People behind one address on the same platform, such as an office, count once. One person on two networks, or on two kinds of computer, counts twice. A client with `PI_CATALOG_URL` set to another server does not count. Today is left out until it is over.

## Privacy Rules

| Rule | Why |
| --- | --- |
| Only totals leave the Worker: never an IP address, client hash, salt, or `User-Agent` | The endpoint reads three `GROUP BY` counts |
| A day with fewer than 5 users has `users: null` | No single client stands out |
| The split by version and platform covers the last full day only, and is empty when that day has fewer than 5 users | A day's users are distinct clients, so the threshold holds. Hashes change every day, so clients cannot be told apart across days |
| A version or platform with fewer than 5 users that day is added to `other` | No single client stands out |
| A version must be three numbers, such as `0.12.41`, no newer than the latest release in the site's `/version.json`. A platform and architecture must be names that pi-rust sends (`PLATFORMS` and `ARCHES` in `worker/stats.ts`). Anything else is added to `other` | Clients set their own `User-Agent` |
| The page checks the shapes again and writes every value as text, never as HTML | The same |

The threshold is `THRESHOLD` in `worker/stats.ts`. When you change it or the lists, change the page's copy and this page with it.

## API

`GET https://pi-rust.com/api/stats`, or `HEAD`. The query string is ignored.

| Status | When |
| --- | --- |
| `200` | The counts |
| `405 method_not_allowed` | Not a `GET` or `HEAD`. Sent with `Allow: GET, HEAD` |
| `503 stats_unavailable` | D1 failed. Sent with `Retry-After: 300` and `Cache-Control: no-store` |

Errors are `{"ok": false, "error": "<code>", "description": "<text>"}`.

### Response

| Field | Value |
| --- | --- |
| `generatedAt` | When the Worker counted, ISO 8601 |
| `threshold` | `5`, the fewest users a count needs to be shown |
| `days` | `{date, users}` for each of the last 30 full UTC days, oldest first, from the first day with a count. `users` is `null` under the threshold |
| `latest.date` | The last full UTC day |
| `latest.users` | Its users, or `null` under the threshold |
| `latest.versions` | `{version, users}`, most users first, then `{"version": "other", users}` when anything was added to it. Empty when `latest.users` is `null` |
| `latest.platforms` | `{platform, arch, users}`, most users first, then `{"platform": "other", "arch": "other", users}`. Empty when `latest.users` is `null` |

### Example

```json
{
  "generatedAt": "2026-12-09T20:26:58.937Z",
  "threshold": 5,
  "days": [
    { "date": "2026-11-23", "users": 22 },
    { "date": "2026-11-30", "users": null },
    { "date": "2026-12-08", "users": 38 }
  ],
  "latest": {
    "date": "2026-12-08",
    "users": 38,
    "versions": [
      { "version": "0.12.41", "users": 26 },
      { "version": "0.12.40", "users": 9 },
      { "version": "other", "users": 3 }
    ],
    "platforms": [
      { "platform": "darwin", "arch": "arm64", "users": 21 },
      { "platform": "linux", "arch": "x64", "users": 10 },
      { "platform": "other", "arch": "other", "users": 7 }
    ]
  }
}
```

`days` is shortened here; it has every day.

## Caching

The Worker stores each answer in the Workers cache under one key, `/api/stats`, before it sends it, and sends `Cache-Control: public, max-age=3600`. Each Cloudflare location reads D1 at most once an hour for it, whatever the traffic or query string. The answer also has `Access-Control-Allow-Origin: *`, so other sites can read it.

## Testing

`tests/stats.spec.ts` checks the rules with made-up counts, `/api/stats` on seeded rows, and the page with a mocked answer. In `wrangler dev`, `POST /__dev/state` with `{"action": "catalog-clients", "rows": [{day, client, version, platform, arch}]}` adds rows and drops the cached answer.
