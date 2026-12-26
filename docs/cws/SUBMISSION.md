# Chrome Web Store 公開・審査提出ガイド

Developer Console: https://chrome.google.com/webstore/devconsole
（`qubiquitous@gmail.com` でログインして作業してください）

---

## 1. アップロードする ZIP ファイル

```bash
npm run pack:extension
```

生成先: `/Users/yutaka/Projects/read-with-llm/dist-extension/read-with-llm-launcher-v0.1.0.zip`

含まれるのは実行に必要な 10 ファイルのみです（`manifest.json`, `background.js`, `url-utils.js`, `popup.html`, `popup.css`, `popup.js`, `icons/icon-{16,32,48,128}.png`）。`.d.ts` や `README*.md`、`icon.svg` は自動除外されています。

---

## 2. ストア掲載情報（Store Listing）

### 基本項目

| 項目 | 入力値 |
| --- | --- |
| **Title / 名前** | `Read with LLM Launcher`（`manifest.json` から自動反映） |
| **Category / カテゴリ** | `Productivity`（仕事効率化） |
| **Language / 言語** | `Japanese`（日本語）※必要に応じて English も追加 |
| **Official URL / 公式 URL** | `https://wildriver.github.io/read-with-llm/` |
| **Homepage URL** | `https://github.com/wildriver/read-with-llm` |
| **Support URL / サポート URL** | `https://github.com/wildriver/read-with-llm/issues` |

### Summary / 概要（132 文字以内）

**日本語（そのままコピペ可・66 文字）:**
```
閲覧中の論文ページや PDF リンクを 1 クリックで Read with LLM へ送る軽量ランチャー。arXiv 自動変換・右クリック対応。
```

**English (109 chars):**
```
One-click lightweight launcher sending papers & PDF links to Read with LLM. arXiv auto-normalize & minimal permissions.
```

### Detailed Description / 詳細説明（日本語）

```
閲覧中の論文ページや PDF リンクを、1 クリックで 2 ペイン ローカル LLM PDF リーダー「Read with LLM」へ送る超軽量の Manifest V3 ランチャー拡張機能です。

■ 主な機能
・ツールバーアイコン、またはショートカットキー（Alt+Shift+R / macOS は Option+Shift+R）から現在タブの URL を自動判定して送信
・arXiv（abs / html / pdf）および OpenReview（forum / pdf）を直接 PDF URL へ自動正規化
・ACM Digital Library / IEEE Xplore / Springer / ScienceDirect / Nature 等の保護サイトを自動判定し、「PDF ページを開く」「アプリだけ開く」を案内
・リンク上およびページ上の右クリックメニューから Read with LLM で直接起動
・起動先を Web 版（GitHub Pages / WebGPU 単体動作）・ローカル開発（127.0.0.1:5173）・ローカル本番（127.0.0.1:4173）・カスタム URL で切り替え可能（chrome.storage.sync で自動保存）

■ Read with LLM 本体について
左ペインで PDF を読み、気になる段落を選択すると右ペインで LLM が即座に簡素な解説を生成します。そのままチャットでの深掘りや、文書全体に対する RAG 質問と [p.N] 引用ページジャンプにも対応しています。

・Web 版（インストール不要 / Transformers.js + WebGPU）: https://wildriver.github.io/read-with-llm/
・ソースコード（MIT License）: https://github.com/wildriver/read-with-llm

■ プライバシーと最小権限
使用する権限は activeTab / storage / contextMenus の 3 つのみです。host_permissions は要求せず、閲覧履歴や PDF 内容、チャット履歴の収集・外部送信は一切行いません。
```

### Detailed Description（English appendix / optional localization）

```
A lightweight Manifest V3 launcher that sends the active paper tab or any PDF link to "Read with LLM" — a 2-pane local-LLM PDF reader with citation-jump RAG — in one click.

Key Features:
- Toolbar popup or shortcut (Alt+Shift+R / Option+Shift+R on macOS) prefills the current tab URL
- Automatically normalizes arXiv (abs / html / pdf) and OpenReview (forum / pdf) links to direct PDF URLs
- Detects protected publisher sites (ACM DL, IEEE Xplore, Springer, ScienceDirect, Nature) and offers fallback buttons
- Right-click context menus for links and pages
- Switch launch target between Web App (GitHub Pages / standalone WebGPU), Local dev (:5173), Local prod (:4173), or a custom HTTPS/loopback URL

Privacy & Minimal Permissions:
Uses only activeTab, storage, and contextMenus. Zero host_permissions, no background browsing monitoring, and no data collection.
```

---

## 3. 画像アセット（`docs/cws/`）

| ストア欄 | ファイル | 仕様 |
| --- | --- | --- |
| **Store icon** | `docs/cws/store-icon-128.png` | 128×128 RGBA PNG（96px 本体＋16px 透過余白） |
| **Screenshot 1** | `docs/cws/screenshot-01-popup-1280x800.png` | 1280×800 RGB PNG（ポップアップ 2 状態） |
| **Screenshot 2** | `docs/cws/screenshot-02-selection-1280x800.png` | 1280×800 RGB PNG（選択テキスト自動解説） |
| **Screenshot 3** | `docs/cws/screenshot-03-rag-jump-1280x800.png` | 1280×800 RGB PNG（文書 RAG・`[p.17]` ジャンプ） |
| **Small promo tile** | `docs/cws/promo-small-440x280.png` | 440×280 RGB PNG |
| **Marquee promo tile** | `docs/cws/promo-marquee-1400x560.png` | 1400×560 RGB PNG |

---

## 4. プライバシー慣行（Privacy Practices）

Google 審査チームが英語で読むため、理由文は英語がスムーズです。

### Single purpose description（単一目的）
```
Reads the URL of the active paper tab or clicked link upon user action and opens it in the Read with LLM web application (via ?url=) for PDF reading and AI explanation.
```

### Permission justifications（権限の正当性）

- **`activeTab`**:
```
Reads the current tab URL only when the user explicitly clicks the toolbar icon or presses the shortcut, solely to prefill the launcher URL input. Never runs automatically in the background.
```

- **`storage`**:
```
Stores only the user's preferred Read with LLM launch target (GitHub Pages preset, local loopback preset, or custom HTTPS/loopback URL) using chrome.storage.sync.
```

- **`contextMenus`**:
```
Adds right-click context menu entries ("Open link / page in Read with LLM") so users can launch paper links directly without copying URLs manually.
```

### Remote code（リモートコード）
- **No, I am not using Remote code** を選択

### Data usage（データ使用の開示）
- 収集・利用項目のチェックボックスは **すべて未選択**
- 下部の **3 つの Limited Use 認証チェックボックス** をすべて ON にする

### Privacy policy URL（プライバシーポリシー URL）
```
https://github.com/wildriver/read-with-llm/blob/main/PRIVACY.md
```

---

## 5. 公開範囲（Distribution）

- まず note 読者・研究室向けに限定共有したい場合: **Unlisted（限定公開）**
- 検索から誰でも見つけられるようにする場合: **Public（公開）**
- 審査中は **Submit for review** 後に通常数時間〜2〜3 営業日で完了します（`host_permissions` なしのため比較的スムーズです）。
