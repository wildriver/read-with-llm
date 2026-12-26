# Read with LLM Launcher (Chrome Extension)

[日本語](README.md) | **English**

A lightweight Manifest V3 launcher extension that sends the active paper tab or any PDF link to **Read with LLM** in one click.

![Read with LLM Launcher popup showing arXiv and ACM DL states](../docs/promo/screenshots/06-extension-popup.png)

## Highlights & Design Rationale

- **Zero-build static layout**: Pure HTML, CSS, and ES modules—load straight into Chrome without running `npm run build`.
- **Focused URL launcher**: Normalizes the current tab or link URL and opens Read with LLM in a new tab with `?url=...`.
- **Minimal permissions & privacy**: Requests only `activeTab`, `storage`, and `contextMenus`. Zero `host_permissions`, no browsing-history collection, and no external telemetry.
- **Why a launcher instead of an all-in-one extension**: Read with LLM runs multi-GB WebGPU VLM/LLM models (Transformers.js v4), PDF.js, and IndexedDB. Keeping the extension as a lightweight launcher avoids MV3 Service Worker idle-termination constraints and lets inference run reliably in a standard browser tab.

## Installation (Chrome / Edge / Arc / Brave)

### Option 1: Install from the Chrome Web Store

- https://chromewebstore.google.com/detail/kbkjohlkhgipdkjpbkpaiolkkeheaokb *(pending initial review; will go live automatically upon approval)*

### Option 2: Load Unpacked from Repository (for Developers)

1. Clone this repository or download and extract the ZIP archive.
2. Open the extensions management page:
   - Chrome / Arc: `chrome://extensions`
   - Edge: `edge://extensions`
   - Brave: `brave://extensions`
3. Turn on **Developer mode** in the top-right corner.
4. Click **Load unpacked** and select the `extension` folder in this repository.
5. Optionally pin **Read with LLM Launcher** to your toolbar from the puzzle-piece menu.

## Usage

### 1. Toolbar Icon or Keyboard Shortcut

- While viewing a paper, click the extension icon or press **`Alt+Shift+R`** (`Option+Shift+R` on macOS) to open the popup.
  - Customize the shortcut anytime at `chrome://extensions/shortcuts`.
- The active tab URL is prefilled automatically with live status detection and normalized PDF preview.
- Press `Enter` or click **Open in Read with LLM** to launch in a new tab.
- On blank or non-paper tabs, click the 1-click sample button (`C-AAE / arXiv:2507.18072`) to test immediately.

### 2. Right-Click Context Menu

- Right-click any paper link or page and choose the Read with LLM context-menu action to launch directly.

### 3. Switching the Launch Target

Use the **Target** switcher at the bottom of the popup (persisted via `chrome.storage.sync`):

| Target | URL | Best For |
| --- | --- | --- |
| **Web App** | `https://wildriver.github.io/read-with-llm/` | Zero-install standalone browser mode (Transformers.js / VLM) |
| **Local :5173** | `http://127.0.0.1:5173/` | Local dev server (`npm run dev` with LM Studio / Ollama) |
| **Local :4173** | `http://127.0.0.1:4173/` | Local production server (`npm start`) |
| **Custom** | Any `https://` or loopback `http://` URL | Self-hosted instances or custom ports |

## Supported vs. Protected Sites

### Direct Loading (with Automatic Normalization)

- **arXiv**: `arxiv.org/abs/...`, `arxiv.org/html/...`, and `arxiv.org/pdf/...` normalize to direct PDF URLs automatically.
- **OpenReview**: `openreview.net/forum?id=...` normalizes to its PDF endpoint automatically.
- **Direct PDF links**: Any public `.pdf` URL whose server permits CORS fetches.

### Protected Publisher Sites (Download & Drop)

The following sites enforce Cloudflare challenges, login gates, or CORS restrictions that prevent direct browser fetching:

- **ACM Digital Library** (`dl.acm.org`)
- **IEEE Xplore** (`ieeexplore.ieee.org`)
- **Springer** (`link.springer.com`)
- **ScienceDirect** (`sciencedirect.com`)
- **Nature** (`nature.com`)

When opened on these sites, the popup displays a warning along with **Open PDF page** and **Open app only** buttons. Save the PDF locally and drag & drop it into Read with LLM's left pane.
