<div align="center">

<p><a href="README.md">日本語</a> &nbsp;|&nbsp; <strong>English</strong></p>

<a href="https://wildriver.github.io/read-with-llm/">
  <img src="docs/assets/hero-banner-en.png" alt="Read with LLM — 2-pane local-LLM PDF reader" width="100%" />
</a>

<br />

<p>
  <a href="https://wildriver.github.io/read-with-llm/">
    <img src="https://img.shields.io/badge/Live_Demo-GitHub_Pages-4f46e5?style=flat-square&logo=githubpages&logoColor=white" alt="Live Demo" />
  </a>
  <a href="https://github.com/wildriver/read-with-llm/actions/workflows/deploy-pages.yml">
    <img src="https://github.com/wildriver/read-with-llm/actions/workflows/deploy-pages.yml/badge.svg" alt="Deploy Pages" />
  </a>
  <a href="LICENSE">
    <img src="https://img.shields.io/badge/License-MIT-059669?style=flat-square" alt="License: MIT" />
  </a>
  <img src="https://img.shields.io/badge/Tests-288_passed-10b981?style=flat-square&logo=vitest&logoColor=white" alt="Tests: 288 passed" />
  <img src="https://img.shields.io/badge/Transformers.js_v4-WebGPU_VLM-06b6d4?style=flat-square" alt="Transformers.js v4 / WebGPU VLM" />
  <a href="https://chromewebstore.google.com/detail/kbkjohlkhgipdkjpbkpaiolkkeheaokb">
    <img src="https://img.shields.io/badge/Chrome-MV3_Launcher-f59e0b?style=flat-square&logo=googlechrome&logoColor=white" alt="Chrome MV3" />
  </a>
  <img src="https://img.shields.io/badge/Stack-React_19_·_TypeScript_·_Vite_8-1e293b?style=flat-square" alt="React 19 · TypeScript · Vite 8" />
</p>

<p>
  <strong>Box any equation or figure on a PDF for instant VLM explanations. Complete with text selection, deep-dive chat, and <code>[p.N]</code> citation-jump RAG in one 2-pane reader.</strong>
</p>

<p>
  <a href="https://wildriver.github.io/read-with-llm/"><strong>Open Web App</strong></a>
  &nbsp;·&nbsp;
  <a href="https://wildriver.github.io/read-with-llm/?url=https://arxiv.org/pdf/2507.18072"><strong>Try Sample Paper (C-AAE)</strong></a>
  &nbsp;·&nbsp;
  <a href="#chrome-extension-lightweight-launcher"><strong>Chrome Extension</strong></a>
  &nbsp;·&nbsp;
  <a href="#local-development"><strong>Local Development</strong></a>
</p>

</div>

---

## Demos (LM Studio &amp; Browser Standalone)

<div align="center">

<p><strong>A. Local LLM Server (LM Studio / <code>gemma-4-26b-a4b-it</code> + Hybrid RAG)</strong></p>

<img src="docs/assets/demo-preview.gif" alt="Read with LLM Demo A (LM Studio Gemma 4 26B boxing the page 6 ADPCM equation, LaTeX explanation, and [p.17] citation jump)" width="88%" />

<p>
  <sub>
    Loading C-AAE (arXiv:2507.18072 / 18 pages / 141 chunks) by URL → boxing the page 6 ADPCM update equation for a LaTeX VLM explanation with <code>p.6</code> highlight jump → whole-document RAG Q&amp;A → jumping to <code>[p.17]</code> Conclusion (M4 Max, LM Studio / <code>gemma-4-26b-a4b-it</code> + <code>nomic-embed-text-v1.5</code>). (The app UI is currently Japanese.)
    <a href="https://wildriver.github.io/read-with-llm/?url=https://arxiv.org/pdf/2507.18072"><strong>Open this paper in your browser →</strong></a>
  </sub>
</p>

<br />

<p><strong>B. Browser Standalone (Transformers.js v4 / WebGPU · <code>Qwen3.5 4B VLM</code>)</strong></p>

<img src="docs/assets/demo-browser-vlm.gif" alt="Read with LLM Demo B (in-browser Qwen3.5 4B VLM boxing the page 6 ADPCM equation and jumping to p.6 highlight)" width="84%" />

<p>
  <sub>
    Zero external software: running <code>Qwen3.5 4B (VLM)</code> directly on WebGPU inside the browser, boxing the same page 6 ADPCM equation (<code>526×43</code> px / 5.9 KB), explaining it in Japanese, and clicking <code>p.6</code> to highlight the exact box.
  </sub>
</p>

</div>

## Screenshots

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/promo/screenshots/01-landing.png" alt="Landing screen with drag-and-drop and direct URL loading" width="100%" /><br />
      <sub><strong>1. Landing Screen</strong>: Drag &amp; drop, direct URL input, or 1-click sample paper</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/promo/screenshots/02-selection-explain.png" alt="Auto-explaining selected Abstract text" width="100%" /><br />
      <sub><strong>2. Selection Auto-Explain</strong>: Highlight the Abstract for a concise summary and <code>[p.1]</code> citation</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="docs/promo/screenshots/03-deep-dive-chat.png" alt="Deep-dive follow-up chat with KaTeX math rendering" width="100%" /><br />
      <sub><strong>3. Deep-Dive Chat &amp; Math</strong>: Separate thread per selection with KaTeX rendering</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/promo/screenshots/04-rag-citation-jump.png" alt="Whole-document RAG jumping to page 17 Conclusion" width="100%" /><br />
      <sub><strong>4. Document RAG &amp; Citation Jump</strong>: Click <code>[p.17]</code> to highlight the exact passage</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="docs/promo/screenshots/05-settings.png" alt="Model settings switching between Transformers.js and local LLM servers" width="100%" /><br />
      <sub><strong>5. Model Settings</strong>: Switch between browser Transformers.js (VLM) and LM Studio / Ollama</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/promo/screenshots/06-extension-popup.png" alt="Chrome extension launcher popup" width="100%" /><br />
      <sub><strong>6. Chrome Extension Launcher</strong>: Auto-normalizes arXiv URLs and warns on protected sites</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="docs/promo/screenshots/08-region-vlm-lmstudio.png" alt="LM Studio Gemma 4 26B VLM explaining a boxed ADPCM equation on page 6" width="100%" /><br />
      <sub><strong>7. Boxed Math VLM (LM Studio)</strong>: Page 6 ADPCM equation explained by <code>Gemma 4 26B</code> with LaTeX and <code>p.6</code> highlight jump</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/promo/screenshots/07-region-vlm.png" alt="In-browser Qwen3.5 4B VLM explaining a boxed ADPCM equation on page 6" width="100%" /><br />
      <sub><strong>8. Boxed Math VLM (Browser Standalone)</strong>: Same equation explained by <code>Qwen3.5 4B</code> (Transformers.js / WebGPU) with <code>p.6</code> jump</sub>
    </td>
  </tr>
</table>

## Key Features

| Feature | Description |
| --- | --- |
| **Resizable 2-Pane Reader** | Left pane runs `pdfjs-dist` 5.4.624 with bundled offline CMaps, standard fonts, and WASM (supporting Japanese PDFs offline); right pane hosts explanations and chat |
| **Direct PDF URL Loading** | Open public PDFs from the landing input, header popover, or `?url=...` query parameter (`arXiv` `abs`/`html`/`pdf` and `OpenReview` `forum` URLs are normalized automatically) |
| **Selection Auto-Explain & Follow-Ups** | Selecting text triggers a concise 3–5 line explanation automatically (toggleable in the header). Each selection creates its own thread for deep-dive follow-up questions |
| **Boxed Math, Figure & Table VLM** | Use the **Box Math / Figure** toggle (or `Option`/`Alt` + drag) to crop up to 1024px (PNG, or JPEG above ~260 KB) and send it with same-page text and RAG excerpts to a VLM. Click `p.N` on the region card to highlight the exact box (blocks non-vision models before sending) |
| **Document RAG & Citation Jump** | Ask whole-document questions NotebookLM-style. Clicking `[p.N]` jumps to the exact unrotated PDF coordinates (accurate across zoom and 90° rotations); unknown citation IDs are never turned into fake links |
| **Export discussions to Markdown** | Use the download button at the top of the right pane to save the current thread or all conversations for this PDF. The combined `.md` file starts with document-wide Q&A, followed by discussions in page order, including selected passages, cropped images, and page citations. |
| **Discussion markers and annotated PDF** | Click a yellow highlight or blue outline to reopen the discussion. Click again to cycle through overlapping threads. The download menu exports a PDF with comments at each selection and document-wide conversations on page one. Review the conversations before sharing. |
| **Markdown, Math & Reasoning** | Supports GFM Markdown and LaTeX math via KaTeX. Model `<think>` / `reasoning_content` blocks collapse neatly |
| **Local Persistence** | Stores extracted chunks, embeddings, and conversation threads in IndexedDB keyed by the PDF SHA-256 hash |

## Share discussions

Open **共有** in the header. Copy a link containing all discussions, preview a summary generated by the selected local model, or save a `.rwl` file for longer conversations. Links are limited to 32,000 characters and may be truncated by messaging services. Files are limited to 16 MiB before compression.

Links include the source PDF URL when available. Otherwise send the identical PDF separately. Recipients open the same PDF and confirm import in **共有**. Document-wide messages are appended, selections become new threads, and crops are regenerated locally. Page references are plain text.

Links and files contain selected passages even in summary mode. They exclude PDF bytes and internal reasoning. **Anyone with the link or file can read it.** Check the source URL and content before sharing.

## Architecture

```mermaid
flowchart LR
  Ext["Chrome Extension Launcher (MV3)"] -->|"?url=..."| App["Read with LLM (React 19 + PDF.js v5)"]
  App --> IDB["IndexedDB (SHA-256 cache)"]
  App --> BrowserLLM["Browser Standalone: Transformers.js v4 (WebGPU + Worker / VLM)"]
  App --> BM25["BM25 Search (Japanese bigram + alnum)"]
  App -->|"127.0.0.1 Proxy"| Server["LM Studio (:1234) / Ollama (:11434) / llama-server (:8080) / vLLM (:8000)"]
  Server --> Hybrid["Hybrid RAG (BM25 + Embedding RRF)"]
```

## Two Execution Modes

| | Mode 1: Browser Standalone (Default) | Mode 2: Local LLM Server (Optional) |
| --- | --- | --- |
| **Requirements** | WebGPU-capable browser only (no extra installs) | Local runtime (Node.js 22+) + local LLM server |
| **GitHub Pages** | Works directly out of the box | Available when running locally (`npm run dev` / `npm start`) |
| **Inference Engine** | `@huggingface/transformers@4.3.2` (Transformers.js v4 / WebGPU + Web Worker) | LM Studio / Ollama / `llama-server` / vLLM |
| **Representative Models** | `Qwen3.5 4B` (recommended), `Qwen3.5 2B / 0.8B`, `Gemma 4 E2B / E4B` (all 5 VLM-capable) | **Muse Glimmer 1.5 (30B)**, **Qwen3.6 / 3.8**, **Gemma 4 26B**, etc. |
| **RAG Pipeline** | BM25 (Japanese bigram + alphanumeric, zero setup) | Weighted RRF hybrid search (BM25 + local embeddings) |
| **Privacy** | Runs in browser (HF / CDN only for initial model download) | Proxied strictly over `127.0.0.1` with no external calls |

<details>
<summary><strong>View all 5 curated Transformers.js VLM models and default local server addresses</strong></summary>

#### Curated Browser-Standalone (Transformers.js v4) Models

Every curated model supports **text + image (Vision)** with an **8,192-token context window**. Uses `q4f16` when the GPU supports `shader-f16`, falling back automatically to `q4`.

- `Qwen3.5 4B (VLM)` (**recommended**, `onnx-community/Qwen3.5-4B-ONNX-OPT`, ~2.9 GB download)
- `Qwen3.5 2B (Lightweight VLM)` (`onnx-community/Qwen3.5-2B-ONNX-OPT`, ~1.5 GB download)
- `Qwen3.5 0.8B (Ultra-light VLM)` (`onnx-community/Qwen3.5-0.8B-ONNX-OPT`, ~0.6 GB download)
- `Gemma 4 E2B (VLM)` (`onnx-community/gemma-4-E2B-it-ONNX`, ~3.3 GB download)
- `Gemma 4 E4B (High-accuracy VLM)` (`onnx-community/gemma-4-E4B-it-ONNX`, ~5.0 GB download)

Models download once and reload from browser cache on subsequent visits.

#### Default Local LLM Server Endpoints

| Server | Default Address | Notes |
| --- | --- | --- |
| LM Studio | `http://127.0.0.1:1234` | Reads loaded state, context length, and Vision support from `/api/v1/models` |
| Ollama | `http://127.0.0.1:11434` | OpenAI-compatible `/v1` API |
| `llama-server` | `http://127.0.0.1:8080` | Bundled with `llama.cpp` |
| vLLM / Muse | `http://127.0.0.1:8000` | `vllm serve`, `muse-inference`, etc. |

When a local embedding model such as `text-embedding-nomic-embed-text-v1.5` is available, retrieval automatically upgrades to hybrid RAG (pausing background embedding during chat streaming to avoid Auto-Evict thrashing).

</details>

> [!TIP]
> With large-context models (e.g. 256K ctx), leaving RAG mode on **Auto** may inject the entire paper on every turn and slow down prefill. Switch to **Hybrid** or **BM25 only** in Settings for faster responses.

> [!NOTE]
> `arXiv` PDFs (such as `arxiv.org/pdf/2507.18072`) return `access-control-allow-origin: *` and load directly on GitHub Pages. Publisher sites like `ACM Digital Library` (`dl.acm.org/doi/10.1145/3793553`) block direct browser fetches via Cloudflare protection or CORS—use the provided link to save the PDF and drop it into the left pane.

## Chrome Extension (Lightweight Launcher)

A zero-build Manifest V3 launcher extension is bundled in [`extension/`](extension/) to send the active paper tab or PDF link to Read with LLM in one click.

<div align="center">
  <img src="docs/promo/screenshots/06-extension-popup.png" alt="Read with LLM Launcher Chrome extension popup (arXiv and ACM DL states)" width="84%" />
</div>

- **Chrome Web Store**: https://chromewebstore.google.com/detail/read-with-llm-launcher/kbkjohlkhgipdkjpbkpaiolkkeheaokb
- **Features**: Toolbar popup, `Alt+Shift+R` (`Option+Shift+R` on macOS), right-click context menus for links & pages, automatic `arXiv`/`OpenReview` PDF URL normalization, protected-site guidance (`ACM DL`, `IEEE Xplore`, `Springer`, `ScienceDirect`, `Nature`), and target switching (`Web App` / `Local :5173` / `Local :4173` / `Custom URL`)
- **Minimal Permissions**: Only `activeTab`, `storage`, and `contextMenus` (no `host_permissions`, no browsing-history collection)
- **Manual Install (for developers / Chrome / Edge / Arc / Brave)**:
  1. Open `chrome://extensions` and enable **Developer mode**
  2. Click **Load unpacked**
  3. Select the `extension` folder in this repository

See [`extension/README.en.md`](extension/README.en.md) for full details.

## Local Development

Prerequisite: **Node.js 22+**

```bash
npm install
npm run dev
```

Open `http://127.0.0.1:5173`. During `npm install`, `scripts/copy-pdfjs-assets.mjs` copies PDF.js CMaps, standard fonts, and WASM into `public/pdfjs/` for offline rendering.

### Production Build & Server

```bash
npm run build
npm start
```

Serves on `http://127.0.0.1:4173` (configurable via `PORT`). The local API proxy binds strictly to `127.0.0.1`, validates `Host` and `Origin`, enforces a 4 MiB body limit, blocks upstream redirects, and rejects proxy requests targeting `browser` (HTTP 400).

### Verification Commands

```bash
npm run typecheck    # TypeScript checks for client + server
npm test             # Vitest unit tests (12 files / 288 tests)
npm run build:pages  # Static build for GitHub Pages
npm run build        # Copy PDF.js assets + Vite build + server build
```

## Sample Paper

Demos and screenshots use the following Open Access preprint:

- Fujimoto, Hadano, Nakamura, Arakawa, *C-AAE: A Compressive Anonymizing AutoEncoder for Privacy-Preserving Activity Recognition on Edge Devices*, *ACM Transactions on Computing for Healthcare*, Vol. 7, No. 30, pp. 1–26, 2026 (DOI: https://dl.acm.org/doi/10.1145/3793553)
- Open Access preprint: https://arxiv.org/abs/2507.18072 (PDF: `https://arxiv.org/pdf/2507.18072`, 18 pages, 4.49 MB)

## License

[MIT License](LICENSE) — Copyright (c) 2026 Yutaka Arakawa
