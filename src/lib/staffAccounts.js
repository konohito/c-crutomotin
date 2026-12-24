/* 職員のアカウントの発行・再発行と、初めのパスワードからの変更（2026-12-24・docs/data-design.md「職員の初回パスワード変更」§8）。
   ★呼ぶ口はここ1か所。中身は Functions（functions/src/staff-accounts.js）。パスワードの値は画面の state にだけ持ち、
     localStorage・console・知らせ（トースト）には出さない。
   ★印（staff/{uid}.mustChangePassword）を外せるのはサーバーだけ。画面は読むだけ。 */
import { dbEnabled, firebaseApp, getFs } from './db.js'
import { hold } from './idle.js'
import { CHANGEABLE_SOURCES } from './first-password.js'

let _fn, _mod
async function callable(name) {
  const app = await firebaseApp()
  if (!_mod) _mod = await import('firebase/functions')
  if (!_fn) {
    _fn = _mod.getFunctions(app, 'asia-northeast1')
    const emu = import.meta.env.VITE_FUNCTIONS_EMULATOR
    if (emu) { const [h, p] = emu.split(':'); try { _mod.connectFunctionsEmulator(_fn, h, +p || 5001) } catch { /* 接続済みは無視 */ } }
  }
  return _mod.httpsCallable(_fn, name)
}
async function call(name, data) {
  const release = hold('saving') // 途中で自動ログアウトに切らせない（src/lib/idle.js）
  try {
    const r = await (await callable(name))(data)
    return r.data
  } finally { release() }
}

/* ログインした直後に、自分の staff 文書で行き先を決める（loadRealData より先）。
   'none'  … 文書が無い（手帳の利用者・未承認）→ 従来どおり
   'must'  … 初めのパスワードのまま → 変更の画面だけを出す
   'must-ask' … 印はあるが、作り直した初めのパスワードではない → 再発行を頼む案内だけを出す（変更はサーバーが断る）
   'ok'    … 承認済み → 従来どおり
   'error' … 読めなかった（通信など）→ 読み込み失敗の画面（承認されていないと見せない）
   ★印は true だけ（ルール・サーバーと同じ判定。"true" などの壊れた値では変更の画面を出さない） */
export async function getOwnStaffGate(uid) {
  if (!dbEnabled() || !uid) return 'ok'
  try {
    const { fs, db } = await getFs()
    const snap = await fs.getDoc(fs.doc(db, 'staff', uid))
    if (!snap.exists()) return 'none'
    const d = snap.data()
    // ★2026-12-24 ほかの職員がパスワードを作り直した人には、変更の画面に1行だけそう出す（'must-reissued'）
    if (d.mustChangePassword !== true) return 'ok'
    /* ★2026-12-24 点検 M-1：作り直した初めのパスワードでない印（印付けスクリプト・出どころなし）は、変更の画面ではなく再発行を頼む案内（'must-ask'） */
    if (!CHANGEABLE_SOURCES.includes(d.mustChangeSource)) return 'must-ask'
    return d.mustChangeSource === 'reissue' ? 'must-reissued' : 'must'
  } catch (e) {
    console.error('getOwnStaffGate failed:', e && e.code)
    return 'error'
  }
}

export const issueStaffAccount = ({ email, name }) => call('issueStaffAccount', { email: String(email || '').trim(), name: String(name || '').trim() })
export const reissueStaffPassword = (uid) => call('reissueStaffPassword', { uid })
export const changeFirstPasswordOnServer = (newPassword) => call('changeFirstPassword', { newPassword })
