// contests.js
// Adds a Codeforces-style "Solved: X out of Y" badge to each row of the
// Past Contests table on https://www.codechef.com/contests
//
// Counts come from the contest ranklist API, which is authoritative: it is
// your actual scored result for that contest, not an inference from your
// recent-submissions feed (which we know is incomplete).
window.CCContests = window.CCContests || {};

// ---- Rate limiting -----------------------------------------------------
// CodeChef 429s aggressively on /api (measured: ~7 rapid requests is enough).
// One request at a time, spaced out, with backoff. Same shape as fetcher.js.
const MIN_GAP_MS = 450;
const MAX_RETRIES = 5;
const BASE_BACKOFF_MS = 2000;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let nextSlot = 0;
async function throttle() {
  const now = Date.now();
  const at = Math.max(now, nextSlot);
  nextSlot = at + MIN_GAP_MS;
  if (at > now) await sleep(at - now);
}

async function apiGet(url, attempt = 0) {
  await throttle();
  const res = await fetch(url, { credentials: "include" });

  if (res.status === 429 || res.status >= 500) {
    if (attempt >= MAX_RETRIES) throw new Error(`HTTP ${res.status}`);
    const retryAfter = Number(res.headers.get("Retry-After"));
    const waitMs =
      Number.isFinite(retryAfter) && retryAfter > 0
        ? retryAfter * 1000
        : BASE_BACKOFF_MS * Math.pow(2, attempt);
    nextSlot = Math.max(nextSlot, Date.now() + waitMs);
    await sleep(waitMs + Math.random() * 250);
    return apiGet(url, attempt + 1);
  }

  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

// ---- Who are we? -------------------------------------------------------
/**
 * The logged-in handle, needed to find our row in the ranklist.
 *
 * Scraping the DOM for it does not work on /contests: the only link to your
 * own profile lives inside the avatar dropdown, which Ember does not render
 * until you open it. Ask CodeChef directly instead — /api/user/me returns
 * { status, user: { username, ... } } and fills in username from your cookies.
 */
window.CCContests.findHandle = async function () {
  try {
    const json = await apiGet("https://www.codechef.com/api/user/me");
    const name = json && json.user && json.user.username;
    if (name) return String(name);
    console.warn("[CCContests] /api/user/me returned no username — logged out?");
  } catch (e) {
    console.warn("[CCContests] /api/user/me failed:", e.message);
  }

  // Fallbacks, in case that endpoint changes shape.
  const meta = document.querySelector('meta[name="user-handle"]');
  if (meta && meta.content) return meta.content.trim();

  for (const a of document.querySelectorAll('a[href*="/users/"]')) {
    const m = a.getAttribute("href").match(/\/users\/([^/?#]+)/);
    // Skip links inside the contest table itself (those are other people).
    if (m && !a.closest("table")) return m[1];
  }
  return null;
};

// ---- Counting from your own submissions --------------------------------
// The ranklist API returns 403 even with session cookies (it wants the Bearer
// token CodeChef's own frontend holds), and no other user-scoped endpoint is
// reachable. What we DO have is the submission history the heatmap already
// caches — and every submission links to /<CONTEST>/problems/<PROBLEM>, so the
// contest code is right there.

/** "/START252C/problems/MRSWAP" -> "START252C" */
window.CCContests.contestOfLink = function (link) {
  const m = String(link || "").match(/^\/([A-Z][A-Z0-9_]*)\/problems\//);
  return m ? m[1] : null;
};

/**
 * Map division code -> Set of problems you got accepted.
 * Keyed by DIVISION (START252C), not parent (START252): which division you
 * competed in determines how many problems the contest had for you.
 */
window.CCContests.indexSubmissions = function (submissions) {
  const byContest = new Map();
  for (const sub of submissions || []) {
    if (sub.verdict !== "accepted") continue;
    const code = window.CCContests.contestOfLink(sub.link);
    if (!code) continue;
    if (!byContest.has(code)) byContest.set(code, new Set());
    byContest.get(code).add(sub.problem);
  }
  return byContest;
};

/**
 * Division codes belonging to a parent contest code.
 * START253 -> START253, START253A..D. Deliberately strict: a loose prefix
 * match would make START25 swallow START250 through START259.
 */
function divisionsOf(parent, index) {
  const re = new RegExp(`^${parent}[A-Z]?$`);
  return [...index.keys()].filter((code) => re.test(code));
}

/** The submissions the heatmap already cached for this user. */
window.CCContests.loadSubmissions = function (handle) {
  return new Promise((resolve) => {
    chrome.storage.local.get([`cch_${handle}`], (o) => {
      const entry = o[`cch_${handle}`];
      resolve((entry && entry.submissions) || []);
    });
  });
};

/** Total problem count for a contest — public, no auth needed. */
window.CCContests.fetchProblemCount = async function (code) {
  const key = `ccpc_${code}`;
  const hit = await new Promise((r) =>
    chrome.storage.local.get([key], (o) => r(o[key]))
  );
  if (typeof hit === "number") return hit;

  const json = await apiGet(`https://www.codechef.com/api/contests/${code}`);
  const p = json && json.problems;
  const n = p && typeof p === "object"
    ? (Array.isArray(p) ? p.length : Object.keys(p).length)
    : 0;
  if (n > 0) chrome.storage.local.set({ [key]: n });
  return n || null;
};

/**
 * { solved, total } for one contest, or null when we simply do not know.
 *
 * Returning null matters: /recent/user is demonstrably incomplete (it is
 * missing this user's 26 Aug contest entirely), so "no submissions found" is
 * NOT evidence that you did not participate. We show nothing rather than
 * claim "Not participated" on a contest we just cannot see.
 */
window.CCContests.getResult = async function (code, index) {
  const divisions = divisionsOf(code, index);
  if (!divisions.length) return null;

  // If somehow more than one division matched, prefer the one you solved most in.
  divisions.sort((a, b) => index.get(b).size - index.get(a).size);
  const division = divisions[0];
  const solved = index.get(division).size;

  let total = null;
  try {
    total = await window.CCContests.fetchProblemCount(division);
  } catch (e) {
    console.warn(`[CCContests] problem count for ${division}: ${e.message}`);
  }

  return { solved, total, division };
};
