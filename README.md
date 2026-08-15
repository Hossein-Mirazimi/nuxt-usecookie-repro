# `useCookie` parses `document.cookie` once per call, with no deduplication

## Environment

- Nuxt `4.5.2` (also reproduced on `4.4.8`)
- Vue `3.5.41`
- Chrome `151`
- Node 24

## Reproduction

```bash
npm install
npm run dev
# open http://localhost:3000
```

Set some cookies first so the effect is visible — in the console, then reload:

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

| Measurement | Value |
| --- | --- |
| Cookies present | 17 (1021 bytes) |
| Distinct cookie names | 20 |
| `useCookie()` calls | 200 |
| **`document.cookie` reads** | **200** |
| **`document.cookie` writes** | **30** |

Every `useCookie()` call performs a full read and parse of the entire
`document.cookie` string.

The 30 writes are a related effect: 3 of the 20 names have no cookie set, and an
absent cookie triggers `shouldSetInitialClientCookie` on **every** call — so an
absent cookie is written once per call rather than once.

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

Memoize the parsed cookie jar per tick (or per Nuxt app instance, invalidated on
write / `cookieStore` change) so that N calls in the same tick share one parse.
Optionally also dedupe refs by cookie name so repeated `useCookie('x')` calls
return the same ref instead of N refs with N watchers.
