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
     docs/data-design.md「職員の初回パスワード変更」N3。 */
import admin from 'firebase-admin'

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
  if (revoke) {
    await ref.delete()
    console.log(`承認を解除しました: ${email} (uid=${user.uid})`)
  } else {
    const rec = { email, name: name || '', addedAt: admin.firestore.FieldValue.serverTimestamp() }
    if (!noMustChange) Object.assign(rec, { mustChangePassword: true, mustChangeSource: 'grant-staff', schemaVersion: 2 })
    await ref.set(rec, { merge: true })
    console.log(`職員として承認しました: ${email}${name ? '（' + name + '）' : ''} (uid=${user.uid})${noMustChange ? '' : '。最初のログインでパスワードを変えていただきます'}`)
  }
}
main().catch(e => {
  if (e.code === 'auth/user-not-found') console.error(`アカウントが見つかりません: ${email}（先に Authentication で作成してください）`)
  else console.error(e)
  process.exit(1)
})
