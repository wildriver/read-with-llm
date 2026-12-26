# X 投稿案: Read with LLM

X では日本語 1 文字が 2 カウントになるため、通常アカウントで 1 投稿に入るのは 280 カウント（全角 140 字）までです。パターン A のメイン投稿は X Premium の長文投稿が前提になります。パターン A のリプライとパターン B の全ツイートは 280 カウント以内に収めたので、どのアカウントでもそのまま投稿できます。URL は 1 本 23 カウントで計算されます。

---

## パターン A（推奨）: 単発投稿＋リプライ 2 本

### メイン投稿（動画 `docs/promo/read-with-llm-demo-lmstudio.mp4` を添付、51.9 秒、3.5 MB、URL なし、X Premium が必要）

```
論文PDFの数式を四角で囲むと、右側でLLMが解説してくれるPDFリーダーを作りました。

C-AAE論文6ページ目のADPCM更新式を囲むと、LaTeXで書き直した式と平滑化係数αや予測誤差の役割を整理した解説が返り、p.6のボタンで元の式へ戻れます。

段落を選んでの解説や文書全体への質問もでき、[p.17] を押すと結論の段落へ飛びます。

動画（51.9秒）の推論はM4 Max上のLM Studio（Gemma 4 26B）です。
```

### リプライ 1（試す URL、動画 `docs/promo/read-with-llm-demo-browser.mp4` を添付、25.0 秒、970 KB）

```
ブラウザだけでも動きます（MIT）。
https://wildriver.github.io/read-with-llm/

C-AAE論文をそのまま開くURL
https://wildriver.github.io/read-with-llm/?url=https://arxiv.org/pdf/2507.18072

添付は同じ式をブラウザ内蔵のQwen3.5 4B（WebGPU）で解説させたところ。外部ソフトなしで、穏やかな時は細かく急激なら粗く、と向きも正確です。
```

### リプライ 2（リポジトリ、Chrome 拡張、記事）

```
コードはこちら。React 19とTransformers.js v4で、単体テスト270件。
https://github.com/wildriver/read-with-llm

論文URLを送るだけのChrome拡張も作りました（ストア審査中）。
https://chromewebstore.google.com/detail/kbkjohlkhgipdkjpbkpaiolkkeheaokb

Gemma 4 26Bとブラウザ版の解説の違いはnoteに。
【note 記事の URL】
```

---

## パターン B: 5 連スレッド

### 1/5（動画 `docs/promo/read-with-llm-demo-lmstudio.mp4` を添付、51.9 秒、3.5 MB）

```
論文PDFの数式を四角で囲むと、その場でLLMが解説してくれるリーダーを作りました。

LaTeXで書き直した式と解説が出て、p.6を押せば元の式へ戻れます。文書全体に聞けば [p.17] の結論へ飛びます。

動画の推論はM4 Max上のLM Studio（Gemma 4 26B）です🧵
```

### 2/5

```
題材は自分たちのC-AAE論文（arXiv版18ページ、141チャンク）。

「MotionSenseとPAMAP2での評価結果や結論は？」と聞くと、個人を当てる精度0.0732（AAEは0.259）を返し、7章の [p.17] へ案内してくれました。
```

### 3/5（動画 `docs/promo/read-with-llm-demo-browser.mp4` を添付、25.0 秒、970 KB）

```
ブラウザ単体でも同じことができます。

Transformers.js v4でVLM 5モデルをWebGPUで動かせます。動画はQwen3.5 4Bが外部ソフトなしで同じ式を解説したところ。

穏やかな時は細かく、急激なら粗く、と向きも正確。LaTeXまで整えるならGemma 4 26Bが上です。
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
- 動画は 2 本。LM Studio 版（51.9 秒、3.5 MB）はメイン投稿か 1/5 に、ブラウザ単体版（25.0 秒、970 KB）はリプライ 1 か 3/5 に付ける。どちらも 6 ページ目の同じ ADPCM 更新式を `526×43` px で囲んだもの。
- リプライ 1、2 と 5/5 以外では `arxiv.org` や `dl.acm.org` のようなドメインを書かない（X が自動でリンクにするため）。
- 「個人を当てる精度」はユーザー認識精度のこと。低いほどプライバシーが守られている、という読み方を 2/5 の返信で聞かれたら補足する。動画の回答では MotionSense の値（25.9% から 7.32%）として `[p.10]` 付きで出ている。
- 【note 記事の URL】は記事公開後に差し替える。
- Chrome ウェブストアの掲載は初回審査中（通過後に自動公開）。投稿前にストアの URL を開いて公開済みか確かめる。公開済みなら、リプライ 2 の「（ストア審査中）」を消す。
