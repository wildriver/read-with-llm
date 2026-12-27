<div align="center">

<p><strong>日本語</strong> &nbsp;|&nbsp; <a href="README.en.md">English</a></p>

<a href="https://wildriver.github.io/read-with-llm/">
  <img src="docs/assets/hero-banner.png" alt="Read with LLM — 2ペイン ローカル LLM PDF リーダー" width="100%" />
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
  <strong>PDF の数式や図を囲むだけで VLM が即解説。テキスト選択・深掘りチャット・<code>[p.N]</code> 引用ジャンプ RAG まで完結する 2 ペイン PDF リーダー。</strong>
</p>

<p>
  <a href="https://wildriver.github.io/read-with-llm/"><strong>Web 版をすぐ開く</strong></a>
  &nbsp;·&nbsp;
  <a href="https://wildriver.github.io/read-with-llm/?url=https://arxiv.org/pdf/2507.18072"><strong>サンプル論文 C-AAE で試す</strong></a>
  &nbsp;·&nbsp;
  <a href="#chrome-拡張軽量ランチャー"><strong>Chrome 拡張ランチャー</strong></a>
  &nbsp;·&nbsp;
  <a href="#ローカル開発と起動macos--windows-共通"><strong>ローカル開発</strong></a>
</p>

</div>

---

## デモ（LM Studio 版 &amp; ブラウザ単体版）

<div align="center">

<p><strong>A. ローカル LLM サーバ連携（LM Studio / <code>gemma-4-26b-a4b-it</code> + ハイブリッド RAG）</strong></p>

<img src="docs/assets/demo-preview.gif" alt="Read with LLM デモ A（LM Studio Gemma 4 26B で 6 ページ目の ADPCM 数式を囲んで VLM 解説、[p.6] と [p.17] へ引用ジャンプ）" width="88%" />

<p>
  <sub>
    C-AAE 論文（arXiv:2507.18072 / 18 ページ / 141 チャンク）を URL から読み込み、6 ページ目の ADPCM 更新式を矩形で囲んで VLM 解説（LaTeX + <code>p.6</code> ハイライトジャンプ）→ 文書全体 RAG 質問 → <code>[p.17]</code> Conclusion ジャンプまで（M4 Max 上の LM Studio / <code>gemma-4-26b-a4b-it</code> + <code>nomic-embed-text-v1.5</code>）。
    <a href="https://wildriver.github.io/read-with-llm/?url=https://arxiv.org/pdf/2507.18072"><strong>ブラウザで同じ論文を開く →</strong></a>
  </sub>
</p>

<br />

<p><strong>B. ブラウザ単体モード（Transformers.js v4 / WebGPU・<code>Qwen3.5 4B VLM</code>）</strong></p>

<img src="docs/assets/demo-browser-vlm.gif" alt="Read with LLM デモ B（ブラウザ単体の Qwen3.5 4B VLM で 6 ページ目の ADPCM 数式を囲んで解説、p.6 ハイライトジャンプ）" width="84%" />

<p>
  <sub>
    外部ソフトなしでブラウザ内の WebGPU 上で <code>Qwen3.5 4B (VLM)</code> を動かし、同じ 6 ページ目の ADPCM 更新式（<code>526×43</code> px / 5.9 KB）を囲んで解説 → <code>p.6</code> バッジで元の数式矩形へジャンプ・ハイライト。
  </sub>
</p>

</div>

## スクリーンショット

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/promo/screenshots/01-landing.png" alt="起動画面と URL 直接読み込み" width="100%" /><br />
      <sub><strong>1. 起動画面</strong>：ドラッグ＆ドロップ / URL 直接読込 / サンプル論文ボタン</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/promo/screenshots/02-selection-explain.png" alt="選択テキスト自動解説" width="100%" /><br />
      <sub><strong>2. 選択テキスト自動解説</strong>：Abstract を選ぶだけで要約と <code>[p.1]</code> 引用を表示</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="docs/promo/screenshots/03-deep-dive-chat.png" alt="深掘りチャットと KaTeX 数式表示" width="100%" /><br />
      <sub><strong>3. 深掘りチャット・数式</strong>：選択箇所ごとに独立スレッド＋KaTeX 表示</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/promo/screenshots/04-rag-citation-jump.png" alt="文書全体 RAG と 17 ページ目引用ジャンプ" width="100%" /><br />
      <sub><strong>4. 文書全体 RAG・引用ジャンプ</strong>：<code>[p.17]</code> クリックで根拠段落をハイライト</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="docs/promo/screenshots/05-settings.png" alt="Transformers.js とローカル LLM サーバの切り替え設定" width="100%" /><br />
      <sub><strong>5. モデル設定</strong>：ブラウザ単体（Transformers.js / VLM）と LM Studio / Ollama を切替</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/promo/screenshots/06-extension-popup.png" alt="Chrome 拡張ランチャーのポップアップ" width="100%" /><br />
      <sub><strong>6. Chrome 拡張ランチャー</strong>：arXiv 自動変換と保護サイト案内に対応</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="docs/promo/screenshots/08-region-vlm-lmstudio.png" alt="数式・図を囲むモードで ADPCM 更新式を LM Studio の Gemma 4 26B VLM が解説" width="100%" /><br />
      <sub><strong>7. 数式・図 VLM 解説（LM Studio）</strong>：6 ページ目の ADPCM 更新式を囲んで <code>Gemma 4 26B</code> が LaTeX 付き解説・<code>p.6</code> ジャンプ</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/promo/screenshots/07-region-vlm.png" alt="数式・図を囲むモードで ADPCM 更新式をブラウザ内蔵 Qwen3.5 4B VLM が解説" width="100%" /><br />
      <sub><strong>8. 数式・図 VLM 解説（ブラウザ単体）</strong>：同じ数式を <code>Qwen3.5 4B</code>（Transformers.js / WebGPU）で解説・<code>p.6</code> ジャンプ</sub>
    </td>
  </tr>
</table>

## 主な特徴

| 機能 | 内容 |
| --- | --- |
| **リサイズ可能な 2 ペイン構成** | 左に `pdfjs-dist` 5.4.624（CMap・標準フォント・WASM をローカル同梱し日本語 PDF をオフライン表示）、右に解説とチャット |
| **URL からの論文直接読み込み** | 空画面の入力欄・ヘッダーの「URLから開く」・`?url=...` パラメータに対応（`arXiv` の `abs` / `html` / `pdf` や `OpenReview` の `forum` を自動正規化） |
| **選択から自動解説・深掘り** | PDF 上でテキストを選ぶと要点（3〜5 行）の解説を自動開始（「自動解説」スイッチで ON/OFF 可）。選択箇所ごとのスレッドで続けて質問可能 |
| **数式・図・表の矩形 VLM 解説** | ツールバーの「数式・図を囲む」（または `Option`/`Alt`＋ドラッグ）で高解像度切り出し（最大 1024px、PNG 優先 / 約 260 KB 超は JPEG）し、同一ページ本文・RAG 抜粋とともに VLM へ送信。カード上の `p.N` から元の矩形へジャンプ可能（Vision 非対応モデル選択時は送信前ガード） |
| **文書全体 RAG と引用ジャンプ** | 「文書全体に質問」から PDF 全体へ質問。回答の `[p.N]` バッジで該当ページへジャンプ・ハイライト（回転前 PDF 座標ベースのためズーム・90° 回転後も一致、未知 ID はリンク化せず保護） |
| **会話をMarkdownで保存** | 右パネル上部のダウンロードボタンから「このPDFのすべての会話」または「今の会話のみ」を選択。一括保存では文書全体の質問と回答を先頭に、選択箇所ごとの議論をページ順に並べ、選択した原文、囲んだ画像、引用ページを1つの `.md` ファイルにまとめます。 |
| **マーカーと注釈付きPDF** | 質問した文章は黄色、囲んだ図や数式は青枠で表示。クリックで会話を再表示し、重なる場合は順に切り替えます。右上のダウンロードメニューから「注釈付きPDFを保存（全会話）」を選ぶと、該当箇所と先頭ページ（文書全体の会話）にコメントが付きます。共有前に会話内容をご確認ください。 |
| **Markdown / 数式 / 思考表示** | GFM Markdown と LaTeX 数式（KaTeX）に対応。Qwen3 等の `<think>` / `reasoning_content` は折りたたみ表示 |
| **ローカル永続化** | PDF の SHA-256 をキーに、チャンク・埋め込みベクトル・会話スレッドをブラウザ内 IndexedDB へ保存 |

## 議論を共有する

ヘッダーの「共有」から、開いているPDFの会話をまとめて渡せます。

- **全会話のリンク**　質問と回答、選択した原文、マーカーの座標を圧縮し、URLの `#` 以降に格納します。
- **AI要約リンク**　選択中のブラウザ内モデルまたはローカルLLMで会話を要約します。内容を確認してからリンクをコピーしてください。選択した原文は残ります。
- **共有ファイル**　長い会話は `.rwl` で保存し、相手に同じPDFを開いて「共有」から読み込んでもらいます。上限はリンクが32,000文字、ファイルは圧縮前16 MiBです。送信先によっては短いリンクでも途中で切れることがあります。

公開URLから開いたPDFは、リンクを受け取った側で取得します。手元のPDFは別途渡してください。PDF本体や切り抜き画像は含みません。同じPDFかを照合し、取り込みを選ぶと画像を復元し、文書全体の会話には追記、選択箇所には新しいスレッドを作成します。引用ページはテキストで残ります。

**リンクとファイルは暗号化されません。** 入手した人は内容を読めます。共有前に原文、会話、PDFのURLに機密情報がないか確認してください。

## アーキテクチャ

```mermaid
flowchart LR
  Ext["Chrome 拡張ランチャー (MV3)"] -->|"?url=..."| App["Read with LLM (React 19 + PDF.js v5)"]
  App --> IDB["IndexedDB (SHA-256 キャッシュ)"]
  App --> BrowserLLM["ブラウザ単体: Transformers.js v4 (WebGPU + Worker / VLM)"]
  App --> BM25["BM25 全文検索 (日本語バイグラム + 英数)"]
  App -->|"127.0.0.1 プロキシ"| Server["LM Studio (:1234) / Ollama (:11434) / llama-server (:8080) / vLLM (:8000)"]
  Server --> Hybrid["ハイブリッド RAG (BM25 + Embedding RRF)"]
```

## 2 つの実行モード

| 項目 | モード 1: ブラウザ単体（標準） | モード 2: ローカル LLM サーバ連携（任意） |
| --- | --- | --- |
| **必要な環境** | WebGPU 対応ブラウザのみ（外部ソフト不要） | ローカル起動（Node.js 22+）＋ LLM サーバ |
| **GitHub Pages** | そのまま動作 | ローカル環境（`npm run dev` / `npm start`）から利用 |
| **推論エンジン** | `@huggingface/transformers@4.3.2`（Transformers.js v4 / WebGPU + Web Worker） | LM Studio / Ollama / `llama-server` / vLLM |
| **代表モデル** | `Qwen3.5 4B`（推奨）・`Qwen3.5 2B / 0.8B`・`Gemma 4 E2B / E4B`（全 5 種すべて VLM 対応） | **Muse Glimmer 1.5 (30B)**・**Qwen3.6 / 3.8**・**Gemma 4 26B** など |
| **RAG 方式** | BM25（日本語バイグラム + 英数・設定不要） | BM25 ＋ ローカル Embedding の重み付き RRF ハイブリッド |
| **プライバシー** | ブラウザ内で完結（初回モデル取得時のみ HF / CDN） | `127.0.0.1` プロキシ経由で外部送信なし |

<details>
<summary><strong>収録 Transformers.js VLM モデル一覧（5 種）とローカルサーバ既定アドレスを見る</strong></summary>

#### ブラウザ単体（Transformers.js v4）収録モデル

すべてのモデルが **テキスト＋画像（Vision）対応・コンテキスト長 8,192 トークン** です。`shader-f16` 対応 GPU では `q4f16`、非対応環境では `q4` 量子化を自動選択します。

- `Qwen3.5 4B (VLM)`（**推奨**、`onnx-community/Qwen3.5-4B-ONNX-OPT`、DL 約 2.9 GB）
- `Qwen3.5 2B (軽量 VLM)`（`onnx-community/Qwen3.5-2B-ONNX-OPT`、DL 約 1.5 GB）
- `Qwen3.5 0.8B (超軽量 VLM)`（`onnx-community/Qwen3.5-0.8B-ONNX-OPT`、DL 約 0.6 GB）
- `Gemma 4 E2B (VLM)`（`onnx-community/gemma-4-E2B-it-ONNX`、DL 約 3.3 GB）
- `Gemma 4 E4B (高精度 VLM)`（`onnx-community/gemma-4-E4B-it-ONNX`、DL 約 5.0 GB）

初回のみモデルをダウンロードし、2 回目以降はブラウザキャッシュから起動します。

#### ローカル LLM サーバ連携の既定アドレス

| サーバ | 既定アドレス | 備考 |
| --- | --- | --- |
| LM Studio | `http://127.0.0.1:1234` | `/api/v1/models` からロード状況、コンテキスト長、Vision 対応を取得 |
| Ollama | `http://127.0.0.1:11434` | OpenAI 互換 `/v1` API |
| `llama-server` | `http://127.0.0.1:8080` | `llama.cpp` 付属サーバ |
| vLLM / Muse | `http://127.0.0.1:8000` | `vllm serve` や `muse-inference` 等 |

`text-embedding-nomic-embed-text-v1.5` などのローカル Embedding モデルが利用可能な場合は、ハイブリッド RAG に自動で昇格します（チャット生成中は Embedding を自動一時停止し、Auto-Evict 競合を防ぎます）。

</details>

> [!TIP]
> 256K コンテキスト等の大型モデルで RAG モードを「自動」にすると、長めの論文でも全文を毎ターン投入して待ち時間が伸びることがあります。応答速度を優先したい場合は、設定から **「ハイブリッド」** または **「BM25のみ」** へ切り替えてください。

> [!NOTE]
> `arXiv`（例: `arxiv.org/pdf/2507.18072`）は `access-control-allow-origin: *` を返すため GitHub Pages 上から直接開けます。一方、`ACM Digital Library`（例: `dl.acm.org/doi/10.1145/3793553`）等は Cloudflare 保護や CORS 制限により直接取得できません。その場合は案内のリンクから PDF を保存し、左ペインへドラッグ＆ドロップしてください。

## Chrome 拡張（軽量ランチャー）

閲覧中の論文タブや PDF リンクを 1 クリックで Read with LLM へ送る Manifest V3 ランチャー拡張を [`extension/`](extension/) に同梱しています（ビルド不要）。

<div align="center">
  <img src="docs/promo/screenshots/06-extension-popup.png" alt="Read with LLM Launcher Chrome 拡張ポップアップ（arXiv タブと ACM DL タブの動作例）" width="84%" />
</div>

- **Chrome ウェブストア**: https://chromewebstore.google.com/detail/read-with-llm-launcher/kbkjohlkhgipdkjpbkpaiolkkeheaokb
- **主な機能**: ツールバークリック / `Alt+Shift+R` / 右クリックメニュー（「リンク / このページを Read with LLM で開く」）、`arXiv`・`OpenReview` の PDF URL 自動正規化、保護サイト警告と回避ボタン、起動先切替（`Web版` / `ローカル :5173` / `ローカル :4173` / `カスタム URL`）
- **最小権限**: `activeTab` / `storage` / `contextMenus` のみ（`host_permissions` なし・閲覧履歴の収集なし）
- **手動導入手順（開発者向け / Chrome / Edge / Arc / Brave）**:
  1. `chrome://extensions` を開き、右上の **「デベロッパー モード」** を ON にする
  2. **「パッケージ化されていない拡張機能を読み込む」** をクリックする
  3. このリポジトリの `extension` フォルダを選択する

詳細は [`extension/README.md`](extension/README.md) を参照してください。

## ローカル開発と起動（macOS / Windows 共通）

前提: **Node.js 22 以上**

```bash
npm install
npm run dev
```

ブラウザで `http://127.0.0.1:5173` を開きます。`npm install` 時に `scripts/copy-pdfjs-assets.mjs` が実行され、日本語 PDF 表示に必要な CMap、標準フォント、WASM が `public/pdfjs/` に自動配置されます。

### 本番ビルドと起動

```bash
npm run build
npm start
```

`http://127.0.0.1:4173` で配信されます（`PORT` 環境変数で変更可能）。ローカルプロキシは `127.0.0.1` のみにバインドし、`Host` / `Origin` 検証、4 MiB ボディ上限、リダイレクト拒否、`browser` への誤プロキシ拒否（HTTP 400）を行います。

### 検証コマンド

```bash
npm run typecheck    # クライアント + サーバの TypeScript 型チェック
npm test             # Vitest 単体テスト（12 ファイル / 288 テスト）
npm run build:pages  # GitHub Pages 向け静的ビルド
npm run build        # PDF.js アセット配置 + Vite ビルド + サーバビルド
```

## サンプル論文

デモとスクリーンショットには以下の公開プレプリントを使用しています。

- Fujimoto, Hadano, Nakamura, Arakawa, *C-AAE: A Compressive Anonymizing AutoEncoder for Privacy-Preserving Activity Recognition on Edge Devices*, *ACM Transactions on Computing for Healthcare*, Vol. 7, No. 30, pp. 1–26, 2026（DOI: https://dl.acm.org/doi/10.1145/3793553 ）
- Open Access プレプリント: https://arxiv.org/abs/2507.18072 （PDF: `https://arxiv.org/pdf/2507.18072`、18 ページ、4.49 MB）

## ライセンス

[MIT License](LICENSE) — Copyright (c) 2026 Yutaka Arakawa
