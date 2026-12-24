'use strict'
/* Cruto motion — 記録用紙 OCR バックエンド
   HTTPS 関数 recognizeSheet: 画像(base64) または Cloud Storage の gs:// URI を受け取り、
   文字を読み取って記録用紙スキーマにマッピングして返す。
   フロントの src/lib/ocr.js から呼ばれる。
   ★どちらの読み取り方(Document AI / Gemini)を使うかの判定は src/ocrengine.js の 1 か所。
     ここには分岐を書かないこと。 */
const { onRequest, onCall, HttpsError } = require('firebase-functions/v2/https')
const { onObjectFinalized } = require('firebase-functions/v2/storage')
const { onDocumentWritten } = require('firebase-functions/v2/firestore')
const { setGlobalOptions } = require('firebase-functions/v2')
const admin = require('firebase-admin')
// FieldValue はモジュラー import で取得する(admin.firestore.FieldValue はランタイム/バージョンにより
// 未定義になることがあるため。firebase-functions v2 の推奨形)。
const { FieldValue } = require('firebase-admin/firestore')
const cfg = require('./src/config')
const { parseStoragePath } = require('./src/recognition')
const { recognizeSheetImage } = require('./src/ocrengine')
const { isMarked } = require('./src/first-password')
const staffAccounts = require('./src/staff-accounts')
const { portalProfileOf, sameProfile } = require('./src/portal-profile')

admin.initializeApp()

// 東京リージョン。関数の実行リージョンと Document AI のロケーション(cfg.location)は別物。
setGlobalOptions({ region: 'asia-northeast1', memory: '512MiB', timeoutSeconds: 60, maxInstances: 10 })

function setCors(res) {
  res.set('Access-Control-Allow-Origin', cfg.allowOrigin)
  res.set('Access-Control-Allow-Methods', 'POST, OPTIONS')
  res.set('Access-Control-Allow-Headers', 'Content-Type, X-Api-Key, Authorization')
  res.set('Access-Control-Max-Age', '3600')
}

/* ★2026-10-22 新設（嘉島町役場からのセキュリティ照会を機に点検して見つけた穴）
   それまで recognizeSheet は実質「認証なしで公開された入口」だった。
     ・`cfg.apiKey` が空のときは検査そのものを飛ばす実装で、
       CI が作る .env に OCR_API_KEY が入っていないため常に空＝検査なし
     ・CORS（OCR_ALLOW_ORIGIN）はブラウザ側の約束でしかなく、curl には効かない
   つまり第三者が任意の画像を投げて Document AI を回せた（課金が発生する。
   Firestore のデータは読めないので情報漏えいではないが、濫用はできた）。

   ここで firestore.rules / storage.rules と**同じ条件**に揃える。
     1) Firebase のログイン（ID トークン）が本物であること
     2) そのうえで staff/{uid} がある（＝管理者が承認した職員）こと
   ログインできるだけでは通らない。self-signup のアカウントも電子手帳の
   利用者アカウントも、staff 文書が無いので弾かれる。
   ★片方だけ直さないこと。職員の承認の仕組みを変えるときは3か所
     （firestore.rules / storage.rules / ここ）を直す。

   返り値: 通れば decoded token、弾いたら null（その場で応答済み）。 */
async function requireStaff(req, res) {
  const raw = String(req.get('Authorization') || '').trim()
  const m = /^Bearer\s+(.+)$/i.exec(raw)
  if (!m) {
    res.status(401).json({ ok: false, error: 'ログインが必要です' })
    return null
  }
  let decoded
  try {
    decoded = await admin.auth().verifyIdToken(m[1])
  } catch (e) {
    res.status(401).json({ ok: false, error: 'ログインの確認ができませんでした' })
    return null
  }
  /* 匿名ログインは職員になれない（staff 文書が無いので下で弾かれるが、明示しておく） */
  if (decoded.firebase && decoded.firebase.sign_in_provider === 'anonymous') {
    res.status(403).json({ ok: false, error: '閲覧権限がありません' })
    return null
  }
  let snap
  try {
    snap = await admin.firestore().doc('staff/' + decoded.uid).get()
  } catch (e) {
    /* ★ここで通してはいけない。確認できないときは断る。 */
    console.error('requireStaff: staff の確認に失敗', e)
    res.status(503).json({ ok: false, error: '権限を確認できませんでした。時間をおいてお試しください' })
    return null
  }
  if (!snap.exists) {
    res.status(403).json({ ok: false, error: '閲覧権限がありません' })
    return null
  }
  /* ★2026-12-24 初めのパスワードのままの職員は、変えるまで使えない（firestore.rules・storage.rules の isStaff() と同じ判定）。
     判定は functions/src/first-password.js の isMarked の1か所。 */
  if (isMarked(snap.data())) {
    res.status(403).json({ ok: false, error: 'パスワードを変えてからお使いください' })
    return null
  }
  return decoded
}

exports.recognizeSheet = onRequest(async (req, res) => {
  setCors(res)
  if (req.method === 'OPTIONS') { res.status(204).send(''); return }
  if (req.method !== 'POST') { res.status(405).json({ ok: false, error: 'POST のみ対応しています' }); return }
  if (cfg.apiKey && req.get('X-Api-Key') !== cfg.apiKey) {
    res.status(401).json({ ok: false, error: '認証に失敗しました' }); return
  }
  /* ★職員であることの確認。ここを飛ばす分岐を作らないこと。 */
  if (!(await requireStaff(req, res))) return
  try {
    const { imageBase64, gcsUri, mimeType } = req.body || {}
    if (!imageBase64 && !gcsUri) {
      res.status(400).json({ ok: false, error: 'imageBase64 または gcsUri が必要です' }); return
    }
    let content
    if (imageBase64) {
      const b64 = String(imageBase64).replace(/^data:[^;]+;base64,/, '')
      content = Buffer.from(b64, 'base64')
      if (content.length === 0) { res.status(400).json({ ok: false, error: '画像を復元できませんでした' }); return }
      if (content.length > cfg.maxImageBytes) {
        res.status(413).json({ ok: false, error: `画像サイズが上限(${Math.round(cfg.maxImageBytes / 1048576)}MB)を超えています` }); return
      }
    }
    /* 単票読み取りは測定値の表だけを返す（従来どおり）。
       ★sheetOnly を外すと、問診票の画素展開(400MB)と Gemini の呼び出しが
         ここにも付く。この関数は 512MiB / 60 秒しか無いので落ちる。 */
    const { sheet, engine } = await recognizeSheetImage({ content, gcsUri, mimeType }, { sheetOnly: true })
    res.json({ ok: true, sheet, engine })
  } catch (err) {
    console.error('recognizeSheet error:', err)
    res.status(500).json({ ok: false, error: err.message || '内部エラーが発生しました' })
  }
})

/* フェーズ2: 非同期 OCR 取り込みパイプライン。
   モバイルが記録用紙画像を gs://<bucket>/sheets/{batchId}/{no}-*.jpg に保存すると発火し、
   Document AI で認識した結果を Firestore の
   batches/{batchId}/recognitions/{recognitionId} に保存する(＝読み取りキュー)。
   台帳照合・本登録はフロント側(職員が確認)で行う。 */
// 写真 1 枚あたり、画像のダウンロード + Document AI + 画素解析(RGBA 展開)を行うため
// メモリを厚めに取る。不足するとインスタンスが落ち、recognition が作られないまま
// 用紙が消えてしまう(取りこぼし)。
exports.onSheetImageUpload = onObjectFinalized({ memory: '1GiB', timeoutSeconds: 300 }, async (event) => {
  const obj = event.data
  const name = obj.name || ''
  const parsed = parseStoragePath(name)
  if (!parsed) return // sheets/{batchId}/... 以外は無視(サムネイル等)
  const bucket = obj.bucket
  const db = admin.firestore()
  const ref = db.collection('batches').doc(parsed.batchId).collection('recognitions').doc()
  // 成否に関わらずバッチのメタを更新し、取り込み画面のバッチ一覧に必ず現れるようにする
  const touchBatch = () => db.collection('batches').doc(parsed.batchId).set(
    { updatedAt: FieldValue.serverTimestamp(), sheetCount: FieldValue.increment(1) },
    { merge: true },
  )
  try {
    // 画像は関数がバケットから読み込んで bytes で渡す。
    // (gcsUri 渡しだと Document AI 側のサービスにバケット読み取り権限が必要になり、
    //  secure-by-default の組織では既定で拒否されて失敗するため)
    const [content] = await admin.storage().bucket(bucket).file(name).download()
    /* 読み取りの中身は src/ocrengine.js。どちらの engine を使うかもそこで決まる。
       失敗したら例外が上がり、下の catch が status:'error' で記録する
       （空の結果・0 を作らない）。 */
    const { rec } = await recognizeSheetImage({
      content,
      mimeType: obj.contentType || 'image/jpeg',
      meta: { no: parsed.no, storagePath: name, threshold: cfg.reviewThreshold },
    })
    await ref.set({ ...rec, batchId: parsed.batchId, bucket, recognizedAt: FieldValue.serverTimestamp() })
    // 飛び込み用紙(様式 R7-02W)はトップレベルの walkins にも複製し、
    // 「飛び込み読み込み」画面が索引なしの単純クエリで購読できるようにする
    if (rec.walkIn) {
      await db.collection('walkins').doc(ref.id).set({
        ...rec, batchId: parsed.batchId, bucket,
        walkinStatus: 'pending', // pending(受付待ち) → committed(仮登録・取り込み済) → registered(台帳登録済)
        recognizedAt: FieldValue.serverTimestamp(),
      })
    }
    await touchBatch()
  } catch (err) {
    console.error('onSheetImageUpload error:', name, err)
    await ref.set({
      no: parsed.no, storagePath: name, batchId: parsed.batchId, status: 'error',
      error: err.message || 'OCR に失敗しました', recognizedAt: FieldValue.serverTimestamp(),
    })
    await touchBatch().catch(() => {})
  }
})

/* ★2026-12-24 職員の発行・再発行と、初めのパスワードからの変更（docs/data-design.md「職員の初回パスワード変更」§7）。
   本体は src/staff-accounts.js。ここは onCall で包むだけ（export しないとデプロイされない）。
   ★パスワードの値は console に出さない（log はわざと値を受けない形にしてある）。 */
function staffDeps() {
  return {
    db: admin.firestore(),
    auth: admin.auth(),
    now: () => FieldValue.serverTimestamp(),
    nowSec: () => Math.floor(Date.now() / 1000),
    log: (o) => console.log(JSON.stringify(o)),
  }
}
const wrapCall = (fn) => onCall(async (req) => {
  try {
    return await fn(staffDeps(), { auth: req.auth, data: req.data })
  } catch (e) {
    if (e instanceof staffAccounts.CallError) throw new HttpsError(e.code, e.message)
    console.error(JSON.stringify({ action: 'staff.call.error', code: (e && e.code) || '' }))
    throw new HttpsError('internal', 'うまくいきませんでした。時間をおいてもう一度お試しください。')
  }
})
exports.issueStaffAccount = wrapCall(staffAccounts.issueStaffAccount)
exports.reissueStaffPassword = wrapCall(staffAccounts.reissueStaffPassword)
exports.changeFirstPassword = wrapCall(staffAccounts.changeFirstPassword)

/* ★2026-12-24 点検 M-5 手帳の本人に見せる項目だけを portalProfiles/{id} に写す（docs/data-design.md §17）。
   本体は src/portal-profile.js。台帳が変わるたびに写し直す（同期の責任はここ1か所）。
   ★台帳を直すのは画面のあちこち（保存・取り込み・統合・測定の索引）なので、画面の側では写さない。
   ★写しが同じなら書かない（無駄な書き込みと、関数の呼び返しをしない）。 */
/* ★届いた知らせの中身（event.data.after）では写さない。知らせは順番どおりに届くとは限らず、古い中身で上書きしたり、
     消した人の写しをよみがえらせたりする。いまの台帳を読み直して、その中身で写す（何度動いても同じ結果）。失敗したら再試行する */
exports.syncPortalProfile = onDocumentWritten({ document: 'users/{userId}', memory: '256MiB', timeoutSeconds: 30, retry: true }, async (event) => {
  const db = admin.firestore()
  const now = await db.doc('users/' + event.params.userId).get()
  const next = portalProfileOf(now.exists ? now.data() : null)
  const ref = db.doc('portalProfiles/' + event.params.userId)
  const cur = await ref.get()
  if (!next) { if (cur.exists) await ref.delete(); return }
  const { syncedAt: _s, ...curData } = cur.exists ? cur.data() : {}
  if (cur.exists && sameProfile(curData, next)) return
  await ref.set({ ...next, syncedAt: FieldValue.serverTimestamp() })
})
