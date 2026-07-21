// parser.js
// Turns CodeChef's raw HTML-in-JSON into clean JavaScript objects.
// We attach everything to a shared namespace so the other files can use it.
window.CCHeatmap = window.CCHeatmap || {};

/**
 * Convert CodeChef's time string into a "YYYY-MM-DD" date key.
 * Example input:  "08:47 PM 01/04/26"   (format is: hh:mm AM/PM DD/MM/YY)
 * Example output: "2026-04-01"
 */
// Format a JS Date into our "YYYY-MM-DD" key (local date parts).
function toKey(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

window.CCHeatmap.parseDate = function (timeString) {
  if (!timeString) return null;
  const s = timeString.trim().toLowerCase();

  // --- Relative times CodeChef uses for RECENT submissions ---
  // e.g. "just now", "22 min ago", "3 hours ago", "2 days ago", "yesterday".
  if (s === "just now" || s === "now") return toKey(new Date());
  if (s === "yesterday") {
    const d = new Date();
    d.setDate(d.getDate() - 1);
    return toKey(d);
  }

  // Strict form: "<n> <unit> ago" (n optional, e.g. "an hour ago").
  const rel = s.match(
    /^(?:a|an|(\d+))\s*(sec|second|min|minute|hour|hr|day|week|month|year)s?\s+ago$/
  );
  if (rel) {
    const n = rel[1] ? parseInt(rel[1], 10) : 1;
    const unit = rel[2];
    const d = new Date();
    if (/sec|min|hour|hr/.test(unit)) {
      /* seconds/minutes/hours ago → still today */
    } else if (unit === "day") d.setDate(d.getDate() - n);
    else if (unit === "week") d.setDate(d.getDate() - n * 7);
    else if (unit === "month") d.setMonth(d.getMonth() - n);
    else if (unit === "year") d.setFullYear(d.getFullYear() - n);
    return toKey(d);
  }

  // Looser fallback for phrasings like "a few seconds ago", "about an hour ago".
  if (s.includes("ago")) {
    if (/sec|second|min|minute|hour|hr/.test(s)) return toKey(new Date());
    const dm = s.match(/(\d+)\s*day/);
    if (dm) {
      const d = new Date();
      d.setDate(d.getDate() - parseInt(dm[1], 10));
      return toKey(d);
    }
    return toKey(new Date()); // unknown "…ago" → assume today (it's recent)
  }

  // --- Absolute form: "08:47 PM 01/04/26" (DD/MM/YY) ---
  const parts = s.split(/\s+/);
  const datePart = parts[parts.length - 1]; // last chunk is the date: "01/04/26"
  const seg = datePart.split("/");
  if (seg.length !== 3) return null; // not a date we understand → skip it

  const [dd, mm, yy] = seg;
  if ([dd, mm, yy].some((v) => v === undefined || v === "" || Number.isNaN(Number(v)))) {
    return null;
  }

  const fullYear = yy.length === 2 ? "20" + yy : yy; // "26" -> "2026"
  return `${fullYear}-${mm.padStart(2, "0")}-${dd.padStart(2, "0")}`;
};

/**
 * Parse ONE page of submissions.
 * CodeChef returns: { max_page: 28, content: "<table>...</table>" }
 * We receive the `content` HTML string and pull out each row.
 * Returns an array like:
 *   [{ date, time, problem, link, verdict, lang }]
 */
window.CCHeatmap.parseContent = function (htmlString) {
  // DOMParser turns an HTML *string* into a real, queryable document.
  const doc = new DOMParser().parseFromString(htmlString, "text/html");

  // Every submission is a <tr> inside the table body.
  const rows = doc.querySelectorAll("table.dataTable tbody tr");

  const submissions = [];

  rows.forEach((row) => {
    const cells = row.querySelectorAll("td");
    if (cells.length < 4) return; // skip malformed / empty rows

    // --- Column 0: Time ---  <td title='08:47 PM 01/04/26'>
    const timeString = cells[0].getAttribute("title") || cells[0].innerText;
    const date = window.CCHeatmap.parseDate(timeString);
    if (!date) return; // skip rows without a valid date (headers, empty rows, etc.)

    // --- Column 1: Problem ---  <td title='FOODRES'><a href='/START232C/problems/FOODRES'>
    const problemCell = cells[1];
    const anchor = problemCell.querySelector("a");
    const problem =
      problemCell.getAttribute("title") ||
      (anchor ? anchor.innerText.trim() : "unknown");
    const link = anchor ? anchor.getAttribute("href") : null;

    // --- Column 2: Result/Verdict ---  inner <span title='accepted'>
    const verdictSpan = cells[2].querySelector("span[title]");
    const verdict = verdictSpan
      ? verdictSpan.getAttribute("title").toLowerCase()
      : "unknown";

    // --- Column 3: Language ---
    const lang = cells[3] ? cells[3].innerText.trim() : "";

    submissions.push({
      date,               // "2026-04-01"
      time: timeString,   // "08:47 PM 01/04/26"
      problem,            // "FOODRES"
      link,               // "/START232C/problems/FOODRES"
      verdict,            // "accepted" | "wrong answer" | ...
      lang,               // "C++17"
    });
  });

  return submissions;
};

/**
 * Group a flat list of submissions by their date.
 * Returns a Map: "2026-04-01" -> [submission, submission, ...]
 */
window.CCHeatmap.groupByDate = function (submissions) {
  const map = new Map();
  submissions.forEach((sub) => {
    if (!map.has(sub.date)) map.set(sub.date, []);
    map.get(sub.date).push(sub);
  });
  return map;
};
