/* Firebase Auth の継ぎ目（職員ログイン）。
   VITE_FIREBASE_CONFIG がある時のみ有効。未設定（GitHub Pages の公開デモ）では
   authEnabled()=false となり、ログインは一切要求されない（デモは無変更）。
   firebase/auth は動的 import なので、未設定時はバンドル本体に含まれない。 */
import { dbEnabled, firebaseApp } from './db.js'
import { clearIdleNotice } from './idle.js'

export const authEnabled = () => dbEnabled()

let _auth, _mod
async function getAuth() {
  const app = await firebaseApp()
  if (!_mod) _mod = await import('firebase/auth')
  if (!_auth) {
    _auth = _mod.getAuth(app)
    // ローカル検証用: VITE_AUTH_EMULATOR_URL があれば Auth エミュレータに接続する
    // (本番/公開デモでは未設定なので実 Firebase Auth を使う)
    const emu = import.meta.env.VITE_AUTH_EMULATOR_URL
    if (emu) { try { _mod.connectAuthEmulator(_auth, emu, { disableWarnings: true }) } catch { /* 二重接続は無視 */ } }
  }
  return { m: _mod, auth: _auth }
}

// 認証状態を購読する。cb({ user, ready }) を呼ぶ。unsubscribe(Promise) を返す。
export async function watchAuth(cb) {
  if (!authEnabled()) { cb({ user: null, ready: true }); return () => {} }
  const { m, auth } = await getAuth()
  return m.onAuthStateChanged(auth, (user) => cb({ user, ready: true }))
}

// Firebase の認証エラーコード → 職員向けの日本語メッセージ
const MSG = {
  'auth/invalid-email': 'メールアドレスの形式が正しくありません。',
  'auth/user-disabled': 'このアカウントは無効化されています。',
  'auth/user-not-found': 'メールアドレスまたはパスワードが違います。',
  'auth/wrong-password': 'メールアドレスまたはパスワードが違います。',
  'auth/invalid-credential': 'メールアドレスまたはパスワードが違います。',
  'auth/too-many-requests': '試行回数が多すぎます。しばらくしてからお試しください。',
  'auth/network-request-failed': 'ネットワークに接続できませんでした。',
}
export function authErrorMessage(err) {
  const code = err && err.code
  return MSG[code] || 'ログインできませんでした。通信を確認してもう一度お試しください。'
}

export async function signIn(email, password) {
  const { m, auth } = await getAuth()
  await m.signInWithEmailAndPassword(auth, email.trim(), password)
  clearIdleNotice() // 「操作が無かったためログアウトしました」は次のログインで消す
}

/* ログインごとに変わる値（uid + ':' + ログインした時刻）。自動ログアウト（src/lib/idle.js）が
   「新しいログインか、同じログインの開き直しか」を見分けるのに使う。 */
export async function sessionIdOf(user) {
  if (!user) return null
  const r = await user.getIdTokenResult()
  const t = (r && r.claims && r.claims.auth_time) || (r && r.authTime) || ''
  return user.uid + ':' + t
}

export async function signOutUser() {
  const { m, auth } = await getAuth()
  await m.signOut(auth)
}

// パスワード変更（本人）。Firebase は直近ログインを要求するため、現在のパスワードで再認証してから更新する。
export async function changePassword(currentPassword, newPassword) {
  const { m, auth } = await getAuth()
  const user = auth.currentUser
  if (!user || !user.email) throw new Error('ログイン状態を確認できませんでした。')
  const cred = m.EmailAuthProvider.credential(user.email, currentPassword)
  try {
    await m.reauthenticateWithCredential(user, cred)
  } catch (e) {
    throw new Error(MSG[e && e.code] || '現在のパスワードが違います。')
  }
  try {
    await m.updatePassword(user, newPassword)
  } catch (e) {
    if (e && e.code === 'auth/weak-password') throw new Error('新しいパスワードは6文字以上にしてください。')
    throw new Error(authErrorMessage(e))
  }
}

/* いまログインしている人の ID トークン。
   ★2026-10-22 新設。記録用紙の文字読み取り（recognizeSheet）を職員限定にしたため、
     呼ぶ側がこれを Authorization: Bearer で送る必要がある。
     ログインしていなければ null（呼ぶ側が「ログインが必要です」と出す）。 */
export async function currentIdToken() {
  if (!authEnabled()) return null
  const { auth } = await getAuth()
  const user = auth.currentUser
  if (!user) return null
  return await user.getIdToken()
}

/* ★2026-12-24 初めのパスワードから変える（src/screens/FirstPassword.jsx）。
   いまのパスワードで入り直してから（サーバーが5分以内のログインを求める）、サーバーに変えてもらう。
   変えたあとは新しいパスワードでログインし直す（サーバーがパスワードを変えると、いまのログインは続かなくなるため）。 */
export async function changeFirstPassword(currentPassword, newPassword, callServer) {
  const { m, auth } = await getAuth()
  const user = auth.currentUser
  if (!user || !user.email) throw new Error('ログイン状態を確認できませんでした。')
  const email = user.email
  try {
    await m.reauthenticateWithCredential(user, m.EmailAuthProvider.credential(email, currentPassword))
  } catch (e) {
    throw new Error(MSG[e && e.code] || 'いまのパスワードが違います。')
  }
  await callServer(newPassword)
  try {
    await m.signInWithEmailAndPassword(auth, email, newPassword)
  } catch (e) {
    throw new Error('パスワードは変わりました。新しいパスワードでログインし直してください。')
  }
}
