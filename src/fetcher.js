// fetcher.js
// Talks to CodeChef's /recent/user endpoint, loops through every page,
// and caches the result so we don't re-download on every visit.
window.CCHeatmap = window.CCHeatmap || {};

// How many pages to fetch at the same time. CodeChef starts returning HTTP 429
// well before a 30-page crawl finishes at 5-wide, so we go narrower and lean on
// retries instead — a slightly slower crawl that actually completes.
// Measured against the live endpoint: 3 parallel workers still get 429'd from
// roughly page 7 onward, and all three then retry in lockstep and fail again.
// CodeChef's limit here is strict enough that parallelism buys nothing — one
// request at a time, spaced out, is both faster overall and far kinder.
const CONCURRENCY = 1;

// Minimum gap between the START of any two requests.
const MIN_GAP_MS = 400;

// Retry budget for rate-limited (429) / server-error pages.
const MAX_RETRIES = 6;
const BASE_BACKOFF_MS = 2000;

// A stable identity for one submission. CodeChef paginates 20 rows per page,
// so while we're fetching, a brand-new submission can shift rows across page
// boundaries and make us see the same row twice (or miss one). We dedupe on
// this key, and we also use it to tell two snapshots apart.
function subKey(s) {
  return `${s.time}|${s.problem}|${s.verdict}|${s.lang}`;
}

function dedupe(subs) {
  const seen = new Set();
  const out = [];
  for (const s of subs) {
    // Only rows carrying an ABSOLUTE timestamp ("08:47 PM 26/08/26") are safe
    // to dedupe: that string is unique per minute. The newest rows show a
    // RELATIVE time ("3 hours ago"), which several genuinely different
    // submissions share — deduping those would silently merge real solves and
    // undercount the day. So we keep every relative-time row as-is.
    if (!/\d{2}\/\d{2}\/\d{2}/.test(s.time || "")) {
      out.push(s);
      continue;
    }
    const k = subKey(s);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(s);
  }
  return out;
}

// Order-independent fingerprint of a submission list.
function signature(subs) {
  return subs.map(subKey).sort().join("\n");
}

/**
 * Fetch ONE page and return { max_page, submissions }.
 * The endpoint you found in DevTools:
 *   https://www.codechef.com/recent/user?page=N&user_handle=HANDLE
 */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// A single global gate: every request waits its turn, so bursts are impossible
// no matter how many callers or retries are in flight.
let nextSlot = 0;
async function throttle() {
  const now = Date.now();
  const at = Math.max(now, nextSlot);
  nextSlot = at + MIN_GAP_MS;
  if (at > now) await sleep(at - now);
}

async function fetchPage(handle, page, attempt = 0) {
  const url = `https://www.codechef.com/recent/user?page=${page}&user_handle=${handle}`;

  // credentials:"include" sends your CodeChef login cookies, so it works like the site.
  // cache:"no-store" bypasses the browser's HTTP cache so we ALWAYS get the very
  // latest data (otherwise a stale cached response hides new submissions).
  await throttle();
  const res = await fetch(url, { credentials: "include", cache: "no-store" });

  // CodeChef rate-limits this endpoint. A burst of parallel requests reliably
  // earns HTTP 429 partway through the crawl. Previously we just dropped those
  // pages on the floor and cached whatever survived — so the history silently
  // truncated. Back off and retry instead.
  if (res.status === 429 || res.status >= 500) {
    if (attempt >= MAX_RETRIES) {
      throw new Error(`Page ${page} failed: HTTP ${res.status} after ${attempt} retries`);
    }
    const retryAfter = Number(res.headers.get("Retry-After"));
    const waitMs =
      Number.isFinite(retryAfter) && retryAfter > 0
        ? retryAfter * 1000
        : BASE_BACKOFF_MS * Math.pow(2, attempt);
    // A 429 is a signal about our whole request rate, not just this page:
    // push the shared gate out so every queued request backs off too.
    nextSlot = Math.max(nextSlot, Date.now() + waitMs);
    await sleep(waitMs + Math.random() * 250);
    return fetchPage(handle, page, attempt + 1);
  }

  if (!res.ok) throw new Error(`Page ${page} failed: HTTP ${res.status}`);

  const json = await res.json();               // { max_page: 28, content: "<table>..." }
  const submissions = window.CCHeatmap.parseContent(json.content);
  return { maxPage: json.max_page, submissions };
}

/**
 * Fetch ALL pages for a user and return the full flat list of submissions.
 * onProgress(done, total) lets the UI show a loading indicator.
 */
window.CCHeatmap.fetchAllSubmissions = async function (handle, onProgress) {
  // 1) Fetch page 0 first — it tells us how many pages exist (max_page).
  const first = await fetchPage(handle, 0);
  const totalPages = first.maxPage;            // e.g. 28
  let all = [...first.submissions];

  // 2) Build a list of the remaining page numbers: [1, 2, ... totalPages]
  const remaining = [];
  for (let p = 1; p <= totalPages; p++) remaining.push(p);

  let done = 1;
  if (onProgress) onProgress(done, totalPages + 1);

  // 3) A simple concurrency pool: run CONCURRENCY workers that each
  //    keep grabbing the next page number until the list is empty.
  const failed = [];

  async function worker() {
    while (remaining.length > 0) {
      const page = remaining.shift();          // take the next page number
      try {
        const { submissions } = await fetchPage(handle, page);
        all = all.concat(submissions);
      } catch (e) {
        console.warn("[CCHeatmap]", e.message);
        failed.push(page);                      // remember it — see fetchAndStore
      }
      done++;
      if (onProgress) onProgress(done, totalPages + 1);
    }
  }

  // Start CONCURRENCY workers and wait for all of them to finish.
  const workers = [];
  for (let i = 0; i < CONCURRENCY; i++) workers.push(worker());
  await Promise.all(workers);

  const result = dedupe(all);
  return { submissions: result, failed };
};

/**
 * The public function content.js will call — "stale-while-revalidate":
 *   1) If we have cached data, return it INSTANTLY (fast first paint), and
 *   2) ALWAYS fetch fresh from CodeChef in the background. When the fresh data
 *      arrives, save it and — if it changed — call onFresh() so the view updates.
 * This mirrors how CodeChef's own heatmap always reflects your latest submission.
 *
 * opts = { onProgress, onFresh }
 */
window.CCHeatmap.getSubmissions = async function (handle, opts = {}) {
  const { onProgress, onFresh } = opts;
  const cacheKey = `cch_${handle}`;

  const cached = await new Promise((resolve) => {
    chrome.storage.local.get([cacheKey], (result) => resolve(result[cacheKey]));
  });

  // Helper: fetch fresh from CodeChef and store it.
  // `known` is whatever we already trust (the cache). If some pages were lost
  // to rate limiting, a partial crawl is NOT the whole truth — overwriting the
  // cache with it would erase real history. So on a partial result we MERGE
  // over what we already had; only a clean crawl is allowed to replace it.
  async function fetchAndStore(progress, known = []) {
    const { submissions, failed } = await window.CCHeatmap.fetchAllSubmissions(
      handle,
      progress
    );

    const complete = failed.length === 0;
    const next = complete ? submissions : dedupe([...submissions, ...known]);

    if (!complete) {
      console.warn(
        `[CCHeatmap] ${failed.length} page(s) lost to rate limiting — merging ` +
          `with the cached history instead of replacing it.`
      );
    }

    chrome.storage.local.set({
      [cacheKey]: { fetchedAt: Date.now(), submissions: next, complete },
    });
    return next;
  }

  if (cached) {
    // Return cache now; revalidate silently in the background.
    (async () => {
      let known = cached.submissions || [];

      // --- Fast path: page 0 ---
      // Page 0 is the 20 most recent submissions — i.e. exactly the solves the
      // cache is missing. Merging just this one page lands a new solve on the
      // grid in ~1 request instead of making the user wait for (or depend on)
      // the full ~30-page crawl below, which may fail or be cut short if they
      // navigate away.
      try {
        const { submissions } = await fetchPage(handle, 0);
        const merged = dedupe([...submissions, ...known]); // page 0 = newest first
        if (signature(merged) !== signature(known)) {
          known = merged;
          chrome.storage.local.set({
            [cacheKey]: { fetchedAt: Date.now(), submissions: merged },
          });
          if (onFresh) onFresh(merged);
        }
      } catch (e) {
        console.warn("[CCHeatmap] Quick refresh failed:", e.message);
      }

      // --- Full path: re-crawl everything, to catch edits/backfills ---
      try {
        const fresh = await fetchAndStore(null, known);
        // Compare CONTENT, not length: CodeChef's /recent/user history is
        // capped, so a new submission pushes the oldest one off the end and
        // the total count stays identical — a length check never fires and
        // the latest solve only appears on the *next* page load.
        if (onFresh && signature(fresh) !== signature(known)) {
          onFresh(fresh);
        }
      } catch (e) {
        console.warn("[CCHeatmap] Background revalidate failed:", e.message);
      }
    })();
    return cached.submissions;
  }

  // No cache: fetch now (with progress) so the user sees the loader.
  return fetchAndStore(onProgress);
};
