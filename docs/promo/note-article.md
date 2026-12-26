# 論文 PDF の気になる段落を選ぶと、右側で LLM が解説してくれるリーダーを作りました

論文 PDF の Abstract をドラッグで選ぶと、右のペインに 3〜5 行の解説が出て、末尾に `[p.1]` という引用バッジが付きます。バッジを押せば、左の PDF の該当箇所に戻ってハイライトされます。こういう 2 ペインの PDF リーダー「Read with LLM」を作って、GitHub Pages で公開しました。MIT ライセンスです。

https://wildriver.github.io/read-with-llm/

自分たちの論文をそのまま開く URL も用意しました。クリックすると、arXiv 版の PDF（18 ページ）が左ペインに読み込まれます。

https://wildriver.github.io/read-with-llm/?url=https://arxiv.org/pdf/2507.18072

【動画を挿入: `docs/promo/read-with-llm-demo.mp4`（1280×800、85 秒、3.7 MB）。キャプション「URL から論文を読み込み、選択箇所の解説、文書全体への質問、17 ページ目へのジャンプまで。推論は LM Studio 上の Gemma 4 26B」】

## 左で読み、右で聞く 2 ペイン構成

起動画面では、PDF ファイル、URL、サンプル論文のどれかを選びます。左ペインは `pdfjs-dist` 5.4.624 で描画していて、CMap、標準フォント、WASM をアプリ側に同梱しているので、日本語の PDF もオフラインで表示できます。

【画像を挿入: `docs/promo/screenshots/01-landing.png`。キャプション「起動画面。URL 入力とサンプル論文ボタン」】

テキストを選ぶと自動で簡潔な解説が始まり、選択箇所ごとに別のスレッドが立ちます。「もっと詳しく」「具体例で」のチップか自由入力で、同じスレッドの中で質問を続けられ、数式は KaTeX で表示されます。

【画像を挿入: `docs/promo/screenshots/02-selection-explain.png`。キャプション「C-AAE の Abstract を選択すると、自動で解説が始まり `[p.1]` の引用が付く」】

【画像を挿入: `docs/promo/screenshots/03-deep-dive-chat.png`。キャプション「ADPCM について続けて質問したところ。数式と `[p.5]`、`[p.1, 6]`、`[p.11]` の引用」】

## ブラウザだけで動くモードと、ローカルサーバにつなぐモード

デフォルトはブラウザ単体のモードで、`@huggingface/transformers` 4.3.2（Transformers.js v4）を使い、WebGPU と Web Worker でブラウザの中で推論します。外部ソフトは要りません。最初は `@mlc-ai/web-llm` 0.2.89 で作っていて、Qwen3 4B を推奨に 10 モデルを収録していました。乗り換えたのは、画像を読ませたかったからです。WebLLM のプリビルト一覧（173 モデル）を見ると、VLM（`ModelType.VLM`）は `Phi-3.5-vision-instruct` の 1 つだけでした。Transformers.js v4 なら、Qwen3.5 や Gemma 4 のような Vision-Language Model をそのままブラウザで動かせます。量子化は `q4f16` で、GPU が `shader-f16` に対応していなければ `q4` に自動で切り替えます。

収録したのは Vision 対応の 5 モデルで、コンテキストはどれも 8,192 トークンです。推奨は `Qwen3.5 4B`（`onnx-community/Qwen3.5-4B-ONNX-OPT`、ダウンロード約 2.9 GB）。軽いものなら `Qwen3.5 2B`（約 1.5 GB）と `Qwen3.5 0.8B`（約 0.6 GB）、Gemma 4 系は `Gemma 4 E2B`（約 3.3 GB）と `Gemma 4 E4B`（約 5.0 GB）を選べます。モデルのダウンロードは初回だけで、2 回目以降はキャッシュから起動します。文書全体への質問に使う RAG は、BM25（日本語のバイグラムと英数字）で検索するので、追加の設定なしですぐ動きます。

もう一つは、LM Studio（`:1234`）、Ollama（`:11434`）、`llama-server`（`:8080`）、vLLM（`:8000`）につなぐモードです。Muse Glimmer 1.5 のような、ブラウザの WebGPU には載らない大きなモデルを使うためのもので、リポジトリを手元に clone して `npm install` と `npm run dev` で起動します。`text-embedding-nomic-embed-text-v1.5`（84 MB）のような埋め込みモデルがロードされていれば、BM25 と埋め込み検索を重み付き RRF で統合するハイブリッド RAG に自動で切り替わります。

なお、動画とここまでのスクリーンショットはこちらのモードで撮りました。M4 Max（128 GB）の LM Studio で `gemma-4-26b-a4b-it`（17.99 GB、ロード約 20 秒）と nomic の埋め込みモデル（84.11 MB、ロード 0.8 秒）を動かしています。GitHub Pages を開いてすぐ使えるブラウザ単体モードとは、モデルの大きさが違います。ただし次の節の数式解説のスクリーンショットだけは、実際にブラウザ単体モードで動かして撮りました。

【画像を挿入: `docs/promo/screenshots/05-settings.png`。キャプション「設定画面。ブラウザ単体（Transformers.js / VLM）と LM Studio 連携を切り替える」】

## 数式や図を囲んで VLM に解説させる

テキストとして選べない数式や図も、聞けるようにしました。PDF ツールバーのボタンで囲むモードに切り替えるか、`Option`（Windows では `Alt`）を押しながらドラッグして、数式、図、表を矩形で囲みます。囲んだ範囲は最大 1024px の高解像度画像として切り出し（PNG で、約 260 KB を超えるときは JPEG）、VLM に送ります。送るのは画像だけではありません。同じページの本文テキストと RAG の抜粋も添えるので、記号の定義まで論文に沿って解説できます。ローカルサーバのモード（LM Studio の Gemma 4 26B など）でも操作は同じで、Vision に対応していないモデルを選んでいるときは、送信前に案内が出ます。

C-AAE の 6 ページ目にある ADPCM の更新式 `s_t = α s_{t-1} + (1 - α) β |Δz_{t-1}|, 0 < α < 1` で、実際にブラウザの WebGPU で試しました。モデルはブラウザ単体の `Qwen3.5 4B`（初回ダウンロード 2.88 GB）です。`465×91` px（約 12.7 KB）の切り出しから記号を読み取り、LaTeX 付きの日本語で解説してくれました。`p.6` バッジを押すと元の数式の矩形へジャンプしてハイライトし、位置も合っていました。

ただ、4B の量子化モデルなので、「信号が大きな変動があるときは細かく、小さなときは粗く」と、粗い細かいの向きを逆に答えた箇所もありました。ちなみに、テキストだけで文書全体に質問したときは、低分散の領域で細かく、高分散の領域で粗く、と正しく返ってきています。精密な数式の読解はローカルの大きな VLM（Gemma 4 26B など）に切り替える。この使い分けが現実的だと思います。

【画像を挿入: `docs/promo/screenshots/07-region-vlm.png`。キャプション「数式や図を囲むモードで 6 ページ目の ADPCM 更新式を選択。ブラウザ単体の Qwen3.5 4B（Transformers.js / WebGPU）で LaTeX 付き解説と該当箇所ハイライト」】

## C-AAE 論文に全体の質問をしてみた

題材には、研究室の C-AAE 論文を使いました。ウェアラブルのセンサーデータを匿名化しつつ圧縮する手法の論文です。arXiv 版を読み込むと 18 ページ、4.49 MB で、141 チャンクに分割されました。

「MotionSense と PAMAP2 での評価結果や結論はどこに書いてありますか？」と聞くと、CNN での実験の数値が返ってきました。活動認識の Mean F1 は 0.883（AAE は 0.903）、ユーザー認識の精度は 0.0732（AAE は 0.259）。後者は個人を当てられてしまう割合なので、低いほどプライバシーが守られています。活動認識をわずかに譲って、個人の特定をかなり抑えた、という結果が数値で出てきたわけです。7 章 Conclusion を指す `[p.17]` をクリックすると、 17 ページ目の段落がハイライトされました。

【画像を挿入: `docs/promo/screenshots/04-rag-citation-jump.png`。キャプション「`[p.17]` をクリックすると、7 章 Conclusion の段落へジャンプしてハイライト」】

## 実際に動かして分かったこと

一つ目は速さです。コンテキストが 262,144 トークンあるモデルで RAG モードを「自動」にしておくと、18 ページの全文が収まってしまうので、毎ターン全文を入れてプリフィルの待ち時間が出ました。「ハイブリッド」に切り替えて上位 6 チャンクだけを渡すようにしたら、応答がはっきり速くなりました。85 秒の動画に選択解説から `[p.17]` へのジャンプまで収まったのは、この切り替えのおかげです。長いコンテキストがあるなら全部入れればいい、とは限らないようです。

二つ目は引用です。LLM が `[S16]` という、存在しない根拠 ID を堂々と出してきた場面がありました（笑）。知らない ID はリンクにせず、ただの文字として残す処理を入れていたので、ジャンプできたのは `[p.1]`、`[p.5]`、`[p.10]`、`[p.17]` のような正しい引用だけでした。ハイライトの位置は回転前の PDF 座標で持っているので、ズームしても 90° 回転してもずれません。

## ACM DL は開けず、arXiv は開けた

URL からの読み込みは、相手のサイトしだいです。ACM DL の PDF（10.1145/3793553）は Cloudflare のチャレンジで HTTP 403 が返り、さらにブラウザの CORS 制限もあるので、URL からは読めませんでした。同じ論文の arXiv 版は HTTP 200 で `access-control-allow-origin: *` が付いていて、`?url=` に渡すだけで GitHub Pages からそのまま開けました。

## Chrome 拡張は、URL を送るだけのランチャーにした

Chrome 拡張を考えたとき、最初に浮かんだのは全部入りの形でした。Side Panel と `host_permissions` を使えば、今見ているタブと連携しやすくなり、ACM DL のような保護のあるサイトにも届きやすくなるはずです。

ただ、Chrome 内蔵の PDF ビューアの中身（テキスト選択の DOM）は、拡張のコンテンツスクリプトから直接いじりにくいです。推論を拡張の Service Worker に持たせる手もありますが、MV3 の Service Worker はアイドルになると止められます。数 GB の WebGPU モデルを抱えたまま待たせるには向いていないと思います。

なので、全部を拡張に入れるのはやめて、開いている論文の URL を Read with LLM の `?url=` に送るだけの MV3 ランチャー拡張を作り、リポジトリの `extension/` に入れました。ビルドは要りません。ストアを通さずに使うなら、`chrome://extensions` でデベロッパーモードを ON にして、`extension` フォルダを読み込むだけです。権限は `activeTab`、`storage`、`contextMenus` の 3 つで、`host_permissions` は要求しません。

起動の方法は、ツールバーのアイコン、`Alt+Shift+R`、リンクやページの右クリックメニューの 3 通りです。arXiv の abs ページや OpenReview の forum ページを開いていれば、PDF の URL に直してから送ります。ACM DL、IEEE Xplore、Springer のような保護サイトでは、PDF を保存して左ペインにドロップしてください、という案内を出すようにしました（前の節の 403 がそのまま理由です）。送り先は、Web 版（GitHub Pages）、ローカルの `:5173`（`npm run dev`）と `:4173`（`npm start`）、任意の URL から選べるので、LM Studio につないだ手元の版にもそのまま飛べます。アイコンは SVG で一枚描いて、拡張とアプリの favicon で同じものを使っています。

【画像を挿入: `docs/promo/screenshots/06-extension-popup.png`。キャプション「Chrome 拡張のポップアップ。arXiv の abs ページは PDF の URL に直して開き、ACM DL では保護サイトの案内を出す」】

Chrome ウェブストアにも申請しました。いまは初回審査の待ち状態で、通過したら自動で公開される設定にしてあります。審査が終われば、次の URL から普通の拡張と同じようにインストールできます。

https://chromewebstore.google.com/detail/kbkjohlkhgipdkjpbkpaiolkkeheaokb

## 技術スタックとこれから

React 19、TypeScript、Vite 8、Tailwind CSS v4 で作っていて、単体テストは 9 ファイル、270 件が通っています。サーバ連携用のプロキシは素の Node の HTTP サーバで、`127.0.0.1` にだけバインドします。今の版でできるのは、テキスト選択、数式や図の矩形選択、簡易 RAG までです。複数の PDF をまたぐ検索はまだありません。

- 公開ページ: https://wildriver.github.io/read-with-llm/
- リポジトリ: https://github.com/wildriver/read-with-llm
- Chrome 拡張: https://chromewebstore.google.com/detail/kbkjohlkhgipdkjpbkpaiolkkeheaokb
- 題材の論文: Fujimoto, Hadano, Nakamura, Arakawa, "C-AAE: A Compressive Anonymizing AutoEncoder for Privacy-Preserving Activity Recognition on Edge Devices," ACM Transactions on Computing for Healthcare, Vol. 7, No. 30, pp. 1–26, 2026. https://dl.acm.org/doi/10.1145/3793553 （arXiv 版: https://arxiv.org/abs/2507.18072）

---

## 公開前チェック（申し送り。公開時にこの節は削除）

- 【動画を挿入】と【画像を挿入】の 8 箇所を、note のエディタで実ファイルに差し替える。キャプションはそのまま使える。
- Chrome ウェブストアの掲載が審査を通って公開されたか、上の URL を開いて確かめてから記事を出す。公開済みなら、本文の「初回審査の待ち状態で、通過したら自動で公開される設定にしてあります。審査が終われば、」のくだりを「公開されています。」程度に書き換える。
- C-AAE の数値（F1 0.883 対 0.903、0.0732 対 0.259）はツールの回答として引いたもので、MotionSense と PAMAP2 のどちらの結果かは本文で特定していない。公開前に論文の表と照合しておくとよい。
- arXiv 版の著者欄は 3 名で、ACM 版の書誌（4 名）と異なる。書誌は ACM 版に合わせた。
- 数式を囲む節の「粗い細かいの向きを逆に答えた」は、ブラウザ単体の Qwen3.5 4B で実際に動かして確かめた結果。画像だけの解説の一文で起きたことなので、書き換えずに残す。
- 応答時間は計測していないので、「はっきり速くなった」以上の倍率は書いていない。
