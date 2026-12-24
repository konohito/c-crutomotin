#!/usr/bin/env node
/* いまの職員に「初めのパスワードのまま」の印（staff/{uid}.mustChangePassword = true）を付ける（2026-12-24）。
   設計: docs/data-design.md「職員の初回パスワード変更」§9。★用意しただけ。実行は発注者の合図のあと。

   ★既定は下見（何も書かない）。書くのは --write と --project cruto-motion の両方があるときだけ。
   ★--project が cruto-motion 以外なら止まる（エミュレータ＝FIRESTORE_EMULATOR_HOST があるときは demo- で始まる名前だけ通す）。
     GOOGLE_CLOUD_PROJECT / GCLOUD_PROJECT が別の名前なら止まる。知らない引数でも止まる。
   ★出すのは件数だけ（氏名・メールアドレス・uid の一覧は出さない）。
   ★書く前に、書き換える文書の印まわりの欄だけを ~/cruto-data-archive/motion-firstpw-<日時>/before.jsonl に控える
     （リポジトリの外・権限 600）。1件ずつ書き、progress.log に残す。途中で止まったら、もう一度流せば残りだけ書く。

   対象から外すもの（理由ごとに件数を出す）
     ・Auth のアカウントが無い
     ・すでに印が true
     ・この仕組みで変更を済ませた（pwChangedAt がある）
     ・自分でパスワードを変えた人（作った時刻とパスワードを変えた時刻が 60 秒より離れている）。--include-changed で含める
       ★パスワードを変えた時刻が取れない人は「判定できない」として**印を付ける側**に入れる（変えたとみなさない）

   ★2026-12-24 点検 M-1：この印では、本人が「いまのパスワード」で変更することはできない（サーバーの changeFirstPassword が断る）。
     以前配ったパスワードを知る別の人が先に変えて乗っ取れないようにするため。印の付いた人は、職員管理の「パスワードを再発行」で
     作り直した初めのパスワードを受け取ってから変える。
     → 印を付けたあと、再発行できる職員（印が無く、アカウントのある職員）が1人も残らないときは、--write でも書かずに止まる。
       先に1人（ふつうは発注者）を grant-staff.mjs で作り直しておく（docs/data-design.md「職員の初回パスワード変更」§16）。

   使い方（手元の ADC。gcloud auth application-default login）
     node functions/scripts/flag-staff-must-change.mjs --project cruto-motion                 # ① 下見
     node functions/scripts/flag-staff-must-change.mjs --project cruto-motion --write         # ② 付ける
     node functions/scripts/flag-staff-must-change.mjs --project cruto-motion --revert ~/cruto-data-archive/motion-firstpw-<日時> --write   # 戻す
   戻す（--revert）は、このスクリプトが付けた印（mustChangeSource = backfill-20261224）で、まだ true のままの文書だけ、
   印と mustChangeSource を消す。本人が変更を済ませた人・再発行された人には触らない。 */
import admin from 'firebase-admin'
import { FieldValue } from 'firebase-admin/firestore'
import { GoogleAuth } from 'google-auth-library'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const SOURCE = 'backfill-20261224'
const CHANGED_GAP_MS = 60 * 1000
const KNOWN = new Set(['--project', '--write', '--revert', '--include-changed'])

function parseArgs(argv) {
  const o = { project: null, write: false, revert: null, includeChanged: false }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (!KNOWN.has(a)) { console.error(`知らない引数です（何もせずに止まります）: ${a.includes('=') ? a.split('=')[0] + '=…' : a}`); process.exit(2) }
    if (a === '--project') o.project = argv[++i] || ''
    else if (a === '--write') o.write = true
    else if (a === '--revert') o.revert = argv[++i] || ''
    else if (a === '--include-changed') o.includeChanged = true
  }
  return o
}

const args = parseArgs(process.argv.slice(2))
const emu = !!process.env.FIRESTORE_EMULATOR_HOST
const okProject = emu ? /^demo-/.test(args.project || '') : args.project === 'cruto-motion'
if (!okProject) {
  console.error(emu ? 'エミュレータでは --project demo-… を指定してください。' : '--project cruto-motion を指定してください（ほかの名前では動きません）。')
  process.exit(2)
}
const envProject = process.env.GOOGLE_CLOUD_PROJECT || process.env.GCLOUD_PROJECT
if (envProject && envProject !== args.project) {
  console.error(`GOOGLE_CLOUD_PROJECT（${envProject}）と --project（${args.project}）が食い違っています。止めます。`)
  process.exit(2)
}
if (args.revert === '') { console.error('--revert には控えの場所を空白で区切って書いてください。'); process.exit(2) }

admin.initializeApp({ projectId: args.project })
const db = admin.firestore()

/* パスワードを変えた時刻（Identity Toolkit の accounts:lookup の passwordUpdatedAt）。取れなければ null */
async function passwordTimes(uids) {
  const out = new Map()
  if (!uids.length) return out
  let url, headers
  if (process.env.FIREBASE_AUTH_EMULATOR_HOST) {
    url = `http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/projects/${args.project}/accounts:lookup`
    headers = { Authorization: 'Bearer owner', 'Content-Type': 'application/json' }
  } else {
    const client = await new GoogleAuth({ scopes: ['https://www.googleapis.com/auth/cloud-platform'] }).getClient()
    const t = await client.getAccessToken()
    url = `https://identitytoolkit.googleapis.com/v1/projects/${args.project}/accounts:lookup`
    headers = { Authorization: `Bearer ${t.token || t}`, 'Content-Type': 'application/json', 'x-goog-user-project': args.project }
  }
  for (let i = 0; i < uids.length; i += 100) {
    const r = await fetch(url, { method: 'POST', headers, body: JSON.stringify({ localId: uids.slice(i, i + 100) }) })
    if (!r.ok) continue // 取れなかった分は「判定できない」に入る
    const j = await r.json()
    for (const u of j.users || []) {
      out.set(u.localId, { created: Number(u.createdAt || 0), pwUpdated: u.passwordUpdatedAt != null ? Number(u.passwordUpdatedAt) : null })
    }
  }
  return out
}

async function backfill() {
  const snap = await db.collection('staff').get()
  const count = { all: snap.size, noAccount: 0, already: 0, doneHere: 0, changedSelf: 0, unknown: 0, target: 0, wrote: 0, failed: 0, skippedChanged: 0 }
  const uids = snap.docs.map((d) => d.id)
  const exists = new Set()
  const disabled = new Set() // 止めたアカウントは再発行できる人に数えない
  for (let i = 0; i < uids.length; i += 100) {
    const r = await admin.auth().getUsers(uids.slice(i, i + 100).map((uid) => ({ uid })))
    for (const u of r.users) { exists.add(u.uid); if (u.disabled) disabled.add(u.uid) }
  }
  const times = await passwordTimes(uids.filter((u) => exists.has(u)))
  const targets = []
  for (const d of snap.docs) {
    const v = d.data() || {}
    if (!exists.has(d.id)) { count.noAccount++; continue }
    if (v.mustChangePassword === true) { count.already++; continue }
    if (v.pwChangedAt) { count.doneHere++; continue }
    const t = times.get(d.id)
    const known = t && t.pwUpdated != null && t.created
    if (known && t.pwUpdated - t.created > CHANGED_GAP_MS) {
      count.changedSelf++
      if (!args.includeChanged) { count.skippedChanged++; continue }
    }
    if (!known) count.unknown++
    targets.push(d)
  }
  count.target = targets.length
  const targetIds = new Set(targets.map((d) => d.id))
  const readyLeft = snap.docs.filter((d) => exists.has(d.id) && !disabled.has(d.id) && (d.data() || {}).mustChangePassword !== true && !targetIds.has(d.id)).length
  console.log(`staff ${count.all} 件 / 付ける ${count.target} 件`)
  console.log(`  外した: アカウントなし ${count.noAccount} / すでに印あり ${count.already} / この仕組みで変更済み ${count.doneHere} / 自分で変えた ${count.skippedChanged}${args.includeChanged ? '（--include-changed なので含めた: ' + count.changedSelf + '）' : ''}`)
  console.log(`  うち、パスワードを変えた時刻が取れず「判定できない」ので付ける側に入れた: ${count.unknown}`)
  console.log(`  付けたあとも再発行できる職員: ${readyLeft} 人（印の付いた人は、この人たちに再発行してもらうまで入れません）`)
  if (count.target > 0 && readyLeft === 0) {
    console.log('★付けると、再発行できる職員が1人も残りません。先に1人を grant-staff.mjs で作り直して、変更まで済ませてください。')
    if (args.write) { console.error('書かずに止めます。'); process.exit(3) }
  }
  if (!args.write) { console.log('下見だけです（何も書いていません）。付けるときは --write を足してください。'); return }

  const dir = path.join(os.homedir(), 'cruto-data-archive', 'motion-firstpw-' + new Date().toISOString().replace(/[:.]/g, '-'))
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  const before = path.join(dir, 'before.jsonl'), progress = path.join(dir, 'progress.log')
  fs.writeFileSync(before, '', { mode: 0o600 })
  fs.writeFileSync(progress, '', { mode: 0o600 })
  for (const d of targets) {
    const v = d.data() || {}
    fs.appendFileSync(before, JSON.stringify({ uid: d.id, mustChangePassword: v.mustChangePassword ?? null, mustChangeSource: v.mustChangeSource ?? null, schemaVersion: v.schemaVersion ?? null }) + '\n')
    try {
      // 読んだあとに本人が変更を済ませていないか、書く直前に確かめる
      await db.runTransaction(async (tx) => {
        const cur = await tx.get(d.ref)
        const c = cur.data() || {}
        if (!cur.exists || c.mustChangePassword === true || c.pwChangedAt) return
        tx.set(d.ref, { mustChangePassword: true, mustChangeSource: SOURCE, schemaVersion: 2 }, { merge: true })
      })
      count.wrote++
      fs.appendFileSync(progress, `ok ${d.id}\n`)
    } catch (e) {
      count.failed++
      fs.appendFileSync(progress, `ng ${d.id} ${(e && e.code) || ''}\n`)
    }
  }
  console.log(`付けた ${count.wrote} 件 / 失敗 ${count.failed} 件`)
  console.log(`控えの場所: ${dir}`)
}

async function revert() {
  const before = path.join(args.revert, 'before.jsonl')
  if (!fs.existsSync(before)) { console.error('控えが見つかりません。'); process.exit(2) }
  const rows = fs.readFileSync(before, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
  let target = 0, wrote = 0, skipped = 0
  for (const r of rows) {
    const ref = db.doc('staff/' + r.uid)
    const cur = await ref.get()
    const c = cur.data() || {}
    if (!cur.exists || c.mustChangeSource !== SOURCE || c.mustChangePassword !== true) { skipped++; continue }
    target++
    if (!args.write) continue
    await ref.update({ mustChangePassword: FieldValue.delete(), mustChangeSource: FieldValue.delete() })
    wrote++
  }
  console.log(`控え ${rows.length} 件 / 外す ${target} 件 / 触らない（変更済み・再発行・文書なし）${skipped} 件`)
  if (!args.write) console.log('下見だけです（何も書いていません）。外すときは --write を足してください。')
  else console.log(`外した ${wrote} 件`)
}

;(args.revert ? revert() : backfill()).then(() => process.exit(0)).catch((e) => {
  console.error('止まりました: ' + ((e && e.code) || (e && e.message) || e))
  process.exit(1)
})
