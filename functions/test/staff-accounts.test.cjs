'use strict'
/* 職員の発行・再発行・初めのパスワードからの変更（src/staff-accounts.js）の単体テスト（GCP 不要）。
   `node test/staff-accounts.test.cjs` で実行。偽物の db / auth を渡す。データはすべて架空。
   設計: docs/data-design.md「職員の初回パスワード変更」§12 の 18〜24。 */
const fs = require('fs')
const path = require('path')
const crypto = require('crypto')
const S = require('../src/staff-accounts')
const { FIRST_PW_MIN, pwLength, isMarked, RECREATED_SOURCES, isRecreated } = require('../src/first-password')
const { WEAK_PW_SHA256, isWeakPassword } = require('../src/weak-passwords')

let pass = 0, fail = 0
const check = (name, cond) => { if (cond) pass++; else { fail++; console.error('  ✗ ' + name) } }

const NOW = 1_800_000_000
const tok = (uid, extra = {}) => ({ uid, token: { firebase: { sign_in_provider: 'password' }, auth_time: NOW - 30, ...extra } })

function fake({ docs = {}, users = {} } = {}) {
  const store = new Map(Object.entries(docs))
  const accounts = new Map(Object.entries(users)) // email -> uid
  const calls = []
  const logs = []
  const failures = { set: false, updateUser: false, revoke: false, getUser: false }
  const validSince = {}
  let n = 0
  const db = {
    doc: (p) => ({
      get: async () => ({ exists: store.has(p), data: () => store.get(p) }),
      set: async (v, opts) => {
        calls.push(['set', p, v])
        if (failures.set) throw new Error('boom')
        store.set(p, opts && opts.merge ? { ...(store.get(p) || {}), ...v } : v)
      },
    }),
  }
  const auth = {
    getUserByEmail: async (email) => {
      if (!accounts.has(email)) { const e = new Error('nf'); e.code = 'auth/user-not-found'; throw e }
      return { uid: accounts.get(email) }
    },
    createUser: async ({ email }) => { const uid = 'new' + (++n); accounts.set(email, uid); calls.push(['createUser', uid]); return { uid } },
    updateUser: async (uid, v) => { calls.push(['updateUser', uid, Object.keys(v)]); if (failures.updateUser) throw Object.assign(new Error('x'), { code: 'auth/x' }) },
    revokeRefreshTokens: async (uid) => { calls.push(['revoke', uid]); if (failures.revoke) throw new Error('rv') },
    /* ログインを切った時刻（既定は NOW-60 秒＝tok の auth_time NOW-30 より前） */
    /* validSince[uid] が null なら tokensValidAfterTime を持たない人（ログインを一度も切っていない人の形）。getUserFails で読めない */
    getUser: async (uid) => {
      if (failures.getUser) throw new Error('gu')
      const v = validSince[uid] === undefined ? NOW - 60 : validSince[uid]
      return v === null ? { uid } : { uid, tokensValidAfterTime: new Date(v * 1000).toUTCString() }
    },
    deleteUser: async (uid) => { calls.push(['deleteUser', uid]) },
  }
  const deps = { db, auth, now: () => 'TS', nowSec: () => NOW, log: (o) => logs.push(JSON.stringify(o)) }
  return { deps, store, calls, logs, failures, validSince }
}
async function rejects(p) { try { await p; return null } catch (e) { return e } }

const READY = { 'staff/me': { email: 'me@example.test', name: '架空 職員' } }
const MARKED = { 'staff/me': { email: 'me@example.test', mustChangePassword: true, mustChangeSource: 'issue' } }

;(async () => {
  /* ---- 決まりの値 ---- */
  check('文字数の下限は16', FIRST_PW_MIN === 16)
  check('見た目の1文字で数える（絵文字は1文字）', pwLength('\u{1F600}'.repeat(16)) === 16 && pwLength('\u{1F600}'.repeat(15)) === 15)
  check('印は true だけ', isMarked({ mustChangePassword: true }) && !isMarked({ mustChangePassword: 'true' }) && !isMarked({}) && !isMarked(null))
  check('弱いパスワードの表は1件（Cockpit・Circuit と同じハッシュ）', WEAK_PW_SHA256.size === 1
    && WEAK_PW_SHA256.has('f59716a10e2de2e737d7cb3bd75de7c6ae4ecdfac6c2f0de62d5ab6d1a65347e'))
  for (const other of ['c-cockpit/functions/weak-passwords.js', 'c-circuit/functions/weak-passwords.js']) {
    const p = path.join(__dirname, '..', '..', '..', other)
    if (fs.existsSync(p)) check(`${other} と同じハッシュの表`, /f59716a10e2de2e737d7cb3bd75de7c6ae4ecdfac6c2f0de62d5ab6d1a65347e/.test(fs.readFileSync(p, 'utf8')))
  }
  const FRONT = fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'lib', 'first-password.js'), 'utf8')
  check('画面の写しの 16 がサーバーと同じ', new RegExp(`FIRST_PW_MIN = ${FIRST_PW_MIN}\\b`).test(FRONT))
  /* ★2026-12-24 発注者の決定：出どころで変更を断らない。作り直した印（ログインを切る印）だけを見分ける */
  check('作り直した印は 発行・再発行・grant-staff（印付けスクリプト・出どころなしは含めない）',
    JSON.stringify(RECREATED_SOURCES) === JSON.stringify(['issue', 'reissue', 'grant-staff'])
    && !isRecreated({ mustChangePassword: true, mustChangeSource: 'backfill-20261224' })
    && !isRecreated({ mustChangePassword: true }) && !isRecreated(null))
  check('画面は出どころで行き先を分けない（再発行を頼む案内は無い）', !/CHANGEABLE_SOURCES|must-ask|needReissue/.test(
    ['src/lib/first-password.js', 'src/lib/staffAccounts.js', 'src/ui/AuthGate.jsx', 'src/screens/FirstPassword.jsx']
      .map((f) => fs.readFileSync(path.join(__dirname, '..', '..', f), 'utf8')).join('\n')))

  /* ---- 18・19 changeFirstPassword ---- */
  {
    const good = 'abcd-efgh-jkmn-pqrs'
    let f = fake({ docs: MARKED })
    let e = await rejects(S.changeFirstPassword(f.deps, { auth: tok('me'), data: { newPassword: '\u{1F600}'.repeat(15) } }))
    check('15文字（絵文字）で断る', e && e.code === 'invalid-argument' && /16文字以上/.test(e.message))
    check('断ったときは何も書かない', f.calls.length === 0)
    e = await rejects(S.changeFirstPassword(f.deps, { auth: tok('me'), data: { newPassword: 123 } }))
    check('文字でないものは断る', e && e.code === 'invalid-argument')
    check('表の判定は空を弱いとしない', isWeakPassword('') === false)
    // 表に当たる場合：配った値はここに書かないので、表に架空の1件を足して流れを確かめる（終わったら外す）
    const sha = (s) => crypto.createHash('sha256').update(s, 'utf8').digest('hex')
    WEAK_PW_SHA256.add(sha('zzzz-zzzz-zzzz-zzzz'))
    e = await rejects(S.changeFirstPassword(f.deps, { auth: tok('me'), data: { newPassword: 'zzzz-zzzz-zzzz-zzzz' } }))
    WEAK_PW_SHA256.delete(sha('zzzz-zzzz-zzzz-zzzz'))
    check('表にあるものは断る', e && e.code === 'invalid-argument' && /使えません/.test(e.message))
    f = fake({ docs: READY })
    e = await rejects(S.changeFirstPassword(f.deps, { auth: tok('me'), data: { newPassword: good } }))
    check('印の無い人は断る（ふだんの変更の口にしない）', e && e.code === 'failed-precondition')
    f = fake({ docs: MARKED })
    e = await rejects(S.changeFirstPassword(f.deps, { auth: tok('me', { auth_time: NOW - 301 }), data: { newPassword: good } }))
    check('5分を過ぎたログインでは断る', e && e.code === 'permission-denied')
    e = await rejects(S.changeFirstPassword(f.deps, { auth: { uid: 'me', token: { firebase: { sign_in_provider: 'custom' }, auth_time: NOW } }, data: { newPassword: good } }))
    check('メールとパスワード以外のログインは断る', e && e.code === 'permission-denied')
    e = await rejects(S.changeFirstPassword(f.deps, { auth: null, data: { newPassword: good } }))
    check('未ログインは断る', e && e.code === 'unauthenticated')
    f = fake({ docs: {} })
    e = await rejects(S.changeFirstPassword(f.deps, { auth: tok('me'), data: { newPassword: good } }))
    check('staff が無い人（手帳の利用者など）は断る', e && e.code === 'permission-denied')
    f = fake({ docs: MARKED }); f.failures.updateUser = true
    e = await rejects(S.changeFirstPassword(f.deps, { auth: tok('me'), data: { newPassword: good } }))
    check('パスワードを変えられなかったら印を外さない', e && f.store.get('staff/me').mustChangePassword === true)
    f = fake({ docs: MARKED })
    const r = await S.changeFirstPassword(f.deps, { auth: tok('me'), data: { newPassword: good } })
    const iu = f.calls.findIndex((c) => c[0] === 'updateUser'), is = f.calls.findIndex((c) => c[0] === 'set')
    check('変えられたら印を外す', r.ok && f.store.get('staff/me').mustChangePassword === false && f.store.get('staff/me').pwChangedAt === 'TS')
    check('パスワード → 印 の順', iu >= 0 && is > iu)
    check('返り値・ログにパスワードが出ない', !JSON.stringify(r).includes(good) && !f.logs.join('').includes(good))
    f = fake({ docs: MARKED }); f.failures.set = true
    e = await rejects(S.changeFirstPassword(f.deps, { auth: tok('me'), data: { newPassword: good } }))
    check('印を外せなかったときは、変わったことを伝える', e && /パスワードは変わりました/.test(e.message))
    /* ★2026-12-24 発注者の決定：印付けスクリプトの印・出どころなしの印でも、いまのパスワードから自分で変えられる。
         ログインを一度も切っていない（tokensValidAfterTime が無い）人でも弾かない */
    for (const src of ['backfill-20261224', undefined, 'x']) {
      for (const vs of [null, NOW - 86400 * 30]) {
        const docs = { 'staff/me': { email: 'me@example.test', mustChangePassword: true, ...(src ? { mustChangeSource: src } : {}) } }
        f = fake({ docs }); f.validSince.me = vs
        const r2 = await S.changeFirstPassword(f.deps, { auth: tok('me'), data: { newPassword: good } })
        check(`出どころ ${src || '（なし）'}・ログインを切った時刻 ${vs === null ? 'なし' : 'あり'} の印でも変えられ、印が外れる`,
          r2.ok && f.calls.some((c) => c[0] === 'updateUser') && f.store.get('staff/me').mustChangePassword === false)
      }
      const docs = { 'staff/me': { email: 'me@example.test', mustChangePassword: true, ...(src ? { mustChangeSource: src } : {}) } }
      f = fake({ docs })
      e = await rejects(S.changeFirstPassword(f.deps, { auth: tok('me'), data: { newPassword: 'abcd-efgh-jkmn' } }))
      check(`出どころ ${src || '（なし）'} でも 16文字未満は断る・何も書かない`, e && e.code === 'invalid-argument' && !f.calls.length)
      const sha2 = (s) => crypto.createHash('sha256').update(s, 'utf8').digest('hex')
      WEAK_PW_SHA256.add(sha2('yyyy-yyyy-yyyy-yyyy'))
      e = await rejects(S.changeFirstPassword(f.deps, { auth: tok('me'), data: { newPassword: 'yyyy-yyyy-yyyy-yyyy' } }))
      WEAK_PW_SHA256.delete(sha2('yyyy-yyyy-yyyy-yyyy'))
      check(`出どころ ${src || '（なし）'} でも 弱いパスワードの表にあるものは断る`, e && e.code === 'invalid-argument' && !f.calls.length)
      f = fake({ docs }); f.failures.getUser = true
      e = await rejects(S.changeFirstPassword(f.deps, { auth: tok('me'), data: { newPassword: good } }))
      check(`出どころ ${src || '（なし）'} でも Auth を読めなければ断る（閉じる側）`, e && e.code === 'unavailable' && !f.calls.length)
      f = fake({ docs }); f.validSince.me = NOW - 10
      e = await rejects(S.changeFirstPassword(f.deps, { auth: tok('me'), data: { newPassword: good } }))
      check(`出どころ ${src || '（なし）'} でも ログインを切った時刻より前の券では断る`, e && e.code === 'permission-denied' && !f.calls.length)
    }
    /* 作り直した印で、ログインを切った時刻が読めないときは断る（閉じる側） */
    for (const src of RECREATED_SOURCES) {
      f = fake({ docs: { 'staff/me': { email: 'me@example.test', mustChangePassword: true, mustChangeSource: src } } })
      f.validSince.me = null
      e = await rejects(S.changeFirstPassword(f.deps, { auth: tok('me'), data: { newPassword: good } }))
      check(`出どころ ${src} で ログインを切った時刻が無ければ断る`, e && e.code === 'permission-denied' && !f.calls.length)
    }
    /* ★作り直す前のログイン（以前のパスワードで入って持っていた券）では、出どころが reissue でも変えられない */
    f = fake({ docs: { 'staff/me': { email: 'me@example.test', mustChangePassword: true, mustChangeSource: 'reissue' } } })
    f.validSince.me = NOW - 10   // 再発行（ログインを切った）のあと。券の auth_time は NOW-30
    e = await rejects(S.changeFirstPassword(f.deps, { auth: tok('me'), data: { newPassword: good } }))
    check('再発行より前のログインの券では変えられない・何も書かない', e && e.code === 'permission-denied' && !f.calls.some((c) => c[0] === 'updateUser' || c[0] === 'set'))
    f = fake({ docs: { 'staff/me': { email: 'me@example.test', mustChangePassword: true, mustChangeSource: 'reissue' } } })
    f.validSince.me = NOW - 30
    e = await rejects(S.changeFirstPassword(f.deps, { auth: tok('me'), data: { newPassword: good } }))
    check('ログインを切ったのと同じ秒のログインも断る', e && e.code === 'permission-denied')
    f = fake({ docs: { ...READY, 'staff/t': { email: 't@example.test', name: '架空 相手', mustChangePassword: false } } })
    f.failures.revoke = true
    e = await rejects(S.reissueStaffPassword(f.deps, { auth: tok('me'), data: { uid: 't' } }))
    check('再発行でログインを切れなければ、パスワードを渡さない（印は立ったまま）', e && e.code === 'unavailable' && !('password' in (e || {})) && f.store.get('staff/t').mustChangePassword === true)
    for (const src of ['issue', 'reissue', 'grant-staff']) {
      f = fake({ docs: { 'staff/me': { email: 'me@example.test', mustChangePassword: true, mustChangeSource: src } } })
      const ok = await S.changeFirstPassword(f.deps, { auth: tok('me'), data: { newPassword: good } })
      check(`出どころ ${src} の印では変えられる`, ok.ok && f.store.get('staff/me').mustChangePassword === false)
    }
  }

  /* ---- 20 issueStaffAccount ---- */
  {
    let f = fake({ docs: MARKED })
    let e = await rejects(S.issueStaffAccount(f.deps, { auth: tok('me'), data: { email: 'a@example.test' } }))
    check('印のある人は発行できない', e && e.code === 'permission-denied' && f.calls.length === 0)
    f = fake({ docs: {} })
    e = await rejects(S.issueStaffAccount(f.deps, { auth: tok('me'), data: { email: 'a@example.test' } }))
    check('承認されていない人は発行できない', e && e.code === 'permission-denied')
    f = fake({ docs: READY })
    e = await rejects(S.issueStaffAccount(f.deps, { auth: tok('me'), data: { email: 'u123@techo.cruto-motion.app' } }))
    check('手帳のドメインは断る', e && e.code === 'invalid-argument')
    e = await rejects(S.issueStaffAccount(f.deps, { auth: tok('me'), data: { email: 'not-an-email' } }))
    check('メールの形でないものは断る', e && e.code === 'invalid-argument')
    f = fake({ docs: { ...READY, 'portalUsers/p1': { userId: 'x' } }, users: { 'p@example.test': 'p1' } })
    e = await rejects(S.issueStaffAccount(f.deps, { auth: tok('me'), data: { email: 'p@example.test' } }))
    check('手帳の利用者のアカウントは職員にしない', e && e.code === 'failed-precondition' && !f.calls.some((c) => c[0] === 'updateUser'))
    f = fake({ docs: READY })
    let r = await S.issueStaffAccount(f.deps, { auth: tok('me'), data: { email: ' New@Example.test ', name: '架空 新人' } })
    const st = f.store.get('staff/' + r.uid)
    check('新しい職員は印つきで作られる', st && st.mustChangePassword === true && st.mustChangeSource === 'issue' && st.pwIssuedBy === 'me' && st.schemaVersion === 2)
    check('メールを整えて保存', st.email === 'new@example.test' && st.name === '架空 新人' && st.addedAt === 'TS')
    check('初めのパスワードは1回だけ返す（ログに出さない）', typeof r.password === 'string' && r.password.length === 14 && !f.logs.join('').includes(r.password) && r.reused === false)
    // 解除済みの方（Auth は残っていて staff が無い）：作り直して印を立てる・氏名を空で消さない
    f = fake({ docs: READY, users: { 'old@example.test': 'old' } })
    r = await S.issueStaffAccount(f.deps, { auth: tok('me'), data: { email: 'old@example.test' } })
    const so = f.store.get('staff/old')
    check('解除済みの方は初めのパスワードを作り直す', r.reused === true && f.calls.some((c) => c[0] === 'updateUser' && c[1] === 'old') && f.calls.some((c) => c[0] === 'revoke' && c[1] === 'old'))
    check('解除済みの方にも印を立てる', so.mustChangePassword === true && so.mustChangeSource === 'reissue')
    check('氏名を渡さなければ氏名の欄に触らない', !('name' in so))
    f = fake({ docs: { ...READY, 'staff/dup': { email: 'dup@example.test' } }, users: { 'dup@example.test': 'dup' } })
    e = await rejects(S.issueStaffAccount(f.deps, { auth: tok('me'), data: { email: 'dup@example.test' } }))
    check('もう承認されている方は断る（パスワードを勝手に変えない）', e && e.code === 'already-exists' && !f.calls.some((c) => c[0] === 'updateUser'))
    f = fake({ docs: READY }); f.failures.set = true
    e = await rejects(S.issueStaffAccount(f.deps, { auth: tok('me'), data: { email: 'b@example.test' } }))
    check('staff を書けなかったら新しいアカウントを消す', e && f.calls.some((c) => c[0] === 'deleteUser'))
  }

  /* ---- 21 reissueStaffPassword ---- */
  {
    let f = fake({ docs: READY })
    let e = await rejects(S.reissueStaffPassword(f.deps, { auth: tok('me'), data: { uid: 'me' } }))
    check('自分自身は断る', e && e.code === 'failed-precondition')
    e = await rejects(S.reissueStaffPassword(f.deps, { auth: tok('me'), data: { uid: 'nobody' } }))
    check('承認されていない相手は断る', e && e.code === 'not-found')
    f = fake({ docs: { ...MARKED, 'staff/t': { email: 't@example.test' } } })
    e = await rejects(S.reissueStaffPassword(f.deps, { auth: tok('me'), data: { uid: 't' } }))
    check('印のある人は再発行できない', e && e.code === 'permission-denied')
    f = fake({ docs: { ...READY, 'staff/t': { email: 't@example.test', name: '架空 相手', mustChangePassword: false } } })
    const r = await S.reissueStaffPassword(f.deps, { auth: tok('me'), data: { uid: 't' } })
    const t = f.store.get('staff/t')
    check('再発行は失効させて印を立てる', f.calls.some((c) => c[0] === 'revoke' && c[1] === 't') && t.mustChangePassword === true && t.mustChangeSource === 'reissue' && t.name === '架空 相手')
    check('再発行のパスワードはログに出ない', !f.logs.join('').includes(r.password))
    const logKeys = [...f.store.keys()].filter((k) => k.startsWith('pwReissueLog/'))
    const lg = logKeys.length === 1 ? f.store.get(logKeys[0]) : null
    check('再発行の記録（だれが・だれのを・いつ）が別の入れ物に残る', !!lg && lg.by === 'me' && lg.target === 't' && lg.at === 'TS' && !JSON.stringify(lg).includes(r.password))
    /* ★印を先に書く：印の書き込みで落ちたら、パスワードは変えない（誰も知らないパスワードに変わったまま入れなくならない） */
    const iSet = f.calls.findIndex((c) => c[0] === 'set' && c[1] === 'staff/t'), iUpd = f.calls.findIndex((c) => c[0] === 'updateUser' && c[1] === 't')
    check('再発行は印を先に立ててからパスワードを変える', iSet >= 0 && iUpd > iSet)
    f = fake({ docs: { ...READY, 'staff/t': { email: 't@example.test', name: '架空 相手', mustChangePassword: false } } })
    f.failures.set = true
    e = await rejects(S.reissueStaffPassword(f.deps, { auth: tok('me'), data: { uid: 't' } }))
    check('印を書けなければパスワードは変えず、もう一度押すよう案内する', e && e.code === 'unavailable' && !f.calls.some((c) => c[0] === 'updateUser'))
    f = fake({ docs: { ...READY, 'staff/t': { email: 't@example.test', name: '架空 相手', mustChangePassword: false } } })
    f.failures.updateUser = true
    e = await rejects(S.reissueStaffPassword(f.deps, { auth: tok('me'), data: { uid: 't' } }))
    check('パスワードを変えられなければ印だけ立って閉じる側', e && e.code === 'unavailable' && f.store.get('staff/t').mustChangePassword === true)
  }

  /* ---- 22 ソースにパスワードを出す書き方が無い ---- */
  const SRC = fs.readFileSync(path.join(__dirname, '..', 'src', 'staff-accounts.js'), 'utf8')
  check('console を直接使わない（ログは値を受けない log だけ）', !/console\./.test(SRC.replace(/\/\*[\s\S]*?\*\//g, '')))
  check('log に password を渡していない', !/log\(\{[^}]*password/.test(SRC))

  console.log(`staff-accounts: ${pass} passed, ${fail} failed`)
  process.exit(fail ? 1 : 0)
})()
