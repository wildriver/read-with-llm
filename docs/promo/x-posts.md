# X 投稿案: Read with LLM

X では日本語 1 文字が 2 カウントになるため、通常アカウントで 1 投稿に入るのは全角 140 字までです。パターン A のメイン投稿（依頼どおり 200〜260 字）は X Premium の長文投稿が前提になります。パターン B は全ツイートを 140 字以内に収めたので、どのアカウントでもそのまま投稿できます。URL は 1 本 23 カウントで計算されます。

---

## パターン A（推奨）: 単発投稿＋リプライ 2 本

### メイン投稿（動画 `docs/promo/read-with-llm-demo.mp4` を添付、URL なし）

```
論文PDFの気になる段落をドラッグすると、右側でLLMが3〜5行で解説してくれるリーダーを作りました。

回答の [p.17] みたいな引用を押すと、左のPDFの該当段落へ飛んでハイライトします。数式や図を囲んで解説させることもできます。

素のブラウザ（WebGPU）だけでも動き、大きいモデルを使いたいときはLM StudioやOllamaに切り替えられます。

動画は自分たちのC-AAE論文（18ページ）で試した85秒。推論はM4 Max上のLM Studio（Gemma 4 26B）です。
```

### リプライ 1（試す URL）

```
ブラウザで開くだけで試せます（MITライセンス）。
https://wildriver.github.io/read-with-llm/

C-AAE論文をそのまま開くURL
https://wildriver.github.io/read-with-llm/?url=https://arxiv.org/pdf/2507.18072

解説を始めるには、Mac / WindowsのChromeやEdgeなどWebGPU対応ブラウザと、初回のモデルダウンロードが必要です。
```

### リプライ 2（リポジトリ、Chrome 拡張、記事）

```
コードはこちら。React 19とTransformers.js v4で、単体テスト270件。
https://github.com/wildriver/read-with-llm

論文URLを送るだけのChrome拡張も作りました（ストア審査中）。
https://chromewebstore.google.com/detail/kbkjohlkhgipdkjpbkpaiolkkeheaokb

262Kコンテキストで全文を入れたら遅かった話はnoteに。
【note 記事の URL】
```

---

## パターン B: 5 連スレッド

### 1/5（動画 `docs/promo/read-with-llm-demo.mp4` を添付）

```
論文PDFを読みながら、選んだ段落をその場でLLMに解説させるリーダーを作りました。

左でPDF、右で解説とチャット。回答の [p.17] を押すと、根拠の段落へ飛びます。

動画の推論はM4 Max上のLM Studio（Gemma 4 26B）です🧵
```

### 2/5

```
題材は自分たちのC-AAE論文（arXiv版18ページ、141チャンク）。

「評価結果や結論はどこ？」と聞くと、活動認識F1 0.883（AAEは0.903）、個人を当てる精度0.0732（AAEは0.259）を返し、7章の [p.17] へ案内してくれました。
```

### 3/5

```
動かし方は2通り。

ブラウザ単体ならTransformers.js v4で推論。Qwen3.5 4BなどVLM 5モデルで、数式や図を囲んで解説もできる。
大きいモデルはLM Studio等につなぐ。

262Kコンテキストで毎回全文を入れたら遅く、上位6チャンクだけ渡すハイブリッドRAGにしたら明確に速くなりました。
```

### 4/5

```
URLを渡しても開けるかはサイトしだい。

ACM DLは403とCORSで読めず、同じ論文のarXiv版は ?url= に渡すだけで開けました。

Chrome拡張は、論文URLを送るだけの軽いランチャーにして同梱しました。権限は3つだけで、右クリックかAlt+Shift+Rで開けます。
```

### 5/5

```
試す: https://wildriver.github.io/read-with-llm/
C-AAE論文で試す: https://wildriver.github.io/read-with-llm/?url=https://arxiv.org/pdf/2507.18072
コード（MIT）: https://github.com/wildriver/read-with-llm
Chrome 拡張: https://chromewebstore.google.com/detail/kbkjohlkhgipdkjpbkpaiolkkeheaokb
解説記事: 【note 記事の URL】
```

---

## 投稿前メモ

- パターン A のメイン投稿だけは Premium が要るので、通常アカウントで出すならパターン B の 1/5 をメイン投稿に流用する。
- リプライ 1、2 と 5/5 以外では `arxiv.org` や `dl.acm.org` のようなドメインを書かない（X が自動でリンクにするため）。
- 「個人を当てる精度」はユーザー認識精度のこと。低いほどプライバシーが守られている、という読み方を 2/5 の返信で聞かれたら補足する。
- 【note 記事の URL】は記事公開後に差し替える。
- Chrome ウェブストアの掲載は初回審査中（通過後に自動公開）。投稿前にストアの URL を開いて公開済みか確かめる。公開済みなら、リプライ 2 の「（ストア審査中）」を消す。
