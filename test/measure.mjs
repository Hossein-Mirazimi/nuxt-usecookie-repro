/*
 * Measures how many times `document.cookie` is read and written during a single
 * page load, by driving headless Chrome over the DevTools protocol.
 *
 * Uses only Node built-ins so the reproduction needs no extra dependencies.
 *
 *   node test/measure.mjs [--url http://localhost:3000/] [--label before-fix]
 */
import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const args = Object.fromEntries(
  process.argv
    .slice(2)
    .map(arg => arg.split('='))
    .map(([key, value]) => [key.replace(/^--/, ''), value ?? true]),
);

const PAGE_URL = args.url ?? 'http://localhost:3000/';
const LABEL = args.label ?? 'run';
const CDP_PORT = Number(args.port ?? 9444);
const PROFILE_DIR = path.join(process.cwd(), '.chrome-measure-profile');

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
].filter(Boolean);

/*
 * 20 names are requested by the app. By default only 17 are seeded, so 3 are
 * absent — an absent cookie is written on every call, and each write
 * invalidates any read cache. Pass --seed-all to seed all 20 and isolate the
 * read behaviour from the write amplification.
 */
const ALL_COOKIE_NAMES = [
  'session', 'device', 'app_version', 'locale', 'currency', 'region', 'theme',
  'consent', 'ab_variant', 'referrer', 'user_id', 'access_token',
  'refresh_token', 'last_search', 'recent_view', 'feature_flags', 'timezone',
  'onboarding_seen', 'banner_dismissed', 'cart_id',
];

const SEEDED_COOKIES = args['seed-all']
  ? ALL_COOKIE_NAMES
  : ALL_COOKIE_NAMES.slice(0, 17);

const EXPECTATIONS = {
  distinctCookieNames: 20,
  componentCount: 10,
};

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function launchChrome() {
  const binary = CHROME_CANDIDATES.find(Boolean);

  if (!binary) {
    throw new Error(
      'No Chrome binary found. Set CHROME_PATH to your Chrome executable.',
    );
  }

  return spawn(
    binary,
    [
      '--headless=new',
      `--remote-debugging-port=${CDP_PORT}`,
      `--user-data-dir=${PROFILE_DIR}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-gpu',
      'about:blank',
    ],
    { stdio: 'ignore', detached: false },
  );
}

async function waitForCdp() {
  for (let attempt = 0; attempt < 60; attempt++) {
    try {
      const response = await fetch(`http://localhost:${CDP_PORT}/json/version`);

      if (response.ok) {
        return (await response.json()).Browser;
      }
    } catch {
      /* not listening yet */
    }

    await sleep(500);
  }

  throw new Error('Chrome did not expose the DevTools protocol in time');
}

function connect(webSocketUrl) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(webSocketUrl);

    socket.onopen = () => resolve(socket);
    socket.onerror = reject;
  });
}

let messageId = 0;

function send(socket, method, params = {}) {
  const id = ++messageId;

  return new Promise((resolve, reject) => {
    const onMessage = event => {
      const data = JSON.parse(event.data);

      if (data.id !== id) {
        return;
      }

      socket.removeEventListener('message', onMessage);

      if (data.error) {
        reject(new Error(JSON.stringify(data.error)));
      } else {
        resolve(data.result);
      }
    };

    socket.addEventListener('message', onMessage);
    socket.send(JSON.stringify({ id, method, params }));
  });
}

async function evaluate(socket, expression) {
  const result = await send(socket, 'Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true,
  });

  return result.result?.value;
}

async function measure() {
  const chrome = launchChrome();
  const browserVersion = await waitForCdp();

  const target = await (
    await fetch(
      `http://localhost:${CDP_PORT}/json/new?${encodeURIComponent(PAGE_URL)}`,
      { method: 'PUT' },
    )
  ).json();

  const socket = await connect(target.webSocketDebuggerUrl);

  await send(socket, 'Page.enable');
  await send(socket, 'Runtime.enable');
  await sleep(2500);

  /* Seed a realistic cookie jar, then reload so counting starts from zero. */
  await evaluate(
    socket,
    `${JSON.stringify(SEEDED_COOKIES)}.forEach((name, index) => {
      document.cookie = name + '=value-' + index + '-' + 'x'.repeat(40) + '; path=/';
    });`,
  );

  await send(socket, 'Page.navigate', { url: PAGE_URL });
  await sleep(5000);

  /*
   * Read the values the page itself captured at `nextTick` after mount, so the
   * measurement is not inflated by this script's own cookie access.
   */
  const measurement = JSON.parse(
    await evaluate(
      socket,
      `JSON.stringify({
        cookieCount: document.cookie ? document.cookie.split(';').length : 0,
        cookieBytes: document.cookie.length,
        reads: Number(document.querySelector('[data-testid="reads"]')?.textContent?.trim()),
        writes: Number(document.querySelector('[data-testid="writes"]')?.textContent?.trim()),
        readMs: document.querySelector('[data-testid="read-ms"]')?.textContent?.trim(),
        nuxtVersion: window.__NUXT__?.config?.public?.nuxtVersion ?? null,
      })`,
    ),
  );

  socket.close();
  chrome.kill('SIGKILL');

  return { ...measurement, browserVersion };
}

function formatReport(measurement) {
  const callCount =
    EXPECTATIONS.distinctCookieNames * EXPECTATIONS.componentCount;

  const readsPerCall = (measurement.reads / callCount).toFixed(2);

  return [
    `# Report: ${LABEL}`,
    '',
    `- Browser: ${measurement.browserVersion}`,
    `- Page: ${PAGE_URL}`,
    '',
    '| Measurement | Value |',
    '| --- | ---: |',
    `| Cookies present | ${measurement.cookieCount} (${measurement.cookieBytes} bytes) |`,
    `| Distinct cookie names requested | ${EXPECTATIONS.distinctCookieNames} |`,
    `| Components calling the composable | ${EXPECTATIONS.componentCount} |`,
    `| \`useCookie()\` calls | ${callCount} |`,
    `| **\`document.cookie\` reads** | **${measurement.reads}** |`,
    `| **\`document.cookie\` writes** | **${measurement.writes}** |`,
    `| Reads per \`useCookie()\` call | ${readsPerCall} |`,
    `| Time inside the native getter | ${measurement.readMs} |`,
    '',
  ].join('\n');
}

function assertExpectations(measurement) {
  const callCount =
    EXPECTATIONS.distinctCookieNames * EXPECTATIONS.componentCount;

  const failures = [];

  if (!Number.isFinite(measurement.reads)) {
    failures.push('the page did not report a read count');
  }

  if (measurement.cookieCount < SEEDED_COOKIES.length) {
    failures.push(
      `expected at least ${SEEDED_COOKIES.length} cookies, saw ${measurement.cookieCount}`,
    );
  }

  /*
   * The assertion the issue is about: reads should scale with the number of
   * distinct cookie names, not with the number of calls.
   */
  const readsAreDeduplicated =
    measurement.reads <= EXPECTATIONS.distinctCookieNames;

  return {
    failures,
    readsAreDeduplicated,
    callCount,
  };
}

const measurement = await measure();
const report = formatReport(measurement);
const { failures, readsAreDeduplicated, callCount } =
  assertExpectations(measurement);

console.log(report);

if (failures.length > 0) {
  console.error('Measurement problems:');
  for (const failure of failures) {
    console.error(`  - ${failure}`);
  }
  process.exit(2);
}

if (readsAreDeduplicated) {
  console.log(
    `PASS: ${measurement.reads} reads for ${callCount} useCookie() calls ` +
      `(<= ${EXPECTATIONS.distinctCookieNames} distinct names).`,
  );
} else {
  console.log(
    `FAIL: ${measurement.reads} reads for ${callCount} useCookie() calls — ` +
      `expected at most ${EXPECTATIONS.distinctCookieNames}, one per distinct cookie name.`,
  );
}

await mkdir('reports', { recursive: true });
await writeFile(
  path.join('reports', `${LABEL}.md`),
  `${report}\n${readsAreDeduplicated ? 'Result: reads are deduplicated.' : 'Result: reads scale with call count, not with distinct cookie names.'}\n`,
);

console.log(`\nWrote reports/${LABEL}.md`);

process.exit(readsAreDeduplicated ? 0 : 1);
