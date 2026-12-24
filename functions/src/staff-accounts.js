'use strict'
/* 職員のアカウントの発行・再発行と、初めのパスワードからの変更（2026-12-24・docs/data-design.md「職員の初回パスワード変更」§7）。
   ★本体はここ。index.js は onCall で包んで export するだけ（export しないとデプロイされない）。
   ★テストから偽物の db / auth を渡せるように、Admin SDK は deps で受け取る（functions/test/staff-accounts.test.cjs）。
   ★パスワードの値はログにも、発行・再発行以外の返り値にも出さない。

   決まり（発注者確定 2026-12-24）
   ・印（staff/{uid}.mustChangePassword）を立てるのは発行・再発行・印付けスクリプト・grant-staff、外すのは changeFirstPassword だけ
   ・★2026-12-24 発注者の決定：changeFirstPassword は印の出どころに依らず通す（印付けスクリプトの印の人も、いまのパスワードから自分で変える）。
     作り直した印（issue・reissue・grant-staff）だけ、作り直す前のログインの券では変えさせない
   ・発行・再発行できるのは「承認済みで、初めのパスワードの変更を済ませた職員」（今と同じ。役割の欄は足さない）
   ・解除済みの方をもう一度承認するときは、初めのパスワードを作り直して印を立てる（いまのパスワードは預からない）
   ・手帳の利用者（portalUsers・@techo.cruto-motion.app）は職員にしない。利用者本人のログインには一切かけない */
const { FIRST_PW_MIN, pwLength, isMarked, isRecreated } = require('./first-password')
const { isWeakPassword } = require('./weak-passwords')
const { generateInitialPassword } = require('./initial-password')

const TECHO_DOMAIN = '@techo.cruto-motion.app'
const REAUTH_SEC = 5 * 60

/* onCall の HttpsError と同じ形（code・message）。index.js が本物の HttpsError に包み直す */
class CallError extends Error {
  constructor(code, message) { super(message); this.code = code }
}
const fail = (code, message) => { throw new CallError(code, message) }

function callerOf(auth) {
  if (!auth || !auth.uid) fail('unauthenticated', 'ログインが必要です。')
  const t = auth.token || {}
  const provider = t.firebase && t.firebase.sign_in_provider
  if (provider !== 'password') fail('permission-denied', 'メールアドレスとパスワードでログインしてからお使いください。')
  return { uid: auth.uid, token: t }
}

/* 呼んだ人が「承認済みで、変更を済ませた職員」か。そうでなければ断る */
async function requireReadyStaff(deps, uid) {
  let snap
  try { snap = await deps.db.doc('staff/' + uid).get() } catch (e) {
    fail('unavailable', '権限を確認できませんでした。時間をおいてお試しください。')
  }
  if (!snap.exists) fail('permission-denied', '閲覧権限がありません。')
  if (isMarked(snap.data())) fail('permission-denied', 'パスワードを変えてからお使いください。')
  return snap
}

function normEmail(v) {
  const e = String(v == null ? '' : v).trim().toLowerCase()
  if (!e || e.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) fail('invalid-argument', 'メールアドレスの形式が正しくありません。')
  if (e.endsWith(TECHO_DOMAIN)) fail('invalid-argument', 'このメールアドレスは手帳の利用者のものなので、職員にはできません。')
  return e
}

const issuedMark = (deps, caller, source) => ({
  mustChangePassword: true,
  pwIssuedAt: deps.now(),
  pwIssuedBy: caller,
  mustChangeSource: source,
  schemaVersion: 2,
})

/* 7-1 職員を追加（解除済みの方の承認し直しを含む） */
async function issueStaffAccount(deps, { auth, data }) {
  const { uid: caller } = callerOf(auth)
  await requireReadyStaff(deps, caller)
  const email = normEmail(data && data.email)
  const name = String((data && data.name) || '').trim().slice(0, 60)

  let existing = null
  try { existing = await deps.auth.getUserByEmail(email) } catch (e) {
    if (!(e && (e.code === 'auth/user-not-found' || e.errorInfo?.code === 'auth/user-not-found'))) {
      fail('unavailable', 'アカウントを確認できませんでした。時間をおいてお試しください。')
    }
  }
  const password = generateInitialPassword()
  let uid, reused = false, created = false
  if (existing) {
    uid = existing.uid
    const portal = await deps.db.doc('portalUsers/' + uid).get()
    if (portal.exists) fail('failed-precondition', 'このアカウントは手帳の利用者のものなので、職員にはできません。')
    const already = await deps.db.doc('staff/' + uid).get()
    if (already.exists) fail('already-exists', 'この方はもう承認されています。パスワードが分からないときは「パスワードを再発行」を押してください。')
    // ★解除済みの方の承認し直し：初めのパスワードを作り直す（いまのパスワードは預からない・発注者確定 B1）
    await deps.auth.updateUser(uid, { password })
    await deps.auth.revokeRefreshTokens(uid)
    reused = true
  } else {
    let u
    try { u = await deps.auth.createUser({ email, password }) } catch (e) {
      // 同じメールアドレスを同時に追加したとき（先に見たときは無かった）
      if (e && e.code === 'auth/email-already-exists') fail('already-exists', 'このメールアドレスはたったいま別の方が追加しました。一覧を開き直して確かめてください。')
      throw e
    }
    uid = u.uid
    created = true
  }
  const rec = { email, ...issuedMark(deps, caller, reused ? 'reissue' : 'issue') }
  if (created) rec.addedAt = deps.now()
  if (name) rec.name = name
  else if (created) rec.name = ''
  try {
    await deps.db.doc('staff/' + uid).set(rec, { merge: true })
  } catch (e) {
    // staff を書けなかった：新しく作ったアカウントは消す。作り直しのときはパスワードが変わったまま残る
    if (created) { try { await deps.auth.deleteUser(uid) } catch { /* 消せなくても staff が無いので職員にはならない */ } }
    deps.log({ action: 'staff.issue.failed', caller, target: uid, reused })
    fail('unavailable', '承認を書き込めませんでした。もう一度押してください。')
  }
  deps.log({ action: 'staff.issue', caller, target: uid, reused })
  return { ok: true, uid, email, name, password, reused }
}

/* 7-2 パスワードの再発行 */
async function reissueStaffPassword(deps, { auth, data }) {
  const { uid: caller } = callerOf(auth)
  await requireReadyStaff(deps, caller)
  const target = String((data && data.uid) || '').trim()
  if (!target || target.length > 128 || target.includes('/')) fail('invalid-argument', '対象の職員が分かりません。')
  if (target === caller) fail('failed-precondition', '自分のパスワードはここでは作り直せません。')
  const snap = await deps.db.doc('staff/' + target).get()
  if (!snap.exists) fail('not-found', 'この方は承認されていません。')
  const password = generateInitialPassword()
  /* ★印を先に立てる。あとの段で落ちても「印あり・パスワードはそのまま」で閉じる側に倒れる
       （前はパスワードを変えてから印を書いていたので、印の書き込みで落ちると、誰も知らないパスワードに
        変わったまま印も立たず、本人が入れなくなった） */
  try {
    await deps.db.doc('staff/' + target).set(issuedMark(deps, caller, 'reissue'), { merge: true })
    await deps.auth.updateUser(target, { password })
  } catch (e) {
    deps.log({ action: 'staff.reissue.failed', caller, target })
    fail('unavailable', 'パスワードを作り直せませんでした。もう一度「パスワードを再発行」を押してください。')
  }
  /* ★ログインを切れなかったときは、作り直したパスワードを渡さない（以前の券のまま変更されるのを防ぐ。印は立ったまま＝閉じる側） */
  try { await deps.auth.revokeRefreshTokens(target) } catch {
    deps.log({ action: 'staff.reissue.revoke_failed', caller, target })
    fail('unavailable', 'パスワードを作り直せませんでした。もう一度「パスワードを再発行」を押してください。')
  }
  /* ★2026-12-24 作り直したこと（だれが・だれのを・いつ）を消えない記録に残す。staff 文書の pwIssuedBy・pwIssuedAt は
       次の再発行で上書きされるので、別の入れ物に1件ずつ足す（書くのはサーバーだけ・画面からは読むだけ）。
       記録だけ失敗しても再発行そのものは済んでいるので、ログに残して続ける。 */
  try {
    const at = deps.now()
    const id = `${String(+new Date(at) || Date.now())}_${target}`
    await deps.db.doc('pwReissueLog/' + id).set({ target, by: caller, at, source: 'reissue' })
  } catch { deps.log({ action: 'staff.reissue.log_failed', caller, target }) }
  deps.log({ action: 'staff.reissue', caller, target })
  return { ok: true, password }
}

/* 7-3 初めのパスワードから変える */
async function changeFirstPassword(deps, { auth, data }) {
  const { uid, token } = callerOf(auth)
  const at = Number(token.auth_time || 0)
  if (!at || deps.nowSec() - at > REAUTH_SEC) fail('permission-denied', 'もう一度いまのパスワードを入れてからお試しください。')
  let snap
  try { snap = await deps.db.doc('staff/' + uid).get() } catch (e) {
    fail('unavailable', '権限を確認できませんでした。時間をおいてお試しください。')
  }
  if (!snap.exists) fail('permission-denied', '閲覧権限がありません。')
  if (!isMarked(snap.data())) fail('failed-precondition', 'いまはパスワードの変更を求められていません。')
  /* ★2026-12-24 発注者の決定：印の出どころでは断らない（印付けスクリプトの印の人も、ここで自分で変える）。
     ★2026-12-24 点検（レビュー）：初めのパスワードを作り直した印（発行・再発行・grant-staff）では、そのログインが作り直したあとの
       ものかを確かめる。作り直したあとは必ずログインを切る（tokensValidAfterTime が新しくなる）。それより前のログイン（以前の
       パスワードで入って手元に持っていた券）では変えさせない。onCall は券の取り消しを見ないので、ここで比べる。
       作り直した印で時刻が読めないときは断る（閉じる側）。印付けスクリプトの印はログインを切らないので、時刻が無いだけでは断らない
       （あれば同じく比べる）。Auth を読めないときはどちらも断る。 */
  const recreated = isRecreated(snap.data())
  let validSinceMs = NaN
  try {
    const u = await deps.auth.getUser(uid)
    validSinceMs = Date.parse(u && u.tokensValidAfterTime)
  } catch (e) {
    fail('unavailable', '確認できませんでした。時間をおいてお試しください。')
  }
  if ((recreated && !Number.isFinite(validSinceMs)) || (Number.isFinite(validSinceMs) && at * 1000 <= validSinceMs)) {
    deps.log({ action: 'staff.firstpw.stale_login', uid })
    fail('permission-denied', 'もう一度いまのパスワードを入れてからお試しください。')
  }
  const pw = data && data.newPassword
  if (typeof pw !== 'string' || pwLength(pw) < FIRST_PW_MIN) fail('invalid-argument', `新しいパスワードは${FIRST_PW_MIN}文字以上にしてください。`)
  if (pwLength(pw) > 128) fail('invalid-argument', '新しいパスワードは128文字までにしてください。')
  if (isWeakPassword(pw)) fail('invalid-argument', 'このパスワードは使えません。別のものにしてください。')
  // ★パスワードを変えられてから印を外す（逆にすると、失敗したのに印だけ外れる）
  try {
    await deps.auth.updateUser(uid, { password: pw })
  } catch (e) {
    deps.log({ action: 'staff.firstpw.failed', uid, code: (e && e.code) || '' })
    fail('invalid-argument', 'パスワードを変えられませんでした。別のものでお試しください。')
  }
  try {
    await deps.db.doc('staff/' + uid).set({ mustChangePassword: false, pwChangedAt: deps.now(), schemaVersion: 2 }, { merge: true })
  } catch (e) {
    // パスワードは変わった。印が残るので次も変更の画面に回る（新しいパスワードで入り直してもう一度変えれば外れる）
    deps.log({ action: 'staff.firstpw.mark_failed', uid })
    fail('unavailable', 'パスワードは変わりました。新しいパスワードでログインし直し、もう一度お試しください。')
  }
  deps.log({ action: 'staff.firstpw', uid })
  return { ok: true }
}

module.exports = { issueStaffAccount, reissueStaffPassword, changeFirstPassword, CallError, TECHO_DOMAIN, REAUTH_SEC }
