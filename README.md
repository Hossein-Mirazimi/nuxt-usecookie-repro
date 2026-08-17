# `useCookie` parses `document.cookie` once per call, with no deduplication

## Environment

- Nuxt `4.5.2` (also reproduced on `4.4.8`)
- Vue `3.5.41`
- Chrome `151`
- Node 24

## Reproduction

**StackBlitz (no setup):**
<https://stackblitz.com/github/Hossein-Mirazimi/nuxt-usecookie-repro>

The page prints the counters itself, so the bug is visible as soon as it boots —
no cookies need to be set first. With an empty cookie jar it still reports 200
reads for 200 `useCookie()` calls (plus 200 writes, since every absent cookie is
written on each call).

**Locally:**

```bash
npm install
npm run dev
# open http://localhost:3000
```

Setting cookies first makes the cost realistic rather than changing the read
count — in the console, then reload:

```js
['session','device','app_version','locale','currency','region','theme',
 'consent','ab_variant','referrer','user_id','access_token','refresh_token',
 'last_search','recent_view','feature_flags','timezone']
  .forEach((n, i) => { document.cookie = `${n}=value-${i}${'x'.repeat(40)}; path=/`; });
```

The page reports counters collected by a `document.cookie` accessor patch installed
before the app boots (see `nuxt.config.ts`).

## What the reproduction does

- `app/composables/useAppCookies.ts` creates **20** cookie refs — the shape most
  apps end up with for app-wide state (session, locale, currency, consent, …).
- `app/components/ConsumerWidget.vue` calls that composable because it needs
  **one** of those cookies.
- `app/app.vue` renders **10** widgets.

So: 20 distinct cookie names, 200 `useCookie()` calls.

## Expected

At most one `document.cookie` read per distinct cookie name (20), or ideally one
read per tick shared by all of them.

## Actual

Every `useCookie()` call performs a full read and parse of the entire
`document.cookie` string: **200 calls → 200 reads**.

## Measured results

Run against a production build (`nuxt build` + `node .output/server/index.mjs`),
headless Chrome 151, measured by patching the `document.cookie` accessor before
the app boots. Reproduce with:

```bash
npm run build && node .output/server/index.mjs &   # then, in another shell:
node test/measure.mjs --label=before-fix                   # 17 of 20 cookies present
node test/measure.mjs --label=before-fix-all --seed-all    # all 20 present
npm run fix:apply && npm run build                         # apply the proposed fix
node test/measure.mjs --label=after-fix --seed-all
npm run fix:revert
```

Two things to know before running this:

- `test/measure.mjs` drives real headless Chrome over the DevTools protocol, so
  it **cannot run in StackBlitz** — use a local clone for the measurements.
  StackBlitz is only for seeing the counter.
- It expects a server already listening on `:3000`, and does not start one. If
  nothing is listening it fails with an opaque
  `SyntaxError: "undefined" is not valid JSON`. Worse, a server left over from an
  earlier build keeps serving that build, so a rebuild appears to change nothing.
  Kill it between runs — `lsof -nP -iTCP:3000 -sTCP:LISTEN` — and rebuild with
  `rm -rf .output .nuxt` so no stale chunks survive.

Full reports are in [`reports/`](./reports). Summary — 200 `useCookie()` calls in
every cell:

| Nuxt | Cookies present | `document.cookie` reads | writes | Getter time |
| --- | --- | ---: | ---: | ---: |
| 4.5.2 stock | 17 of 20 | **200** | 30 | 10.5 ms |
| 4.5.2 stock | 20 of 20 | **200** | 0 | 9.6 ms |
| 4.5.2 + proposed fix | 17 of 20 | 30 | 30 | 3.4 ms |
| 4.5.2 + proposed fix | 20 of 20 | **1** | 0 | 1.3 ms |

Reading the table:

- **Row 2 isolates the read bug.** Every requested cookie exists, so nothing is
  written, and there are still 200 reads for 200 calls. The amplification is not
  a side effect of writing.
- **Row 1 vs row 2 isolates a second defect.** The 30 writes come from the 3
  names that have no cookie set: an absent cookie hits
  `shouldSetInitialClientCookie` on *every* call, so it is written once per call
  instead of once.
- **Row 4 shows the proposed fix works** — 200 calls collapse to a single read.
- **Row 3 shows the two defects are coupled.** With the read fix applied but
  cookies still absent, the redundant writes invalidate the cache each time, so
  30 reads remain. Fixing the read path alone helps; fixing both gets to 1.

## Cause

`useCookie` reads the raw cookie string unconditionally on every invocation
(`nuxt/dist/app/composables/cookie.js`):

```js
export function useCookie(name, _opts) {
  const opts = { ...CookieDefaults, ..._opts };
  opts.filter ??= (key) => key === name;
  const cookies = readRawCookies(opts) || {};   // ← every call
  ...
}

function readRawCookies(opts = {}) {
  if (import.meta.server) return parse(getRequestHeader(useRequestEvent(), 'cookie') || '', opts);
  else if (import.meta.client) return parse(document.cookie, opts);
}
```

`opts.filter` narrows which entries get *decoded*, but `parse()` still walks the
whole cookie string, so the cost is `O(total cookie bytes)` per call regardless
of how many cookies the caller actually wants.

There is no per-key or per-tick memoization, and `useCookie('x')` called twice
produces two independent refs, each with its own read, its own watcher, and its
own `BroadcastChannel` / `cookieStore` listener.

## Why it matters

`document.cookie` is not a cheap property access — the getter crosses into the
browser's cookie store. The cost scales with (number of cookies) × (number of
calls), and both grow naturally: analytics scripts add cookies, and shared
composables get called from more components as an app grows.

In a production Nuxt app this was the single largest contributor to Total
Blocking Time. One page load, measured on a mid-tier mobile profile (4× CPU
throttling, 17 cookies):

| | Before | After sharing one instance |
| --- | --- | --- |
| `document.cookie` reads | 1157 | 104 |
| reads from `useCookie` | 1083 | 30 |
| `document.cookie` writes | 756 | 40 |
| time inside the native getter | **805 ms** | 43 ms |
| Total Blocking Time | 1456 ms | 704 ms |

The application-side workaround is to build the cookie refs once per request and
share them (cached on the per-request Nuxt app instance, never module scope, so
SSR requests stay isolated). That works, but it requires every app to know that
`useCookie` is expensive, which is not obvious from the API — it reads like a
cheap accessor.

## Suggested fix

Memoize the parsed cookie jar for the current microtask, invalidated whenever a
cookie is written or `cookieStore` reports a change, so that N calls in the same
tick share one parse. `test/toggle-proposed-fix.mjs` implements exactly this
against `node_modules` — it is what row 4 of the table above measures:

```js
let cookieJarCache = null;

function readRawCookies(opts = {}) {
  if (import.meta.server) return parse(getRequestHeader(useRequestEvent(), 'cookie') || '', opts);

  if (import.meta.client) {
    if (!cookieJarCache) {
      // cached undecoded, because opts.decode differs per caller
      cookieJarCache = parse(document.cookie, { decode: value => value });
      queueMicrotask(() => { cookieJarCache = null; });
    }

    const filtered = {};
    for (const key in cookieJarCache) {
      if (opts.filter && !opts.filter(key)) continue;
      filtered[key] = opts.decode ? opts.decode(cookieJarCache[key]) : cookieJarCache[key];
    }
    return filtered;
  }
}
```

`writeClientCookie` drops the cache so a read after a write is never stale.

Two things this does not address, which may deserve their own fix:

1. **An absent cookie is written on every call** (`shouldSetInitialClientCookie`),
   which is what keeps row 3 at 30 reads instead of 1.
2. **Refs are not deduplicated by name** — `useCookie('x')` twice still yields two
   refs, two watchers and two `BroadcastChannel` / `cookieStore` listeners.
