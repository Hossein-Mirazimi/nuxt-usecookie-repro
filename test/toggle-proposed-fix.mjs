/*
 * Applies (or reverts) the fix suggested in the README directly inside
 * node_modules, so the "after" report measures the proposal itself rather than
 * an application-side workaround.
 *
 *   node test/toggle-proposed-fix.mjs apply
 *   node test/toggle-proposed-fix.mjs revert
 */
import { copyFile, readFile, writeFile, access } from 'node:fs/promises';

const TARGET = 'node_modules/nuxt/dist/app/composables/cookie.js';
const BACKUP = `${TARGET}.original`;

const ORIGINAL_READER = `function readRawCookies(opts = {}) {
	if (import.meta.server) return parse(getRequestHeader(useRequestEvent(), "cookie") || "", opts);
	else if (import.meta.client) return parse(document.cookie, opts);
}`;

/*
 * Memoize the parsed jar for the current microtask. Values are cached
 * undecoded, because `opts.decode` differs per caller, and the cache is dropped
 * whenever this module writes a cookie so a read after a write is never stale.
 */
const PATCHED_READER = `let __cookieJarCache = null;
function __invalidateCookieJar() {
	__cookieJarCache = null;
}
function readRawCookies(opts = {}) {
	if (import.meta.server) return parse(getRequestHeader(useRequestEvent(), "cookie") || "", opts);
	else if (import.meta.client) {
		if (!__cookieJarCache) {
			__cookieJarCache = parse(document.cookie, { decode: (value) => value });
			queueMicrotask(__invalidateCookieJar);
		}
		const filtered = {};
		for (const key in __cookieJarCache) {
			if (opts.filter && !opts.filter(key)) continue;
			const raw = __cookieJarCache[key];
			filtered[key] = opts.decode ? opts.decode(raw) : raw;
		}
		return filtered;
	}
}`;

const [command] = process.argv.slice(2);

async function exists(filePath) {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

if (command === 'apply') {
  if (!(await exists(BACKUP))) {
    await copyFile(TARGET, BACKUP);
  }

  const source = await readFile(BACKUP, 'utf8');

  if (!source.includes(ORIGINAL_READER)) {
    console.error(
      'Could not find readRawCookies in its expected form — the Nuxt version ' +
        'probably changed. Patch it by hand and re-run.',
    );
    process.exit(1);
  }

  let patched = source.replace(ORIGINAL_READER, PATCHED_READER);

  /* A write must drop the cache, otherwise a later read returns a stale jar. */
  patched = patched.replace(
    'function writeClientCookie(name, value, opts = {}) {',
    'function writeClientCookie(name, value, opts = {}) {\n\t__invalidateCookieJar();',
  );

  await writeFile(TARGET, patched);
  console.log('Applied the proposed fix to', TARGET);
} else if (command === 'revert') {
  if (!(await exists(BACKUP))) {
    console.error('No backup found; nothing to revert.');
    process.exit(1);
  }

  await copyFile(BACKUP, TARGET);
  console.log('Reverted', TARGET, 'to stock Nuxt');
} else {
  console.error('Usage: node test/toggle-proposed-fix.mjs <apply|revert>');
  process.exit(1);
}
