import { Component } from 'react'

/* 画面の描画中にエラーが起きたとき、真っ白なページにしない受け皿。

   2 段ある:
   ・ScreenErrorBoundary … 1 画面ぶん。左のメニューは生きているので、他の画面へ移れる
   ・AppErrorBoundary    … アプリ全体（main.jsx で一番外側に置く）。
       画面の外側（メニュー・ヘッダー・入力の小窓・ログイン・電子手帳）で落ちると
       ScreenErrorBoundary では受けられず、真っ白になっていた。

   出す文言は「この画面を表示できませんでした」と「読み込み直す」。
   英語のエラー文は常には出さない（「くわしく」を開いたときだけ。問い合わせのときに要る）。 */

function Fallback({ err, full, hint }) {
  const msg = (err && err.message) || String(err || '')
  /* アプリ全体で落ちたとき（ログインの前後どちらでも出うる）は、ログイン画面と同じ枠で出す（login.css） */
  if (full) return (
    <div className="mlg">
      <p className="mlg-giant">Motion</p>
      <main className="mlg-body">
        <h1 className="mlg-h">この画面を表示できませんでした</h1>
        <p className="mlg-p">{hint}</p>
        <button className="mlg-btn" onClick={() => window.location.reload()}>読み込み直す</button>
        {msg && (
          <details className="mlg-more">
            <summary>くわしく（問い合わせのときにお知らせください）</summary>
            <pre>{msg}</pre>
          </details>
        )}
      </main>
    </div>
  )
  const box = (
    <div style={{ background: 'var(--bg-surface)', border: '1px solid var(--danger-500)', borderRadius: 12, padding: '22px 24px', maxWidth: 560, width: '100%' }}>
      <div style={{ fontSize: 16, fontWeight: 700, color: 'var(--danger-700)' }}>この画面を表示できませんでした</div>
      <div style={{ fontSize: 13, color: 'var(--fg-2)', marginTop: 8, lineHeight: 1.7 }}>{hint}</div>
      <button className="btn btn-primary" style={{ marginTop: 14 }} onClick={() => window.location.reload()}>読み込み直す</button>
      {msg && (
        <details style={{ marginTop: 12 }}>
          <summary style={{ fontSize: 12, color: 'var(--fg-3)', cursor: 'pointer' }}>くわしく（問い合わせのときにお知らせください）</summary>
          <pre style={{ marginTop: 8, fontSize: 12, color: 'var(--fg-2)', background: 'var(--bg-subtle)', borderRadius: 8, padding: '10px 12px', whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{msg}</pre>
        </details>
      )}
    </div>
  )
  return <div className="screen">{box}</div>
}

export default class ScreenErrorBoundary extends Component {
  constructor(props) {
    super(props)
    this.state = { err: null }
  }

  static getDerivedStateFromError(err) {
    return { err }
  }

  componentDidCatch(err, info) {
    console.error('screen render error:', err, info)
  }

  componentDidUpdate(prev) {
    // 画面を切り替えたらエラー表示を解除する(他の画面は使えるようにする)
    if (prev.screenKey !== this.props.screenKey && this.state.err) this.setState({ err: null })
  }

  render() {
    if (!this.state.err) return this.props.children
    return <Fallback err={this.state.err} hint="左のメニューから別の画面には移れます。直らないときは「読み込み直す」を押してください。" />
  }
}

export class AppErrorBoundary extends Component {
  constructor(props) {
    super(props)
    this.state = { err: null }
  }

  static getDerivedStateFromError(err) {
    return { err }
  }

  componentDidCatch(err, info) {
    console.error('app render error:', err, info)
  }

  render() {
    if (!this.state.err) return this.props.children
    return <Fallback full err={this.state.err} hint="「読み込み直す」を押してください。保存が済んだ内容は消えません。" />
  }
}
