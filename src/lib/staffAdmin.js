/* 職員アカウント管理（アプリ内）。全職員が同じ権限で、他の職員を追加・解除できる。
   - 一覧/解除: Firestore の staff コレクション（ルールで承認職員のみ読み書き可）
   - 追加・パスワードの再発行: サーバー（src/lib/staffAccounts.js → Functions）。初めのパスワードは1回だけ画面に出る
   最初の 1 人だけは CLI(grant-staff.mjs)で承認する。以降はこの画面から増やせる。 */
import { dbEnabled, getFs } from './db.js'
import { hold } from './idle.js'

export const staffAdminEnabled = () => dbEnabled()

// 承認済み職員の一覧
export async function listStaff() {
  const { fs, db } = await getFs()
  const snap = await fs.getDocs(fs.collection(db, 'staff'))
  return snap.docs.map(d => ({ uid: d.id, ...d.data() }))
    .sort((a, b) => String(a.email || '').localeCompare(String(b.email || '')))
}

// ログイン中の職員自身のプロフィール（氏名など）を取得。未承認・未設定なら null。
export async function getStaffProfile(uid) {
  if (!dbEnabled() || !uid) return null
  try {
    const { fs, db } = await getFs()
    const snap = await fs.getDoc(fs.doc(db, 'staff', uid))
    return snap.exists() ? { uid, ...snap.data() } : null
  } catch { return null }
}

// 職員の表示名を更新（全職員が同権限で編集可）。
export async function updateStaffName(uid, name) {
  const release = hold('saving') // 保存の途中は自動ログアウトで切らない（src/lib/idle.js）
  try {
  const { fs, db } = await getFs()
  await fs.setDoc(fs.doc(db, 'staff', uid), { name: name || '' }, { merge: true })
  } finally { release() }
}

/* ★2026-12-24 職員の追加は画面ではなくサーバー（src/lib/staffAccounts.js の issueStaffAccount）が行う。
     前はここで副アプリを使って画面がアカウントを作り、staff 文書も画面が書いていた。
     それだと発行する職員が初めのパスワードを手で決め、印（初めのパスワードのまま）を誰も立てられなかった。
     解除済みの方の承認し直しも、サーバーが初めのパスワードを作り直して印を立てる（発注者確定）。
     ルールも staff の作成を閉じた（firestore.rules）。 */

// 職員の権限を解除（staff 文書を削除）。アカウント自体は残るが、データは見られなくなる。
export async function revokeStaff(uid) {
  const release = hold('saving') // 保存の途中は自動ログアウトで切らない（src/lib/idle.js）
  try {
  const { fs, db } = await getFs()
  await fs.deleteDoc(fs.doc(db, 'staff', uid))
  } finally { release() }
}
