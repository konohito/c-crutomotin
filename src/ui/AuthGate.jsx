import { createContext, useContext, useEffect, useRef, useState } from 'react'
import { authEnabled, watchAuth, signOutUser, sessionIdOf } from '../lib/auth.js'
import { beginStaffIdle, beginOrSignOut, isStaffBoot } from '../lib/idle.js'
import { loadRealData } from '../lib/realdata.js'
import { loadPortalData } from '../lib/techo.js'
import { getStaffProfile } from '../lib/staffAdmin.js'
import { getOwnStaffGate } from '../lib/staffAccounts.js'
import FirstPassword from '../screens/FirstPassword.jsx'
import { errText } from '../lib/errmsg.js'
import Login from '../screens/Login.jsx'
import Portal from '../screens/Portal.jsx'

const AuthCtx = createContext({ user: null, enabled: false, profile: null, signOut: () => {}, refreshProfile: () => {} })
export const useAuth = () => useContext(AuthCtx)

// 認証確認中／実データ読込中のスプラッシュ
function AuthSplash({ label = '読み込んでいます…' }) {
  return (
    <div className="mlg">
      <p className="mlg-giant">Motion</p>
      <div className="mlg-body">
        <p className="mlg-cap">介護予防・体力測定管理</p>
        <p className="mlg-wait" role="status">{label}</p>
      </div>
    </div>
  )
}

/* 台帳の読み込みに失敗したときの画面（見た目はログイン画面と同じ枠。login.css）。
   ここで止めずに本体を出すと、台帳が空（または見本用の名簿）のまま業務画面が開いてしまい、
   「入力したものが消えた」ように見える。読めなかったことをはっきり出し、やり直せるようにする。 */
function LoadFailed({ message, onRetry }) {
  return (
    <div className="mlg">
      <p className="mlg-giant">Motion</p>
      <main className="mlg-body">
        <h1 className="mlg-h">台帳を読み込めませんでした</h1>
        <p className="mlg-p">
          通信が不安定か、一時的につながらない可能性があります。<br />
          <b>このまま入力すると保存できません。</b>電波の良い場所で「やり直す」を押してください。
        </p>
        {message && <p className="mlg-note" role="alert">{message}</p>}
        <button className="mlg-btn" onClick={onRetry}>やり直す</button>
        <button className="mlg-btn mlg-btn-sub" onClick={() => signOutUser()}>ログアウト</button>
      </main>
    </div>
  )
}

// 権限がない（未承認の職員）ときの画面
function NoAccess() {
  return (
    <div className="mlg">
      <p className="mlg-giant">Motion</p>
      <main className="mlg-body">
        <h1 className="mlg-h">閲覧権限がありません</h1>
        <p className="mlg-p">
          このアカウントは職員として承認されていません。<br />管理者にアカウントの承認を依頼してください。
        </p>
        <button className="mlg-btn" onClick={() => signOutUser()}>ログアウト</button>
      </main>
    </div>
  )
}

// 認証後に実データ（Firestore）を読み込んでから本体を表示する。
// 実データが無ければ従来のシードのまま表示する。
// 職員権限が無い場合は、利用者アカウント(portalUsers)を確認して本人の電子手帳を表示する。
// どちらでもなければ NoAccess を表示する。
function RealDataBoot({ user, children }) {
  /* ★2026-12-24 まず自分の staff 文書を見る（loadRealData より先）。初めのパスワードのままなら変更の画面だけを出す。
       先に台帳を読むと、ルールに断られて「閲覧権限がありません」になり、変更の画面にたどり着けない。
       'none'（文書が無い＝手帳の利用者・未承認）は従来どおり下の流れへ。手帳の利用者には何もかけない。 */
  const [gate, setGate] = useState(null)
  const [gateTries, setGateTries] = useState(0)
  useEffect(() => {
    let alive = true
    setGate(null)
    getOwnStaffGate(user && user.uid).then((g) => { if (alive) setGate(g) })
    return () => { alive = false }
  }, [user, gateTries])
  if (gate === null) return <AuthSplash label="確認しています…" />
  if (gate === 'error') return <LoadFailed message="" onRetry={() => setGateTries((n) => n + 1)} />
  if (gate === 'must' || gate === 'must-reissued' || gate === 'must-ask') return <FirstPassword reissued={gate === 'must-reissued'} needReissue={gate === 'must-ask'} onDone={() => setGateTries((n) => n + 1)} />
  return <RealDataBody user={user}>{children}</RealDataBody>
}

function RealDataBody({ user, children }) {
  const [res, setRes] = useState(null)
  const [tries, setTries] = useState(0)   // 「やり直す」で読み込み直すためのカウンタ
  const [portalU, setPortalU] = useState() // undefined=未確認 / null=利用者でもない / それ以外=利用者本人
  /* 操作が無いときの自動ログアウト（src/lib/idle.js）。職員と分かったときだけ数える。
     手帳を見る利用者本人（Portal）・読み込みに失敗した画面では数えない。
     この部品が消える（ログアウトで AuthGate がログイン画面に替わる）ときに止める。 */
  const idleRef = useRef(null)
  useEffect(() => () => { if (idleRef.current) { idleRef.current.stop(); idleRef.current = null } }, [])
  useEffect(() => {
    let alive = true
    setRes(null)
    // 職員の画面を描く前に数え始める。すでに時間を超えていれば（false）画面を描かない（ログアウトが始まっている）
    // 数え始めが例外で失敗したら、数えないまま画面を開かない（ログアウトしてログイン画面へ戻す）
    const beginIdle = () => beginOrSignOut(() => beginStaffIdle({
      user, getSessionId: sessionIdOf, signOut: signOutUser,
      redirectTo: import.meta.env.BASE_URL || '/', holder: idleRef, isAlive: () => alive,
    }), signOutUser)
    loadRealData()
      .catch((e) => { console.error('loadRealData failed:', e); return { loaded: false, error: errText(e) } })
      .then(async (r) => {
        const v = r || { loaded: false, error: '読み込みに失敗しました' }
        if (alive && isStaffBoot(v, user) && !(await beginIdle())) return
        if (alive) setRes(v)
      })
    return () => { alive = false }
  }, [tries])
  useEffect(() => {
    if (!res || !res.denied || !user) return
    let alive = true
    loadPortalData(user.uid).then((u) => { if (alive) setPortalU(u || null) }).catch(() => { if (alive) setPortalU(null) })
    return () => { alive = false }
  }, [res, user])
  if (!res) return <AuthSplash label="データを読み込んでいます…" />
  if (res.denied) {
    if (portalU === undefined) return <AuthSplash label="手帳を読み込んでいます…" />
    if (portalU) return <Portal user={portalU} onSignOut={signOutUser} />
    return <NoAccess />
  }
  // 読み込みに失敗した（権限の問題ではない）。空の台帳のまま業務画面を出さない。
  if (!res.loaded) return <LoadFailed message={res.error} onRetry={() => setTries(n => n + 1)} />
  return children
}

/* 認証ゲート。
   - Firebase 未設定（公開デモ）: enabled=false → そのまま本体を表示（ログイン不要）
   - Firebase 設定あり: 認証状態を購読し、未ログインならログイン画面を表示 */
export default function AuthGate({ children }) {
  const enabled = authEnabled()
  const [{ user, ready }, setState] = useState({ user: null, ready: !enabled })

  useEffect(() => {
    if (!enabled) return
    let alive = true
    let unsub = () => {}
    watchAuth((s) => { if (alive) setState(s) }).then((u) => { if (alive) unsub = u; else u() })
    return () => { alive = false; unsub() }
  }, [enabled])

  // 職員プロフィール（表示名など）。ログイン後に staff/{uid} を読み、氏名を表示に使う。
  const [profile, setProfile] = useState(null)
  const refreshProfile = () => { if (user) getStaffProfile(user.uid).then(setProfile).catch(() => {}) }
  useEffect(() => {
    if (!enabled || !user) { setProfile(null); return }
    let alive = true
    getStaffProfile(user.uid).then(p => { if (alive) setProfile(p) }).catch(() => {})
    return () => { alive = false }
  }, [enabled, user])

  if (!enabled) {
    return <AuthCtx.Provider value={{ user: null, enabled: false, profile: null, signOut: signOutUser, refreshProfile: () => {} }}>{children}</AuthCtx.Provider>
  }
  if (!ready) return <AuthSplash />
  if (!user) return <Login />
  return (
    <AuthCtx.Provider value={{ user, enabled: true, profile, signOut: signOutUser, refreshProfile }}>
      <RealDataBoot user={user}>{children}</RealDataBoot>
    </AuthCtx.Provider>
  )
}
