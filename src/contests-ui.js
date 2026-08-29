// contests-ui.js
// Finds the Past Contests table and hangs a "Solved: X out of Y" badge off
// each row. Rows are resolved lazily as they scroll into view — the table can
// run to hundreds of contests, and one API call per row up front is exactly
// the pattern that gets us rate limited.

(function () {
  const BADGE_CLASS = "ccst-badge";

  /**
   * Pull the contest code out of a row, e.g. "START253".
   *
   * The contest name links straight to /START253, which is a much steadier
   * anchor than cell position: this is a MUI DataTable in responsiveStacked
   * mode, where each cell nests a HIDDEN label div alongside the value, so the
   * Code cell's textContent reads "CodeSTART253" rather than "START253".
   */
  function codeOf(row) {
    for (const a of row.querySelectorAll("a[href]")) {
      const href = a.getAttribute("href") || "";
      const m = href.match(/^(?:https?:\/\/www\.codechef\.com)?\/([A-Z][A-Z0-9_]{2,})\/?$/);
      if (m) return m[1];
    }

    // Fallback: the Code column, stripping the hidden "Code" label.
    const cell = row.querySelector('td[data-colindex="0"]') || row.querySelector("td");
    if (!cell) return null;
    const m = (cell.textContent || "").match(/([A-Z][A-Z0-9_]{2,})\s*$/);
    return m ? m[1] : null;
  }

  /**
   * The table belonging to the "Past Contests" heading.
   * Pick the first table that FOLLOWS the heading in document order — an
   * ancestor can hold several tables (upcoming contests, skill tests), and
   * querySelector on it returns whichever comes first, not the one we want.
   */
  function findPastTable() {
    const heading = [...document.querySelectorAll("h1,h2,h3,h4,h5,h6,div,span,p")].find(
      (el) => (el.textContent || "").trim() === "Past Contests" && el.children.length === 0
    );
    if (!heading) return null;

    for (const table of document.querySelectorAll("table")) {
      const pos = heading.compareDocumentPosition(table);
      // DOCUMENT_POSITION_FOLLOWING === 4
      if (pos & Node.DOCUMENT_POSITION_FOLLOWING) {
        if (table.querySelectorAll("tbody tr").length > 1) return table;
      }
    }
    return null;
  }

  /** Where to hang the badge: the cell holding the contest-name link. */
  function nameCellOf(row) {
    const link = row.querySelector('a[href]');
    const cell = link && link.closest("td");
    return (
      cell ||
      row.querySelector('td[data-colindex="1"]') ||
      row.querySelectorAll("td")[1] ||
      row.querySelector("td")
    );
  }

  function renderBadge(row, result) {
    if (row.querySelector("." + BADGE_CLASS)) return;

    // No data is not the same as no participation — /recent/user has known
    // gaps, so we stay silent rather than assert something we cannot support.
    if (!result) return;

    const badge = document.createElement("div");
    badge.className = BADGE_CLASS;

    if (result.total == null) {
      badge.textContent = `Solved: ${result.solved}`;
    } else {
      badge.textContent = `Solved: ${result.solved} out of ${result.total}`;
      if (result.solved === result.total) badge.classList.add("ccst-badge-full");
      else if (result.solved > 0) badge.classList.add("ccst-badge-some");
    }

    // Sit under the contest name so the table's own columns stay untouched.
    const nameCell = nameCellOf(row);
    if (nameCell) nameCell.appendChild(badge);
  }

  function attach(table, index) {
    const pending = new WeakSet();

    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const row = entry.target;
          io.unobserve(row);
          if (pending.has(row)) continue;
          pending.add(row);

          const code = codeOf(row);
          if (!code) continue;

          const placeholder = document.createElement("div");
          placeholder.className = BADGE_CLASS + " ccst-badge-loading";
          placeholder.textContent = "…";
          const nameCell = nameCellOf(row);
          if (nameCell && !row.querySelector("." + BADGE_CLASS)) {
            nameCell.appendChild(placeholder);
          }

          window.CCContests.getResult(code, index)
            .then((result) => {
              placeholder.remove();
              renderBadge(row, result);
            })
            .catch(() => placeholder.remove());
        }
      },
      { rootMargin: "200px" } // start a little before the row is visible
    );

    function scan() {
      table.querySelectorAll("tbody tr").forEach((row) => {
        if (!row.dataset.ccstSeen && codeOf(row)) {
          row.dataset.ccstSeen = "1";
          io.observe(row);
        }
      });
    }

    scan();
    // The table is rendered client-side and repaints on paging/sorting.
    new MutationObserver(scan).observe(table, { childList: true, subtree: true });
  }

  function waitFor(fn, timeoutMs = 15000) {
    return new Promise((resolve) => {
      const first = fn();
      if (first) return resolve(first);
      const observer = new MutationObserver(() => {
        const v = fn();
        if (!v) return;
        observer.disconnect();
        clearTimeout(timer);
        resolve(v);
      });
      observer.observe(document.body, { childList: true, subtree: true });
      const timer = setTimeout(() => {
        observer.disconnect();
        resolve(null);
      }, timeoutMs);
    });
  }

  (async function main() {
    const handle = await window.CCContests.findHandle();
    if (!handle) {
      console.warn("[CCContests] Could not determine your handle — are you logged in?");
      return;
    }

    const table = await waitFor(findPastTable);
    if (!table) {
      console.warn(
        "[CCContests] Past Contests table not found. Heading present:",
        !![...document.querySelectorAll("h1,h2,h3,h4,h5,div,span")].find(
          (el) => (el.textContent || "").trim() === "Past Contests"
        ),
        "| <table> count on page:", document.querySelectorAll("table").length
      );
      return;
    }

    const rows = table.querySelectorAll("tbody tr");
    const codes = [...rows].map(codeOf).filter(Boolean);
    if (!codes.length && rows.length) {
      console.warn(
        "[CCContests] Rows found but no contest codes parsed. First row HTML:\n",
        rows[0].outerHTML.slice(0, 600)
      );
    }

    const submissions = await window.CCContests.loadSubmissions(handle);
    const index = window.CCContests.indexSubmissions(submissions);
    if (!index.size) {
      console.warn(
        "[CCContests] No contest submissions cached yet. Visit your profile " +
          "page once so the extension can download your history, then reload."
      );
      return;
    }

    attach(table, index);
  })();
})();
