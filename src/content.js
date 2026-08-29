// content.js
// The entry point. Chrome runs this on every codechef.com/users/* page.
// It figures out whose profile this is, fetches their submissions,
// builds our heatmap, and injects it into the page.
window.CCHeatmap = window.CCHeatmap || {};

// Pull the username out of the URL: "/users/satorugojo11" -> "satorugojo11"
function getHandleFromUrl() {
  const match = window.location.pathname.match(/^\/users\/([^/]+)/);
  return match ? match[1] : null;
}

// Decide WHERE to drop our panel. We want it BELOW CodeChef's heatmap.
// Best anchor: the "Rating Graph" section (which comes right after the
// heatmap) — we insert just before it. Fallback: after the heatmap heading.
// Returns { ref, position } where position is "before" or "after".
function findPlacement() {
  let ratingHeading = null;
  let heatHeading = null;

  document.querySelectorAll("h1,h2,h3,h4,h5,h6,div,span").forEach((el) => {
    const t = (el.textContent || "").trim();
    if (!t) return;
    if (!ratingHeading && t === "Rating Graph") ratingHeading = el;
    if (!heatHeading && t === "Submissions Heat Map") heatHeading = el;
  });

  // Preferred: insert as a full-width sibling right BEFORE the whole
  // "Rating Graph" SECTION (above its black divider line). We climb from the
  // heading until we reach the section-level block — the ancestor whose parent
  // ALSO contains the heatmap. That block is a true sibling of the heatmap.
  if (ratingHeading && heatHeading) {
    let node = ratingHeading;
    while (node && node.parentElement) {
      const parent = node.parentElement;
      if (!node.contains(heatHeading) && parent.contains(heatHeading)) {
        return { ref: node, position: "before" };
      }
      node = parent;
    }
  }

  // Fallback: as a sibling right AFTER the heatmap section block.
  if (heatHeading) {
    let node = heatHeading;
    while (node && node.parentElement) {
      const parent = node.parentElement;
      if (ratingHeading && !node.contains(ratingHeading) && parent.contains(ratingHeading)) {
        return { ref: node, position: "after" };
      }
      node = parent;
    }
    return { ref: heatHeading.closest("div") || heatHeading, position: "after" };
  }
  return null;
}

// A small "loading…" box shown while we fetch.
function makeLoader() {
  const box = document.createElement("div");
  box.className = "cch-panel cch-loader";
  box.textContent = "CodeChef Heatmap+ : loading your submissions…";
  return box;
}

/**
 * Wait for the profile section we attach to.
 * We run at document_idle, but CodeChef fills the profile in client-side — so
 * on a slow load the "Submissions Heat Map" / "Rating Graph" headings simply
 * do not exist yet, findPlacement() returns null, and we used to give up
 * forever (the panel then never appears at all). Watch for them instead.
 */
function waitForPlacement(timeoutMs = 15000) {
  return new Promise((resolve) => {
    const found = findPlacement();
    if (found) return resolve(found);

    const observer = new MutationObserver(() => {
      const p = findPlacement();
      if (!p) return;
      observer.disconnect();
      clearTimeout(timer);
      resolve(p);
    });
    observer.observe(document.body, { childList: true, subtree: true });

    const timer = setTimeout(() => {
      observer.disconnect();
      resolve(null);
    }, timeoutMs);
  });
}

async function main() {
  const handle = getHandleFromUrl();
  if (!handle) return; // not a profile page we understand

  // Avoid injecting twice (CodeChef is a single-page-ish app).
  if (document.querySelector(".cch-panel")) return;

  const placement = await waitForPlacement();
  if (!placement) {
    console.warn("[CCHeatmap] Could not find the heatmap section to attach to.");
    return;
  }

  // The section may have appeared while we waited — re-check the guard.
  if (document.querySelector(".cch-panel")) return;

  // Show a loader immediately so the user knows something is happening.
  const loader = makeLoader();
  if (placement.position === "before") {
    placement.ref.parentNode.insertBefore(loader, placement.ref);
  } else {
    placement.ref.parentNode.insertBefore(loader, placement.ref.nextSibling);
  }

  // Keep a reference to the mounted panel so a background refresh can replace it.
  let currentPanel = null;

  function mount(submissions) {
    // Preserve the currently-selected range across a background auto-update.
    let selectedIndex = 0;
    if (currentPanel) {
      const sel = currentPanel.querySelector(".cch-year-select");
      if (sel) selectedIndex = Number(sel.value);
    }

    const panel = window.CCHeatmap.renderHeatmap(submissions, selectedIndex);
    if (currentPanel) currentPanel.replaceWith(panel);
    else loader.replaceWith(panel);
    currentPanel = panel;
  }

  try {
    // Stale-while-revalidate: shows cache instantly, then updates itself when
    // fresh data (e.g. a just-solved problem) arrives from the background fetch.
    const submissions = await window.CCHeatmap.getSubmissions(handle, {
      onProgress: (done, total) => {
        loader.textContent = `CodeChef Heatmap+ : loading ${done}/${total} pages…`;
      },
      onFresh: (fresh) => mount(fresh), // re-render when newer data comes in
    });
    mount(submissions);
  } catch (err) {
    console.error("[CCHeatmap] Failed:", err);
    loader.textContent = "CodeChef Heatmap+ : failed to load submissions 😞";
  }
}

main();
