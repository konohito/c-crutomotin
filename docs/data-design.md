# Motion（c-crutomotin）データ設計書

> この文書は Firestore／Storage の構造・ルール・移行の設計を残す場所。
> 実装より先にここを更新し、「未決事項」に実装を止めるものが残っている間は実装を始めない。
> 個人情報・パスワードの値は書かない（件数と形だけ）。

---

# 職員の初回パスワード変更（2026-12-24）

## 0. 目的と範囲

ほかの Cruto アプリ（Cockpit 付録Y・Circuit `functions/first-password.js`・Cuole §19）と同じ仕組みを Motion に入れる。

1. 職員の発行・再発行は、サーバー（Cloud Functions）が作った初めのパスワードを、発行した職員の画面に1回だけ表示する（ログ・監査記録に値を残さない）。
2. 初回は必ず変更する。印（`staff/{uid}.mustChangePassword == true`）が立っている間は変更画面から先へ進めない。
3. 新しいパスワードは16文字以上（見た目の1文字で数える＝`Array.from(pw).length`）。画面とサーバーの両方で断る。印を外せるのはサーバーだけ。
4. 以前みんなに配っていた共通の弱いパスワードは、他アプリと同じ SHA-256 の表で断る（値はどこにも書かない）。
5. 変更が済むまで Firestore／Storage のルールと文字読み取りの入口でも仕事のデータを開けない。印がある人でも「自分の staff 文書を読む」「変更の関数を呼ぶ」は通る。
6. 手帳の利用者本人のログイン（`portalUsers`・`isPortalOwner`）には一切かけない。採点・点数の計算には触らない。
7. いまの職員に印を付けるスクリプトは用意するだけ（既定 dry-run・実行フラグ必須・projectId `cruto-motion` 明示・すでに自分で変えた人は既定で外す）。実行しない。

対象外: 手帳の利用者のアカウント発行（`src/lib/techo.js` の `issuePortalAccount`）、Firebase Auth のプロジェクト全体のパスワードポリシー（コンソール側の設定）、self-signup の停止。

## 1. 裏取り（いまの作り・ファイル:行）

| 何 | 場所 | 事実 |
| :-- | :-- | :-- |
| 職員の承認 | `firestore.rules:9-12` | `isStaff()` は `exists(staff/{uid})` だけ。印は見ていない |
| staff 文書の書き手 | `firestore.rules:24-27` | `allow create, update, delete: if isStaff()`＝承認済みの職員なら誰でも、どの職員の staff 文書でも、どの欄でも作れる・書ける・消せる |
| 手帳の利用者 | `firestore.rules:16-20` | `isPortalOwner(userId)` は `portalUsers/{uid}` を見る。staff とは別の文書 |
| Storage の承認 | `storage.rules:36-39`, `:41-49` | `firestore.exists(staff/{uid})`（クロスサービス）。対象は `sheets/{batchId}/{fileName}`（記録用紙の写真・PDF） |
| クロスサービスの IAM | `storage.rules:24-35` | `roles/firebaserules.firestoreServiceAgent` は 2026-10-26 に付与済み。`firestore.get` も同じ権限で動く |
| 文字読み取りの入口 | `functions/index.js:48-81`, `:91` | `requireStaff()` が ID トークン検証＋`staff/{uid}` の有無だけを見る |
| Functions の流儀 | `functions/index.js:8-10`, `:22` | v2・`onRequest`（CORS 手書き）と `onObjectFinalized` のみ。`onCall` はまだ無い。region `asia-northeast1` |
| 職員の発行 | `src/lib/staffAdmin.js:59-108` | **画面が**副アプリで `createUserWithEmailAndPassword`（`:74`）→ 自分で `staff/{uid}` を `setDoc(merge)`（`:105`）。パスワードは発行する職員が手で打つ（`src/screens/Staff.jsx:79-80`、注記「6文字以上」） |
| 解除済みの再承認 | `src/lib/staffAdmin.js:77-91` | アカウントが既にあれば、**本人のいまのパスワード**でサインインして uid を取り、承認だけし直す |
| 解除 | `src/lib/staffAdmin.js:111-117` | `staff/{uid}` を消すだけ（Auth アカウントは残る） |
| 氏名の編集 | `src/lib/staffAdmin.js:30-36` | `setDoc(staff/{uid}, {name}, {merge:true})`。書く欄は `name` だけ |
| staff への書き込み経路 | `src/` 全体の grep | 上の3つ（`:34` `:105` `:115`）だけ。ほかに staff を書くコードは無い |
| 最初の1人 | `functions/scripts/grant-staff.mjs:31` | Admin SDK で `{email, name, addedAt}` を merge。印は付けない |
| 本人のパスワード変更 | `src/lib/auth.js:67-83`, `src/modals/PasswordModal.jsx:17` | 画面が再認証→`updatePassword` を直接呼ぶ。下限6文字（`:80` も「6文字以上」）。印も無く強制も無い |
| ログイン後の流れ | `src/ui/AuthGate.jsx:68-110` | `loadRealData()`（`users` を全件 get）→ `permission-denied` なら `denied` → `loadPortalData` → 手帳か「閲覧権限がありません」 |
| denied の判定 | `src/lib/realdata.js:488-526` | 最初の読み取り（`users` の一覧）で `permission-denied` が出たら `denied:true` |
| 自動ログアウト（#96） | `src/ui/AuthGate.jsx:72-92`, `src/lib/idle.js:73-75` | `isStaffBoot`（`loaded===true && !denied`）のときだけ数え始める。手帳の利用者・読み込み失敗には掛けない |
| プロフィール | `src/ui/AuthGate.jsx:127-135`, `src/lib/staffAdmin.js:20-27` | `getStaffProfile` が自分の staff を get。失敗は null に握りつぶす |
| オフライン永続化 | `src/lib/db.js:30-38` | `getFirestore(app)` のみ。`persistentLocalCache` / `enableIndexedDbPersistence` は src 全体で0件＝端末に台帳の写しは残らない |
| 手帳の発行 | `src/lib/techo.js:14`, `:145-182` | ログインIDは `u+参加者ID@techo.cruto-motion.app`。`portalUsers/{authUid}` を職員が作る |
| 弱いパスワードの表 | `c-cockpit-wt-pw16/functions/weak-passwords.js:15`, `c-circuit-wt-pw16/functions/weak-passwords.js:28` | どちらも SHA-256 を1件だけ持ち、**同じ値**。Motion には表もハッシュも無い |
| 初めのパスワードの生成器 | `c-cockpit-wt-pw16/functions/initial-password.js`（Circuit と同一内容） | `crypto.randomBytes`・4文字×3ブロック・読み違えやすい文字を除外 |
| 検査 | `package.json:15`（`npm run check`）, `scripts/check-rules-staff.mjs:54-96`, `src/lib/staffReapprove.test.mjs:56` | ルール3か所は字面の検査。`staffReapprove.test.mjs` は画面の `createUserWithEmailAndPassword` を字面で固定している（作り替えで書き直しになる） |
| CI | `.github/workflows/check.yml:27-55` | PR・push で `npm run check` と `functions` の `npm test`。エミュレータは走らせていない |
| 配信 | `.github/workflows/deploy-production.yml:95-101`, `firebase.json:5` | main への push で **1つのコマンド**が hosting・functions・firestore:rules・indexes・storage を全部出す。Functions の predeploy で `npm test` |
| firebase-tools | `functions/package.json:27` | `^13.23.0`（devDependencies） |

## 2. アクセスパターン表（変えたあと）

「仕事のデータ」＝ `users` `measurements` `batches`（と `recognitions`） `walkins` `config` `events` `merges` `techo`（職員として） `portalUsers`（職員として） `deletedRecords` `deletionLogs`。

| 誰が | 仕事のデータ | 自分の `staff/{uid}` | ほかの職員の `staff` | `changeFirstPassword` | `issueStaffAccount` / `reissueStaffPassword` | Storage `sheets/**` | `recognizeSheet` |
| :-- | :-- | :-- | :-- | :-- | :-- | :-- | :-- |
| 印あり職員 | **拒否**（読み・書きとも） | get 許可（変更画面に回すため） | 拒否 | **許可**（16文字以上・表に無い・5分以内に入り直している・メール/パスワードの券） | 拒否（呼んだ人が印ありなので断る） | **拒否** | **拒否**（403） |
| 印なし職員 | 従来どおり | 従来どおり | 一覧・get 可／`name` だけ更新可／解除（delete）可／**作成は不可** | 拒否（409「いまは変更を求められていません」） | **許可**（新しい職員は印つきで作られる） | 従来どおり | 従来どおり |
| 手帳の利用者本人 | 自分の `users` `measurements`(get) `techo` だけ（従来どおり・**何も変えない**） | 文書が無い（読める式はあるが中身は無い） | 拒否 | 拒否（staff 文書が無い） | 拒否 | 拒否（従来どおり） | 拒否（従来どおり） |
| 「管理者」 | Motion には役割の区分が無い（`docs/削除と復元.md`・`staffAdmin.js:1`「全職員が同じ権限」）。発行・再発行できるのは「承認済みで印の無い職員」＝上の行。**B3 確定：今と同じ** | | | | | | |
| サーバー（Admin SDK） | ルール対象外 | 印の立て・下ろしの唯一の書き手 | 発行時に作成 | — | — | 対象外 | — |

頻度: 発行・再発行は年に数回、変更は人数ぶん1回ずつ。毎リクエストのルール評価はすでに `staff/{uid}` を1回引いており、件数は増えない（§8）。

## 3. 概念ER図

```mermaid
erDiagram
  AUTH_USER ||--o| STAFF : "uid が同じ"
  AUTH_USER ||--o| PORTAL_USER : "uid が同じ（手帳の利用者）"
  PORTAL_USER }o--|| USERS : "userId"
  STAFF {
    string uid PK "Auth の uid（docID）"
    string email
    string name "職員が画面で直せる唯一の欄"
    timestamp addedAt
    bool mustChangePassword "新設・サーバーだけが書く"
    timestamp pwIssuedAt "新設・サーバー"
    string pwIssuedBy "新設・サーバー（発行した職員の uid）"
    timestamp pwChangedAt "新設・サーバー"
    string mustChangeSource "新設・issue|reissue|backfill-20261224|grant-staff"
    int schemaVersion "新設・2（無い文書は 1 とみなす）"
  }
  PORTAL_USER {
    string uid PK
    string userId
    string loginId
  }
```

`STAFF` と `PORTAL_USER` は別の文書。印は `STAFF` にだけ置くので、手帳の利用者のルール（`isPortalOwner`）には触れない。

## 4. コレクション・フィールド

**新しいコレクションは作らない。** `staff/{uid}`（docID＝Auth の uid・不変）に欄を足すだけ。インデックスの追加も無い。

| 欄 | 型 | 書き手 | いつ | 意味 |
| :-- | :-- | :-- | :-- | :-- |
| `mustChangePassword` | bool | サーバーのみ | 発行・再発行で `true`／変更完了で `false`／印付けスクリプトで `true` | 無い＝`false` とみなす（`data.get('mustChangePassword', false)`）。既存の文書は無いまま動く |
| `pwIssuedAt` | Timestamp | サーバー | 発行・再発行 | 初めのパスワードを作った時刻 |
| `pwIssuedBy` | string | サーバー | 発行・再発行 | 作った職員の uid（値ではなく事実だけ） |
| `pwChangedAt` | Timestamp | サーバー | 変更完了 | 本人が16文字以上に変えた時刻 |
| `mustChangeSource` | string | サーバー・スクリプト | 印を立てたとき | `issue` / `reissue` / `backfill-20261224` / `grant-staff`。スクリプトの戻し（`--revert`）が自分で立てた印だけを外すのに使う |
| `schemaVersion` | number | サーバー・スクリプト | 上のどれかを書いたとき | `2`。無い文書は `1`（この節より前の形） |

既存の `email` `name` `addedAt` は変えない。`name` は従来どおり職員が画面で直せる（ルールでこれ以外は書けない）。

時刻は Timestamp（`FieldValue.serverTimestamp()`）で保存し、表示時に JST へ。

## 5. 非正規化と同期責任

- 非正規化は無い。印は `staff/{uid}` の1か所だけに置き、Firestore ルール・Storage ルール・`requireStaff()` の3か所が**同じ文書の同じ欄**を読む（`CLAUDE.md`「承認済み職員だけがデータに触れる」の3か所の表に、印の行を足す）。
- 印の上げ下げの責任: 上げる＝`issueStaffAccount` / `reissueStaffPassword` / 印付けスクリプト / `grant-staff.mjs`、下げる＝`changeFirstPassword` だけ。
- 16 と弱いパスワードの表は、サーバー側の `functions/src/first-password.js`（`FIRST_PW_MIN = 16`・`pwLength`）と `functions/src/weak-passwords.js` が正。画面の写し（`src/lib/first-password.js`）は値が同じかを検査で突き合わせる（Circuit の `first-password-16.test.mjs` と同じ流儀）。画面側に弱いパスワードの表を持つかは任意（持つなら同じハッシュ。サーバーで必ず断るので、画面は文字数だけでもよい）。
- 弱いパスワードの表は Cockpit・Circuit と同じ SHA-256 を1件（`f59716a1…347e` の64桁。Cockpit `functions/weak-passwords.js:15` と同じ値）。**値そのもの・ヒントをコメントに書かない。** 3リポジトリで片方だけ足さない。
- 他リポジトリが読むコレクション・欄は変えない（Motion は独立プロジェクト。`staff` を読む他アプリは無い）。

## 6. ルール方針（具体的な式）

### 6-1. `firestore.rules`

```
// 承認済み職員か（印が立っている間は職員として扱わない）
function staffPath() {
  return /databases/$(database)/documents/staff/$(request.auth.uid);
}
function isStaff() {
  return request.auth != null
    && exists(staffPath())
    && get(staffPath()).data.get('mustChangePassword', false) != true;
}

match /staff/{uid} {
  // 本人は印があっても自分の1件を読める（変更画面に回すため）
  allow read: if isStaff() || (request.auth != null && request.auth.uid == uid);
  // 作るのはサーバーだけ（印の無い文書をクライアントが作れないように。
  // 消して作り直すと印の無い文書にできるので、create は閉じる）
  allow create: if false;
  // 職員が直せるのは氏名だけ。印・発行の記録・email は書けない
  allow update: if isStaff()
    && request.resource.data.diff(resource.data).affectedKeys().hasOnly(['name'])
    && request.resource.data.name is string
    && request.resource.data.name.size() <= 60;
  // 解除は従来どおり（消しても、作り直せるのはサーバーだけ）
  allow delete: if isStaff();
}
```

- ほかの match（`batches` `users` `measurements` ほか）は**1文字も変えない**。全部が `isStaff()` を通るので、印のある人は読み・書きとも自動で止まる。
- `isPortalOwner()` と、手帳の利用者が使う `users` / `measurements`(get) / `techo` / `portalUsers` の本人の式は変えない。`isStaff() || isPortalOwner(...)` の OR なので、印の判定は利用者本人に効かない。
- ルールはフィルタではない: 印のある人のクエリ（`users` の一覧）は全体が拒否される。画面は印を見たら**そもそもクエリを出さない**（§7）。
- `name.size() <= 60` は既存の `updateStaffName` が書く値（氏名）を想定。上限値は未決 N9 に含める（止めない）。
- 読み取り回数: `exists` と `get` は同じ文書（`staff/{uid}`）なので、同じ評価の中では1回として数えられる（Cockpit 付録Y-4 と同じ解き方）。

### 6-2. `storage.rules`

```
function staffPath() {
  return /databases/(default)/documents/staff/$(request.auth.uid);
}
function isStaff() {
  return request.auth != null
    && firestore.exists(staffPath())
    && firestore.get(staffPath()).data.get('mustChangePassword', false) != true;
}
```

- `match /sheets/{batchId}/{fileName}` の4つの操作（read / create, update / delete）は従来どおり `isStaff()` を通す。式はそのまま。
- 必要な IAM（`roles/firebaserules.firestoreServiceAgent`）は付与済み。`firestore.get` は `exists` と同じ権限で動く。**付与が外れていると承認済み職員も全部断られる**（2026-10-26 の事故）ので、配信後に実際に1枚上げて確かめる。
- 写真・PDF は開けない・上げられない・消せない、の3つとも止まる。手帳の利用者は元から `sheets/` を使わない（`CLAUDE.md` 2026-10-22 の確認）。

### 6-3. `functions/index.js` の `requireStaff()`（3か所目）

`if (!snap.exists)` のあとに、`snap.get('mustChangePassword') === true` なら 403「パスワードを変えてからお使いください」で断る。確認に失敗したら通さない（既存の 503 のまま）。

## 7. Functions の関数（名前・入出力・確かめること）

すべて v2 `onCall`（`firebase-functions/v2/https`）・region `asia-northeast1`（`setGlobalOptions` を継承）。CORS とトークンの検証は `onCall` が行う。本体はテストから偽物の `db` / `auth` を渡せるように `functions/src/staff-accounts.js` に分け、`index.js` は export するだけ（export しないとデプロイされない）。

### 7-1. `issueStaffAccount`（職員を追加）

- 入力: `{ email: string, name?: string }`
- 出力: `{ ok: true, uid, email, name, password, reused: bool }`（`password` はこの応答にだけ載る）
- 確かめること:
  1. 呼んだ人がログイン済み・`sign_in_provider == 'password'`。
  2. 呼んだ人の `staff/{uid}` があり、印が `true` でない（印のある人は発行できない）。
  3. `email` の形（空白を除き、`@` を含み、長さ上限）。`@techo.cruto-motion.app`（手帳の利用者のドメイン）は断る。
  4. その email の Auth アカウントが既にある場合: `portalUsers/{そのuid}` があれば断る（手帳の利用者を職員にしない）。無ければ「解除済みの方の承認し直し」とみなし、パスワードを作り直す（`reused: true`）。**B1 確定**。すでに `staff/{uid}` がある方は断る（勝手にパスワードを変えない。作り直すのは再発行の口）
  5. 初めのパスワードは `functions/src/initial-password.js`（Cockpit・Circuit と同一内容の生成器）で作る。
- 書くもの: Auth `createUser({email, password})` または `updateUser(uid, {password})`＋`revokeRefreshTokens(uid)`。そのあと `staff/{uid}` を `set(merge)`: `email` `addedAt`（新規のみ） `name`（渡されたときだけ。空で既存の氏名を消さない＝`staffAdmin.js:100-104` の決まりを引き継ぐ） `mustChangePassword:true` `pwIssuedAt` `pwIssuedBy` `mustChangeSource:'issue'` `schemaVersion:2`。
- 順番: Auth を作れてから staff を書く。staff を書けなかったら、新しく作った Auth アカウントは消す（作り直しのときはパスワードが変わったまま残るので、応答で「もう一度押してください」と返す）。
- ログ: `{action:'staff.issue', caller, target, reused}` だけ。**パスワードの値・email 以外の個人情報をログに出さない。**

### 7-2. `reissueStaffPassword`（パスワードの再発行）

- 入力: `{ uid: string }`
- 出力: `{ ok: true, password }`
- 確かめること: 7-1 の1と2／対象の `staff/{uid}` がある／**自分自身は不可**（自分で自分を締め出さない。自分の変更は 7-3 か本人の変更画面）。
- 書くもの: `updateUser(uid, {password})` → `revokeRefreshTokens(uid)` → `staff/{uid}` に `mustChangePassword:true` `pwIssuedAt` `pwIssuedBy` `mustChangeSource:'reissue'` `schemaVersion:2`（merge）。
- 再発行された人がログイン中だった場合、ルールは印を即座に見るので、その瞬間から仕事のデータは読めない。トークンの失効で次の更新時にログアウトされる。

### 7-3. `changeFirstPassword`（初めのパスワードから変える）

- 入力: `{ newPassword: string }`
- 出力: `{ ok: true }`
- 確かめること（Cockpit `functions/first-password-change.js`・Circuit `functions/first-password.js` と同じ）:
  1. ログイン済み・`sign_in_provider == 'password'`。
  2. `auth_time` が5分以内（画面は「いまのパスワード」で再認証してから呼ぶ。端末を借りた人が勝手に変えられないように）。
  3. `staff/{uid}` があり、`mustChangePassword === true`（印の無い人は 409。ふだんの変更の口にしない）。
  4. `pwLength(newPassword) >= 16`（`Array.from(pw).length`）。
  5. `isWeakPassword(newPassword)` が false。
- 書くもの: `updateUser(uid, {password})` が成功してから `staff/{uid}` に `mustChangePassword:false` `pwChangedAt` `schemaVersion:2`（merge）。逆順にすると、失敗したのに印だけ外れる。
- エラーは日本語の文で返す（`HttpsError('invalid-argument', '新しいパスワードは16文字以上にしてください。')` ほか）。画面の `errText` を通しても英語が出ないこと。
- パスワードの値はログにも返り値にも出さない。

### 7-4. `recognizeSheet` の変更

`requireStaff()` に印の判定を足すだけ（§6-3）。入出力は変えない。

## 8. 画面の流れ

構成は Vite＋React 18（`src/`）。呼び出しは `firebase/functions` を動的 import（`getFunctions(app, 'asia-northeast1')`。エミュレータは `VITE_FUNCTIONS_EMULATOR` があれば接続）。新しい口は `src/lib/staffAccounts.js` の1か所。

### 8-1. ログイン後（`src/ui/AuthGate.jsx` の `RealDataBoot`）

1. ログインできたら、**`loadRealData()` より先に**自分の `staff/{uid}` を get する（新設 `getOwnStaffGate(uid)`。結果は `none` / `must` / `ok` / `error` の4つ。`getStaffProfile` のように失敗を null に握りつぶさない）。
2. `must` → 変更画面（新設 `src/screens/FirstPassword.jsx`）だけを描く。台帳の読み込み・手帳の判定・業務画面には進まない。ログアウトのボタンは置く。
3. `error` → 既存の `LoadFailed`（やり直す／ログアウト）。通信の失敗を「承認されていません」と見せない。
4. `none` → 従来どおり（`loadRealData` → denied → 手帳か NoAccess）。**手帳の利用者はここを通るので、何も変わらない。**
5. `ok` → 従来どおり。
- 先に印を見る理由: 印のある人が `loadRealData()` を呼ぶと `permission-denied` → `denied` → 手帳の判定 →「閲覧権限がありません」になり、変更画面にたどり着けない（`realdata.js:526`）。

### 8-2. 変更画面（`FirstPassword.jsx`）

- 入力: いまのパスワード／新しいパスワード／新しいパスワード（確認）。
- 画面での確認: `Array.from(next).length >= 16`、確認と一致、いまのパスワードと同じでない。弱いパスワードの表を画面に持つなら同じハッシュで確認（任意）。
- 送る: `reauthenticateWithCredential`（いまのパスワード）→ `changeFirstPassword({newPassword})`。`hold('saving')` で自動ログアウトに切らせない。
- 成功したら: 新しいパスワードで `signInWithEmailAndPassword` し直す（サーバーがパスワードを変えるとトークンが失効する場合があるため、確実に新しいログインにする）→ 8-1 の1からやり直す。
- 見た目はログイン画面と同じ枠（`login.css` の `mlg`）。説明は1行、詳しくはヘルプ（?）。絵文字を使わない。専門用語（「印」「フラグ」）を画面に出さない（例「16文字以上の新しいパスワードに変えてから使えます。」。発行・再発行・印付けのどれで来た人にも合う文にする）。
- 成功・失敗の知らせを足したら `scripts/check-blank-safe.mjs` の `SUCCESS` に足す（`CLAUDE.md`「知らせの成否は文言で見分けている」）。

### 8-3. 職員管理（`src/screens/Staff.jsx`・`src/lib/staffAdmin.js`）

- 「職員を追加」: 入力はメールアドレスと氏名だけ。**初期パスワードの入力欄を外す**（サーバーが作る）。押すと `issueStaffAccount`。
- 応答の `password` を、その場の画面に1回だけ表示する（コピーのボタン・「この画面を閉じると二度と表示されません」）。state にだけ持ち、`localStorage`・console・トーストには出さない。閉じたら消す。
- 一覧の各行に「パスワードを再発行」（自分の行は押せない）。押すと確認 → `reissueStaffPassword` → 1回だけ表示。
- 一覧に「まだパスワードを変えていません」の印（`mustChangePassword == true` の行）。
- `addStaff` の副アプリによる作成・既存アカウントへのサインイン（`staffAdmin.js:59-108`）は撤去する。`revokeStaff`・`updateStaffName` はそのまま（ルールで `name` だけ書ける）。
- ヘルプの文言（`Staff.jsx:136-138`「同じメールアドレスと、その方のいまのパスワードを入れてください」）は「同じメールアドレスを入れると、初めのパスワードを作り直して表示します」に直す（B1 確定）。

### 8-4. 自動ログアウト（#96）との関係

- `cruto-idle.js`（指紋 `cruto-idle.sha256` で固定）は触らない。
- 業務画面での数え始め（`isStaffBoot` → `beginStaffIdle`）は変えない。印のある人はそこまで進まない。
- 変更画面でも数えるか → **未決 N2**（推奨は数える。職員のログイン中の画面なので、放置された初めのパスワードの画面を30分で閉じる）。数える場合も `beginStaffIdle` を `AuthGate` から呼ぶだけで、`idle.js` は変えない。

### 8-5. ふだんのパスワード変更（`PasswordModal.jsx`）

印の無い職員がサイドバーの鍵から変える口。**この設計では仕組みを変えない**（未決 N1）。

## 9. 印付けスクリプトの仕様（用意するだけ・実行しない）

`functions/scripts/flag-staff-must-change.mjs`

- 既定は下見（何も書かない）。書くのは `--write --project cruto-motion` の両方があるときだけ。`--project` が `cruto-motion` 以外なら何もせずに止まる。`GOOGLE_CLOUD_PROJECT` の値と食い違っても止まる。
- 認証は手元の ADC（Admin SDK）。エミュレータ（`FIRESTORE_EMULATOR_HOST`）でも同じ手順で動く。
- 対象: `staff` の全文書。各 uid について Auth の記録を引く。
  - Auth アカウントが無い → 対象外（件数だけ出す）
  - すでに `mustChangePassword === true` → 何もしない
  - `pwChangedAt` がある（この仕組みで変更済み）→ 対象外
  - **すでに自分で変えた人**（既定で外す）: Identity Toolkit の `accounts:lookup`（Admin の権限）が返す `passwordUpdatedAt` と `createdAt` の差が 60 秒を超える人。`passwordUpdatedAt` が取れないときは「判定できない」として**印を付ける側**に入れ、件数を別に出す（判定できないものを「変えた」とみなさない）。`--include-changed` を付けると、自分で変えた人にも付ける（6文字で変えた人も16文字にそろえたい場合）。判定の閾値と取り方は未決 N4
  - 印を付ける → `mustChangePassword:true` `mustChangeSource:'backfill-20261224'` `schemaVersion:2`（merge）。ほかの欄に触らない
- 書く前に、書き換える文書を `~/cruto-data-archive/motion-firstpw-<日時>/before.jsonl` に控える（リポジトリの外・権限 600）。控えに入れるのは uid と staff 文書の印まわりの欄だけ（パスワードに関わる値・ハッシュは入れない）。
- 1件ずつ書き、`progress.log` に残す。途中で止まったらもう一度流せば残りだけ書く。
- `--revert <控えの場所> --write --project cruto-motion`: `mustChangeSource == 'backfill-20261224'` かつ印が `true` のままの文書だけ、印と `mustChangeSource` を消す（本人が変更を済ませた人・再発行された人には触らない）。
- 出力は件数だけ（対象・付けた・外した理由別・判定できない）。**氏名・メールアドレスを出さない。**
- 知らない引数は何もせずに止まる。
- 実行は配信（§10）のあと。`CLAUDE.md` に実行日を書く表を置く。

あわせて `grant-staff.mjs` は既定で印を付ける（`mustChangeSource:'grant-staff'`）。付けないときは `--no-must-change`。未決 N3。

## 10. 出す順（main マージで何が自動で出るか）

- main にマージすると `deploy-production.yml` が **1回の `firebase deploy`** で hosting・functions（新しい3関数＋`recognizeSheet`）・firestore:rules・storage を出す。ルールと Functions を別の日に出す仕組みは無い。コマンドの中で出る順番には頼らない設計にする。
- 順番がずれたときに誰が困るか:

| 先に出たもの | 困る人 | 何が起きるか | 安全か |
| :-- | :-- | :-- | :-- |
| ルール（Firestore） | 古い画面で職員を追加しようとした人 | 古い画面は staff を自分で作るので `create:false` で断られる（「追加できませんでした」） | 安全（データは漏れない） |
| ルール | 印のある人 | **配信の時点で印のある人は0人**（印は発行・再発行・スクリプトでしか立たず、どれも配信後） | 影響なし |
| 画面（Hosting） | 新しい画面で職員を追加しようとした人 | 関数がまだ無いのでエラー | 安全・数分 |
| Functions | なし | 古い画面は新しい関数を呼ばない。`recognizeSheet` の印の判定は印のある人にしか効かない | 影響なし |
| Functions だけ失敗（部分失敗） | 職員を追加したい人 | 追加・再発行・変更ができない。ルールと画面は新しい | 安全。Actions を見て再実行 |

- 開いたままの古い画面（タブ）: 追加だけが断られる。読み書きは従来どおり。`NewVersionBar` で開き直しを促す。
- 手順: ①PR で CI（`check.yml`・エミュレータ検査を含む）が緑 → ②夜間など使う人が少ない時間にマージ → ③Actions の成功を確かめる → ④職員のアカウントで「取込」「当日参加」を開き、用紙の画像が出ること・1枚上げられることを実機で確かめる（Storage のクロスサービス） → ⑤エミュレータで済ませた印つきの流れを、本番では試験用アカウント1つで発行→初回変更→業務画面まで通す → ⑥印付けスクリプトを下見 → 判断を仰ぐ → `--write`。
- 必要な権限の確認: Functions の実行 SA が Firebase Auth の管理（`createUser` / `updateUser` / `revokeRefreshTokens`）を行えること、デプロイ SA が `onCall` の Cloud Run に公開の起動権限を付けられること（★2026-12-24 点検で訂正：`recognizeSheet` は本番で 403＝公開になっていない。「同じ権限はあるはず」は誤り。出したあと `functions/scripts/check-callables.mjs` で確かめる。§16-2）。

## 11. 戻し方

- `git revert` 1つで画面・ルール・関数の中身が前に戻る（次の main push で全部出る）。
- 戻したあと、印が立っている人がいても、古いルール・古い画面は印を見ないので**今日と同じ状態**（変更の強制が無い）に戻るだけ。データは壊れない。
- 新しい関数がソースから消えると、`firebase deploy --non-interactive` は消えた関数の削除で止まるか残すかのどちらか（firebase-tools の版で挙動が違う。未確認）。残った場合も、`issueStaffAccount` が作るのは印つきの staff 文書なので、古いルールのもとでは普通の職員になるだけ（害は無い）。止まった場合は `--force` を付けずに手で扱わない（デプロイは GitHub 経由のみ）→ 戻しの PR で関数を空の実装にして残す、で対処する。
- 印付けスクリプトを流したあとに戻す場合: 先に `--revert` で `backfill-20261224` の印を外してから revert する（外さなくても安全だが、もう一度進めるときに印の由来が混ざらないように）。
- 発行・再発行で配った初めのパスワードは、戻しても有効なまま。戻したあとに本人が変えていない人は、ふだんの変更画面で変えてもらう。

## 12. エミュレータ検査の項目

新設 `scripts/check-rules-firstpw.mjs`（`@firebase/rules-unit-testing` を devDependencies に足す）。`check.yml` の既存ジョブに足す:

```yaml
- uses: actions/setup-java@v4
  with: { distribution: temurin, java-version: '21' }
- name: ルールの検査（エミュレータ）
  working-directory: functions
  run: npx firebase emulators:exec --only firestore,storage --project demo-cruto "node ../scripts/check-rules-firstpw.mjs"
```

（`firebase-tools` は `functions/` の devDependencies にある。`demo-` で始まるプロジェクトは本番に繋がらない。）

Firestore（印あり職員 A・印なし職員 B・手帳の利用者 P・self-signup の人 X）:

1. A: 自分の `staff/A` を get できる
2. A: `users` の一覧・`users/{id}` の get・`measurements` の get/list・`batches`・`recognitions`（コレクショングループ）・`walkins`・`config`・`events`・`merges`・`techo`・`portalUsers`・`deletionLogs` がすべて拒否
3. A: 上のどれへの create / update / delete も拒否（`deletedRecords` の create も）
4. A: `staff` の一覧・ほかの職員の get が拒否
5. A: `staff/A` の `mustChangePassword` を false にする update が拒否（自分では外せない）。`name` の update も拒否
6. B: 2〜4 がすべて従来どおり許可
7. B: ほかの職員の `staff` の `name` だけの update が許可／`mustChangePassword`・`pwChangedAt`・`email`・`schemaVersion` を含む update は拒否
8. B: `staff/{新しいuid}` の create が拒否（印の無い文書を作れない）
9. B: `staff/A` を delete → 同じ uid で create は拒否（消して作り直す道が閉じている）
10. B: 印の欄が無い既存形の staff 文書（`{email,name,addedAt}`）でも職員として通る（既存職員を止めない）
11. `mustChangePassword` が `false`・欄なし → 通る／`true` → 止まる（文字列 `"true"` など bool 以外は止めない＝`!= true` の挙動を固定）
12. P: 自分の `users/{userId}` get・自分の `measurements/{id}` get・`techo/{userId}` の読み書き・`techo/{userId}/logs` の create が**従来どおり**許可。ほかの人のものは拒否
13. P に `staff/P` が無いことは前提。P の結果が印の追加前と1件も変わらない（同じ検査を変更前のルールでも流して一致を見る）
14. X: 何も読めない（従来どおり）

Storage（Firestore エミュレータと同時に起動）:

15. A: `sheets/b1/x.jpg` の read / create / delete が拒否
16. B: 同じ操作が許可（サイズ・contentType の条件は従来どおり）
17. P・X: 拒否
- ★Storage エミュレータがクロスサービス参照に対応しているかは、使う firebase-tools の版で確かめる（`CLAUDE.md`:503-504 は「対応していない」と書いているが、それは 2026-10 時点の手元の記録）。対応していなければ 15〜17 は字面の検査（`check-rules-staff.mjs` の拡張）と §10 ④の実機確認で代替し、そのことを検査の出力に1行出す（黙って飛ばさない）。

Functions（エミュレータではなく偽物の `db` / `auth` を渡す単体テスト。`functions/test/staff-accounts.test.cjs` を `npm test` に足す）:

18. `changeFirstPassword`: 15文字（`Array.from` で数える。絵文字・サロゲートペアを含む例）で断る／16文字で通る／表にあるもので断る／印の無い人は 409／`auth_time` が5分を超えると断る／`sign_in_provider` が password でないと断る／staff が無いと断る
19. `changeFirstPassword`: `updateUser` が失敗したら印を外さない／成功したら外す（順番）
20. `issueStaffAccount`: 印のある人が呼ぶと断る／staff の無い人が呼ぶと断る／手帳のドメイン・`portalUsers` のある uid を断る／作った staff に `mustChangePassword:true`／氏名が空でも既存の氏名を消さない／staff を書けなかったら新規の Auth アカウントを消す
21. `reissueStaffPassword`: 自分自身を断る／対象の staff が無いと断る／`revokeRefreshTokens` を呼ぶ／印を立てる
22. 3関数とも、ログ（`console.*` を差し替えて集める）と返り値（再発行・発行以外）にパスワードの値が1度も出ない
23. 弱いパスワードの表のハッシュが Cockpit・Circuit と同じ1件であること（値ではなくハッシュの文字列で比べる。隣に両リポジトリがあるときは全比較、無いときは自分の指紋）
24. 画面の写し `src/lib/first-password.js` の 16 とサーバーの 16 が同じ

字面・描画の検査（`npm run check` に足す）:

25. `check-rules-staff.mjs` を拡張: 3か所とも印の判定がある／`staff` の create が `false`／update が `hasOnly(['name'])`
26. `check-screens`: 変更画面と、職員管理の「1回だけ表示」を実際に描いて落ちない
27. 画面のソース（コメントを除く）に `createUserWithEmailAndPassword` が職員の経路に残っていない（`staffReapprove.test.mjs` は書き直し）
28. `AuthGate` が `loadRealData` より先に自分の staff を見ている／`none` のときは従来どおり手帳の判定に進む

わざと壊して落ちることを確かめる例: 印の判定を外す・`create` を開ける・`hasOnly` に `mustChangePassword` を足す・16 を 15 にする・表のハッシュを1文字変える・`updateUser` と印の書き込みの順番を入れ替える・ログにパスワードを出す。

## 13. 読み書き回数の概算とコスト

- Firestore のルール評価: いまも毎リクエスト `staff/{uid}` を `exists` で1回引いている。`get` を足しても同じ文書なので増えない。
- Storage のルール評価: クロスサービスの `firestore.exists` と `firestore.get` は Firestore の読み取りとして数えられる。同じ文書の重複がまとめて1回になるかは確かめていない（最大で1操作につき1回増える）。写真の上げ下ろしは1日数十件（`storage.rules:28` の実測で1日20件前後）なので、増えても1日数十回。
- Functions: 発行・再発行・変更は合わせて年に数十回。各回 Firestore 1〜2回の読み書きと Auth の API 1〜3回。
- 画面: ログイン時に自分の staff を1回 get（いまも `getStaffProfile` が同じ文書を1回読んでいる。1回にまとめれば増えない）。
- 印付けスクリプト: `staff` 全件の読み取り（数十件）＋対象人数ぶんの書き込み＋Auth の照会。1回きり。
- 文書の大きさ: staff に6欄足すだけ（数百バイト）。1MiB の上限とは無関係。

## 14. 未決事項

### 実装を止めるもの → すべて決まった（2026-12-24 発注者確定）

- **B1. 解除済みの方をもう一度承認するとき** → **初めのパスワードを作り直して印を立てる**。いまのパスワードは預からない（画面が他人のパスワードでサインインする作りはやめる）。`issueStaffAccount` が既存のアカウントを見つけたら `updateUser(password)`＋`revokeRefreshTokens`、印の由来は `reissue`。
- **B3. 発行・再発行をしてよい人** → **今と同じ**（承認済みで、初めのパスワードの変更を済ませた職員なら誰でも）。役割の欄は足さない。

### 実装を止めないもの（既定の案で進め、PR 本文に書いて確認する）

- **B2. 再発行のボタンを職員管理に足す。** 依頼の「発行・再発行」に含まれるとみなして足す。自分の行は押せない。
- **N1. ふだんのパスワード変更（サイドバーの鍵）。** 下限は6文字のまま・画面が直接 `updatePassword` を呼ぶ作りのまま。16文字にそろえるか、サーバーを通すかは別の判断（Cockpit にはこの口が無く、Circuit は初回だけ16）。
- **N2. 変更画面でも自動ログアウトを数える。** 推奨は数える。
- **N3. `grant-staff.mjs` は既定で印を付ける。** 付けないときは `--no-must-change`。
- **N4. 印付けスクリプトの「自分で変えた人」の判定。** `passwordUpdatedAt`（Identity Toolkit）と作成時刻の差が60秒を超えるかで見る案。取れないときは印を付ける側に倒す。エミュレータと本番の下見で、この欄が実際に返るかを確かめてから閾値を決める。また「自分で変えた人」は6文字で変えている可能性があり、既定で外すとその人たちは16文字にならない（`--include-changed` で含められる）。
- **N5. Storage エミュレータのクロスサービス対応。** 対応していなければ §12 のとおり代替する。
- **N6. Firebase Auth 自体のパスワードポリシー（Identity Platform の設定）と self-signup。** リポジトリの外（コンソール）。本人がブラウザから `updatePassword` を直接呼んで短いパスワードにすることは止められないが、そうしても印は残るので、データには触れず、次も変更画面に回る。
- **N7. 手帳の利用者のパスワード。** 画面が `genPassword()` で作っている（`techo.js:149`）。依頼の範囲外（6. 利用者本人のログインには一切かけない）なので触らない。
- **N8. staff を消せるのは承認済みの職員全員（自分も含む）のまま。** 画面は自分を押せないようにしているが、ルールは止めていない。今回は変えない。
- **N9. 氏名の長さの上限（ルールの `name.size() <= 60`）。** 既存の本番の氏名がこれを超えていないかを下見で確かめる（超えていればその方の氏名の編集だけが断られる）。
- **N10. `schemaVersion` を staff に置く。** サーバーとスクリプトが書く文書だけに `2` が付き、既存の文書は欄なし（`1` とみなす）。全件に書き足すことはしない。

## 15. 実装で決めたこと（2026-12-24・この節が上より優先）

- **3か所の判定**: `firestore.rules`・`storage.rules` の `isStaff()` は `staffPath()` を `exists` と `get(...).data.get('mustChangePassword', false) != true` で見る。`functions/index.js` の `requireStaff()` は `functions/src/first-password.js` の `isMarked`（`=== true` だけ）で 403。`staff` の `create` は `false`、`update` は `name` だけ（60文字まで）。他の match は1文字も変えていない。
- **Functions**: `issueStaffAccount`／`reissueStaffPassword`／`changeFirstPassword`（v2 `onCall`・本体は `functions/src/staff-accounts.js`）。生成器と弱いパスワードの表は Cockpit・Circuit から写した（同じ内容・同じハッシュ）。すでに承認されている方への「追加」は断る（`already-exists`。パスワードの作り直しは再発行の口だけ）。`changeFirstPassword` は印を外せなかったとき「パスワードは変わりました…もう一度」と返す（印は残るので次も変更の画面に回る）。
- **画面**: `AuthGate` が `loadRealData` より先に自分の `staff` を読む（`getOwnStaffGate`）。`must` → `FirstPassword.jsx`、`error` → 読み込み失敗の画面、`none`（手帳の利用者・未承認）と `ok` は従来どおり。変更は「いまのパスワードで入り直す → サーバー → 新しいパスワードで入り直す」（`auth.js` の `changeFirstPassword`）。職員管理は初めのパスワードの入力欄を外し、追加・再発行の結果を1回だけ表示する。`addStaff`（副アプリ）は撤去。
- **N2（変更の画面でも自動ログアウトを数える）は入れていない。** 変更の画面は `beginStaffIdle` を通らない（今までの「職員と分かったときだけ数える」のまま）。入れるなら `AuthGate` から呼ぶだけで済む。
- **N4（自分で変えた人の判定）**: Identity Toolkit の `accounts:lookup` の `passwordUpdatedAt` と `createdAt` の差が60秒を超える人を外す。取れない人は付ける側（件数を別に出す）。エミュレータでは、パスワードを持たせて取り込んだアカウントにだけこの時刻が付くことを確かめた（本番で返るかは、下見のときに件数で確かめる）。
- **印付けスクリプト**: `functions/scripts/flag-staff-must-change.mjs`（既定は下見・`--write`・`--project cruto-motion` 以外では止まる・エミュレータでは `demo-` だけ・知らない引数で止まる・控えは `~/cruto-data-archive/`・書く直前にトランザクションで読み直す・`--revert`）。**用意しただけで実行していない。** `grant-staff.mjs` は既定で印を付ける（`--no-must-change` で付けない）。
- **検査**: `scripts/check-rules-firstpw.mjs`（Firestore・Storage・Auth のエミュレータ・138件。§12 の 1〜17 と印付けスクリプト）を `check.yml` に足した（Java 21・firebase CLI）。`@firebase/rules-unit-testing` は使わず、ほかのリポジトリと同じく REST に署名なしの券を載せる作りにした（依存を増やさない）。§5 の「Storage エミュレータはクロスサービスに対応していない」は、firebase-tools 15 では対応していた（`firestore.get` まで含めて動いた）。わざと印の判定を外すと 39 件落ちる。`functions/test/staff-accounts.test.cjs`（42件・§12 の 18〜24）を `npm test` に足した。`scripts/check-rules-staff.mjs` に3か所の印・staff の作成と更新・関数の export の字面の検査を足した。`src/lib/staffReapprove.test.mjs` は新しい作り（サーバーが作る・画面は預からない）に書き直した。

### 15-追加. 再発行の記録と本人への知らせ（2026-12-24・発注者確定）
- 再発行できる人は今と同じ（承認済みで変更を済ませた職員なら誰でも）。そのかわり、作り直したこと（だれが＝by・だれのを＝target・いつ＝at）を `pwReissueLog/{時刻_対象uid}` に1件ずつ足す。書くのはサーバーの `reissueStaffPassword` だけ（ルールは read: 承認済みの職員／write: false）。パスワードの値は入れない。staff 文書の `pwIssuedBy`・`pwIssuedAt` は次の再発行で上書きされるので、消えない記録は別の入れ物にした。
- 作り直された本人には、次のログインの変更の画面に「パスワードが再発行されました。」と1行出す（`staff.mustChangeSource === 'reissue'` のとき。解除済みの方の承認し直しも同じ扱い）。

## 16. 配信前の最終点検（2026-12-24）の直し：初回の変更・関数が呼べるか・出す順（この節が上より優先）

点検の控えはワークスペースの `audit-20261224-tsucruto-cvf-motion-catalina.md`（番号 M-1〜M-8）。実在の氏名・メールアドレス・uid は書かない。

### 16-1. M-1 初めのパスワードのままの人の変更（★2026-12-24 発注者の決定で書き直した）
- 発注者の決定（2026-12-24）：「いま初めのパスワードのままログインしている人は全員、その画面で16桁のパスワードを求める形にすればよい。先回りする人は皆無なので、その考慮は要らない。再発行のコマンドは要らない」。
- 決まり：印（`mustChangePassword == true`）のある職員は、**印の出どころに依らず**、ログインして出る変更の画面で「いまのパスワード → 16文字以上の新しいパスワード」に自分で変えられる（ほかのアプリと同じ素直な形）。印付けスクリプトの印（`backfill-20261224`）・出どころの欄が無い印も同じ。
  - 点検 M-1 で入れた「出どころが `issue`・`reissue`・`grant-staff` のときだけ通す」分岐、画面の「再発行を頼む案内」（`must-ask`）、印付けスクリプトの「再発行できる職員が残らないときは書かずに止まる」歯止め、手順の「最初の1人は grant-staff を流す」は**外した**。
  - 理由：以前配ったパスワードを知る別の人が先に変える心配（M-1 の起きうること）は、発注者が「先回りする人は皆無」と判断した。印付けの対象の人は、そのまま次のログインで変更の画面に回る。
- 残すもの：
  - 16文字以上と弱いパスワードの表の検査はサーバー（`changeFirstPassword`）。印を外せるのもサーバーだけ。
  - ルール・`requireStaff` での締め出し（印のある人は、変え終えるまで自分の `staff` を読むことと `changeFirstPassword` 以外は何もできない）。
  - **再発行の直後の抜け道の封じ**：サーバー（発行・再発行）か `grant-staff.mjs` が初めのパスワードを作り直した印（出どころ `issue`・`reissue`・`grant-staff`。正は `functions/src/first-password.js` の `RECREATED_SOURCES`）では、券のログインの時刻（`auth_time`）が Auth の `tokensValidAfterTime`（作り直したあとにログインを切った時刻）より後でなければ断る（同じ秒も断る・時刻が読めなければ断る）。以前のパスワードで入って手元に持っていた券（最大1時間使える）で先に変えるのを防ぐ。`onCall` は券の取り消しを見ないので関数で比べる。
  - それ以外の印（印付けスクリプト・出どころなし）はログインを切らないので、`tokensValidAfterTime` が無くても断らない（あれば同じく比べる。変更の画面はいまのパスワードで入れ直してから呼ぶので、ふつうは必ず後になる）。Auth を読めないときは断る（閉じる側）。
  - 再発行でログインを切れなかったときは、作り直したパスワードを渡さずに失敗を返す（印は立ったまま＝閉じる側。もう一度押す）。
- 道具 `grant-staff.mjs`：新しく職員にするときの道具としてそのまま。手帳の利用者（`@techo.cruto-motion.app`・`portalUsers` がある人）は職員にせず止まる。印を付けるときは初めのパスワードも作り直して、その場に1回だけ出す（保存しない）。順番は「印 → パスワード → ログインを切る」。`pwIssuedAt`・`pwIssuedBy:'script:grant-staff'` を残す。`--no-must-change` のときはパスワードに触らない。印付けの前に流す必要は**無い**（最初の1人の縛りは外した）。
- 自分で変えたことのある人：印付けスクリプトは既定で外す（§15 N4 のまま。`--include-changed` で含める）。既定 dry-run・`--write` も変えない。
- 再発行のコマンドは作らない（画面の「パスワードを再発行」はこれまでどおり。忘れた人向け）。
- 戻し方（M-1 の分岐を戻すなら）：`changeFirstPassword` で `RECREATED_SOURCES` に無い印を断る1行を足す。印付けスクリプトの印は `--revert` で外せる（§9 のまま）。

### 16-2. M-2 関数が画面から呼べるか
- 確かめた事実（firebase-tools のコード）：呼び出しの権限（Cloud Run の `allUsers` に `roles/run.invoker`）は、callable と onRequest を**初めて作るときだけ**付ける（`release/fabricator.js` の `setV2InvokerCreate`）。直すときは付け直さない。付けるのに失敗しても配信は警告だけで続く。firebase-functions 6.6 の `onCall` には呼べる人の指定が効かない（callable の宣言に `invoker` が載らない）＝**コードで「公開」と書いて直すことはできない**。
- `recognizeSheet` の本番 403（点検の実測：Cloud Run の IAM が空・ログインなしで 403）について：
  - コードでは `onRequest` に `invoker` の指定が無い＝既定（初めて作るときに公開を付ける）。**意図して閉じた形跡はない**（コメント・設計・ワークフローのどこにも無い）。初めの配信で権限を付けるのに失敗した（組織のポリシーで `allUsers` を付けられない、配信の SA に `run.services.setIamPolicy` が無い、など）と推定する。今回は本番の設定を読めなかった（手元の gcloud の認証が切れていた）ので、どれかは確かめていない。
  - **画面からは呼ばれていない**：呼ぶのは取り込み画面の「1 枚だけ読み取りを試す」だけで、それは `VITE_OCR_ENDPOINT` があるときだけ出る。本番のビルド（`.env.hosting`・`deploy-production.yml`）にはこの値が無い＝ボタン自体が出ない。本番の取り込みは Storage のトリガ（`onSheetImageUpload`）で、呼び出しの権限は関係ない。→ **職員の仕事に影響は無い。不具合として直す必要は今は無い**（放っておいてよい。使うなら権限を付ける）。
  - ただし同じことが新しい3関数で起きると、職員の追加・再発行・初回の変更が全部できない。
- 直し：出したあとに確かめる道具 `functions/scripts/check-callables.mjs --project cruto-motion` を足した（読むだけ。ログインなしで POST し、関数が自分の言葉で断れば「呼べる」、入口の 403 の HTML なら「呼べない」。見分け方は `functions/src/callable-probe.js`、検査は `functions/test/callable-probe.test.cjs`）。呼べないときは発注者の合図で `gcloud run services add-iam-policy-binding <小文字の関数名> --region asia-northeast1 --member=allUsers --role=roles/run.invoker --project cruto-motion`。組織のポリシーで断られたら止めて相談。

### 16-3. M-4 自分で作ったアカウント
- Auth の新規登録を閉じるのは、手帳の発行が画面（副アプリの `createUserWithEmailAndPassword`）で行われている間はできない（閉じると手帳を発行できない）。Auth の設定は手順に書くだけ（16-5）。
- ルールで「承認済みの職員・登録済みの手帳の本人以外は何もできない」ことを、エミュレータの検査で固定した（`scripts/check-rules-firstpw.mjs` の 14：全部の文書・一覧の読み、台帳・測定・取り込み・手帳・削除の控え・再発行の記録の作成、自分を職員や手帳の本人に結びつける、用紙の画像）。ルール自体はもとから閉じていたので変えていない。

### 16-4. M-6・M-7・M-8 出す順（§10 に足す）
- **M-8**：①main にマージ → ②Actions の成功（関数の一覧に新しい3関数と `syncPortalProfile` がある）→ ③**`node functions/scripts/check-callables.mjs --project cruto-motion` で4つとも「呼べる」**（`recognizeSheet` は 16-2 のとおり「呼べない」でもよい。3関数が呼べないときはここで止め、権限を付けてからもう一度確かめる）→ ④試験用アカウントで発行 → 初回の変更 → 業務画面まで → ⑤印付けスクリプトの下見（件数を報告）→ 合図 → `--write` → ⑥印の付いた人は、次のログインで出る変更の画面で、いまのパスワードから16文字以上に自分で変える（再発行は要らない。★2026-12-24 発注者の決定・16-1）。
- **M-7（過去の点の固定）**：`--before` は**マージの直前の時刻**にする。順番は「①下見 → ②固定（`--before` ＝いま）→ ③下見で0件 → **すぐに**マージ」（間を空けない）。マージと配信のあとにもう一度下見（書かない）して、「固定する対象」の件数を報告する（配信のあいだに古い画面で作られた記録の数。0 でなくても配信のあとは流さない＝§「過去の点を固定する」のとおり。件数を見て判断を仰ぐ）。開いたままの古いタブは `NewVersionBar` で開き直してもらう。
- **M-6（WIF の絞り）**：直していない（CI と WIF の設定は変えない）。事実：`deploy-production.yml` は `main` と `production` の両方の push で本番一式を出す。WIF の条件はリポジトリまで（枝で絞っていない）で、配信の SA は Editor（点検の実測）。→ 当面の運用：**`production` 枝へ push しない**（作らない・使わない）。本番に出すのは main のマージだけ。直し方の案（判断事項）：①`deploy-production.yml` の `branches` から `production` を外す ②WIF のプロバイダの `attributeCondition` に `assertion.ref == 'refs/heads/main'` を足す（またはジョブに `environment: production` と保護の決まり）③配信の SA を Editor から必要な役割だけに絞る。

### 16-5. Auth の設定（コンソール・手順に書くだけ。今回は変えない）
- 新規登録（「作成を許可」）は**外さない**：手帳の発行が画面で `createUserWithEmailAndPassword` を使っているので、外すと手帳を発行できなくなる。外すのは手帳の発行をサーバーに移してから（§14 N6・N7）。自分で作ったアカウントは 16-3 のとおり何もできない。
- パスワードのポリシー：「必須にする」・最低 **16文字**（職員の初回の変更と同じ）にしたいが、手帳の利用者の初めのパスワード（`genPassword`）の長さと合わせて決める（短いと手帳の発行が断られる）。決めるまでは「通知だけ」でもよい。

## 17. 手帳の本人に見せる項目（2026-12-24 点検 M-5）

- 起きていたこと：手帳の本人は `users/{id}` を丸ごと読めた（ルールの `isPortalOwner`）。台帳には職員だけの項目（気づきメモ `memos`・備考 `note`・電話 `phone`・介護度 `careLevel`・印 `flags`・外部の番号 `extId`）がある。ルールは文書ごとにしか読みを分けられない。
- 形：新しい `portalProfiles/{userId}`（文書 ID は参加者 ID）。中身は `functions/src/portal-profile.js` の `PORTAL_FIELDS` だけ（氏名・かな・性別・生年・生年月日・年齢・市町村・行政区・地区・会場・当日参加の印・測定の索引 `measKeys`・手帳のアカウント `portal`・地区の履歴・統合の印）＋`syncedAt`。手帳の画面（`toEngineUser`）が読む項目のうち、写さないのは職員だけの項目だけ（`functions/test/portal-profile.test.cjs` が突き合わせる）。
- 書く：Functions の `syncPortalProfile`（`users/{userId}` の書き込みのたびに動く。届いた知らせの中身ではなく**いまの台帳を読み直して**写す＝知らせの順番が前後しても古い中身で上書きしない・消した人の写しをよみがえらせない。失敗したら再試行する。比べるときは項目の並びに依らない）だけ。手帳のアカウントがある人（`users.portal` がある人）だけ写す。無い人・台帳から消した人の写しは消す。同じ中身なら書かない。ルールでは `write: false`。
  - 台帳を書く口は画面のあちこち（保存・取り込み・統合・測定の索引）にあるので、画面では写さない（同期の責任は関数1か所）。
- 読む：職員と、その手帳の本人（`isPortalOwner(userId)`）。`users` の読みから `isPortalOwner` を外した（職員だけ）。手帳の画面（`techo.js` の `loadPortalData`）は写しを読む。測定（`measurements`）と手帳（`techo`）は今までどおり。
- 索引：要らない（文書を名指しで読む）。
- 既存データの移し方：本番の手帳の利用者は0人（点検の実測）。**移すデータは無い**。もし居たら、その方の台帳を職員の画面で1回保存すると写る（関数が動く）。
- 出す順：main のマージで画面・ルール・関数が同じ配信で出る。関数が出るまでの数分、手帳の本人は自分のデータを読めない（「読み込めませんでした」）。いまは使う人が0人なので影響なし。
  - ★このプロジェクトで Firestore のトリガーを出すのは初めて。配信の途中で関数だけ失敗し、ルールだけ先に出ることがありうる。出したあとに `gcloud functions list --project cruto-motion --regions asia-northeast1` で `syncPortalProfile` があることを確かめる（無ければ Actions を見て再実行）。
  - 手帳を発行した直後の数秒は、写しができるまで本人が入っても「閲覧権限がありません」になる。渡すときは少し待ってから入ってもらう。
- 残すもの：測定の文書には `examiner`（測った職員の名前）が入っていて、本人が読める。前から。分けるなら同じ形（写し）にする（判断事項）。
- 戻し方：`users` の読みに `|| isPortalOwner(userId)` を戻し、`loadPortalData` を `users` に戻す（写しは残っても害は無い）。
