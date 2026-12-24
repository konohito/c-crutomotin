import { useEffect, useState } from 'react'
import D from './data/engine.js'
import { useStore, pendingSheets, allEvents, StoreProvider } from './store.jsx'
import { mdw } from './lib/helpers.js'
import { dbEnabled, watchPendingCount, loadEvents, loadLegacyExaminers } from './lib/db.js'
import { Icon } from './ui/icons.jsx'
import { Toast } from './ui/kit.jsx'
import AuthGate, { useAuth } from './ui/AuthGate.jsx'
import NewVersionBar from './ui/NewVersionBar.jsx'
import Dashboard from './screens/Dashboard.jsx'
import ImportScreen from './screens/Import.jsx'
import CsvImport from './screens/CsvImport.jsx'
import CsvExport from './screens/CsvExport.jsx'
import Roster from './screens/Roster.jsx'
import Detail from './screens/Detail.jsx'
import Analytics from './screens/Analytics.jsx'
import Calendar from './screens/Calendar.jsx'
import PdfExport from './screens/PdfExport.jsx'
import SheetMaker from './screens/SheetMaker.jsx'
import Techo from './screens/Techo.jsx'
import TechoList from './screens/TechoList.jsx'
import WalkIn from './screens/WalkIn.jsx'
import MergeScreen from './screens/Merge.jsx'
import IdLookup from './screens/IdLookup.jsx'
import Billing from './screens/Billing.jsx'
import Certificate from './screens/Certificate.jsx'
import Mobile from './screens/Mobile.jsx'
import Staff from './screens/Staff.jsx'
import ReviewModal from './modals/ReviewModal.jsx'
import RegisterModal from './modals/RegisterModal.jsx'
import EventModal from './modals/EventModal.jsx'
import { EditUserModal, EditMeasModal, EditKclModal } from './modals/EditModals.jsx'
import PasswordModal from './modals/PasswordModal.jsx'
import { staffAdminEnabled, listStaff } from './lib/staffAdmin.js'
import ScreenErrorBoundary from './ui/errorboundary.jsx'
import { horizontalOrange } from './ui/logos'

const TITLES = {
  dash: ['ダッシュボード', '介護予防・体力測定の状況'],
  imp: ['取り込み', '記録用紙のスキャン読み取りと本登録'],
  walkin: ['当日受付 取り込み', '台帳未登録の当日参加者の受付・登録（様式 R7-02W）'],
  csv: ['利用者情報取り込み', '名簿・記録 CSV からの一括登録'],
  idlookup: ['ID検索', '氏名と生年月日の CSV から、台帳の ID をまとめて調べます（台帳には書き込みません）'],
  ros: ['利用者台帳', () => `登録 ${D.users.length} 名 · ${D.MUNIS.length} 市町村`],
  merge: ['重複の確認・統合', '同じ方が複数登録されていないかを地区をまたいで点検'],
  billing: ['請求突き合わせ', '期間を指定して団体ごとの測定人数を数える'],
  cert: ['卒業証書', '短期集中予防（C型）を修了された方へお渡しする証書'],
  det: ['個人詳細', '時系列の測定結果と評価'],
  cal: ['カレンダー', '測定会・教室・会議の予定管理'],
  sheet: ['用紙作成', '読み取り対応の記録用紙を印刷'],
  techo: ['手帳作成', '介護予防手帳（記録手帳・資料集・サポーターマニュアル）の印刷'],
  techolist: ['手帳一覧', '利用者ごとの電子手帳 · 記録の閲覧とアカウント発行'],
  ana: ['集計分析', '市町村・圏域別の年次集計'],
  pdf: ['PDF 出力', '個人結果票の一括出力'],
  exp: ['CSV 出力', '県報告用データの一括出力'],
  mob: ['用紙アップロード', 'スマホから記録用紙をまとめてアップロード'],
  staff: ['職員管理', 'ログインできる職員アカウントの追加・解除'],
}

const NAV_MAIN = [
  ['dash', 'ダッシュボード'],
  ['imp', '取り込み'],
  ['walkin', '当日受付 取り込み'],
  ['csv', '利用者情報取り込み'],
  ['cal', 'カレンダー'],
  ['sheet', '用紙作成'],
  ['techolist', '手帳一覧'],
  ['techo', '手帳作成'],
  ['ros', '利用者台帳'],
  ['merge', '重複の確認・統合'],
  ['idlookup', 'ID検索'],
  ['mob', '用紙アップロード'],
]
const NAV_ANA = [
  ['ana', '集計分析'],
  ['billing', '請求突き合わせ'],
  ['pdf', 'PDF 出力'],
  ['cert', '卒業証書'],
  ['exp', 'CSV 出力'],
]

// 本番: 確認待ちの読み取り件数（Firestore 全バッチ横断）をリアルタイム購読
function useOcrPending() {
  const [n, setN] = useState(0)
  useEffect(() => {
    if (!dbEnabled()) return
    let unsub = () => {}
    // 件数が取れなかったとき(null)はバッジを 0 にせず、前の値のままにする
    watchPendingCount((v) => { if (v != null) setN(v) }).then(fn => { unsub = fn })
      .catch((e) => console.warn('watchPendingCount failed:', e && e.code))
    return () => unsub()
  }, [])
  return n
}

function NavItem({ id, label, badge }) {
  const { state, set } = useStore()
  const active = state.screen === id
  return (
    <button className={`nav-item${active ? ' active' : ''}`} onClick={() => set({ screen: id, navOpen: false, ...(id === 'techo' ? { thUser: null } : {}), ...(id === 'techolist' ? { tlId: null } : {}) })}>
      <Icon name={id} size={18} />
      <span style={{ flex: 1 }}>{label}</span>
      {badge ? <span className="nav-badge t-num">{badge}</span> : null}
    </button>
  )
}

function Sidebar() {
  const { state, set } = useStore()
  const pending = pendingSheets(state)
  const ocrPend = useOcrPending()
  const impBadge = dbEnabled() ? ocrPend : pending.length
  const nextMeas = allEvents(state).filter(e => e.kind === 'meas' && e.date >= D.TODAY).sort((a, b) => a.date.localeCompare(b.date))[0]
  return (
    <aside className={`sidebar noprint${state.navOpen ? ' open' : ''}`}>
      <div className="sidebar-brand">
        <img src={horizontalOrange} alt="Cruto" style={{ height: 34, display: 'block' }} />
        <div className="t-display" style={{ fontSize: 14, letterSpacing: '0.05em', color: 'var(--slate-800)', background: 'var(--slate-100)', borderRadius: 5, padding: '1px 7px 2px 6px' }}>motion</div>
      </div>
      <nav className="sidebar-nav">
        <div className="t-overline" style={{ padding: '4px 12px 6px' }}>業務</div>
        {NAV_MAIN.map(([id, label]) => (
          <NavItem key={id} id={id} label={label} badge={id === 'imp' && impBadge > 0 ? impBadge : 0} />
        ))}
        <div className="t-overline" style={{ padding: '14px 12px 6px' }}>分析</div>
        {NAV_ANA.map(([id, label]) => <NavItem key={id} id={id} label={label} badge={0} />)}
        {staffAdminEnabled() && (
          <>
            <div className="t-overline" style={{ padding: '14px 12px 6px' }}>管理</div>
            <NavItem id="staff" label="職員管理" badge={0} />
          </>
        )}
      </nav>
      <button className="sidebar-next" onClick={() => set({ screen: 'cal', navOpen: false })}>
        <div className="t-overline" style={{ color: 'var(--brand-700)' }}>次回の測定会</div>
        <div className="t-num" style={{ fontSize: 14, fontWeight: 600, marginTop: 4 }}>
          {nextMeas ? (nextMeas.date === D.TODAY ? '本日 · ' : '') + mdw(nextMeas.date) : (state.eventsErr ? '読み込めませんでした' : '予定なし')}
        </div>
        <div style={{ fontSize: 11.5, color: 'var(--fg-3)', marginTop: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {nextMeas ? `${nextMeas.muni} ${nextMeas.venue}` : '—'}
        </div>
        {pending.length > 0 && (
          <div className="t-num" style={{ fontSize: 11, color: 'var(--warning-700)', marginTop: 6 }}>要確認の用紙 {pending.length} 件</div>
        )}
      </button>
      <SidebarUser />
    </aside>
  )
}

// ログイン中の職員（Firebase 認証時）。未設定のデモではダミーの職員名を表示する。
function SidebarUser() {
  const { set } = useStore()
  const { user, enabled, profile, signOut } = useAuth()
  const email = user && (user.email || '')
  /* ★2026-11-08 ここに実在の職員の氏名が書かれていて、公開デモのヘッダーに出ていた。
       見本では氏名を出さない。 */
  const name = enabled ? ((profile && profile.name) || (user && user.displayName) || (email ? email.split('@')[0] : '職員')) : '職員'
  const sub = enabled ? email : '事務局 · 管理者権限'
  const initial = (name || '職').trim().charAt(0)
  return (
    <div className="sidebar-user">
      <div style={{ width: 32, height: 32, borderRadius: '50%', background: 'linear-gradient(135deg, var(--slate-200), var(--slate-300))', display: 'grid', placeItems: 'center', fontSize: 12, fontWeight: 600, color: 'var(--fg-2)', flexShrink: 0 }}>{initial}</div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 13, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{name}</div>
        <div style={{ fontSize: 11, color: 'var(--fg-3)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{sub}</div>
      </div>
      {enabled && (
        <>
          <button className="icon-btn" title="パスワード変更" aria-label="パスワード変更" onClick={() => set({ pwOpen: true })} style={{ flexShrink: 0 }}>
            <Icon name="key" size={16} />
          </button>
          <button className="icon-btn" title="ログアウト" aria-label="ログアウト" onClick={() => signOut()} style={{ flexShrink: 0 }}>
            <Icon name="logout" size={17} />
          </button>
        </>
      )}
    </div>
  )
}

function Header() {
  const { state, set } = useStore()
  const pending = pendingSheets(state)
  const [title, sub] = TITLES[state.screen] || TITLES.dash
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === '/' && !/INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName || '')) {
        e.preventDefault()
        document.getElementById('global-search')?.focus()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  return (
    <header className="app-header noprint">
      <button className="icon-btn menu-btn" aria-label="メニュー" onClick={() => set({ navOpen: true })}>
        <Icon name="menu" size={18} />
      </button>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 18, fontWeight: 600, lineHeight: 1.4, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{title}</div>
        <div className="header-sub" style={{ fontSize: 12, color: 'var(--fg-3)', lineHeight: 1.4 }}>{typeof sub === 'function' ? sub() : sub}</div>
      </div>
      <div className="header-search">
        <input
          id="global-search"
          placeholder="氏名・かな・ID で検索…"
          value={state.q}
          onChange={(e) => set({ q: e.target.value, rosPage: 0, screen: 'ros' })}
        />
        <div className="search-icon"><Icon name="search" size={16} /></div>
      </div>
      {!dbEnabled() && (
        <button className="icon-btn" title="確認が必要な用紙" onClick={() => set({ screen: 'imp' })}>
          <Icon name="bell" size={18} />
          {pending.length > 0 && (
            <span className="t-num" style={{ position: 'absolute', top: -5, right: -5, minWidth: 17, height: 17, borderRadius: 999, background: 'var(--danger-500)', border: '1.5px solid #fff', color: '#fff', fontSize: 10, fontWeight: 700, display: 'grid', placeItems: 'center', padding: '0 4px' }}>{pending.length}</span>
          )}
        </button>
      )}
      {state.screen === 'ros' && (
        <button className="btn btn-primary" onClick={() => set({ regOpen: true, regError: '' })}>
          <Icon name="plus" size={15} strokeWidth={2} />
          <span className="btn-label">新規登録</span>
        </button>
      )}
    </header>
  )
}

const SCREENS = {
  dash: Dashboard, imp: ImportScreen, csv: CsvImport, ros: Roster, det: Detail,
  ana: Analytics, cal: Calendar, pdf: PdfExport, sheet: SheetMaker, techo: Techo, techolist: TechoList, mob: Mobile, exp: CsvExport, staff: Staff, walkin: WalkIn,
  merge: MergeScreen, billing: Billing, cert: Certificate, idlookup: IdLookup,
}

/* カレンダーの予定を Firestore から読み込む。
   予定はサイドバーの「次回の測定会」でも使うため、カレンダー画面ではなくここで一度だけ読む。
   予定にしか出てこない地域（利用者がまだ 1 人もいない市町村）も選択肢に戻す。 */
function useEventsBoot() {
  const { setState } = useStore()
  useEffect(() => {
    if (!dbEnabled()) return
    let alive = true
    loadEvents().then((list) => {
      if (!alive || !list.length) return
      setState(s => {
        const known = new Set(D.MUNIS.map(x => x.name).concat(s.customMunis.map(x => x.name)))
        const extra = []
        list.forEach(e => {
          if (!e.muni || known.has(e.muni)) return
          known.add(e.muni)
          extra.push({ id: '_c' + e.muni, name: e.muni, region: e.region || '', venues: [] })
        })
        return { ...s, customEvents: list, customMunis: s.customMunis.concat(extra) }
      })
    }).catch((e) => {
      /* 読めなかったことを画面に出す（予定が 1 件も無いのと見分けがつかなくなるため） */
      console.warn('loadEvents failed:', e && e.code)
      if (alive) setState(s => ({ ...s, eventsErr: true }))
    })
    return () => { alive = false }
  }, [setState])
}

/* 測定者の選択肢（承認済み職員）と、古いIDの氏名の対応表を読む。
   ★氏名はコードに持たない。選択肢は「職員」の画面で増やした人がそのまま出る。 */
function useStaffBoot() {
  const { setState } = useStore()
  useEffect(() => {
    if (!dbEnabled()) return
    let alive = true
    listStaff()
      .then((list) => { if (alive) setState(s => ({ ...s, staffList: Array.isArray(list) ? list : [] })) })
      .catch((e) => console.warn('listStaff failed:', e && e.code))
    loadLegacyExaminers()
      .then((map) => { if (alive && map && Object.keys(map).length) setState(s => ({ ...s, legacyExaminers: map })) })
      .catch((e) => console.warn('loadLegacyExaminers failed:', e && e.code))
    return () => { alive = false }
  }, [setState])
}

function AppInner() {
  const { state, set } = useStore()
  useEventsBoot()
  useStaffBoot()
  const Screen = SCREENS[state.screen] || Dashboard
  return (
    <div className="app-root">
      <Sidebar />
      {state.navOpen && <div className="sidebar-backdrop noprint" onClick={() => set({ navOpen: false })} />}
      <main className="app-main">
        <Header />
        <div className="app-content">
          {/* 1 画面の不具合でアプリ全体が真っ白にならないようにする */}
          <ScreenErrorBoundary screenKey={state.screen}>
            <Screen key={state.screen} />
          </ScreenErrorBoundary>
        </div>
      </main>
      {state.mdNo !== null && <ReviewModal />}
      {state.regOpen && <RegisterModal />}
      {state.evOpen && <EventModal />}
      {state.editUser && <EditUserModal />}
      {state.editMeas && <EditMeasModal />}
      {state.editKcl && <EditKclModal />}
      {state.pwOpen && <PasswordModal />}
      <Toast msg={state.toast} />
      {/* 新しい版が出たら帯で知らせる（勝手には読み直さない）。★2026-11-24 全アプリ共通 */}
      <NewVersionBar />
    </div>
  )
}

export default function App() {
  return (
    <StoreProvider>
      <AuthGate>
        <AppInner />
      </AuthGate>
    </StoreProvider>
  )
}
