# Cruto Motion（c-crutomotin）— 開発ガイド

## 開発時の必須ルール（全アプリ共通）

1. 開発時はプレビュー環境での作成・テスト確認も必ず行うこと。
2. 3省2ガイドライン（医療情報の安全管理に関するガイドライン）に準拠していない箇所の「洗い出し」と「改善策の提示」を常に行うこと。
3. 3省2ガイドラインに準拠させるための実際のコード改変は、ユーザーから明確な指示があった場合のみ実行すること（勝手に修正しないこと）。

---

## 絶対に変更してはいけない設定

以下は**ユーザーが明示的に承諾済みの設定**であり、絶対に変更しないこと（調査・記述の対象であって、変更対象ではない）。

- `functions/src/visionread.js` の Vertex AI エンドポイント — Gemini によるビジョン読み取りの呼び出し先。
  **`asia-northeast1`（東京）のリージョンエンドポイント**。ホスト名と `locations/` の両方に東京を入れること
  （片方だけだと global へ流れる）。`src/lib/ai-region.test.mjs` が機械的に固定しており、
  `locations/global` を書き戻すと CI が落ちる。
- `functions/src/ai-model.js` の `ALLOWED_MODELS` と `FINGERPRINT` — **7リポジトリ共通**。
  片方だけ直すと検査が落ちる。足すときは東京で 200 が返ることを実測してから。

### ★解除済み（2026-11-10 ユーザー確定）

> 「**文字認識そのものを Gemini（東京）に寄せて Document AI を使わない、という手でお願いします**」

ここには長く **「`DOCAI_LOCATION`（既定 `us`）は絶対に変更しない」**
**「Document AI をやめて Gemini だけにするのはやらないこと」** と書いてあった。
理由は「Document AI に日本リージョンが無いのでどこを選んでも国外」＋「チェック欄の判定が
Document AI の返す座標に依存しているので外すと幾何ロジックごと死ぬ」だった。
**この 2 つの禁止はユーザーの決定で取り消し。** 代わりに次の作りにしてある。

- **どちらで読むかは `OCR_ENGINE`（`functions/src/ocrengine.js`）の 1 か所で決まる。**
  `docai`（既定・従来どおり）/ `gemini`（東京だけ）。**判定を他のファイルに書かないこと**
  （`ai-region.test.mjs` が他ファイルで `OCR_ENGINE` を読んでいないか検査している）。
- `DOCAI_LOCATION` は `OCR_ENGINE=docai` のときだけ効く設定になった。**変更禁止ではない**が、
  どこへ移しても国内にはならないので、国外処理を止めたいなら `OCR_ENGINE=gemini` を使う。

---

## データがどこで処理・保存されるか（2026-09-26 実測 / 2026-11-10 に engine の行を追加）

3省2ガイドラインで必ず聞かれるところ。**推測ではなく、GCP に問い合わせて確認した値**。

| 機能 | リージョン | 確認方法 |
| :-- | :-- | :-- |
| Firestore（測定データ・利用者台帳） | **asia-northeast1（東京）** | `gcloud firestore databases list` |
| Cloud Storage（用紙の画像） | **asia-northeast1（東京）** | `gcloud storage buckets list` |
| Cloud Functions（OCR処理・gen2） | **asia-northeast1（東京）** | `gcloud run services list`（実体の Cloud Run 2本とも東京） |
| Vertex AI / Gemini（ビジョン読み取り） | **asia-northeast1（東京）** | `visionread.js` ＋ `ai-region.test.mjs` で固定 |
| Document AI（文字と座標の認識） | **us（米国）**／`OCR_ENGINE=gemini` では**使わない** | `config.js` の `DOCAI_LOCATION` |
| Hosting | CDN配信 | — |

**保存されるデータはすべて東京。国外へ出るのは Document AI に送る処理の瞬間だけ**
（`OCR_ENGINE=gemini` にすると、その瞬間も無くなる）。

監査で問われたときに言えること（**いまの既定 `docai` の場合**）:
> 保存データはすべて東京リージョン。文字認識の処理のみ米国で行われるが、
> オンライン処理のためディスクに保存されず、学習にも使われない。
> Document AI には日本リージョンが提供されていないため、他リージョンへ移しても国内処理にはならない。
> なお、国外へ一切出さない経路（東京の Gemini だけで読む）を実装済みで、設定1つで切り替えられる。

`OCR_ENGINE=gemini` に切り替えた場合に言えること:
> 保存も処理もすべて東京リージョン。国外へ出る経路は無い。

★この表を直すときは、必ず上のコマンドで実測してから直すこと
（以前この文書が Vertex AI を `locations/global` と書いたまま古くなっており、
　実際のコードは東京だった。2026-09-26 に実態へ合わせた）。

---

## 読み取りの engine を切り替えるときに知っておくこと（2026-11-10 実測）

**2つの engine は「返ってくるものの形」が根本的に違う。** ここが移行でいちばん効く差。

| | `docai`（既定） | `gemini`（東京だけ） |
| :-- | :-- | :-- |
| 返るもの | 文字と**座標** | 文章（JSON）。座標は無い |
| 測定値の取り方 | ラベル行の帯で最も右の数字クラスタを座標から拾う（`mapping.js` の `spatialFallback`） | モデルが「どのマスの数字か」を判断して値を返す |
| 問診票のマーク | 四隅マーカーから用紙座標に引き直し、設問行と列見出しで検算してから塗りの濃さを測る（`kclread.js`） | モデルが直接 はい/いいえ を答える（`visionread.js` の `kclFromVision`） |
| 項目ごとの確信度 | ある（Document AI の confidence） | **無い** → 全件を職員の確認に回す（`VISION_CONF`＜しきい値 ＋ `needsReview` を必ず立てる） |
| 国外へ出るか | **出る**（米国） | 出ない |

### ★一括本登録（職員が1枚も開かずに登録される道）の塞ぎ方

取り込み画面の「自動判定 N 件を一括本登録」を通った用紙は **1 枚も人が開かずに**
`measurements` へ書かれる（`Import.jsx` の `commitReady`）。ここの入口は用紙の種類で違う。

- **記録用紙**… `!rec.needsReview && rangeOk(rec)`。gemini では `needsReview` が必ず立つので通らない
- **問診票**… **`needsReview` を見ていない**。ゲートは `src/ui/kclanswers.jsx` の `kclAutoOk` だけ

★だから問診票は `ocrengine.js` の `needsReview = true` では塞げない。
`kclAutoOk` が **`via === 'vision'`（幾何ロジックの検算を一度も通っていない読み）を
必ず false にする**ことで塞いでいる。`scripts/check-kcl-autook.mjs`（13件）が固定する。

> **2026-11-10 に塞いだ穴。** これは gemini 対応で**新しく開いた穴ではなく、前から開いていた**。
> docai でも「文字認識ごと失敗して Gemini 単独で救われた用紙」は `via: 'vision'` になり、
> 検算を一度も通らないまま自動で登録されていた（本番 716 枚中 **211 枚＝29.5%** がこの道）。
> しかも職員が答えを直した率はこの経路がいちばん高い（幾何ロジック 0% に対し **14.2%**）。
> → **この 211 枚相当（約3割）は、今後は職員が1枚ずつ開いて確認することになる。**
> 手間は増えるが、検算も人の目も通らない回答が登録される状態のほうが危ない。
> 戻したい場合は `kclAutoOk` の `via === 'vision'` の 1 行を外せば元に戻る（非推奨）。

### 精度の実測（移行前 / 移行後を同じ尺度で）

★下の数字の出どころ。**コメントではなく手元で測り直せる形で残す。**
1. の実測は本番 Firestore の読み出し（`recognitions` と `measurements` を
`recognitionId` で突合）＋ Storage に残っている用紙の画像を Gemini で読み直したもの。
2. は `cd functions && STRESS_ENGINE=gemini GCLOUD_PROJECT=cruto-motion node test/kclread.stress.cjs`。
3. は `recognitions` の全件集計。**どれも読み取りのみで、1 件も書き込んでいない。**
1. と 3. の集計スクリプトはリポジトリに置いていない（本番の個人データを読むものを
公開デモを含むリポジトリに入れないため）。測り直すときは
「`recognitions` を collection group で読む → `measurements.recognitionId` で突合 →
`fields[].value` と `values[]` を比べる」で再現できる。

1. **記録用紙（体力測定の数値）・実際の写真60枚・職員が登録した値を正解とした一致率**

   | | 正しく読めた | 取り違え | 読めず |
   | :-- | :-- | :-- | :-- |
   | `docai`（従来） | 222/525 = **42.3%** | 238（51.7%） | 65 |
   | `gemini`（東京） | 489/530 = **92.3%** | 22（4.3%） | 19 |

   → **測定値は gemini が明確に優れている。** 本番の `recognitions` を全件見ると、
   Document AI の**フォームパーサは測定値を1件も取れておらず**、読めた 2191 件は
   **100% が座標フォールバック由来**だった（＝座標付き OCR としてしか使えていない）。

2. **問診票のマーク・合成写真60枚（`functions/test/kclread.stress.cjs`・seed=20260831・同じ乱数列）**

   | | 誤読 | 設問の読取 | 読取不可にせず読めた |
   | :-- | :-- | :-- | :-- |
   | `docai`（従来） | **0 枚** | 631/764 = **83%** | 58/60 |
   | `gemini`（東京） | **15 枚** | 173/764 = **23%** | 40/60 |

   ★**この数字をそのまま「gemini の実力」と読まないこと。** 合成写真は
   `kclharness.cjs` の `glyphs()` が**抽象的なインクの模様を描くだけで、日本語の文字を
   1 文字も描いていない**。一方 `makeDoc()` は Document AI の応答として**本物の設問文**を
   渡している。つまりこの検査は
   「幾何ロジックには正しい文字を渡し、Gemini には読む文字を与えない」構造になっており、
   **docai に有利・gemini に不利**。gemini の 23% は**下限**であって公平な推定ではない。
   （やさしい条件の 1 枚で試すと gemini は 13/13 正解する。崩れるのは傾き・遠近が強い
   写真で、文字が無いため行を数えて当てるしかなくなる場面。）

   ★同じ 60 枚を gemini で読み直すには:
   `cd functions && STRESS_ENGINE=gemini GCLOUD_PROJECT=cruto-motion node test/kclread.stress.cjs`
   （実際に Vertex AI を呼ぶので ADC と課金が必要。CI では既定のまま流す。11 分ほどかかる）

   ★**問診票は実際の写真で測り直せない。** 取り込みが済んだ用紙の画像は職員が削除する
   運用のため、Storage に残っている問診票の写真は 7 枚で、そのうち正解（職員が登録した
   回答）と結びつくものは **0 枚**だった。記録用紙は 207 枚残っていたので上の 1. が測れた。

3. **本番の実績**（`recognitions` 1013 件・読み取りのみで集計。実際の写真・実際の文字）
   - 問診票 716 枚のうち **211 枚（29.5%）は幾何ロジックが読めず、Gemini 単独で救われていた**。
     その 211 枚の設問読取率は **2728/2734 = 99.8%**（＝実写では Gemini は問診票をよく読む）
   - 幾何ロジックだけで読めた写真の設問読取率は `markers` 86.5% / `rows` 79.8%
   - ただし職員が登録した回答と突き合わせると、**直された率**は
     `markers` 0% / `rows` 0% / 統合経路 5〜6% / **Gemini 単独 14.2%**
     （※この突合は、同じ面を撮り直して 2 枚登録した場合を分離できていないので上振れしている）
   - 記録用紙 297 枚のうち **295 枚（99.3%）はすでに要確認**。
     → gemini で全件要確認になっても、**職員の手間はほとんど増えない**
   - 2026-09 の記録に `gemini-3.1-pro-preview`（150件）と `gemini-2.5-pro`（4件）が残っている。
     どちらも現在の `ALLOWED_MODELS` に無い名前で、`ai-model.js` を入れる前の履歴。
     いまは `gemini-3.5-flash`（448件）だけが使われている

### 既定を `docai` のままにしている理由

- 記録用紙（測定値）は **gemini が明確に良い**（実写で 42.3% → 92.3%）
- しかし問診票のマークは、**同じ尺度（合成60枚）で誤読 0 枚 → 15 枚**に増える。
  この検査は gemini に不利な作りだが、**「誤読ゼロ」を下回ったことは事実**なので、
  依頼の最低条件（移行前の基準を下回らないこと）を満たせていない
- 実写では逆に gemini が問診票をよく読んでいる証拠もある（上の 3.）が、
  **問診票を実写で測り直す手段が無い**（写真が残っていない）ため、裏が取れない

→ **切り替えるかどうかはユーザーの判断**。国外処理を止めることを優先するなら
`OCR_ENGINE=gemini` を設定するだけで切り替わり、戻すのも設定を消すだけ。

★`OCR_ENGINE` は engine を**丸ごと**切り替える。用紙の種類ごとに分ける作りにはしていない
（「記録用紙だけ gemini」は技術的には可能だが、判定が増えると
　「この用紙はどちらで読んだか」を追えなくなるので、やるなら別途相談）。

---

## リポジトリの構成（データの流れ）

介護予防事業の体力測定を、紙の記録用紙からデータ活用まで一気通貫で扱う業務アプリ。

```
① 撮影/画像選択（モバイル撮影 or 用紙アップロード）
     ↓ Cloud Storage(sheets/{batchId}/…) 保存
② OCR取込（Google Document AI + Vertex AI/Gemini によるビジョン読み取りの併用）
     ↓ 記録用紙スキーマへマッピング（functions/src/mapping.js, kclread.js, visionread.js）
③ 読み取りキュー（Firestore batches/{id}/recognitions）→ 取り込み画面で職員が確認・照合
④ 測定データ登録（Firestore measurements/{利用者ID}_{測定日}）
⑤ 提出書式出力（行政提出用 CSV・個人結果票 PDF）
```

- フロント: Vite + React 18（`src/`）。チャートは外部ライブラリ不使用の自前 SVG
- バックエンド: Firebase Functions（`functions/`）。HTTPS 関数 `recognizeSheet` と Storage トリガ `onSheetImageUpload`
- データ層: Firestore（`users` / `measurements` / `batches` / `walkins` / `techo` / `staff` / `portalUsers` / `deletedRecords` / `deletionLogs` など）
- 詳細な構成図・データモデルは `docs/OCR-BACKEND.md`、実データ取込みの流れは `docs/実データ取り込み.md` を参照

### 測定キーと削除方式（既存の重要な前提・変更禁止）

- 測定 1 件のキーは **`{利用者ID}_{測定日}`**（`measurements/{userId}_{date}`）
- 利用者・測定の削除は**必ずアーカイブ（控え）方式**で行う。`src/lib/deletion.js` の順序（① `deletedRecords` に控えを書く → ② 書けたことを確認 → ③ 本体を削除 → ④ `deletionLogs` に監査ログを残す）を厳守する。控えを取らずに消す経路を新設しないこと
- 2026/09/16 に発生した実例（誤って「特定不明」と判断し削除した測定 1 件が、後に持ち主が判明し復元した事故）が、この方式の直接の理由。復元手順は `docs/削除と復元.md` を参照
- 台帳の誤記・取り違えの実例（別の利用者に測定が付いていた等）もあり、`src/lib/audit.js` の点検ロジック（あり得ない値・前回からの急激な変化・同日重複値の検出）はこうした実例をもとに追加されたもの。しきい値を緩める変更は行わないこと
- ★経緯を書き残すときは、**利用者・職員の氏名を書かないこと**（件数と形だけ書く）。このリポジトリは公開デモを含む

### 「体力測定なし」の印（`inbodyOnly`）は、値のほうが強い（★2026-11-11）

`inbodyOnly: true` は「この記録には体力測定が無い」という印で、
InBody（体組成）だけ先に取り込まれた年に付く（`merge.js` / `etl-inbody.py` / `db.js` が付ける）。
印の目的は、**スコア 0 の点が推移グラフに出るのを防ぐ**こと。

**★印だけを見てはいけない。** 印が付いたあとに体力測定の値を足すことがある
（InBody 単独で先に作られた記録へ、あとから紙の測定値を入れる）。
以前は `toEngineUser` が印だけを見て `continue` していたので、
**値は入っているのに推移グラフにも結果用紙にも 1 つも出なかった**。

- 現場報告「経年変化の折れ線グラフの R7年が出ていない」の**直接の原因がこれ**
- 本番実測（2026-11-11）: R7 の 20 件は値が入っていたのに**グラフに出る人 0/20**。
  印を外すと **20/20**。InBody の表示は 20→20 で変わらない
- `measurements` 全 2,351 件のうち印が付いているのは 319 件。
  そのうち**値も持っていた矛盾した記録が 20 件**（残り 299 件は本当に InBody 単独で、正しい状態）

**決まり（ここだけ）**
- 判定は `src/lib/realdata.js` の **`hasFitnessValues` / `isInbodyOnlyRecord` の 1 か所**。
  ほかの場所で印を見て飛ばさない（2 か所に書くと必ず食い違う）
- 体力測定の項目は **`FITNESS_KEYS`**（walk5 / walk5max / balR / balL / gripR / gripL / tug）。
  **身長・体重・BMI は入れない**（InBody 単独の記録がそれしか持たないため、入れると見分けがつかなくなる）
- **0 は欠測ではない**（握力 0 の方が実在する）。空・未設定・数字でないものだけを「無い」とする
- InBody と問診票の読み取りは、**飛ばす判定より前**に置く
  （後ろに移すと、本当に InBody 単独の記録だけ黙って消える）

検査: `scripts/check-inbody-only.mjs`（37 件・`npm run check` に登録済み）。
実物の `toEngineUser` を動かして確かめる。**わざと壊した 10 通りで必ず落ちること**も確認済み。
データ側の印を外すのは `scripts/fix-stale-inbody-only.mjs`（既定 dry-run・`--write --yes` が必須・
触るのは `inbodyOnly` の 1 項目だけ）。**2026-11-11 に 20 件へ実行済み。**

---

### 参加者 ID の採番と、失敗の出し方（★2026-12-22）

- **参加者 ID は「番号を先に決めて、あとで保存」にしない。** 2 台で同時に新規登録すると同じ番号が出て、
  後の人が前の人を上書きしていた。新規の利用者は必ず `realdata.js` の `createUserWithNewId` で作る
  （中身は `src/lib/userId.js`。候補の番号を読む → 在れば次へ → 無い番号で作る、を 1 回のトランザクションで行う）。
  ID の形（最初の候補は `engine.newUserId`。地区コード×1000＋901 から＝地区コードが 2 桁なら 5 桁、900 番台なら 6 桁）は変えていない。採番用の文書もルールの変更も無い。
  検査: `scripts/check-user-id.mjs`（差し替えた台帳で同時実行を固定）
- **エラーの英語を画面に出さない。** `e.message` を直接つながず `src/lib/errmsg.js` の `errText` / `failText` を通す
- **保存は「台帳 → 画面の名簿」の順。** 逆にすると、失敗しても画面には直った内容が出る
- **購読（onSnapshot）と読み込みには、失敗の受け口を必ず付ける。** 失敗を「0 件」「空」と見せない
- 長い説明は `kit.jsx` の `Help`（?）に畳む。常時出すのは 1 行まで
- 検査: `scripts/check-fail-visible.mjs`
- **参加者 ID は 5 桁とは限らない。** 本番の行政区コードは 900 番台なので、行政区を選ばない登録・はじめての行政区・
  名簿ファイルからの新規は、従来どおり 6 桁（例 900901）になる。`userId.js` を「5 桁だけ」に絞ると、その登録が全部止まる
- **知らせ（トースト）の成否は文言で見分けている**（`errmsg.js` の `isFailMsg` 1 か所）。成功の知らせに
  「〜していません」「〜してください」と書くと失敗の印で出る。成功の知らせを足したら
  `scripts/check-blank-safe.mjs` の一覧（`SUCCESS`）に足す（載っていない知らせは失敗の印で出るはず、と検査される）
- **新規登録は二度押しで 2 人できる作りになった**（番号が保存のたびに変わるため）。`RegisterModal.jsx` の `saving`（ref）を外さない

### 採点と空欄の扱い（★2026-12-22 ユーザー確定）

- **採点の式は `src/data/score.js` の 1 か所だけ。** 画面・保存・取り込み・見本データは `scoreOf` / `resolveScore` を呼ぶ。
  総合点の式（÷25×100）や軸の点の付け方を、ほかのファイルに写して書かない
- **測っていない軸には点を付けない（null）。** 総合点 = `round(測った軸の合計 ÷ (測った軸の数×5) × 100)`。
  5 軸とも測った人はこれまでの式と同じ点。1 軸も測っていなければ総合点は無し（画面は「—」）。
  レーダーチャートは測った軸だけを結び、無い軸に「未測定」と書く
- **過去の点数は計算し直さない。** 記録に保存してある `axes` / `total` が「いまの測定値を当時の式で採点した結果」と同じなら、
  その点をそのまま出す（`resolveScore`）。保存が無い記録・測定値をあとから直して点が古い記録は、いまの決まりで採点する。
  `saveMeasurement` はこれ以降、測定値と一緒に `axes` / `total` も保存する（測定値だけ直して点が古く残るのを防ぐ）。
  点の保存が無い過去の記録は、配信の前に固定する（下の「過去の点を固定する」）
- **空は空のまま。** 生年月日 → 1950、性別 → 女、生年月日の文字 → 「—」、BMI → 22 で埋めない。
  **性別が空の人は採点しない**（「性別を入れてください」と出す。保存は止めない）。
  **生年月日は採点に使わないので、空でも採点する**（空なら年齢・年代が「—」になるだけ。催促は年齢を出す場面だけ）。
  ※2026-12-22 の最初の版は「生年月日が空でも採点しない」としていたが、発注者の確定には無い条件だった（レビューで訂正）
- **性別は読むときに M / F に寄せる**（`score.js` の `normSex`。空白・大文字小文字・全角・「男／女／男性／女性」）。台帳の値は書き換えない。
  寄せられない文字は空（女と決めつけない）
- **体格（BMI）は、`values.bmi` が入っていれば測った扱い**（身長・体重が記録に無くても）。BMI が無いときだけ身長・体重の両方から出す
- **保存してある点を書き換えるのは「性別があり、測定値が変わった保存」だけ**（`saveMeasurement` の `writeScore`）。
  評価日だけ直した保存では点に触らない。性別が無い人の保存で、保存してあった点を null で上書きしない
- **問診 No.12（BMI から出す）は「未回答」に数えない。** `unanswered` は本人が答える 24 問だけ、No.12 は `bmiUnknown`。
  画面の文は `kclUndecidedText`（「身長・体重が無いため No.12 を判定できません」）
- **ID が書いてある名簿の行は、台帳にその ID がもう在れば書かない**（`userId.js` の `createUserWithGivenId`。merge で上書きしない）
- **当日受付の仮登録は、途中で失敗しても同じ ID で続きからやり直す**（`WalkIn.jsx` の `made`）。知らせは「何ができて何ができなかったか」
  既存の記録の値は書き換えない（読むときに「—」を空として扱うだけ）
- **問診の未回答は 0 点にしない。** `kclScore` の `points[no]` は 1 / 0 / null、`target` は true / false / null（null＝未回答があって決められない）。
  判定の文字は `kclJudgeLabel` を使う（「該当でなければ非該当」と書かない）
- 行政提出用データ（78 列）の列名・列順は変えていない。検査が列名の並びを指紋で固定している
- 検査: `scripts/check-score-rule.mjs`（`npm run check` に登録済み）
- 壊しに行く側の検査: `scripts/check-score-parity.mjs`（採点を変える前の式の控えと約 16 万通りを突き合わせ・
  行政提出用データの指紋・問診の判定の総当たり・空欄だらけの人で全画面を描く）と `scripts/check-blank-safe.mjs`
  （保存・採番・知らせ）。指紋は 2026-12-22 に main（a7002ee）の出力から取った値。作り物のデータ
  （`scripts/score-parity-fixture.mjs`）を変えたら、採点を変える前の版で取り直すこと
- ★`hasValue`（値が入っているか）は `Number(v)` にそのまま通さない。空白だけの文字・true・[] が 0 になり、
  測っていない歩行・TUG に 5 点が付く

### 過去の点を固定する（★2026-12-22 発注者確定・配信の前に 1 回だけ流す）

発注者の確定:「過去の表示を 1 件も変えない。新しい決まりはこれからの測定だけ」。
点を保存していない過去の測定は、画面を開くたびに計算しているので、そのまま配信すると点の表示が変わる
（本番実測 2026-12-22・読み取りのみ: 採点の対象 1,257 件／点の保存なし 897 件／表示が変わるはずだった 159 件・118 名）。
→ **配信の前に**、点の保存が無い測定へ「いま画面に出ている点（変える前の式の点）」を書き込む。

道具: `scripts/freeze-past-scores.mjs`（既定は下見。認証は手元の ADC）

```bash
node scripts/freeze-past-scores.mjs                                  # ① 下見（何も書かない。件数と点の分布だけ出る）
node scripts/freeze-past-scores.mjs --write --project cruto-motion --before <いまの時刻・ISO>   # ② 固定する（3 つとも要る。例 --before 2026-12-23T09:00:00+09:00）
node scripts/freeze-past-scores.mjs                                  # ③ もう一度下見。「固定する対象 0 件」になっていること
# 戻すとき（控えの場所は ② の最後に表示される）
node scripts/freeze-past-scores.mjs --revert ~/cruto-data-archive/motion-score-freeze-<日時> --write --project cruto-motion
```

- 書くのは `total` / `axes` / `scoreFrozenAt` / `scoreFrozenBy`（= `backfill-20261222`）の 4 項目だけ。ほかの項目には触らない
- 対象から除くもの: 無効・持ち主が未定・体力測定なし・持ち主が台帳に居ない・すでに点がある・
  変える前の版で採点に失敗していた記録（性別が M / F でない。0 点を固定しないため、件数だけ出す）
- 書く前に、書き換え前の文書を `~/cruto-data-archive/motion-score-freeze-<日時>/before.jsonl` に控える（リポジトリの外・権限 600）。
  **控えをリポジトリに入れない**
- 1 件ずつ書き、`progress.log` に残す。読んだあとに誰かが直した文書には書かない。途中で止まったら、もう一度流せば残りだけ書く
- 戻す（`--revert`）は、固定したままの文書から足した 4 項目だけを消す。固定のあとで測定値を直した記録には触らない
- **順番を守る: ①下見 → ②固定 → ③下見で 0 件 → そのあとで配信（main へマージ）。** 逆にすると、固定するまでの間、過去の点が新しい決まりで表示される
- **固定は配信の前に 1 回。配信のあとは流さない。途中で止まったときのやり直しも配信の前に限る。**
  新しい版は「測定値も点も無い記録」（問診だけ・体組成だけ。「体力測定なし」の印は付かない）を作る。配信のあとに流すと、そこへ 52 点を書いてしまう。
  守りとして `--before`（その時刻より後に作られた記録は対象にしない）を必須にしてあるが、これは最後の守りで、順番を守るのが先
- **固定の直後に配信し、間を空けない。** 固定してから配信までの間に古い版で保存した記録は固定されない（点の保存が無いまま＝配信後は新しい決まりで出る）
- ★2026-12-24 点検 M-7：`--before` は**マージの直前の時刻**にする。配信のあとにもう一度下見（書かない）して「固定する対象」の件数を報告する（配信のあいだに古い画面で作られた記録。配信のあとは流さない。件数を見て判断を仰ぐ）
- 知らない引数・`--revert=場所` の形は、何もせずに止まる（場所は空白で区切って書く）
- `--revert` は、固定のあとで評価日を直した記録（文書が引っ越して ID が変わる）には届かない。「文書が無い」の件数に入る
- 下見の「保存値の形」（数値が文字・小数 3 桁以上・BMI が計算値と違う・BMI だけある）は参考の件数。
  「何も直さず保存しても変わったと判定される」は **0 のはず**。0 でなければ固定の前に調べる
- 固定した記録は、未測定の項目に点が付いたまま出る（レーダー・所見文）。過去の表示のままでよい、が発注者の確定
- 固定した記録の測定値をあとで実際に変えて保存すると、新しい決まりで採点し直し、固定の印（`scoreFrozenAt` / `scoreFrozenBy`）を外す。
  測定値が変わらない保存（評価日だけ直した・名簿を取り込み直した・同じ用紙を登録し直した）では、測定値にも点にも触らない
  （`score.js` の `scoreToStore`。個別の保存・読み取りの本登録・名簿の一括取り込みの 3 つとも同じ決まり）
- **「測定値が変わったか」の比べ方は `score.js` の `sameValues` の 1 か所。** 文字の数値と数値・空の書き方・左右の補い・BMI の端数の違いは「同じ」。
  **丸めて比べない**（0.01 でも直したら「変わった」）。編集画面は、さわっていない欄を保存してある値のまま返す（`formValuesOf`。画面の 2 桁丸めを持ち込まない）
- **これからの測定は、保存した点が正。** 読み取りの本登録・個別の保存・名簿の一括取り込みのどれも `axes` / `total` を保存する
- 下見の「保存してある点がいまの画面の点と違い、配信で表示が変わる」は、この道具では直さない（点が保存してあるのに測定値と合っていない記録。出たら判断が要る）
- 検査: `scripts/check-score-freeze.mjs`（作り物の台帳に差し替える。本番には繋がない）

| 実行日 | 誰が | 固定した件数 | 控えの場所 | 備考 |
| :-- | :-- | :-- | :-- | :-- |
| （未実行。実行したらここに書く） | | | | |

### 職員に「初めのパスワードのまま」の印を付ける（★2026-12-24・用意しただけ）

`functions/scripts/flag-staff-must-change.mjs`。順番（★2026-12-24 最終点検 M-2・M-8 と発注者の決定。`docs/data-design.md` §16-1・§16-4）:
配信（main マージ）→ **`node functions/scripts/check-callables.mjs --project cruto-motion` で新しい3関数が「呼べる」**（呼べなければここで止める）→ 試験用アカウントで発行→初回変更→業務画面まで通す → 下見（`--project cruto-motion`）→ 件数を報告して合図を待つ → `--write` → 印の付いた人は、次のログインで出る変更の画面で、いまのパスワードから16文字以上に自分で変える。戻すときは `--revert <控えの場所> --write`。
- ★2026-12-24 発注者の決定「いま初めのパスワードのままログインしている人は全員、その画面で16桁のパスワードを求める形にすればよい。先回りする人は皆無なので、その考慮は要らない。再発行のコマンドは要らない」。
  印の出どころ（発行・再発行・grant-staff・印付けスクリプト）に依らず、自分で変えられる。印付けの前に `grant-staff.mjs` で「最初の1人」を作る手順は要らない。
- ★再発行（画面の「パスワードを再発行」・発行・`grant-staff.mjs`）で作り直した印だけは、作り直す前のログインの券では変えられない（`tokensValidAfterTime` と比べる。`functions/src/first-password.js` の `RECREATED_SOURCES`）。印付けスクリプトはログインを切らないので、ここでは弾かれない（エミュレータの検査で確かめている）。
- ★本番に出すのは main のマージだけ。**`production` 枝へ push しない**（`deploy-production.yml` が本番一式を出す。§16-4 M-6）。

| 実行日 | 誰が | 付けた件数 | 控えの場所 | 備考 |
| :-- | :-- | :-- | :-- | :-- |
| （未実行） | | | | |

## ビルド手順

```bash
npm install
npm run dev            # ローカル開発サーバー（http://localhost:5173/c-crutomotin/）
npm run build           # 公開デモ用ビルド（dist/、シードデータ、認証なし）
npm run build:hosting   # 本番用ビルド（--mode hosting。.env.hosting の VITE_FIREBASE_CONFIG を読む。base=/）
npm run build:smoke     # スモークテスト用ビルド（vite.smoke.config.mjs）
```

- 公開デモ（GitHub Pages）＝シードデータのみ・ログイン不要。実データは一切含まない
- 本番（Firebase Hosting）＝実データ（Firestore）・職員ログイン必須

## テスト手順

```bash
npm run check           # 以下をまとめて実行
npm run check:undefined # src 全体の未定義参照（実行時 ReferenceError）を静的解析で洗い出す
npm run check:screens   # 全画面を実際に描画してみるスモークテスト（読み取り専用）
npm run check:values    # 測定値の点検ロジック（audit.js/validate.js）のテスト＋台帳走査
npm run check:measure   # 測定の保存まわりの回帰テスト（Firestore には繋がずメモリ内のみ）
```

- `check:screens` / `check:values` は `DATA=/path/to/data.json` を指定すると本番から吸い出した実データ（`{ users, measurements }`）でも走査できる
- バックエンド（`functions/`）のテストは別建て:
  ```bash
  cd functions
  npm test          # 単体テスト（mapping / recognition / mockdoc / visionread / kclread）
  npm run test:e2e  # エミュレータでの通し検証（Storage→トリガ→OCR(モック)→Firestore）
  ```

## デプロイ手順

### GitHub Actions（自動）

| ワークフロー | トリガ | 内容 |
|---|---|---|
| `.github/workflows/deploy.yml` | `main` への push | GitHub Pages へ公開デモ（`npm run build`）を自動デプロイ |
| `.github/workflows/deploy-production.yml` | `main` / `production` への push | 本番一式（Hosting + Functions + Firestore/Storage ルール・インデックス）を WIF（鍵レス認証）でデプロイ |
| `.github/workflows/deploy-hosting.yml` | 手動（`workflow_dispatch`） | Hosting のみの予備デプロイ窓口（旧 SA 鍵方式。通常は使わない） |
| `.github/workflows/deploy-functions.yml` | 手動（`workflow_dispatch`） | バックエンド（Functions + ルール）のみの予備デプロイ窓口 |

- 本番デプロイの認証は **Workload Identity Federation（鍵レス）**。必要な Repository Variables: `GCP_WIF_PROVIDER` / `GCP_DEPLOY_SA` / `FIREBASE_PROJECT_ID` / `DOCAI_PROCESSOR_ID`（Secrets/Variables 未設定の間は自動でスキップし、ジョブは失敗しない設計）
- `functions/.env`（`DOCAI_LOCATION` / `DOCAI_PROCESSOR_ID` / `OCR_ALLOW_ORIGIN` / `GEMINI_MODEL` / `VISION_READ`）は CI 上で Repository Variables から都度生成される（gitignore 済みでリポジトリには置かない）
  - `GEMINI_MODEL` は **Repository Variable が空なら行そのものを書かない**（2026-11-05）。空文字は「設定したが間違えた」として弾かれ、読み取りのたびにエラーが記録に残るため。未設定なら既定の `gemini-3.5-flash` で動く
- 使うモデルを決めているのは `functions/src/ai-model.js` の1か所だけ。**既定は `gemini-3.5-flash`** で、環境変数 `GEMINI_MODEL` を設定しなければ動きは変わらない。許可の表（`ALLOWED_MODELS`）に無い名前を入れると、使わずに既定へ倒して理由つきで記録に残す。表は7リポジトリ共通で `FINGERPRINT` で固定してあり、片方だけ直すと検査が落ちる

### 手動デプロイ

```bash
# フロント（本番）
npm run build:hosting && npx firebase deploy --only hosting --project cruto-motion

# バックエンド一式
cd functions && npm install && npm test
npx firebase deploy --only functions,firestore:rules,firestore:indexes,storage --project cruto-motion
```

## プレビュー環境の使い方

1. **ローカルプレビュー**（ビルド後の成果物をローカルで確認。実データ・認証は使わない）
   ```bash
   npm run build:hosting   # または npm run build（デモデータ）
   npm run preview         # vite preview。http://localhost:4173 で dist/ を配信
   ```
2. **Firebase Hosting のプレビューチャンネル**（本番プロジェクトに影響を与えず、実際の Firestore/Functions に繋いだ状態で確認できる。**使用可能な構成であることを確認済み**＝`firebase.json` の hosting はサイト/ターゲット指定なしのデフォルト構成なのでそのまま使える）
   ```bash
   npm run build:hosting
   npx firebase hosting:channel:deploy <任意のプレビュー名> --project cruto-motion --expires 3d
   # 例: npx firebase hosting:channel:deploy preview-role-fix --project cruto-motion --expires 3d
   ```
   発行される一時 URL（`https://cruto-motion--<プレビュー名>-xxxx.web.app`）で確認する。期限（`--expires`）を必ず指定し、確認後は不要になったら `npx firebase hosting:channel:delete <名前> --project cruto-motion` で削除する
3. **バックエンド（Functions/OCR パイプライン）のローカル検証**（GCP 資格情報不要）
   ```bash
   cd functions
   npx firebase emulators:start --only functions,firestore,storage,auth --project demo-cruto
   npm run test:e2e   # 別ターミナルから通し検証
   ```
4. 実 Document AI / Vertex AI で確認する場合は `functions/.env` に `DOCAI_*` を設定し ADC（`gcloud auth application-default login`）を用意した上で `npm run serve`（`docs/OCR-BACKEND.md` 参照）

**注意**: 公開デモ（GitHub Pages）はシードデータのみで実データを含まないため、実データに関わる変更（削除・権限・測定登録まわりなど）の確認は、公開デモではなく上記 2 のプレビューチャンネルか、ローカルエミュレータ（上記 3）で行うこと。

---

## 今後の開発フロー（PR→プレビュー確認→マージ）に向けた現状

想定フロー：①「〇〇を実装して新しいブランチでPRを作成して」と指示 → ②GitHub Actionsが走り、数分後にiPhoneへ「プレビューURL」が通知される → ③iPhoneのブラウザでURLを開き動作確認 → ④問題なければiPhoneのGitHubアプリから「Merge」で本番デプロイ。

このフローの実現状況を `.github/workflows/` 全4ファイル（`deploy.yml` / `deploy-hosting.yml` / `deploy-production.yml` / `deploy-functions.yml`）を確認した結果でまとめる。

### 1. PRを作ると自動でプレビュー環境が発行される仕組み → **無い**

4つのワークフローすべてのトリガーを確認したが、`pull_request` トリガーは**1つも存在しない**。

| ワークフロー | トリガー |
|---|---|
| `deploy.yml` | `push: [main]`、`workflow_dispatch` |
| `deploy-hosting.yml` | `workflow_dispatch` のみ |
| `deploy-production.yml` | `push: [main, production]`、`workflow_dispatch` |
| `deploy-functions.yml` | `workflow_dispatch` のみ |

つまり現状は「PRを作る」→「自動でプレビューが立つ」という経路が存在せず、`main`/`production` への push（＝実質マージ）で直接本番へデプロイされる構成になっている。Firebase Hosting のプレビューチャンネル関連のコマンド・ワークフローもリポジトリ内に存在しない。

### 2. プレビューURLの通知の仕組み（LINE WORKS・Slack・メール等） → **無い**

リポジトリ全体（ワークフロー・関数・スクリプト）を `slack` / `LINE WORKS` / `webhook` / `smtp` 等のキーワードで検索したが、通知を送信するコードは見つからなかった。`docs/ロードマップ.md` に「該当スタッフへの LINE WORKS Bot 通知」という**将来構想メモ**はあるが、これは予定登録の通知に関するアイデアであり、CI/プレビューURL通知とは無関係かつ未着手。

### 3. Firebase Hosting プレビューチャンネルでの実現案（提案のみ・未実装）

`firebase.json` の `hosting` はターゲット指定のないデフォルト構成なので、`firebase hosting:channel:deploy` はそのまま使える。以下は導入する場合の概要（**実装はしていない**）。

1. **新しいワークフローを追加**（例 `.github/workflows/preview.yml`）。トリガーは `pull_request: [opened, synchronize, reopened]`
2. `npm ci && npm run build:hosting` でビルド（本番と同じ実データ接続構成でプレビューしたいので `build:hosting` を使う想定。デモ扱いでよければ `npm run build` でも可）
3. 認証は `deploy-production.yml` と同じ **WIF（鍵レス）** を流用（`GCP_WIF_PROVIDER` / `GCP_DEPLOY_SA` / `FIREBASE_PROJECT_ID` は既存の Repository Variables をそのまま使える）
4. デプロイは公式アクション `FirebaseExtended/action-hosting-deploy@v0` を使うと、**発行されたプレビューURLを自動でPRにコメント**してくれる（チャンネルIDは例えば `pr-${{ github.event.pull_request.number }}`、`expires: 7d` 程度を推奨）
   - このアクションが打つPRコメント自体が、GitHubアプリの通知（プッシュ通知）としてiPhoneに届く。これだけで「②数分後にiPhoneへプレビューURLが通知される」の大部分は満たせる可能性が高い（GitHub側の通知設定に依存）
   - LINE WORKS 等の通知が別途必要な場合は、同じワークフローの後続ステップで Webhook POST を追加する必要がある（Webhook URL 等のSecretsの追加登録が別途必要。現状ゼロから用意する作業になる）
5. PRクローズ時に `hosting:channel:delete` するクリーンアップ処理も合わせて用意するのが望ましい（放置するとプレビューチャンネルが溜まる）

### 4. Cloud Functions（Document AI・Vertex AI連携）のプレビューに関する制約

- **Firebase Hosting のプレビューチャンネルは Hosting（静的配信）だけを切り替える機能であり、Cloud Functions 自体はプレビュー化されない。** `firebase.json` の `hosting.rewrites` は `"**" → /index.html`（SPA用）のみで Functions へのリライトは無いため、この点自体はシンプルだが、フロントは `VITE_OCR_ENDPOINT` で **本番の Functions URL を直接叩く**構成（`recognizeSheet` は `asia-northeast1-<project>.cloudfunctions.net/recognizeSheet`）。したがって、プレビューチャンネルで確認作業（OCR取込・測定登録・削除など）を行うと、**その操作は実際には本番の Firestore/Storage/Functions に対して行われる**。テスト目的の操作が本番データに影響し得る点に注意が必要（現状 staging 用の別 Firebase プロジェクトは存在しない）
- **`DOCAI_LOCATION` 等の環境変数を誤って変更しないための注意点**：
  - プレビュー用ワークフローは `firebase deploy --only hosting:<channelId>` のように **Hosting のみ**をデプロイ対象にすること。`--only functions` や `--only functions,firestore:rules,...` を含めると、`deploy-production.yml`/`deploy-functions.yml` と同様に `functions/.env` を Repository Variables から生成するステップが必要になり、そこで `DOCAI_LOCATION`（既定 `us`）を上書きしてしまうリスクが生まれる
  - **プレビュー用ワークフローには Functions のデプロイ・`.env` 生成ステップを含めないことを原則とする**（Functions は既存の `deploy-production.yml`/`deploy-functions.yml` にのみ委ねる）
  - `DOCAI_LOCATION` と Vertex AI エンドポイント（`visionread.js` の `asia-northeast1`）は本ファイル冒頭の「絶対に変更してはいけない設定」に該当する。プレビュー環境整備の作業であっても、この2点には一切手を触れないこと

---

## 参考ドキュメント

- `docs/OCR-BACKEND.md` — OCR バックエンドのアーキテクチャ・セットアップ・セキュリティ注意点
- `docs/実データ取り込み.md` — 実データ（嘉島町 介護予防健診データ）の取込み手順・Firestore データモデル
- `docs/削除と復元.md` — 削除の流れと控えからの復元手順、**職員の権限区分が無い点の明記**
- `docs/運用者チェックリスト.md` — 運用者（GCP/Firebase 契約者）側の残タスク
- `docs/ロードマップ.md` — 将来構想メモ

---

## 承認済み職員だけがデータに触れる（★2026-10-22・嘉島町役場からの照会を機に修正）

**職員の承認（`staff/{uid}` の有無）は3か所で見る。1か所だけ直すと穴が開く。**

| | 場所 | 条件 |
| :-- | :-- | :-- |
| ① データベース | `firestore.rules` の `isStaff()` | `exists(.../staff/$(request.auth.uid))` |
| ② 用紙の画像 | `storage.rules` の `isStaff()` | `firestore.exists(/databases/(default)/documents/staff/...)`（クロスサービス参照） |
| ③ 文字読み取りの入口 | `functions/index.js` の `requireStaff()` | ID トークン検証 ＋ `staff/{uid}` の存在 |

**修正前に何が起きていたか。** ①だけが職員を要求し、②③は「ログインしていれば誰でも」だった。
Firebase Auth の self-signup が開いているため、第三者が作ったアカウントや
電子手帳の利用者アカウント（`portalUsers`）からでも、
**氏名が写った記録用紙の画像を読めて、しかも削除できた**。
③は `cfg.apiKey` が空のとき検査ごと飛ばす実装で、CI が作る `.env` に `OCR_API_KEY` が
入っていないため常に空＝実質無認証の公開エンドポイントだった（Document AI を誰でも回せた）。

**★2026-12-24 3か所とも「初めのパスワードのまま」の印（`staff/{uid}.mustChangePassword == true`）も見る。**
印のある職員は、変えるまで職員として扱わない（自分の `staff` を読むことと `changeFirstPassword` だけは通る）。
印を立てるのは発行・再発行（Functions）・`grant-staff.mjs`・印付けスクリプト、外すのは `changeFirstPassword` だけ。
`staff` は画面から作れない・氏名しか直せない。設計は `docs/data-design.md`「職員の初回パスワード変更」。
エミュレータの検査は `scripts/check-rules-firstpw.mjs`（`check.yml` で走る。この端末でも arm64 の Java で起動できた）。

**守り方。** `scripts/check-rules-staff.mjs`（`npm run check` に登録）が3か所をまとめて検査する。
「ログインしていれば通す」書き方に戻すと落ちる。

**★エミュレータでは検証できない。**
この端末の Java は x86 専用で Firebase エミュレータが起動しない（`Bad CPU type in executable`）。
加えて **Storage エミュレータはクロスサービス参照に対応していない**ので、動いても②は検証できない。
→ **本番に出したら、職員アカウントで「取込」「当日参加」の画面を開き、
用紙の画像が表示されることを実機で必ず確かめること。** 表示されなければ②を戻して報告する。

**影響範囲の確認（2026-10-22 実コードで確認）。**
`sheets/` に触るのは `src/lib/db.js:50`（アップロード）と
`sheetImageUrl` / `deleteSheetImage`（`src/screens/Import.jsx` / `WalkIn.jsx` / `Mobile.jsx`）だけ。
いずれも `AuthGate` の職員側の分岐にしか無いので、**職員の操作は何も変わらない**。
電子手帳の利用者は `sheets/` を一度も読まない。
`onSheetImageUpload`（取り込みパイプライン）は Admin SDK なのでルールの対象外＝影響なし。

**まだ残っているもの（コードでは直せない）。**
Firestore の時点復旧（PITR）が未設定。これは GCP 側の設定なので、運用者が次の1行を実行する。
```bash
gcloud firestore databases update --database='(default)' --enable-pitr --project cruto-motion
```
