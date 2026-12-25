/* 初めのパスワードのままの職員（staff/{uid}.mustChangePassword が true）を、firestore.rules と storage.rules が
 * 本物のエミュレータで本当に止めるか。あわせて印付けスクリプト（functions/scripts/flag-staff-must-change.mjs）を
 * エミュレータで流す（2026-12-24・docs/data-design.md「職員の初回パスワード変更」§12）。
 *
 * 確かめること
 *   ・印のある職員 A は仕事のデータを読めない・書けない。自分の staff は読める。ほかの職員の staff は読めない。自分で印を外せない
 *   ・印の無い職員 B（印の欄が無い前の形の文書も）は今までどおり。staff は氏名だけ直せる。staff を作れない（消して作り直す道も無い）
 *   ・手帳の利用者本人 P は今までどおり（自分の台帳・測定・手帳だけ）
 *   ・ログインしただけの人 X は何も読めない
 *   ・Storage の用紙の画像（sheets/）も同じ
 *   ・印付けスクリプト: 既定は何も書かない／--write で付ける（変更済み・自分で変えた人は外す）／--revert で外す
 *   ・★2026-12-24 発注者の決定：印付けスクリプトの印の人が、いまのパスワードから16文字以上に自分で変えられる（本物の
 *     changeFirstPassword と Auth エミュレータ）。16文字未満・弱いパスワードは断る。再発行の直後の古い券では変えられない
 *
 * ★本番には接続しない。プロジェクトは demo- で始まる架空の名前。データはすべて架空。
 * 実行: node scripts/check-rules-firstpw.mjs
 *   （java と firebase CLI が要る。エミュレータを自分で起動する。手元で起動できないときは「検査できなかった」と出して 0 で終わる。
 *    ★CI（CI=true）では起動できなければ落ちる＝「検査できなかった」で通さない）
 */
import { spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, rmSync, readdirSync, existsSync, readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { createHash } from 'node:crypto'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const PROJECT = 'demo-motion-firstpw'
const BUCKET = `${PROJECT}.appspot.com`
/* ★2026-12-24 ほかの検査と同時に流してもぶつからないよう、ポートは環境変数で変えられる（既定も前の 8806/9806/9906 から変えた） */
const FS_PORT = +(process.env.MOTION_EMU_FS_PORT || 8836), ST_PORT = +(process.env.MOTION_EMU_ST_PORT || 9836), AU_PORT = +(process.env.MOTION_EMU_AU_PORT || 9936)

if (!process.env.FIRESTORE_EMULATOR_HOST) {
  const env = { ...process.env }
  if (!env.JAVA_HOME && process.platform === 'darwin' && process.arch === 'arm64') {
    const j = spawnSync('/usr/libexec/java_home', ['-a', 'arm64'], { encoding: 'utf8' })
    const home = (j.stdout || '').trim()
    if (j.status === 0 && home) { env.JAVA_HOME = home; env.PATH = `${join(home, 'bin')}:${env.PATH || ''}` }
  }
  const T = mkdtempSync(join(tmpdir(), 'motion-firstpw-'))
  const cfg = join(T, 'firebase.json')
  writeFileSync(cfg, JSON.stringify({
    firestore: { rules: join(ROOT, 'firestore.rules') },
    storage: { rules: join(ROOT, 'storage.rules') },
    emulators: { firestore: { port: FS_PORT }, storage: { port: ST_PORT }, auth: { port: AU_PORT }, ui: { enabled: false }, singleProjectMode: true },
  }))
  const r = spawnSync('firebase', ['emulators:exec', '--only', 'firestore,storage,auth', '--project', PROJECT, '--config', cfg,
    `"${process.execPath}" "${fileURLToPath(import.meta.url)}"`], { cwd: T, encoding: 'utf8', shell: false, env })
  rmSync(T, { recursive: true, force: true })
  const out = (r.stdout || '')
  if (/下ごしらえに失敗/.test(out + (r.stderr || ''))) { console.log('下ごしらえで失敗した: ' + (out + (r.stderr || '')).slice(-400)); process.exit(1) }
  if (r.error || (r.status !== 0 && !/合格 \d+/.test(out))) {
    console.log('エミュレータを起動できず、検査できなかった: ' + String(r.error || ((r.stderr || '') + out).slice(-400)))
    process.exit(process.env.CI ? 1 : 0)
  }
  console.log(out.split('\n').filter((l) => /^\s+(ok|NG)\s|^合格|^== /.test(l)).join('\n'))
  process.exit(r.status || 0)
}

const BASE = `http://${process.env.FIRESTORE_EMULATOR_HOST}/v1/projects/${PROJECT}/databases/(default)/documents`
const ST = `http://${process.env.FIREBASE_STORAGE_EMULATOR_HOST || `127.0.0.1:${ST_PORT}`}`
const AU = `http://${process.env.FIREBASE_AUTH_EMULATOR_HOST || `127.0.0.1:${AU_PORT}`}`
let fails = 0, passes = 0
const ok = (c, m) => { if (c) { passes++; console.log('  ok  ' + m) } else { fails++; console.log('  NG  ' + m) } }
const is = (got, want, m) => ok(got === want, `${m}${got === want ? '' : `（${want} のはずが ${got}）`}`)
const allowed = (s) => s >= 200 && s < 300

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url')
const token = (uid) => {
  const now = Math.floor(Date.now() / 1000)
  return `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ sub: uid, user_id: uid, iat: now, exp: now + 3600, auth_time: now, aud: PROJECT,
    iss: `https://securetoken.google.com/${PROJECT}`, firebase: { sign_in_provider: 'password' } })}.`
}
const toValue = (v) => typeof v === 'string' ? { stringValue: v } : typeof v === 'boolean' ? { booleanValue: v }
  : typeof v === 'number' ? { integerValue: String(v) } : v === null ? { nullValue: null } : Array.isArray(v) ? { arrayValue: { values: v.map(toValue) } }
  : { mapValue: { fields: toFields(v) } }
const toFields = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, toValue(v)]))
const authz = (who) => (who === 'owner' ? 'Bearer owner' : who ? `Bearer ${token(who)}` : null)
const hdr = (who) => { const h = { 'Content-Type': 'application/json' }; const a = authz(who); if (a) h.Authorization = a; return h }
const seed = async (p, d) => {
  const r = await fetch(`${BASE}/${p}`, { method: 'PATCH', headers: hdr('owner'), body: JSON.stringify({ fields: toFields(d) }) })
  if (!r.ok) throw new Error(`下ごしらえに失敗 ${p}: ${r.status}`)
}
const readDoc = async (p) => { const r = await fetch(`${BASE}/${p}`, { headers: hdr('owner') }); return r.ok ? (await r.json()).fields || {} : null }
const get = async (p, who) => (await fetch(`${BASE}/${p}`, { headers: hdr(who) })).status
const list = async (c, who) => (await fetch(`${BASE}/${c}?pageSize=5`, { headers: hdr(who) })).status
const groupList = async (c, who) => (await fetch(`${BASE}:runQuery`, { method: 'POST', headers: hdr(who), body: JSON.stringify({ structuredQuery: { from: [{ collectionId: c, allDescendants: true }], limit: 5 } }) })).status
/* mask を渡すとその項目だけを書く（updateDoc と同じ）。無いと丸ごと書き直し（setDoc） */
const set = async (p, d, who, mask) => {
  const q = mask ? '?' + mask.map((f) => `updateMask.fieldPaths=${encodeURIComponent(f)}`).join('&') : ''
  return (await fetch(`${BASE}/${p}${q}`, { method: 'PATCH', headers: hdr(who), body: JSON.stringify({ fields: toFields(d) }) })).status
}
const create = async (p, d, who) => {
  const i = p.lastIndexOf('/')
  return (await fetch(`${BASE}/${p.slice(0, i)}?documentId=${p.slice(i + 1)}`, { method: 'POST', headers: hdr(who), body: JSON.stringify({ fields: toFields(d) }) })).status
}
const del = async (p, who) => (await fetch(`${BASE}/${p}`, { method: 'DELETE', headers: hdr(who) })).status
const upload = async (name, who) => {
  const h = { 'Content-Type': 'image/jpeg' }; const a = authz(who); if (a) h.Authorization = a
  return (await fetch(`${ST}/v0/b/${BUCKET}/o?name=${encodeURIComponent(name)}`, { method: 'POST', headers: h, body: Buffer.from([0xff, 0xd8, 0xff, 0xd9]) })).status
}
const download = async (name, who) => {
  const h = {}; const a = authz(who); if (a) h.Authorization = a
  return (await fetch(`${ST}/v0/b/${BUCKET}/o/${encodeURIComponent(name)}?alt=media`, { headers: h })).status
}
const removeObj = async (name, who) => {
  const h = {}; const a = authz(who); if (a) h.Authorization = a
  return (await fetch(`${ST}/v0/b/${BUCKET}/o/${encodeURIComponent(name)}`, { method: 'DELETE', headers: h })).status
}

/* ---- 本物の Auth エミュレータ・本物の changeFirstPassword（functions の Admin SDK をエミュレータに向けて使う） ---- */
const F1_OLD = 'kaku-old-pass-0001', F1_NEW = 'kaku-new-pass-2026-xyz'
let F1 = null
const KEY = 'fake-api-key'
const signUp = async (email, password) => {
  const r = await fetch(`${AU}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=${KEY}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password, returnSecureToken: true }) })
  const j = await r.json(); if (!r.ok) throw new Error('下ごしらえに失敗 signUp: ' + r.status)
  return { uid: j.localId }
}
const signIn = async (email, password) => {
  const r = await fetch(`${AU}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${KEY}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password, returnSecureToken: true }) })
  return r.ok ? await r.json() : {}
}
const getWith = async (p, idToken) => (await fetch(`${BASE}/${p}`, { headers: { Authorization: `Bearer ${idToken}` } })).status
/* onCall の req.auth と同じ形（券の中身。エミュレータの券は署名なしなので中を読むだけ） */
const authOf = (idToken) => { const t = JSON.parse(Buffer.from(idToken.split('.')[1], 'base64url').toString('utf8')); return { uid: t.user_id || t.sub, token: t } }
const markOf = async (u) => { const f = await readDoc(`staff/${u}`); return f && f.mustChangePassword ? f.mustChangePassword.booleanValue : undefined }
const rejects = async (p) => { try { return await p } catch (e) { return e } }
const require = createRequire(join(ROOT, 'functions', 'package.json'))
async function serverSide() {
  const admin = require('firebase-admin')
  if (!admin.apps.length) admin.initializeApp({ projectId: PROJECT })
  const S = require(join(ROOT, 'functions', 'src', 'staff-accounts.js'))
  const deps = { db: admin.firestore(), auth: admin.auth(), now: () => admin.firestore.FieldValue.serverTimestamp(), nowSec: () => Math.floor(Date.now() / 1000), log: () => {} }
  return { S, deps, admin }
}

/* ---- 架空の人 ---- */
await seed('staff/A', { email: 'a@example.test', name: '架空 A', mustChangePassword: true })
await seed('staff/B', { email: 'b@example.test', name: '架空 B', mustChangePassword: false })
await seed('staff/B0', { email: 'b0@example.test', name: '架空 B0' }) // 印の欄が無い前の形
await seed('staff/Bt', { email: 'bt@example.test', name: '架空 Bt', mustChangePassword: 'true' }) // 壊れた値（印として扱わない）
await seed('staff/C', { email: 'c@example.test', name: '架空 C' })
await seed('portalUsers/P', { userId: 'u1', loginId: 'u1' })
await seed('portalProfiles/u1', { name: '架空 利用者', portal: { loginId: 'u1' } })   // ★2026-12-24 M-5 本人に見せる写し
await seed('portalProfiles/u2', { name: '架空 利用者2', portal: { loginId: 'u2' } })

/* ---- 架空の仕事のデータ ---- */
const DATA = {
  'users/u1': { name: '架空 利用者' }, 'users/u2': { name: '架空 利用者2' },
  'measurements/u1_2026-12-24': { userId: 'u1', year: 2026 }, 'measurements/u2_2026-12-24': { userId: 'u2', year: 2026 },
  'batches/b1': { uploadCount: 1 }, 'batches/b1/recognitions/r1': { status: 'pending' },
  'walkins/w1': { walkinStatus: 'pending' }, 'config/cert': { org: '架空' }, 'events/e1': { title: '架空' },
  'merges/g1': { status: 'done' }, 'techo/u1': { goal: '架空' }, 'techo/u1/logs/l1': { date: '2026-12-24' },
  'deletionLogs/d1': { what: '架空' },
  'pwReissueLog/x1': { target: 'B', by: 'C', at: 1 },   // ★2026-12-24 再発行の記録
}
for (const [p, d] of Object.entries(DATA)) await seed(p, d)
{ const s = await upload('sheets/b1/1.jpg', 'owner'); if (!allowed(s)) throw new Error('下ごしらえに失敗 sheets: ' + s) }

console.log('== 1〜5. 印のある職員 A ==')
is(await get('staff/A', 'A'), 200, 'A：自分の staff は読める（変更の画面に回すため）')
for (const p of Object.keys(DATA)) is(await get(p, 'A'), 403, `A：${p} を読めない`)
for (const c of ['users', 'measurements', 'batches', 'walkins', 'config', 'events', 'merges', 'techo', 'portalUsers', 'deletionLogs']) is(await list(c, 'A'), 403, `A：${c} の一覧を読めない`)
is(await groupList('recognitions', 'A'), 403, 'A：読み取りの一覧（全バッチ横断）を読めない')
is(await set('users/u1', { name: '書き換え' }, 'A', ['name']), 403, 'A：台帳を書き換えられない')
is(await create('users/u9', { name: '新しい' }, 'A'), 403, 'A：台帳に足せない')
is(await del('users/u2', 'A'), 403, 'A：台帳を消せない')
is(await create('measurements/u1_2027-01-01', { userId: 'u1', year: 2027 }, 'A'), 403, 'A：測定を足せない')
is(await set('config/cert', { org: 'x' }, 'A'), 403, 'A：設定を書けない')
is(await create('events/e9', { title: 'x' }, 'A'), 403, 'A：予定を足せない')
is(await create('deletedRecords/x1', { what: 'x' }, 'A'), 403, 'A：削除の控えを作れない')
is(await set('techo/u1', { goal: 'x' }, 'A'), 403, 'A：手帳を書けない')
is(await get('staff/B', 'A'), 403, 'A：ほかの職員の staff を読めない')
is(await list('staff', 'A'), 403, 'A：職員の一覧を読めない')
is(await set('staff/A', { mustChangePassword: false }, 'A', ['mustChangePassword']), 403, 'A：自分で印を外せない')
is(await set('staff/A', { name: 'x' }, 'A', ['name']), 403, 'A：自分の氏名も直せない（変えてから）')
is(await download('sheets/b1/1.jpg', 'A'), 403, 'A：用紙の画像を読めない')
is(await upload('sheets/b1/a.jpg', 'A'), 403, 'A：用紙の画像を上げられない')
is(await removeObj('sheets/b1/1.jpg', 'A'), 403, 'A：用紙の画像を消せない')

is(await set('pwReissueLog/x2', { target: 'B', by: 'A', at: 1 }, 'B'), 403, 'B：再発行の記録は画面から書けない（サーバーだけ）')
is(await set('pwReissueLog/x1', { target: 'B', by: 'B', at: 1 }, 'B'), 403, 'B：再発行の記録を書き換えられない')
console.log('== 6〜11. 印の無い職員 B（前の形・壊れた値も） ==')
for (const u of ['B', 'B0', 'Bt']) {
  for (const p of Object.keys(DATA)) is(await get(p, u), 200, `${u}：${p} を読める`)
  is(await groupList('recognitions', u), 200, `${u}：読み取りの一覧を読める`)
  is(await list('staff', u), 200, `${u}：職員の一覧を読める`)
  ok(allowed(await set('users/u1', { name: '架空 利用者' }, u, ['name'])), `${u}：台帳を直せる`)
  is(await download('sheets/b1/1.jpg', u), 200, `${u}：用紙の画像を読める`)
  ok(allowed(await upload(`sheets/b1/${u}.jpg`, u)), `${u}：用紙の画像を上げられる`)
}
ok(allowed(await set('staff/C', { name: '架空 C2' }, 'B', ['name'])), 'B：ほかの職員の氏名だけは直せる')
for (const k of ['mustChangePassword', 'pwChangedAt', 'email', 'schemaVersion']) {
  is(await set('staff/A', { [k]: k === 'mustChangePassword' ? false : 'x' }, 'B', [k]), 403, `B：staff の ${k} は書けない`)
}
is(await set('staff/C', { name: 'x'.repeat(61) }, 'B', ['name']), 403, 'B：61文字の氏名は書けない')
is(await create('staff/N1', { email: 'n@example.test', name: 'x' }, 'B'), 403, 'B：staff を作れない（印の無い文書を作れない）')
ok(allowed(await del('staff/A', 'B')), 'B：解除（staff を消す）は今までどおり')
is(await create('staff/A', { email: 'a@example.test', name: '架空 A' }, 'B'), 403, 'B：消したあと同じ uid で作り直せない')
await seed('staff/A', { email: 'a@example.test', name: '架空 A', mustChangePassword: true })
ok(allowed(await removeObj('sheets/b1/B.jpg', 'B')), 'B：用紙の画像を消せる')

console.log('== 12〜13. 手帳の利用者本人 P ==')
/* ★2026-12-24 点検 M-5：台帳は職員のメモ・備考を含むので本人も読めない。本人に見せる写しだけを読む */
is(await get('users/u1', 'P'), 403, 'P：自分の台帳（職員のメモ・備考を含む）は読めない')
is(await get('users/u2', 'P'), 403, 'P：ほかの人の台帳は読めない')
is(await get('portalProfiles/u1', 'P'), 200, 'P：自分の写しを読める')
is(await get('portalProfiles/u2', 'P'), 403, 'P：ほかの人の写しは読めない')
is(await list('portalProfiles', 'P'), 403, 'P：写しの一覧は読めない')
is(await set('portalProfiles/u1', { name: 'x' }, 'P'), 403, 'P：写しを書けない（サーバーだけ）')
is(await set('portalProfiles/u1', { name: 'x' }, 'B'), 403, 'B：職員も写しを書けない（サーバーだけ）')
is(await get('portalProfiles/u1', 'B'), 200, 'B：職員は写しを読める')
is(await get('portalProfiles/u1', 'A'), 403, 'A：印のある職員は写しを読めない')
is(await get('measurements/u1_2026-12-24', 'P'), 200, 'P：自分の測定を読める')
is(await get('measurements/u2_2026-12-24', 'P'), 403, 'P：ほかの人の測定は読めない')
is(await get('techo/u1', 'P'), 200, 'P：自分の手帳を読める')
ok(allowed(await set('techo/u1', { goal: '歩く' }, 'P')), 'P：自分の手帳を書ける')
ok(allowed(await create('techo/u1/logs/l2', { date: '2026-12-24' }, 'P')), 'P：自分の手帳に記録を足せる')
is(await get('portalUsers/P', 'P'), 200, 'P：自分の手帳の登録を読める')
is(await download('sheets/b1/1.jpg', 'P'), 403, 'P：用紙の画像は今までどおり読めない')

console.log('== 14. ログインしただけの人 X（自分で作ったアカウント。2026-12-24 点検 M-4：何もできない） ==')
is(await get('users/u1', 'X'), 403, 'X：台帳を読めない')
for (const p of [...Object.keys(DATA), 'portalProfiles/u1', 'portalUsers/P', 'staff/B']) is(await get(p, 'X'), 403, `X：${p} を読めない`)
for (const c of ['users', 'measurements', 'batches', 'walkins', 'config', 'events', 'merges', 'techo', 'portalUsers', 'portalProfiles', 'deletionLogs', 'staff', 'pwReissueLog']) is(await list(c, 'X'), 403, `X：${c} の一覧を読めない`)
is(await groupList('recognitions', 'X'), 403, 'X：読み取りの一覧を読めない')
is(await create('portalUsers/X', { userId: 'u1', loginId: 'u1' }, 'X'), 403, 'X：自分を手帳の本人に結びつけられない')
is(await create('staff/X', { email: 'x@example.test', name: 'x' }, 'X'), 403, 'X：自分を職員にできない')
is(await create('users/u9', { name: 'x' }, 'X'), 403, 'X：台帳に足せない')
is(await create('measurements/u1_2027-01-02', { userId: 'u1', year: 2027 }, 'X'), 403, 'X：測定を足せない')
is(await create('batches/b9', { uploadCount: 1 }, 'X'), 403, 'X：取り込みを作れない')
is(await set('techo/u1', { goal: 'x' }, 'X'), 403, 'X：手帳を書けない')
is(await create('techo/u1/logs/l9', { date: '2026-12-24' }, 'X'), 403, 'X：手帳に記録を足せない')
is(await create('deletedRecords/x9', { what: 'x' }, 'X'), 403, 'X：削除の控えを作れない')
is(await create('deletionLogs/x9', { what: 'x' }, 'X'), 403, 'X：削除の記録を作れない')
is(await create('pwReissueLog/x9', { target: 'B', by: 'X', at: 1 }, 'X'), 403, 'X：再発行の記録を作れない')
is(await upload('sheets/b1/x.jpg', 'X'), 403, 'X：用紙の画像を上げられない')
is(await removeObj('sheets/b1/1.jpg', 'X'), 403, 'X：用紙の画像を消せない')
is(await get('staff/X', 'X'), 404, 'X：自分の staff は無いだけ（読むのは許す）')
is(await download('sheets/b1/1.jpg', 'X'), 403, 'X：用紙の画像を読めない')
is(await get('users/u1', null), 403, '未ログイン：台帳を読めない')

console.log('== 印を外す・付けると、同じ券のまま結果が変わる ==')
await seed('staff/A', { email: 'a@example.test', name: '架空 A', mustChangePassword: false })
is(await get('users/u1', 'A'), 200, 'サーバーが印を外したあと：同じ券で読める')
is(await download('sheets/b1/1.jpg', 'A'), 200, 'サーバーが印を外したあと：用紙の画像も読める')
await seed('staff/A', { email: 'a@example.test', name: '架空 A', mustChangePassword: true })
is(await get('users/u1', 'A'), 403, '再発行で印が付いたあと：同じ券でもすぐ読めない')

console.log('== 印付けスクリプト（エミュレータ） ==')
{
  // Auth の架空のアカウント。★エミュレータは、パスワードを持たせて取り込むと「パスワードを変えた時刻」を取り込んだ時刻にし、
  //   持たせないと時刻を返さない。そこで K2 だけパスワードを持たせる（作った時刻は10日前＝自分で変えた人）。
  //   ほかはパスワード無し＝時刻が取れない＝「判定できない」で付ける側に入る（K1 がその例）。
  const t0 = Date.now() - 10 * 86400 * 1000
  const b = (x) => Buffer.from(x).toString('base64')
  const users = [
    { localId: 'K1', email: 'k1@example.test', createdAt: String(t0) },
    { localId: 'K2', email: 'k2@example.test', createdAt: String(t0), passwordHash: b('h'), salt: b('s') },
    { localId: 'K3', email: 'k3@example.test', createdAt: String(t0) },
    { localId: 'K4', email: 'k4@example.test', createdAt: String(t0) },
  ]
  const r = await fetch(`${AU}/identitytoolkit.googleapis.com/v1/projects/${PROJECT}/accounts:batchCreate`, { method: 'POST', headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' }, body: JSON.stringify({ hashAlgorithm: 'HMAC_SHA256', signerKey: b('k'), users }) })
  if (!r.ok) throw new Error('下ごしらえに失敗 auth: ' + r.status)
  // 前の staff を片付けてから入れる（このスクリプトは staff 全件を見る）
  for (const u of ['A', 'B', 'B0', 'Bt', 'C']) await del(`staff/${u}`, 'owner')
  await seed('staff/K1', { email: 'k1@example.test', name: '架空 K1' })
  await seed('staff/K2', { email: 'k2@example.test', name: '架空 K2' })
  await seed('staff/K3', { email: 'k3@example.test', name: '架空 K3', mustChangePassword: false, pwChangedAt: '2026-12-24' })
  await seed('staff/K4', { email: 'k4@example.test', name: '架空 K4', mustChangePassword: true, mustChangeSource: 'issue' })
  await seed('staff/K5', { email: 'k5@example.test', name: '架空 K5' }) // Auth のアカウントが無い
  const HOME = mkdtempSync(join(tmpdir(), 'motion-firstpw-home-'))
  const SCRIPT = join(ROOT, 'functions', 'scripts', 'flag-staff-must-change.mjs')
  const run = (...a) => spawnSync(process.execPath, [SCRIPT, ...a], { encoding: 'utf8', env: { ...process.env, HOME, GOOGLE_CLOUD_PROJECT: '', GCLOUD_PROJECT: '' } })
  const mark = async (u) => { const f = await readDoc(`staff/${u}`); return f && f.mustChangePassword ? f.mustChangePassword.booleanValue : undefined }
  let x = run('--project', 'cruto-motion')
  ok(x.status === 2, 'エミュレータでは本番の名前を受け付けない')
  x = run('--project', PROJECT, '--unknown')
  ok(x.status === 2, '知らない引数では何もせずに止まる')
  x = run('--project', PROJECT)
  ok(x.status === 0 && /付ける 1 件/.test(x.stdout) && /下見だけです/.test(x.stdout), '下見：付けるのは1人だけ（自分で変えた人・変更済み・印あり・アカウントなしは外す）')
  ok(/自分で変えた 1/.test(x.stdout) && /付ける側に入れた: 1/.test(x.stdout), '下見：自分で変えた人1・判定できず付ける側1 を件数で出す')
  const xi = run('--project', PROJECT, '--include-changed')
  ok(xi.status === 0 && /付ける 2 件/.test(xi.stdout), '--include-changed：自分で変えた人も含める（下見）')
  ok(!/example\.test|架空/.test(x.stdout + x.stderr), '下見：氏名・メールアドレスを出さない')
  is(await mark('K1'), undefined, '下見のあとも書いていない')
  x = run('--project', PROJECT, '--write')
  ok(x.status === 0 && /付けた 1 件/.test(x.stdout), '--write：1人に付けた')
  is(await mark('K1'), true, '変えていない人に印が付いた')
  is(await mark('K2'), undefined, '自分で変えた人には付けない（既定）')
  is(await mark('K3'), false, 'この仕組みで変更済みの人には触らない')
  const dirs = existsSync(join(HOME, 'cruto-data-archive')) ? readdirSync(join(HOME, 'cruto-data-archive')) : []
  ok(dirs.length === 1, '控えをリポジトリの外に作った')
  const dir = join(HOME, 'cruto-data-archive', dirs[0] || 'none')
  ok(existsSync(join(dir, 'before.jsonl')) && !/example\.test|架空/.test(readFileSync(join(dir, 'before.jsonl'), 'utf8')), '控えに氏名・メールアドレスを入れない')
  x = run('--project', PROJECT, '--write')
  ok(x.status === 0 && /付ける 0 件/.test(x.stdout), 'もう一度流しても、すでに付けた人には書かない')
  x = run('--project', PROJECT, '--revert', dir)
  ok(x.status === 0 && /外す 1 件/.test(x.stdout), '戻す（下見）：このスクリプトが付けた1人だけ')
  is(await mark('K1'), true, '戻すの下見では書かない')
  x = run('--project', PROJECT, '--revert', dir, '--write')
  is(await mark('K1'), undefined, '戻す：このスクリプトが付けた印だけ外す')
  is(await mark('K4'), true, '戻す：発行で付いた印には触らない')
  /* ★2026-12-24 発注者の決定：再発行できる職員が残らなくても止まらない（印の付いた人は自分で変える）。下見に「再発行できる職員」は出さない */
  ok(!/再発行できる職員/.test(run('--project', PROJECT).stdout), '下見：「再発行できる職員」の数え方はもう無い')
  for (const k of ['K2', 'K3']) await seed(`staff/${k}`, { email: `${k.toLowerCase()}@example.test`, name: '架空', mustChangePassword: true, mustChangeSource: 'issue' })
  // 本物の新規登録で作った職員（作ったときにパスワードを持つ＝本番の職員と同じ形）。印が無く、自分で変えたこともない
  F1 = await signUp('f1@example.test', F1_OLD)
  await seed(`staff/${F1.uid}`, { email: 'f1@example.test', name: '架空 F1' })
  x = run('--project', PROJECT, '--write')
  ok(x.status === 0 && /付けた 2 件/.test(x.stdout), 'ほかに印の無い職員がいなくても書く（K1 と F1 の2人）')
  is(await mark('K1'), true, 'K1 に印が付いた')
  is(await mark(F1.uid), true, 'F1 に印が付いた')
  is((await readDoc(`staff/${F1.uid}`)).mustChangeSource.stringValue, 'backfill-20261224', 'F1 の印の出どころは印付けスクリプト')
  rmSync(HOME, { recursive: true, force: true })
}

console.log('== 印付けスクリプトの印の人が、自分で変える（本物の changeFirstPassword・本物の Auth エミュレータ） ==')
{
  const { S, deps, admin } = await serverSide()
  // ★印付けスクリプトはパスワードに触らず、ログインも切らない
  const u0 = await admin.auth().getUser(F1.uid)
  ok(true, `（参考）F1 の tokensValidAfterTime は ${u0.tokensValidAfterTime ? '作った時刻（' + u0.tokensValidAfterTime + '）' : 'なし'}`)
  /* 作った時刻とログインが同じ秒だと「ログインを切った時刻より後」にならないので、1秒あける（本番の職員は何日も前に作られている） */
  await new Promise((res) => setTimeout(res, 1200))
  // ログイン（変更の画面は、いまのパスワードで入れ直してから呼ぶ）
  const s1 = await signIn('f1@example.test', F1_OLD)
  ok(!!s1.idToken, '印付けのあとも、いまのパスワードでログインできる')
  is(await getWith('users/u1', s1.idToken), 403, '変える前：本物の券でも台帳を読めない')
  let e = await rejects(S.changeFirstPassword(deps, { auth: authOf(s1.idToken), data: { newPassword: 'abcd-efgh-jkmn' } }))
  ok(e && e.code === 'invalid-argument', '16文字未満は断る')
  const sha = (v) => createHash('sha256').update(v, 'utf8').digest('hex')
  const WEAK = require(join(ROOT, 'functions', 'src', 'weak-passwords.js')).WEAK_PW_SHA256
  WEAK.add(sha('wwww-wwww-wwww-wwww'))
  e = await rejects(S.changeFirstPassword(deps, { auth: authOf(s1.idToken), data: { newPassword: 'wwww-wwww-wwww-wwww' } }))
  WEAK.delete(sha('wwww-wwww-wwww-wwww'))
  ok(e && e.code === 'invalid-argument', '弱いパスワードの表にあるものは断る')
  is(await markOf(F1.uid), true, '断ったときは印のまま')
  const r = await rejects(S.changeFirstPassword(deps, { auth: authOf(s1.idToken), data: { newPassword: F1_NEW } }))
  ok(r && r.ok === true, `いまのパスワードから16文字以上に変えられる${r && r.code ? '（' + r.code + ' ' + r.message + '）' : ''}`)
  is(await markOf(F1.uid), false, '変えたら印が外れる')
  const s2 = await signIn('f1@example.test', F1_NEW)
  ok(!!s2.idToken, '新しいパスワードで入れる')
  ok(!(await signIn('f1@example.test', F1_OLD)).idToken, '前のパスワードでは入れない')
  is(await getWith('users/u1', s2.idToken), 200, '変えたあと：台帳を読める')

  console.log('== 再発行の直後に、古いログインの券で先に変える抜け道は閉じたまま ==')
  const R1 = await signUp('r1@example.test', F1_OLD)
  await seed(`staff/${R1.uid}`, { email: 'r1@example.test', name: '架空 R1' })
  await seed('staff/RB', { email: 'rb@example.test', name: '架空 RB' })
  const old = await signIn('r1@example.test', F1_OLD)          // 再発行の前に持っていた券
  await new Promise((res) => setTimeout(res, 1200))
  const re = await S.reissueStaffPassword(deps, { auth: { uid: 'RB', token: { auth_time: Math.floor(Date.now() / 1000), firebase: { sign_in_provider: 'password' } } }, data: { uid: R1.uid } })
  ok(re && typeof re.password === 'string', '再発行できた')
  is((await readDoc(`staff/${R1.uid}`)).mustChangeSource.stringValue, 'reissue', '再発行の印')
  e = await rejects(S.changeFirstPassword(deps, { auth: authOf(old.idToken), data: { newPassword: F1_NEW } }))
  ok(e && e.code === 'permission-denied', '再発行より前のログインの券では変えられない')
  is(await markOf(R1.uid), true, '断ったときは印のまま')
  await new Promise((res) => setTimeout(res, 1200))
  const fresh = await signIn('r1@example.test', re.password)
  const r2 = await rejects(S.changeFirstPassword(deps, { auth: authOf(fresh.idToken), data: { newPassword: F1_NEW } }))
  ok(r2 && r2.ok === true, `再発行のパスワードで入り直せば変えられる${r2 && r2.code ? '（' + r2.code + '）' : ''}`)
  is(await markOf(R1.uid), false, '変えたら印が外れる')
}

console.log(`合格 ${passes} / 不合格 ${fails}`)
process.exit(fails ? 1 : 0)
