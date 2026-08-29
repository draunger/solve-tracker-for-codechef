# 🔥 Solve Tracker for CodeChef

> A Chrome extension that adds a detailed, interactive **problems-solved-per-day heatmap** to your CodeChef profile — hover any day to see exactly which problems you solved, their verdicts, and direct links.

**[⬇️ Install from the Chrome Web Store](https://chromewebstore.google.com/detail/efbnhgpjfgfpdabdgkdidkfgkeleloei)**

CodeChef's built-in heatmap only shows *how many* submissions you made on a day. Solve Tracker goes further — it shows **which problems**, whether each was **accepted**, the **language** used, and links straight to the problem.

---

## ✨ Features

- **Per-day problem breakdown** — hover any cell to see the exact problems from that day
- **✅ / ❌ status** for each problem (accepted vs. attempted)
- **Direct links** to open each problem on CodeChef
- **CodeChef-style time ranges** — "Last 6 Months" and each half-year, via a dropdown
- **Theme-aware** — matches CodeChef in light and dark mode, and works with the Dark Reader extension
- **Always up to date** — newly solved problems appear automatically (stale-while-revalidate), no manual refresh
- **Fast** — data is cached locally and refreshed quietly in the background
- **Contest solve counts** — a Codeforces-style "Solved: X out of Y" badge on each
  row of the Past Contests list, counted from your own submission history

## 📸 Screenshots

**Hover a day to see the problems you solved:**

![Tooltip showing solved problems](docs/screenshot-tooltip.png)

**Full heatmap on your profile:**

![Heatmap](docs/screenshot-heatmap.png)

---

## 🏗️ How it works

The extension is injected into `codechef.com/users/*` profile pages and builds its own heatmap from your submission history.

```
Profile page loads
   └─> content.js       orchestrates everything
         ├─> fetcher.js  fetches submission history from CodeChef's
         │               /recent/user endpoint (all pages, in parallel)
         │               + caches locally + stale-while-revalidate
         ├─> parser.js   turns CodeChef's HTML-in-JSON into clean
         │               { date, problem, verdict, lang } objects
         └─> heatmap.js  groups by day and renders the interactive
                         grid + hover tooltips

Contests page loads (codechef.com/contests)
   └─> contests.js     counts accepted problems per contest from the
   │                   cached submission history, and reads each
   │                   contest's problem count from /api/contests/<CODE>
   └─> contests-ui.js  finds the Past Contests table and hangs a
                       "Solved: X out of Y" badge on each row, resolving
                       rows lazily as they scroll into view
```

### Engineering highlights

- **Reverse-engineered an undocumented API.** Found CodeChef's `/recent/user` endpoint via DevTools and paginated through all of it.
- **Bounded-concurrency fetcher.** A small worker pool fetches many pages at once without hammering CodeChef's servers.
- **Robust parsing.** Handles both absolute (`08:47 PM 01/04/26`) and relative (`22 min ago`, `yesterday`, `2 days ago`) submission times, and skips malformed rows.
- **Stale-while-revalidate caching.** Renders instantly from `chrome.storage.local`, then re-fetches in the background (with `cache: no-store`) and re-renders only if something changed — so new solves appear on their own.
- **Theme via inheritance.** Instead of detecting the theme, the UI inherits CodeChef's own colors, so it adapts to light/dark mode *and* color extensions like Dark Reader automatically.

## 🧰 Tech stack

Vanilla JavaScript (ES6+) · Chrome Extension **Manifest V3** · Content Scripts · `chrome.storage` · `DOMParser` · CSS Grid — **no frameworks, no dependencies**.

## 📁 Project structure

```
.
├── manifest.json        # MV3 config (matches, permissions, scripts)
├── src/
│   ├── content.js       # entry point / orchestration
│   ├── fetcher.js        # network + caching (stale-while-revalidate)
│   ├── parser.js         # HTML-in-JSON → clean submission objects
│   ├── heatmap.js        # builds the grid + tooltips
│   └── styles.css        # all visuals (theme-inheriting)
├── icons/               # 16 / 32 / 48 / 128 px
└── docs/                # screenshots
```

## 🛠️ Run it locally

1. Clone this repo
2. Open `chrome://extensions`
3. Enable **Developer mode** (top-right)
4. Click **Load unpacked** and select this folder
5. Visit any CodeChef profile (e.g. `https://www.codechef.com/users/<handle>`)

## 🔒 Privacy

Everything runs **locally in your browser**. Your submission data is read directly from CodeChef and stored only in `chrome.storage.local` for caching. **No data is ever sent to any third-party server** — no analytics, no tracking. See [PRIVACY_POLICY.md](docs/PRIVACY_POLICY.md).

## ⚠️ Disclaimer

This is an unofficial, independent project. It is **not affiliated with, endorsed by, or associated with CodeChef**.

## 📄 License

MIT
