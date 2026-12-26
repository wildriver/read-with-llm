# Privacy Policy / プライバシーポリシー

**Last updated / 最終更新日**: 2026-12-26

This policy applies to **Read with LLM Launcher** (Chrome extension) and the **Read with LLM** web application (`https://wildriver.github.io/read-with-llm/`).

本ポリシーは、Chrome 拡張機能 **Read with LLM Launcher** および Web アプリケーション **Read with LLM**（`https://wildriver.github.io/read-with-llm/`）に適用されます。

---

## 日本語

### 1. 収集しないデータ

Read with LLM Launcher および Read with LLM は、ユーザーの個人情報、閲覧履歴、入力した論文 URL、PDF 本文、チャット履歴を開発者のサーバーや第三者の解析・広告サービスへ送信、収集、保存、販売しません。開発者はバックエンドサーバーやトラッキングツールを運用していません。

### 2. Chrome 拡張機能の権限と利用目的

| 権限 | 利用目的 |
| --- | --- |
| `activeTab` | ユーザーがツールバーアイコンまたはショートカットを押した瞬間にのみ、現在のタブの URL を読み取ってポップアップの入力欄へ自動入力するため |
| `storage` | ユーザーが選択した起動先設定（Web 版 / ローカル `:5173` / ローカル `:4173` / カスタム URL）のみを `chrome.storage.sync` に保存するため |
| `contextMenus` | ページ上およびリンク上の右クリックメニューに「Read with LLM で開く」項目を追加するため |

`host_permissions` は一切要求しません。バックグラウンドでの閲覧監視も行いません。

### 3. PDF 本文と LLM 推論の取り扱い

- **ブラウザ単体モード（Transformers.js / WebGPU）**: PDF の解析、BM25 検索、VLM/LLM 推論、および IndexedDB キャッシュ（チャンク・埋め込み・会話履歴）はすべてユーザーのブラウザ内のみで完結します。初回モデルロード時のみ、モデル配布元（Hugging Face / CDN）からモデルファイルを取得します。
- **ローカル LLM サーバ連携モード**: ローカル起動時（`npm run dev` / `npm start`）に限り、`127.0.0.1` のみへ接続して推論を行います。外部への送信はありません。
- **URL 読み込み**: ユーザーが指定した論文 URL に対して、ユーザーのブラウザから直接 PDF を取得します。

### 4. お問い合わせ

プライバシーに関するご質問は、GitHub リポジトリの Issues までご連絡ください。
https://github.com/wildriver/read-with-llm/issues

---

## English

### 1. Data We Do Not Collect

Neither **Read with LLM Launcher** nor **Read with LLM** collects, transmits, stores on developer servers, sells, or shares personal data, browsing history, paper URLs, PDF contents, or chat transcripts. We operate no backend analytics, tracking, or advertising services.

### 2. Chrome Extension Permissions

| Permission | Purpose |
| --- | --- |
| `activeTab` | Reads the active tab URL **only** when the user explicitly clicks the extension icon or presses the shortcut, solely to prefill the launcher input |
| `storage` | Saves only the user's chosen launch target (`Web App`, `Local :5173`, `Local :4173`, or `Custom URL`) via `chrome.storage.sync` |
| `contextMenus` | Adds "Open in Read with LLM" entries to the right-click menu for links and pages |

The extension requests **no `host_permissions`** and never monitors browsing activity in the background.

### 3. PDF Processing & LLM Inference

- **Browser Standalone Mode (Transformers.js / WebGPU)**: PDF rendering, BM25 indexing, VLM/LLM inference, and IndexedDB caching (chunks, embeddings, chat threads) run exclusively inside the user's browser. External network access occurs only when downloading model weights from the model host (Hugging Face / CDN) on first load.
- **Local LLM Server Mode**: When running locally (`npm run dev` / `npm start`), requests go strictly to loopback (`127.0.0.1`) servers with no external transmission.
- **Direct URL Loading**: PDFs opened by URL are fetched directly by the user's browser from the target site.

### 4. Contact

For privacy questions or requests, please open an issue on GitHub:
https://github.com/wildriver/read-with-llm/issues
