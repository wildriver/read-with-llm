# Read with LLM

PDF を左ペインで読みながら、選択箇所の簡素な解説・深掘りチャット・文書全体への質問（ローカル簡易 RAG + 引用ページジャンプ）を右ペインで行える 2 ペイン PDF リーダーです。

**ブラウザ単体（WebLLM / WebGPU）** を標準とし、Mac / Windows とも追加ソフトなしで動作します。さらに、**Muse Glimmer 1.5（30B）** や **Qwen3.6 / 3.8**、**Gemma 4 26B** などの大型モデルを使いたいときは、設定画面から **LM Studio / Ollama / `llama-server` / vLLM** へそのまま切り替えられます。

## 主な機能

- **リサイズ可能な 2 ペイン構成**: 左に PDF リーダー（`pdfjs-dist` v5、CMap・標準フォント同梱で日本語 PDF をオフライン表示）、右に解説＆チャット。
- **選択 → 自動で簡素な解説 → 深掘りチャット**: PDF 上でテキストを選ぶと、自動で要点（3〜5 行）から解説を開始します（ヘッダーの「自動解説」スイッチで ON / OFF 切替可）。選択箇所ごとに独立したスレッドが作られ、クイック深掘りチップや自由入力で続けて質問できます。
- **文書全体への質問（NotebookLM 風ローカル RAG）**: 「文書全体に質問」スレッドから PDF 全体に対して質問できます。回答内の `[p.N]` バッジをクリックすると、左ペインの該当ページへ移動して根拠箇所をハイライトします（ズーム・90° 回転時も座標がずれません）。
- **Markdown・数式・思考プロセス表示**: GFM Markdown と LaTeX 数式（KaTeX）に対応。Qwen3 等の `<think>` / `reasoning_content` は折りたたみ表示します。
- **ローカル永続化**: PDF の SHA-256 をキーに、抽出チャンク・埋め込みベクトル・会話スレッドをブラウザ内 IndexedDB に保存します。

## 2 つの実行モード

### モード 1: ブラウザ単体（デフォルト・外部ソフト不要）

- **エンジン**: `@mlc-ai/web-llm`（WebGPU + Web Worker でブラウザ内推論）
- **対応ブラウザ**: WebGPU 対応の Chrome / Edge / Safari など（Mac / Windows 共通）
- **内蔵モデル候補**（初回のみモデルをダウンロードし、2 回目以降はキャッシュからオフライン起動）:
  - `Qwen3 4B`（推奨・約 3.4 GB、`extra_body.enable_thinking: false` で簡素な初期解説を高速化）
  - `Qwen3.5 2B / 4B / 9B`
  - `Gemma 4 E2B` / `Gemma 2 2B 日本語特化`
  - `Qwen2.5 3B`（思考なし・高速 / `f32` 互換版）
  - `Qwen3 1.7B` / `Qwen3 8B`
- **RAG**: 追加設定不要で BM25（日本語バイグラム＋英数）検索が即座に動作します。コンテキスト上限に収まる短い PDF は全文投入も自動選択します。

### モード 2: 大型ローカル LLM サーバ連携（任意）

Muse Glimmer 1.5（30B）や Qwen3.6 / 3.8、Gemma 4 26B などブラウザの WebGPU 上限を超える大型モデルを使いたい場合は、ローカルサーバを起動して設定モーダルの「ローカル LLM サーバ連携」から選択してください。

| サーバ | 既定アドレス | 備考 |
|---|---|---|
| LM Studio | `http://127.0.0.1:1234` | `/api/v1/models` からロード状況・コンテキスト長・Vision 対応を取得 |
| Ollama | `http://127.0.0.1:11434` | OpenAI 互換 `/v1` API |
| `llama-server` | `http://127.0.0.1:8080` | `llama.cpp` 付属サーバ |
| vLLM / Muse | `http://127.0.0.1:8000` | `vllm serve` や `muse-inference` 等 |

- `text-embedding-nomic-embed-text-v1.5` などのローカル Embedding モデルが利用可能な場合は、**BM25 + Embedding のハイブリッド RAG（重み付き RRF）** に自動でアップグレードされます（チャット生成中は Embedding 処理を自動一時停止し、Auto-Evict 競合を防ぎます）。
- PDF 本文は `127.0.0.1` のプロキシ経由またはブラウザ内のみで処理され、外部へは送信されません（WebLLM 初回モデルダウンロード時のみ Hugging Face / CDN から取得）。

## セットアップと起動（macOS / Windows 共通）

前提: **Node.js 22 以上**

```bash
npm install
npm run dev
```

ブラウザで `http://127.0.0.1:5173` を開きます。`npm install` 時に `scripts/copy-pdfjs-assets.mjs` が実行され、日本語 PDF 表示に必要な CMap / 標準フォント / WASM が `public/pdfjs/` に自動配置されます。

### 本番ビルドと起動

```bash
npm run build
npm start
```

`http://127.0.0.1:4173` で配信されます（`PORT` 環境変数で変更可能）。ローカルプロキシは `127.0.0.1` のみにバインドし、`Host` / `Origin` 検証・サイズ制限・リダイレクト拒否・`webllm` への誤プロキシ拒否を行います。

### 開発・検証コマンド

```bash
npm run typecheck   # クライアント + サーバの TypeScript 型チェック
npm test            # Vitest 単体テスト
npm run build       # PDF.js アセット配置 + Vite ビルド + サーバビルド
```

## 制約と補足

- 初版（v1）はテキスト選択解説と簡易 RAG に集中しており、図・表・数式の矩形範囲選択による VLM 画像解説や複数 PDF 横断検索は未対応です。
- WebGPU 非対応ブラウザでは、設定画面から LM Studio / Ollama 等のローカルサーバへ切り替えて利用してください。
- ブラウザ単体モードでは初回にモデルデータ（約 1.9〜6.4 GB）のダウンロードが発生するため、空きストレージと WebGPU メモリに余裕があるモデルを選択してください。
