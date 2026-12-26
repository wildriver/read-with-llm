# Read with LLM

PDF を左ペインで読みながら、選択箇所の簡素な解説、深掘りチャット、文書全体への質問（ローカル簡易 RAG と引用ページジャンプ）を右ペインで行える 2 ペイン PDF リーダーです。

- **Web 版（GitHub Pages、インストール不要）**: https://wildriver.github.io/read-with-llm/
- **サンプル論文で今すぐ試す（C-AAE / arXiv:2507.18072）**: https://wildriver.github.io/read-with-llm/?url=https://arxiv.org/pdf/2507.18072
- **リポジトリ**: https://github.com/wildriver/read-with-llm （MIT License）

**ブラウザ単体（WebLLM / WebGPU）** を標準とし、Mac と Windows のどちらでも追加ソフトなしで動作します。**Muse Glimmer 1.5（30B）** や **Qwen3.6 / 3.8**、**Gemma 4 26B** などの大型モデルを使いたい場合は、ローカル実行時に設定画面から **LM Studio / Ollama / `llama-server` / vLLM** へそのまま切り替えられます。

![C-AAE の Abstract を選択して自動解説と引用を表示した画面](docs/promo/screenshots/02-selection-explain.png)

![文書全体への質問から 17 ページ目の Conclusion へジャンプしてハイライトした画面](docs/promo/screenshots/04-rag-citation-jump.png)

## 主な機能

- **リサイズ可能な 2 ペイン構成**: 左に PDF リーダー（`pdfjs-dist` 5.4.624、CMap と標準フォント、WASM をローカル同梱し日本語 PDF をオフライン表示）、右に解説とチャット。
- **URL からの論文直接読み込み**: 空画面の URL 入力欄やヘッダーの「URLから開く」、さらに `?url=...` クエリパラメータから公開 PDF を直接開けます（arXiv の `abs` / `html` / `pdf` や OpenReview の `forum` URL は自動正規化）。
- **選択から自動で簡素な解説、そのまま深掘りチャット**: PDF 上でテキストを選ぶと、自動で要点（3〜5 行）の解説が始まります（ヘッダーの「自動解説」スイッチで ON / OFF 切替可）。選択箇所ごとに独立したスレッドが作られ、クイック深掘りチップや自由入力で続けて質問できます。
- **文書全体への質問（NotebookLM 風ローカル RAG）**: 「文書全体に質問」スレッドから PDF 全体に対して質問できます。回答内の `[p.N]` バッジをクリックすると、左ペインの該当ページへ移動して根拠箇所をハイライトします（ズームや 90° 回転後も回転前 PDF 座標ベースで一致します）。存在しない引用 ID はリンク化しません。
- **Markdown と数式、思考プロセス表示**: GFM Markdown と LaTeX 数式（KaTeX）に対応。Qwen3 等の `<think>` / `reasoning_content` は折りたたみ表示します。
- **ローカル永続化**: PDF の SHA-256 をキーに、抽出チャンク、埋め込みベクトル、会話スレッドをブラウザ内 IndexedDB に保存します。

## 2 つの実行モード

### モード 1: ブラウザ単体（デフォルト、外部ソフト不要）

GitHub Pages 上でもそのまま動作する標準モードです。

- **エンジン**: `@mlc-ai/web-llm@0.2.89`（WebGPU と Web Worker でブラウザ内推論）
- **対応ブラウザ**: WebGPU 対応の Chrome、Edge、Safari など（Mac / Windows 共通）
- **収録モデル（10 種）**:
  - `Qwen3 4B`（推奨、VRAM 約 3.4 GB。簡素な初期解説時は `extra_body.enable_thinking: false` で高速化）
  - `Qwen3.5 2B / 4B / 9B`（約 2.2 GB / 3.8 GB / 6.3 GB）
  - `Gemma 4 E2B`（約 3.3 GB）、`Gemma 2 2B 日本語特化`（約 1.9 GB）
  - `Qwen2.5 3B`（思考なし・高速 約 2.4 GB / f32 互換 約 2.8 GB）
  - `Qwen3 1.7B`（約 2.0 GB）/ `Qwen3 8B`（約 5.6 GB）
- **RAG**: 追加設定不要で BM25（日本語バイグラム + 英数）検索が即座に動作します。初回のみモデルをダウンロードし、2 回目以降はブラウザキャッシュからオフライン起動します。

### モード 2: 大型ローカル LLM サーバ連携（ローカル起動時・任意）

Muse Glimmer 1.5（30B）や Qwen3.6 / 3.8、Gemma 4 26B などブラウザの WebGPU 上限を超える大型モデルを使いたい場合は、ローカルサーバを起動して設定モーダルの「ローカル LLM サーバ連携」から選択してください。

| サーバ | 既定アドレス | 備考 |
|---|---|---|
| LM Studio | `http://127.0.0.1:1234` | `/api/v1/models` からロード状況、コンテキスト長、Vision 対応を取得 |
| Ollama | `http://127.0.0.1:11434` | OpenAI 互換 `/v1` API |
| `llama-server` | `http://127.0.0.1:8080` | `llama.cpp` 付属サーバ |
| vLLM / Muse | `http://127.0.0.1:8000` | `vllm serve` や `muse-inference` 等 |

- `text-embedding-nomic-embed-text-v1.5` などのローカル Embedding モデルが利用可能な場合は、BM25 と重み付き RRF で統合するハイブリッド RAG に自動で昇格します（チャット生成中は Embedding を自動一時停止し、Auto-Evict 競合を防ぎます）。
- コンテキスト長の大きいモデル（例: 256k ctx）で「自動」モードを使うと長めの論文でも全文を毎ターン投入して待ち時間が伸びることがあります。応答速度を優先したい場合は RAG 検索モードを「ハイブリッド」または「BM25のみ」に切り替えてください。
- PDF 本文と会話は `127.0.0.1` のプロキシ経由またはブラウザ内のみで処理され、外部へは送信されません（WebLLM 初回モデルダウンロード時のみ Hugging Face / CDN から取得）。

## URL 読み込みの制約

- `arXiv`（`arxiv.org/pdf/2507.18072` など）は `access-control-allow-origin: *` を返すため、GitHub Pages 上からでもそのまま開けます。
- `ACM Digital Library`（`https://dl.acm.org/doi/10.1145/3793553` など）はサイト側の Cloudflare 保護や CORS 制限によりブラウザから直接取得できません。その場合はエラー表示のリンクから PDF を新しいタブで保存し、左ペインへドラッグ＆ドロップしてください。

## Chrome 拡張（軽量ランチャー）

閲覧中の論文タブや PDF リンクを 1 クリックで Read with LLM へ送る Manifest V3 ランチャー拡張を [`extension/`](extension/) に同梱しています（ビルド不要）。

- **主な機能**:
  - ツールバーのアイコン（または `Alt+Shift+R`）から現在タブの URL を判定して送信
  - `arXiv`（`abs` / `html` / `pdf`）と `OpenReview`（`forum` / `pdf`）を PDF URL へ自動正規化。`ACM DL` 等の保護サイトは「PDF ページを開く」と「アプリだけ開く」を提示
  - リンク / ページの右クリックメニュー（「Read with LLM で開く」）
  - 起動先を `Web版 (GitHub Pages)` / `ローカル開発 (:5173)` / `ローカル本番 (:4173)` / `カスタム URL`（`https:` または loopback の `http:`）で切替・保存
- **権限**: `activeTab` / `storage` / `contextMenus` の最小権限のみ（`host_permissions` なし、閲覧履歴の収集なし）
- **導入手順（Chrome / Edge / Arc / Brave）**:
  1. `chrome://extensions` を開き、右上の「デベロッパーモード」を ON にする
  2. 「パッケージ化されていない拡張機能を読み込む」をクリックする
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

`http://127.0.0.1:4173` で配信されます（`PORT` 環境変数で変更可能）。ローカルプロキシは `127.0.0.1` のみにバインドし、`Host` / `Origin` 検証、4 MiB ボディ上限、リダイレクト拒否、`webllm` への誤プロキシ拒否（HTTP 400）を行います。

### 検証コマンド

```bash
npm run typecheck    # クライアント + サーバの TypeScript 型チェック
npm test             # Vitest 単体テスト（8 ファイル / 277 テスト）
npm run build:pages  # GitHub Pages 向け静的ビルド
npm run build        # PDF.js アセット配置 + Vite ビルド + サーバビルド
```

## サンプル論文

デモとスクリーンショットには以下の公開プレプリントを使用しています。

- Fujimoto, Hadano, Nakamura, Arakawa, *C-AAE: A Compressive Anonymizing AutoEncoder for Privacy-Preserving Activity Recognition on Edge Devices*, *ACM Transactions on Computing for Healthcare*, Vol. 7, No. 30, pp. 1–26, 2026（DOI: https://dl.acm.org/doi/10.1145/3793553 ）
- Open Access プレプリント: https://arxiv.org/abs/2507.18072 （PDF: `https://arxiv.org/pdf/2507.18072`、18 ページ、4.49 MB）

## ライセンス

[MIT License](LICENSE) — Copyright (c) 2026 Yutaka Arakawa
