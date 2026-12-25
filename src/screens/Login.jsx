import { useState } from 'react'
import { signIn, authErrorMessage } from '../lib/auth.js'
import { portalEmailOf } from '../lib/techo.js'
import { hasIdleNotice, IDLE_NOTICE_TEXT } from '../lib/idle.js'

/* ログイン画面。Firebase Auth（メール＋パスワード）。
   - 職員: メールアドレスでログイン → 管理画面
   - 利用者: 発行された「ログインID」(u+参加者ID)でログイン → 本人の電子手帳
   VITE_FIREBASE_CONFIG がある本番構成でのみ表示される（公開デモでは出ない）。 */
export default function Login() {
  const [email, setEmail] = useState('')
  const [pw, setPw] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  // 操作が無くて自動でログアウトしたあとだけ、1行で知らせる（次のログインで消える）
  const [idleOut] = useState(() => hasIdleNotice())

  const submit = async (e) => {
    e.preventDefault()
    if (!email || !pw || busy) return
    setBusy(true); setErr('')
    try {
      // 「@」の無い入力はログインID(利用者)とみなし、合成メールに変換してログインする
      await signIn(portalEmailOf(email), pw)
      // 成功すると onAuthStateChanged が発火し、AuthGate が本体を描画する
    } catch (ex) {
      setErr(authErrorMessage(ex))
      setBusy(false)
    }
  }

  return (
    <main className="mlg">
      {/* 大きな名前は地に置く飾りを兼ねた見出し。入力のかたまりは右下（スマホでは名前の下）。見た目は login.css */}
      <h1 className="mlg-giant">Motion</h1>
      <form className="mlg-body" onSubmit={submit}>
        <p className="mlg-cap">介護予防・体力測定管理</p>
        {idleOut && <p className="mlg-info" role="status">{IDLE_NOTICE_TEXT}</p>}
        <label className="mlg-field">
          <span className="mlg-label">メールアドレス または ログインID</span>
          <input className="mlg-input" type="text" autoComplete="username" value={email}
            onChange={(e) => setEmail(e.target.value)} autoFocus />
        </label>
        <label className="mlg-field">
          <span className="mlg-label">パスワード</span>
          <input className="mlg-input" type="password" autoComplete="current-password" value={pw}
            onChange={(e) => setPw(e.target.value)} />
        </label>
        {err && (
          <div className="mlg-err" role="alert">
            <svg viewBox="0 0 20 20" aria-hidden="true" focusable="false"><path d="M10 2.5 18 17H2z" /><path d="M10 8v4.2M10 14.6v.2" /></svg>
            <span>{err}</span>
          </div>
        )}
        <button className="mlg-btn" type="submit" disabled={busy || !email || !pw}>
          {busy ? 'ログイン中…' : 'ログイン'}
        </button>
        {/* 「?」は Tab の順が 入力欄 → ボタン → 「?」になるよう、ボタンの後ろに置く */}
        <details className="mlg-q">
          <summary aria-label="ログインの説明を開く"><span aria-hidden="true">?</span></summary>
          <p className="mlg-q-pop">
            職員はメールアドレス、利用者は発行されたログインIDでログインしてください。アカウントの発行は事務局にお問い合わせください。
          </p>
        </details>
      </form>
    </main>
  )
}
