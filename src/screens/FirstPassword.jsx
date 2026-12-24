import { useState } from 'react'
import { changeFirstPassword, signOutUser } from '../lib/auth.js'
import { changeFirstPasswordOnServer } from '../lib/staffAccounts.js'
import { FIRST_PW_MIN, pwLength } from '../lib/first-password.js'
import { errText } from '../lib/errmsg.js'

/* はじめてのログイン（初めのパスワードのまま）の職員に、16文字以上の新しいパスワードへ変えてもらう画面（2026-12-24）。
   ★ここから先へは進めない（台帳の読み込み・業務画面は、変え終えてから）。ログアウトはできる。
   ★見た目はログイン画面と同じ枠（login.css の mlg）。長い説明はヘルプ（?）に畳む。
   ★変えられたら onDone を呼ぶ（AuthGate が自分の staff を読み直して先へ進む）。 */
export default function FirstPassword({ onDone, reissued = false, needReissue = false }) {
  const [f, setF] = useState({ cur: '', next: '', next2: '' })
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const upd = (k) => (e) => setF((s) => ({ ...s, [k]: e.target.value }))
  const remaining = Math.max(0, FIRST_PW_MIN - pwLength(f.next))
  const submit = async (e) => {
    e.preventDefault()
    if (busy) return
    if (pwLength(f.next) < FIRST_PW_MIN) { setErr(`新しいパスワードは${FIRST_PW_MIN}文字以上にしてください。`); return }
    if (f.next !== f.next2) { setErr('新しいパスワード（確認）が一致しません。'); return }
    if (f.next === f.cur) { setErr('いまのパスワードとは違うものにしてください。'); return }
    setBusy(true); setErr('')
    try {
      await changeFirstPassword(f.cur, f.next, changeFirstPasswordOnServer)
      setF({ cur: '', next: '', next2: '' })
      onDone && onDone()
    } catch (ex) {
      setErr(errText(ex, '変えられませんでした。通信を確認してもう一度お試しください'))
      setBusy(false)
    }
  }
  /* ★2026-12-24 点検 M-1：以前配ったパスワードのままの方（印付けスクリプトの印）は、ここでは変えられない。
       そのパスワードを知るほかの人が先に変えられてしまうため、再発行してもらった初めのパスワードで入り直してもらう（サーバーも断る） */
  if (needReissue) {
    return (
      <main className="mlg">
        <h1 className="mlg-giant">Motion</h1>
        <div className="mlg-body" data-need-reissue="1">
          <p className="mlg-h">パスワードの再発行が必要です</p>
          <p className="mlg-p">職員管理の画面を使える職員に「パスワードを再発行」を頼み、新しく受け取ったパスワードで入り直してください。</p>
          <button className="mlg-btn mlg-btn-sub" type="button" onClick={() => signOutUser()}>ログアウト</button>
        </div>
      </main>
    )
  }
  return (
    <main className="mlg">
      <h1 className="mlg-giant">Motion</h1>
      <form className="mlg-body" onSubmit={submit}>
        <p className="mlg-h">新しいパスワードに変えてください</p>
        {reissued ? <p className="mlg-p" data-reissued="1">パスワードが再発行されました。</p> : null}
        <p className="mlg-p">{reissued ? '' : 'はじめてのログインです。'}{FIRST_PW_MIN}文字以上の新しいパスワードに変えてから使えます。</p>
        <label className="mlg-field">
          <span className="mlg-label">いまのパスワード</span>
          <input className="mlg-input" type="password" autoComplete="current-password" value={f.cur} onChange={upd('cur')} />
        </label>
        <label className="mlg-field">
          <span className="mlg-label">新しいパスワード（{FIRST_PW_MIN}文字以上）</span>
          <input className="mlg-input" type="password" autoComplete="new-password" value={f.next} onChange={upd('next')} aria-describedby="fp-rule" />
        </label>
        <p className="mlg-note" id="fp-rule" data-ok={remaining === 0 ? 'true' : 'false'}>
          {remaining === 0 ? `${FIRST_PW_MIN}文字以上になりました` : `あと${remaining}文字`}
        </p>
        <label className="mlg-field">
          <span className="mlg-label">新しいパスワード（確認）</span>
          <input className="mlg-input" type="password" autoComplete="new-password" value={f.next2} onChange={upd('next2')} />
        </label>
        {err && <div className="mlg-err" role="alert">{err}</div>}
        <button className="mlg-btn" type="submit" disabled={busy || !f.cur || !f.next || !f.next2}>
          {busy ? '変えています…' : 'パスワードを変える'}
        </button>
        <button className="mlg-btn mlg-btn-sub" type="button" onClick={() => signOutUser()} disabled={busy}>ログアウト</button>
        <details className="mlg-q">
          <summary aria-label="パスワードの決め方の説明を開く"><span aria-hidden="true">?</span></summary>
          <p className="mlg-q-pop">
            言葉をいくつかつないだものにすると、長くても覚えやすくなります。以前配られたものは使えません。
            いまのパスワードが分からないときは、パスワードを発行した職員に「パスワードを再発行」を頼んでください。
          </p>
        </details>
      </form>
    </main>
  )
}
