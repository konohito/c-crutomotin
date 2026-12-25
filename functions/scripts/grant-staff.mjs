#!/usr/bin/env node
/* 職員アカウントを承認する（staff/{uid} を作成）。
   セキュリティルールは staff/{uid} が存在する職員だけに読み書きを許可するため、
   Firebase Auth でアカウントを作った後、このスクリプトで承認する。

   使い方:
     # 本番（要 ADC: gcloud auth application-default login）
     GOOGLE_CLOUD_PROJECT=cruto-motion node functions/scripts/grant-staff.mjs staff@example.jp "氏名"
     # エミュレータ
     FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099 FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 \
       GOOGLE_CLOUD_PROJECT=demo-cruto node functions/scripts/grant-staff.mjs test@cruto.jp テスト職員
   取り消し（承認解除）: 第2引数に --revoke を渡す。
   ★2026-12-24 承認した人には「初めのパスワードのまま」の印を付ける（最初のログインで16文字以上に変えてもらう）。
     付けないときは --no-must-change を足す（例: すでに16文字以上の自分のパスワードで入る管理の担当者）。
     docs/data-design.md「職員の初回パスワード変更」N3。
   ★2026-12-24 点検 M-1：印を付けるときは、初めのパスワードも作り直してその場に1回だけ出す（保存しない）。
     新しく職員にする人に、この場で作った初めのパスワードを渡すため（発注者が自分の端末で流す。AI との会話の中では流さない）。
     ★2026-12-24 発注者の決定：印付けスクリプトの前に「最初の1人」として流す必要は無い（印の付いた人は自分で変えられる）。
     順番は「印 → パスワード → ログインを切る」（再発行と同じ。途中で落ちても印が立って閉じる側）。 */
import admin from 'firebase-admin'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const { generateInitialPassword } = require('../src/initial-password.js')

const rest = process.argv.slice(2)
const noMustChange = rest.includes('--no-must-change')
const pos = rest.filter((a) => a !== '--no-must-change')
const email = pos[0]
const arg3 = pos[1] || ''
const revoke = arg3 === '--revoke'
const name = revoke ? '' : arg3
const projectId = process.env.GOOGLE_CLOUD_PROJECT || process.env.GCLOUD_PROJECT || 'demo-cruto'
if (!email) { console.error('使い方: grant-staff.mjs <email> [氏名 | --revoke]'); process.exit(1) }

admin.initializeApp({ projectId })

async function main() {
  const user = await admin.auth().getUserByEmail(email)
  const ref = admin.firestore().collection('staff').doc(user.uid)
  /* ★手帳の利用者は職員にしない（issueStaffAccount と同じ断り方。パスワードを作り直すので、ここで必ず止める） */
  if (!revoke) {
    if (String(email).trim().toLowerCase().endsWith('@techo.cruto-motion.app') || (await admin.firestore().doc('portalUsers/' + user.uid).get()).exists) {
      console.error('このアカウントは手帳の利用者のものなので、職員にはできません。何もしていません。'); process.exit(1)
    }
  }
  if (revoke) {
    await ref.delete()
    console.log(`承認を解除しました: ${email} (uid=${user.uid})`)
  } else {
    const ts = admin.firestore.FieldValue.serverTimestamp()
    const before = await ref.get()
    const rec = { email, ...(name || !before.exists ? { name: name || '' } : {}), ...(before.exists ? {} : { addedAt: ts }) }
    if (noMustChange) {
      await ref.set(rec, { merge: true })
      console.log(`職員として承認しました: ${email}${name ? '（' + name + '）' : ''} (uid=${user.uid})`)
      return
    }
    Object.assign(rec, { mustChangePassword: true, mustChangeSource: 'grant-staff', pwIssuedAt: ts, pwIssuedBy: 'script:grant-staff', schemaVersion: 2 })
    await ref.set(rec, { merge: true })
    const password = generateInitialPassword()
    await admin.auth().updateUser(user.uid, { password })
    await admin.auth().revokeRefreshTokens(user.uid)
    console.log(`職員として承認しました: ${email}${name ? '（' + name + '）' : ''} (uid=${user.uid})`)
    console.log('初めのパスワード（この画面に1回だけ出します。保存されません）:')
    console.log('  ' + password)
    console.log('最初のログインで、16文字以上の新しいパスワードに変えていただきます。')
  }
}
main().catch(e => {
  if (e.code === 'auth/user-not-found') console.error(`アカウントが見つかりません: ${email}（先に Authentication で作成してください）`)
  else console.error(e)
  process.exit(1)
})
