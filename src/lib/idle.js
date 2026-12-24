/* 操作が無いときの自動ログアウト（職員だけ）。
   部品は cruto-idle.js（全アプリ共通。中身は1バイトも変えない。scripts/check-cruto-idle.mjs が指紋を見る）。
   ここは Motion 用のつなぎだけを持つ。

   - 長さは IDLE_MINUTES の1か所だけ（早いという声が出たら、ここを 60 に直す）。
   - かけるのは職員の画面だけ。手帳を見る利用者本人（Portal）と、ログインの無い公開デモにはかけない。
     （どこで start するかは src/ui/AuthGate.jsx の RealDataBoot）
   - 紙の記録の取り込み（用紙の送信・読み取り・本登録・過去データの取り込み）の途中は、
     withHold で札を出して切らずに待つ。
   - Motion は端末に控えを残していない（localStorage / sessionStorage / IndexedDB を使っていない）ので、
     消すものは無い。読み込んだ台帳はメモリにあり、StoreProvider が認証の外にあるので、
     ログアウトのあとは必ず読み込み直す（redirectTo）。 */
import { createIdle, hold, defaultWarnUI } from './cruto-idle.js'

/** 札（保存の口が try/finally で出す）。部品の hold をそのまま渡す。 */
export { hold }

/** 自動ログアウトまでの分数（ここ1か所）。 */
export const IDLE_MINUTES = 30
export const IDLE_MS = IDLE_MINUTES * 60 * 1000

/** 予告の帯の色（src/styles/tokens.css の --brand-500）。 */
export const IDLE_COLOR = '#F26A1F'

/** ログイン画面に出す1行。 */
export const IDLE_NOTICE_TEXT = `${IDLE_MINUTES}分操作が無かったためログアウトしました`
export const IDLE_NOTICE_KEY = 'motion.idleLoggedOut'

/* 操作が無くて切れたときの理由（部品の reason）。手動のログアウトでは知らせを出さない。 */
const AUTO_REASONS = new Set(['idle', 'startup', 'other-tab'])

function sessionStore(env) {
  if (env && 'storage' in env) return env.storage
  try { return typeof window !== 'undefined' ? window.sessionStorage : null } catch { return null }
}

export function markIdleNotice(env) {
  try { const s = sessionStore(env); if (s) s.setItem(IDLE_NOTICE_KEY, '1') } catch { /* 書けなくても先へ */ }
}
/** ログイン画面が読む。印が残っていれば true。 */
export function hasIdleNotice(env) {
  try { const s = sessionStore(env); return !!(s && s.getItem(IDLE_NOTICE_KEY)) } catch { return false }
}
/** 次のログインができたら消す（読み込み直しの前後で2回描かれても、知らせが消えないように）。 */
export function clearIdleNotice(env) {
  try { const s = sessionStore(env); if (s) s.removeItem(IDLE_NOTICE_KEY) } catch { /* 無視 */ }
}

/**
 * 職員の自動ログアウトを作る（start はまだ呼ばない）。
 * @param {{ sessionId: string, signOut: () => unknown, redirectTo?: string, idleEnv?: object, noticeEnv?: object, ui?: object }} p
 */
export function createStaffIdle(p) {
  const ui = p.ui || defaultWarnUI({ color: IDLE_COLOR })
  return createIdle({
    sessionId: p.sessionId,
    getIdleMs: () => IDLE_MS,
    minLimitMs: IDLE_MS, // 長さは IDLE_MINUTES どおりにする（部品の既定の下限5分で丸めない）
    signOut: async (reason) => {
      if (AUTO_REASONS.has(reason)) markIdleNotice(p.noticeEnv)
      await p.signOut()
    },
    clear: () => {}, // 端末に控えが無い
    onWarn: ui.onWarn,
    onClearWarn: ui.onClearWarn,
    redirectTo: p.redirectTo,
    env: p.idleEnv,
  })
}

/** 読み込みの結果から、自動ログアウトをかける人（＝職員の画面が開く人）かを決める。
    手帳を見る利用者本人（denied）・読み込みの失敗・ログインの無い公開デモ（loaded=false）にはかけない。 */
export function isStaffBoot(result, user) {
  return !!(result && result.loaded === true && !result.denied && user)
}

/**
 * 職員の画面を描く前に数え始める（src/ui/AuthGate.jsx の RealDataBoot から呼ぶ）。
 * 返り値: true=画面を描いてよい / false=描かない（すでに時間を超えていてログアウトが始まった・画面が閉じた）。
 * holder は React の ref（{ current }）。2回目からは作らない（StrictMode・「やり直す」で二重に数えない）。
 */
export async function beginStaffIdle({ user, getSessionId, signOut, redirectTo, holder, isAlive = () => true, make = createStaffIdle }) {
  const sid = await Promise.resolve().then(() => getSessionId(user)).catch(() => null)
  if (!isAlive()) return false
  if (holder.current) return true
  const idle = make({ sessionId: sid, signOut, redirectTo })
  holder.current = idle
  return idle.start()
}

/**
 * 数え始めが例外で失敗したときは、数えないまま職員の画面を開かない（ログアウトしてログイン画面へ戻す）。
 * 返り値: true=画面を描いてよい / false=描かない。
 */
export async function beginOrSignOut(begin, signOut) {
  try {
    return (await begin()) === true
  } catch (e) {
    console.error('idle start failed:', e)
    try { await signOut() } catch (e2) { console.error('signOut failed:', e2) }
    return false
  }
}

/** 時間のかかる処理（用紙の送信・読み取り・本登録・取り込み）を包み、その間は自動ログアウトで切らない。 */
export function withHold(reason, fn, holdFn = hold) {
  return async function held(...args) {
    const release = holdFn(reason)
    try { return await fn.apply(this, args) } finally { release() }
  }
}
