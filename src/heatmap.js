// heatmap.js
// Takes the submissions and builds our own interactive heatmap DOM element:
// a GitHub-style grid where hovering a day shows the problems solved that day.
// Includes a year selector so you can view any year, like CodeChef's own heatmap.
window.CCHeatmap = window.CCHeatmap || {};

const MONTHS = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];

// Turn a JS Date into our "YYYY-MM-DD" key (using LOCAL date parts).
function dateKey(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0"); // getMonth() is 0-based!
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

// Pick a color "level" 0–4 based on how many submissions happened that day.
function intensityLevel(count) {
  if (count === 0) return 0;
  if (count <= 2) return 1;
  if (count <= 4) return 2;
  if (count <= 6) return 3;
  return 4;
}

// Build the tooltip's inner HTML for a given day's submissions.
function buildTooltipHtml(dateStr, subs) {
  // Group the day's submissions by problem so we don't repeat the same one.
  const byProblem = new Map();
  subs.forEach((s) => {
    if (!byProblem.has(s.problem)) byProblem.set(s.problem, []);
    byProblem.get(s.problem).push(s);
  });

  let rows = "";
  byProblem.forEach((attempts, problem) => {
    const solved = attempts.some((a) => a.verdict === "accepted");
    const icon = solved ? "✅" : "❌";
    const link = attempts[0].link
      ? `https://www.codechef.com${attempts[0].link}`
      : "#";
    rows += `
      <div class="cch-tip-row">
        <span>${icon}</span>
        <a href="${link}" target="_blank" rel="noopener">${problem}</a>
        <span class="cch-tip-meta">${attempts.length}x · ${attempts[0].lang || ""}</span>
      </div>`;
  });

  return `
    <div class="cch-tip-date">${dateStr} — ${subs.length} submission(s)</div>
    ${rows}`;
}

/**
 * Build the grid (+ month labels) for a DATE RANGE (start..end).
 * hooks = { tooltip, cancelHide, scheduleHide } from renderHeatmap.
 */
function buildRangeView(startInput, endInput, grouped, hooks) {
  const { tooltip, cancelHide, scheduleHide } = hooks;

  // CodeChef weeks run Thu -> Wed, so map each date to a row in that order.
  const rowOf = (d) => (d.getDay() + 3) % 7; // Thu=0, Fri=1 ... Wed=6
  const DAY_LABELS = ["Thu", "Fri", "Sat", "Sun", "Mon", "Tue", "Wed"];

  // ---- Outer flex: [day labels] [ months + grid ] ----
  const body = document.createElement("div");
  body.className = "cch-body";

  // Left column: a spacer (to line up under the months row) + day labels.
  const left = document.createElement("div");
  left.className = "cch-left";
  const spacer = document.createElement("div");
  spacer.className = "cch-months-spacer";
  const dayLabels = document.createElement("div");
  dayLabels.className = "cch-daylabels";
  DAY_LABELS.forEach((d, i) => {
    const el = document.createElement("div");
    el.className = "cch-day";
    el.style.gridRow = i + 1;
    if (i % 2 === 0) el.textContent = d; // show every other label: Thu, Sat, Mon, Wed
    dayLabels.appendChild(el);
  });
  left.appendChild(spacer);
  left.appendChild(dayLabels);

  const wrap = document.createElement("div");
  wrap.className = "cch-grid-wrap";
  const months = document.createElement("div");
  months.className = "cch-months";
  const grid = document.createElement("div");
  grid.className = "cch-grid";

  const now = new Date();
  const end = endInput > now ? now : new Date(endInput); // never draw future days

  // Start at the range's first day, then rewind to that week's Thursday.
  const start = new Date(startInput);
  start.setDate(start.getDate() - rowOf(start));

  const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
  let lastMonth = -1;
  const cursor = new Date(start);

  while (cursor <= end) {
    const weekIndex = Math.floor((cursor - start) / WEEK_MS);
    const row = rowOf(cursor);

    // Month label: at the top row (Thursday) of the column where a month starts.
    if (row === 0 && cursor >= startInput) {
      const m = cursor.getMonth();
      if (m !== lastMonth) {
        const label = document.createElement("div");
        label.className = "cch-month";
        label.style.gridColumn = weekIndex + 1;
        label.textContent = MONTHS[m];
        months.appendChild(label);
        lastMonth = m;
      }
    }

    const key = dateKey(cursor);
    const subs = grouped.get(key) || [];
    const level = intensityLevel(subs.length);

    const cell = document.createElement("div");
    cell.className = `cch-cell cch-level-${level}`;
    cell.dataset.date = key;
    cell.style.gridColumn = weekIndex + 1;
    cell.style.gridRow = row + 1;

    if (subs.length > 0) {
      cell.addEventListener("mouseenter", (e) => {
        cancelHide();
        tooltip.innerHTML = buildTooltipHtml(key, subs);
        tooltip.style.display = "block";
        const r = e.target.getBoundingClientRect();
        let left = window.scrollX + r.left;
        left = Math.min(left, window.scrollX + window.innerWidth - tooltip.offsetWidth - 8);
        tooltip.style.left = Math.max(8, left) + "px";
        tooltip.style.top = window.scrollY + r.top - tooltip.offsetHeight - 6 + "px";
      });
      cell.addEventListener("mouseleave", scheduleHide);
    }

    grid.appendChild(cell);
    cursor.setDate(cursor.getDate() + 1);
  }

  wrap.appendChild(months);
  wrap.appendChild(grid);
  body.appendChild(left);
  body.appendChild(wrap);
  return body;
}

/**
 * Main function: build and return the whole heatmap panel element,
 * with a year selector that re-renders the grid on change.
 */
window.CCHeatmap.renderHeatmap = function (submissions, initialIndex) {
  const grouped = window.CCHeatmap.groupByDate(submissions);

  // When re-rendering (e.g. after a background refresh), remove any old tooltip
  // so we don't leave duplicates stuck on <body>.
  document.querySelectorAll(".cch-tooltip").forEach((t) => t.remove());

  // ---- The outer panel ----
  const panel = document.createElement("div");
  panel.className = "cch-panel";

  // ---- Header: title on the left, range dropdown on the right ----
  const header = document.createElement("div");
  header.className = "cch-header";
  header.innerHTML = `<div class="cch-title">🔥 Problems Solved Per Day
    <span class="cch-sub">(added by Solve Tracker)</span></div>`;

  // Build the dropdown options exactly like CodeChef:
  // "Last 6 Months", then "<year> (Jul-Dec)" and "<year> (Jan-Jun)" per year.
  const now = new Date();
  const last6Start = new Date(now);
  last6Start.setMonth(last6Start.getMonth() - 6);

  const options = [{ label: "Last 6 Months", start: last6Start, end: now }];

  const years = [...new Set(submissions.map((s) => Number(s.date.slice(0, 4))))]
    .filter((y) => Number.isFinite(y)) // drop any bad/NaN years
    .sort((a, b) => b - a);            // newest first
  years.forEach((y) => {
    options.push({ label: `${y} (Jul-Dec)`, start: new Date(y, 6, 1), end: new Date(y, 11, 31) });
    options.push({ label: `${y} (Jan-Jun)`, start: new Date(y, 0, 1), end: new Date(y, 5, 30) });
  });

  const select = document.createElement("select");
  select.className = "cch-year-select";
  options.forEach((o, i) => {
    const opt = document.createElement("option");
    opt.value = i; // store the index into `options`
    opt.textContent = o.label;
    select.appendChild(opt);
  });
  header.appendChild(select);
  panel.appendChild(header);

  // ---- The single, reusable tooltip ----
  const tooltip = document.createElement("div");
  tooltip.className = "cch-tooltip";
  tooltip.style.display = "none";
  document.body.appendChild(tooltip);

  // Hide-with-delay so you can move the mouse into the tooltip to click links.
  let hideTimer = null;
  function scheduleHide() {
    hideTimer = setTimeout(() => (tooltip.style.display = "none"), 250);
  }
  function cancelHide() {
    if (hideTimer) clearTimeout(hideTimer);
    hideTimer = null;
  }
  tooltip.addEventListener("mouseenter", cancelHide);
  tooltip.addEventListener("mouseleave", () => (tooltip.style.display = "none"));

  const hooks = { tooltip, cancelHide, scheduleHide };

  // ---- The grid area we swap out whenever the year changes ----
  const viewHost = document.createElement("div");
  panel.appendChild(viewHost);

  function renderRange(i) {
    const o = options[i];
    viewHost.innerHTML = "";
    viewHost.appendChild(buildRangeView(o.start, o.end, grouped, hooks));
  }

  // Start on the requested range (preserved across auto-updates), else default
  // to "Last 6 Months".
  const startIndex =
    Number.isInteger(initialIndex) && initialIndex >= 0 && initialIndex < options.length
      ? initialIndex
      : 0;
  select.value = String(startIndex);
  renderRange(startIndex);
  select.addEventListener("change", () => renderRange(Number(select.value)));

  return panel;
};
