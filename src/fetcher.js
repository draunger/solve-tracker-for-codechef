// fetcher.js
// Talks to CodeChef's /recent/user endpoint, loops through every page,
// and caches the result so we don't re-download on every visit.
window.CCHeatmap = window.CCHeatmap || {};

// How many pages to fetch at the same time (be polite to CodeChef's servers).
const CONCURRENCY = 5;

/**
 * Fetch ONE page and return { max_page, submissions }.
 * The endpoint you found in DevTools:
 *   https://www.codechef.com/recent/user?page=N&user_handle=HANDLE
 */
async function fetchPage(handle, page) {
  const url = `https://www.codechef.com/recent/user?page=${page}&user_handle=${handle}`;

  // credentials:"include" sends your CodeChef login cookies, so it works like the site.
  // cache:"no-store" bypasses the browser's HTTP cache so we ALWAYS get the very
  // latest data (otherwise a stale cached response hides new submissions).
  const res = await fetch(url, { credentials: "include", cache: "no-store" });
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
  async function worker() {
    while (remaining.length > 0) {
      const page = remaining.shift();          // take the next page number
      try {
        const { submissions } = await fetchPage(handle, page);
        all = all.concat(submissions);
      } catch (e) {
        console.warn("[CCHeatmap]", e.message); // skip a failed page, keep going
      }
      done++;
      if (onProgress) onProgress(done, totalPages + 1);
    }
  }

  // Start CONCURRENCY workers and wait for all of them to finish.
  const workers = [];
  for (let i = 0; i < CONCURRENCY; i++) workers.push(worker());
  await Promise.all(workers);

  return all;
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
  async function fetchAndStore(progress) {
    const fresh = await window.CCHeatmap.fetchAllSubmissions(handle, progress);
    chrome.storage.local.set({ [cacheKey]: { fetchedAt: Date.now(), submissions: fresh } });
    return fresh;
  }

  if (cached) {
    // Return cache now; revalidate silently in the background.
    (async () => {
      try {
        const fresh = await fetchAndStore(null);
        // Re-render if something actually changed (e.g. a new submission).
        if (onFresh && fresh.length !== cached.submissions.length) {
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
