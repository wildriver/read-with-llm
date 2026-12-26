# Read with LLM Launcher（Chrome 拡張機能）

**日本語** | [English](README.en.md)

閲覧中の論文ページや PDF リンクを 1 クリックで **Read with LLM** へ送る、超軽量の Manifest V3 ランチャー拡張機能です。

![Read with LLM Launcher ポップアップ（arXiv タブと ACM DL タブの表示例）](../docs/promo/screenshots/06-extension-popup.png)

## 特徴と設計方針

- **ビルド不要の静的構成**: HTML / CSS / ES Modules のみで構成されており、`npm run build` なしでそのまま読み込めます。
- **URL 受け渡しに特化した軽量ランチャー**: 現在のタブ URL やリンク先 URL を正規化し、`?url=...` クエリパラメータ付きで Read with LLM を新しいタブで開きます。
- **最小権限・プライバシー重視**: 使用する権限は `activeTab`、`storage`、`contextMenus` のみです。`host_permissions` は一切要求せず、閲覧履歴の収集や外部送信も行いません。
- **なぜランチャー型なのか**: Read with LLM 本体は WebGPU 上で数 GB 規模の VLM/LLM モデル（Transformers.js v4）や PDF.js・IndexedDB を動作させます。これらを MV3 の Service Worker（アイドル時に自動終了する制約あり）やポップアップ内に閉じ込めるよりも、拡張機能は軽量な入口に徹し、閲覧・推論は通常のブラウザタブ上のアプリ本体へ委ねる方が高速・安定・安全に動作します。

## インストール方法（Chrome / Edge / Arc / Brave）

### 方法 1: Chrome ウェブストアからインストール

- https://chromewebstore.google.com/detail/read-with-llm-launcher/kbkjohlkhgipdkjpbkpaiolkkeheaokb

### 方法 2: リポジトリから手動読み込み（開発者向け）

1. このリポジトリをローカルへ取得します（`git clone` または ZIP 展開）。
2. ブラウザのアドレスバーで拡張機能管理ページを開きます。
   - Chrome / Arc: `chrome://extensions`
   - Edge: `edge://extensions`
   - Brave: `brave://extensions`
3. 画面右上の **「デベロッパー モード」** を ON にします。
4. **「パッケージ化されていない拡張機能を読み込む」** をクリックし、リポジトリ内の `extension` フォルダを選択します。
5. 必要に応じて、ブラウザ右上のパズルアイコンから **Read with LLM Launcher** をツールバーにピン留めします。

## 使い方

### 1. ツールバーアイコン / ショートカットから開く

- 論文ページを開いた状態でツールバーのアイコンをクリックするか、**`Alt+Shift+R`**（macOS では `Option+Shift+R`）を押してポップアップを開きます。
  - ショートカットキーは `chrome://extensions/shortcuts` から変更できます。
- 現在のタブの URL が自動入力され、読み込み可否と変換後 PDF URL がリアルタイムに表示されます。
- URL 入力欄で `Enter` キーを押すか、**「Read with LLM で開く」** をクリックすると新しいタブで論文が開きます。
- 論文以外のページや空欄のときは、**「サンプル論文で試す（C-AAE / arXiv:2507.18072）」** ボタンから 1 クリックで動作確認できます。

### 2. 右クリックメニュー（コンテキストメニュー）から直接開く

- 論文へのリンク上、または論文ページ上で右クリックし、コンテキストメニューから Read with LLM で直接起動できます。

### 3. 起動先の切り替え

ポップアップ下部の **「起動先」** から、用途に合わせて接続先を切り替えられます（設定は `chrome.storage.sync` に自動保存されます）。

| 起動先 | 接続 URL | 用途 |
|---|---|---|
| **Web版** | `https://wildriver.github.io/read-with-llm/` | インストール不要・ブラウザ単体（Transformers.js / VLM） |
| **ローカル :5173** | `http://127.0.0.1:5173/` | 開発サーバ起動時（`npm run dev`・LM Studio / Ollama 連携） |
| **ローカル :4173** | `http://127.0.0.1:4173/` | 本番ローカル起動時（`npm start`） |
| **カスタム** | 任意の `https://` またはローカル `http://` URL | 独自ホスティング先や任意ポートへの接続 |

## 対応サイトと保護サイト

### 直接読み込みに対応（自動正規化含む）

- **arXiv**: `arxiv.org/abs/...`、`arxiv.org/html/...`、`arxiv.org/pdf/...` を自動で PDF URL へ正規化して開きます。
- **OpenReview**: `openreview.net/forum?id=...` を対応する PDF URL へ正規化します。
- **公開 PDF リンク**: CORS 取得が許可されている直接の `.pdf` URL に対応します。

### 保護サイト（要ダウンロード＆ドロップ）

以下の出版社サイト等は、Cloudflare 等のボット対策・認証・CORS 制限によりブラウザから直接 PDF を取得できません。

- **ACM Digital Library** (`dl.acm.org`)
- **IEEE Xplore** (`ieeexplore.ieee.org`)
- **Springer** (`link.springer.com`)
- **ScienceDirect** (`sciencedirect.com`)
- **Nature** (`nature.com`)

これらのページでポップアップを開くと保護サイトである旨の案内と、**「PDF ページを開く」**・**「アプリだけ開く」** ボタンが表示されます。PDF をブラウザで保存したうえで、Read with LLM の左ペインへドラッグ＆ドロップしてご利用ください。
