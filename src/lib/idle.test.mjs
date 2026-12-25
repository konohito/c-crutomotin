// 自動ログアウト（src/lib/idle.js）の検査。node --test src/lib/idle.test.mjs
// 時計・保存先・イベント・タイマーを差し替えて、実物の cruto-idle.js と idle.js を動かす（本番には繋がない）。
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  IDLE_MINUTES, IDLE_MS, IDLE_NOTICE_KEY, IDLE_NOTICE_TEXT, IDLE_COLOR,
  createStaffIdle, isStaffBoot, beginStaffIdle, beginOrSignOut, withHold, hasIdleNotice, clearIdleNotice,
} from './idle.js'
import { warnColors, contrast, hexToRgb } from './cruto-idle.js'
import { sessionIdOf } from './auth.js'

const MIN = 60 * 1000
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const read = (p) => readFileSync(join(ROOT, p), 'utf8')

// ---- 偽の端末（時計・タイマー・保存先・イベント） ----
function makeTarget() {
  const map = new Map()
  return {
    addEventListener(type, fn) { if (!map.has(type)) map.set(type, new Set()); map.get(type).add(fn) },
    removeEventListener(type, fn) { map.get(type)?.delete(fn) },
    dispatch(type, e = {}) { for (const fn of [...(map.get(type) || [])]) fn(e) },
    count() { let n = 0; for (const s of map.values()) n += s.size; return n },
  }
}
function memStorage() {
  const d = new Map()
  return { d, getItem: (k) => (d.has(k) ? d.get(k) : null), setItem: (k, v) => d.set(k, String(v)), removeItem: (k) => d.delete(k) }
}
function makeWorld() {
  let wall = 1_800_000_000_000
  let mono = 10_000
  let seq = 0
  const timers = new Map()
  const local = memStorage()
  const session = memStorage()
  const win = makeTarget()
  const doc = makeTarget()
  const location = { replaced: [], replace(u) { this.replaced.push(u) } }
  const w = {
    local, session, win, doc, location,
    now: () => wall, mono: () => mono,
    setTimeout(fn, ms) { const id = ++seq; timers.set(id, { at: mono + Math.max(0, ms || 0), fn }); return id },
    clearTimeout(id) { timers.delete(id) },
    advance(ms) {
      const end = mono + ms
      for (;;) {
        let next = null
        for (const [id, t] of timers) if (t.at <= end && (!next || t.at < next.t.at)) next = { id, t }
        if (!next) break
        const d = Math.max(0, next.t.at - mono); wall += d; mono += d
        timers.delete(next.id); next.t.fn()
      }
      wall += end - mono; mono = end
    },
    sleep(ms) { wall += ms },
    env() { return { win, doc, storage: local, now: w.now, mono: w.mono, setTimeout: w.setTimeout, clearTimeout: w.clearTimeout, location } },
  }
  return w
}
const tick = () => new Promise((r) => setImmediate(r))
async function settle(w, ms = 0) { w.advance(ms); for (let i = 0; i < 6; i++) await tick() }
const touch = (w) => w.win.dispatch('pointerdown', { isTrusted: true })

function staff(w, extra = {}) {
  const log = { signOuts: 0, warns: [], clears: 0 }
  const ui = { onWarn: (s) => log.warns.push(s), onClearWarn: () => { log.clears++ } }
  const c = createStaffIdle({
    sessionId: 'uid-1:1700000000',
    signOut: async () => { log.signOuts++ },
    redirectTo: '/',
    idleEnv: w.env(),
    noticeEnv: { storage: w.session },
    ui,
    ...extra,
  })
  return { c, log }
}

// ================================================================

test('長さは IDLE_MINUTES の1か所（30分）で、部品にそのまま渡る', () => {
  assert.equal(IDLE_MINUTES, 30)
  assert.equal(IDLE_MS, 30 * MIN)
  const w = makeWorld()
  const { c } = staff(w)
  assert.equal(c.start(), true)
  assert.equal(c.state().limitMs, 30 * MIN)
  c.stop()
})

test('長さを書いているのは idle.js の1か所だけ（ほかのファイルに分数・ミリ秒を書かない）', () => {
  const files = []
  ;(function walk(d) {
    for (const f of readdirSync(d)) {
      const p = join(d, f)
      if (statSync(p).isDirectory()) walk(p)
      else if (/\.(jsx?|mjs)$/.test(f) && !/\.test\.mjs$/.test(f) && f !== 'cruto-idle.js') files.push(p)
    }
  })(join(ROOT, 'src'))
  const defs = files.filter((p) => /IDLE_MINUTES\s*=/.test(readFileSync(p, 'utf8')))
  assert.deepEqual(defs.map((p) => p.slice(ROOT.length + 1)), ['src/lib/idle.js'])
  const users = files.filter((p) => /\bcreateIdle\s*\(|\bstartIdle\s*\(|getIdleMs|limitMs/.test(readFileSync(p, 'utf8')))
  assert.deepEqual(users.map((p) => p.slice(ROOT.length + 1)), ['src/lib/idle.js'], '部品を直接呼ぶのは idle.js だけ')
  assert.ok(IDLE_NOTICE_TEXT.startsWith(`${IDLE_MINUTES}分`), 'ログイン画面の1行も同じ定数から作る')
})

test('29分では切れず、残り60秒で予告が出て、30分で既存のログアウトが1回だけ呼ばれ、読み込み直す', async () => {
  const w = makeWorld()
  const { c, log } = staff(w)
  assert.equal(c.start(), true)
  await settle(w, 29 * MIN - 1)
  assert.equal(log.signOuts, 0)
  assert.equal(log.warns.length, 0)
  await settle(w, 1)
  assert.equal(log.warns[0], 60, '残り60秒の予告')
  await settle(w, 60 * 1000)
  assert.equal(log.signOuts, 1)
  assert.deepEqual(w.location.replaced, ['/'], 'StoreProvider が認証の外なので、ログアウトのあとは読み込み直す')
  assert.equal(w.session.getItem(IDLE_NOTICE_KEY), '1', 'ログイン画面の1行の印')
  await settle(w, 10 * MIN)
  assert.equal(log.signOuts, 1, '二重に呼ばない')
})

test('触れば延びる。予告が出たあとでも触れば消える', async () => {
  const w = makeWorld()
  const { c, log } = staff(w)
  c.start()
  await settle(w, 29 * MIN + 30 * 1000)
  assert.ok(log.warns.length > 0)
  touch(w)
  assert.ok(log.clears > 0, '予告が消える')
  await settle(w, 29 * MIN)
  assert.equal(log.signOuts, 0)
  await settle(w, 2 * MIN)
  assert.equal(log.signOuts, 1)
})

test('マウスを動かす・流れる画面（scroll）・作り物のイベントでは延びない', async () => {
  const w = makeWorld()
  const { c, log } = staff(w)
  c.start()
  await settle(w, 20 * MIN)
  w.win.dispatch('mousemove', { isTrusted: true })
  w.win.dispatch('scroll', { isTrusted: true })
  w.win.dispatch('pointerdown', { isTrusted: false })
  await settle(w, 10 * MIN + 1000)
  assert.equal(log.signOuts, 1)
})

test('用紙の送信中（札）は30分を過ぎても切らない。終わったら予告してから切る', async () => {
  const w = makeWorld()
  const { c, log } = staff(w)
  c.start()
  await settle(w, 10 * MIN)
  const upload = withHold('upload', async () => { await settle(w, 40 * MIN) }, c.hold)
  await upload()
  assert.equal(log.signOuts, 0, '送信の途中は切らない')
  assert.ok(log.warns.length > 0, '札が下がったら予告を出す')
  await settle(w, 61 * 1000)
  assert.equal(log.signOuts, 1)
})

test('時間を超えたあとに始めた処理（札）では延びない', async () => {
  const w = makeWorld()
  const { c, log } = staff(w)
  c.start()
  w.sleep(31 * MIN) // スリープ明けに処理が走る
  const release = c.hold('saving')
  await settle(w, 1000)
  release()
  assert.equal(log.signOuts, 1)
})

test('withHold: 処理の間だけ札を出し、失敗しても必ず下げる。戻り値・this・引数はそのまま', async () => {
  const holds = globalThis.__crutoIdleHolds
  assert.ok(holds instanceof Map)
  const before = holds.size
  let inside = -1
  const obj = { k: 7, f: withHold('upload', async function (a, b) { inside = holds.size; return this.k + a + b }) }
  assert.equal(await obj.f(1, 2), 10)
  assert.equal(inside, before + 1)
  assert.equal(holds.size, before)
  const bad = withHold('ocr', async () => { throw new Error('読めない') })
  await assert.rejects(bad(), /読めない/)
  assert.equal(holds.size, before, '失敗しても札が残らない（残ると2時間切れなくなる）')
})

test('開き直したとき、すでに30分を超えていれば画面を描かずにログアウトする（startup）', async () => {
  const w = makeWorld()
  const first = staff(w)
  first.c.start()
  first.c.stop() // タブを閉じた
  w.sleep(31 * MIN)
  const again = staff(w)
  assert.equal(again.c.start(), false)
  await settle(w)
  assert.equal(again.log.signOuts, 1)
  assert.equal(w.session.getItem(IDLE_NOTICE_KEY), '1')
})

test('開き直しが30分以内なら続きから数える（数え直さない）', async () => {
  const w = makeWorld()
  const first = staff(w)
  first.c.start()
  first.c.stop()
  w.sleep(20 * MIN)
  const again = staff(w)
  assert.equal(again.c.start(), true)
  await settle(w, 10 * MIN + 1000)
  assert.equal(again.log.signOuts, 1)
})

test('別の人のログインなら今から数える（前の人の時刻で切らない）', async () => {
  const w = makeWorld()
  const first = staff(w)
  first.c.start(); first.c.stop()
  w.sleep(40 * MIN)
  const next = staff(w, { sessionId: 'uid-2:1700009999' })
  assert.equal(next.c.start(), true)
  await settle(w, 20 * MIN)
  assert.equal(next.log.signOuts, 0)
  next.c.stop()
})

test('手動のログアウト（logout("manual")）では、ログイン画面に知らせを出さない', async () => {
  const w = makeWorld()
  const { c, log } = staff(w)
  c.start()
  await c.logout('manual')
  assert.equal(log.signOuts, 1)
  assert.equal(w.session.getItem(IDLE_NOTICE_KEY), null)
})

test('ログアウトが失敗しても、画面を開いたままにしない（覆って読み込み直す）', async () => {
  const w = makeWorld()
  const body = { children: [], appendChild(el) { this.children.push(el) } }
  w.doc.createElement = () => ({ style: {}, setAttribute() {}, textContent: '' })
  w.doc.body = body
  const { c } = staff(w, { signOut: async () => { throw new Error('通信') } })
  c.start()
  await settle(w, 31 * MIN)
  assert.ok(body.children.length > 0, '覆いが出る')
  assert.deepEqual(w.location.replaced, ['/'])
})

test('かけるのは職員だけ（手帳の利用者本人・読み込みの失敗・公開デモ・未ログインにはかけない）', () => {
  const user = { uid: 'u' }
  assert.equal(isStaffBoot({ loaded: true }, user), true)
  assert.equal(isStaffBoot({ loaded: true, empty: true }, user), true)
  assert.equal(isStaffBoot({ loaded: false, denied: true }, user), false, '手帳の利用者本人（Portal）')
  assert.equal(isStaffBoot({ loaded: false, error: 'x' }, user), false, '読み込みの失敗')
  assert.equal(isStaffBoot({ loaded: false }, user), false, '公開デモ（Firebase 設定なし）')
  assert.equal(isStaffBoot({ loaded: true }, null), false)
  assert.equal(isStaffBoot(null, user), false)
  assert.equal(isStaffBoot({ loaded: 'yes' }, user), false)
})

test('beginStaffIdle: ログインごとの値を渡して start し、2回目は作らない・画面が閉じたら作らない', async () => {
  const made = []
  const make = (o) => { const c = { o, starts: 0, start() { this.starts++; return true } }; made.push(c); return c }
  const holder = { current: null }
  const user = { uid: 'u1' }
  assert.equal(await beginStaffIdle({ user, getSessionId: async () => 'u1:100', signOut: () => {}, redirectTo: '/', holder, make }), true)
  assert.equal(made.length, 1)
  assert.equal(made[0].o.sessionId, 'u1:100')
  assert.equal(made[0].o.redirectTo, '/')
  assert.equal(await beginStaffIdle({ user, getSessionId: async () => 'u1:100', signOut: () => {}, holder, make }), true)
  assert.equal(made.length, 1, '「やり直す」・StrictMode で二重に数えない')
  const h2 = { current: null }
  assert.equal(await beginStaffIdle({ user, getSessionId: async () => 'x', holder: h2, isAlive: () => false, make }), false)
  assert.equal(h2.current, null)
  // 期限切れなら false（画面を描かない）
  const h3 = { current: null }
  const ok = await beginStaffIdle({ user, getSessionId: async () => { throw new Error('通信') }, holder: h3, make: (o) => ({ o, start: () => false }) })
  assert.equal(ok, false)
  assert.equal(h3.current.o.sessionId, null, 'ログインの値が取れなくても数える')
})

test('sessionIdOf: uid とログインした時刻（auth_time）', async () => {
  const user = { uid: 'abc', getIdTokenResult: async () => ({ claims: { auth_time: 1766000000 }, authTime: 'x' }) }
  assert.equal(await sessionIdOf(user), 'abc:1766000000')
  assert.equal(await sessionIdOf(null), null)
})

test('ログイン画面の1行: 印があるときだけ・次のログインで消える', () => {
  const s = memStorage()
  assert.equal(hasIdleNotice({ storage: s }), false)
  s.setItem(IDLE_NOTICE_KEY, '1')
  assert.equal(hasIdleNotice({ storage: s }), true)
  clearIdleNotice({ storage: s })
  assert.equal(hasIdleNotice({ storage: s }), false)
  const broken = { getItem() { throw new Error('SecurityError') }, setItem() { throw new Error('x') }, removeItem() { throw new Error('x') } }
  assert.equal(hasIdleNotice({ storage: broken }), false, '保存先が使えなくても落ちない')
  clearIdleNotice({ storage: broken })
  assert.equal(hasIdleNotice({ storage: null }), false)
})

test('帯の色は Motion の色（--brand-500）で、字と地の比が 4.5:1 以上', () => {
  assert.match(read('src/styles/tokens.css'), new RegExp('--brand-500:\\s*' + IDLE_COLOR, 'i'))
  const c = warnColors(IDLE_COLOR)
  assert.ok(contrast(hexToRgb(c.bg), hexToRgb(c.fg)) >= 4.5)
})

test('つなぎの場所（画面のソース）: 職員の分岐だけで start・Portal には無い・止める・取り込みは札で包む', () => {
  const gate = read('src/ui/AuthGate.jsx')
  // start は RealDataBoot の中で、職員と分かったときだけ
  const boot = gate.slice(gate.indexOf('function RealDataBoot'), gate.indexOf('export default function AuthGate'))
  assert.match(boot, /isStaffBoot\(v, user\) && !\(await beginIdle\(\)\)\) return/, 'start が false なら画面を描かない')
  assert.match(boot, /idleRef\.current\.stop\(\)/, '画面が閉じたら止める')
  assert.ok(!/beginStaffIdle|createStaffIdle/.test(gate.slice(gate.indexOf('export default function AuthGate'))), 'AuthGate 本体（公開デモ・ログイン画面）では start しない')
  assert.ok(!/idle/i.test(read('src/screens/Portal.jsx')), '手帳の画面には入れない')
  assert.ok(!/idle/i.test(read('src/ui/techobook.jsx')), '手帳の画面には入れない')
  // ログイン画面の1行と、次のログインで消す所
  assert.match(read('src/screens/Login.jsx'), /hasIdleNotice\(\)[\s\S]*IDLE_NOTICE_TEXT/)
  assert.match(read('src/lib/auth.js'), /signInWithEmailAndPassword[^\n]*\n\s*clearIdleNotice\(\)/)
  // 紙の記録の取り込み（送信・読み取り・本登録・過去データ）は札で包む
  const wraps = [
    ['src/screens/Mobile.jsx', "const uploadAll = withHold('upload'"],
    ['src/screens/Import.jsx', "const onPick = withHold('ocr'"],
    ['src/screens/Import.jsx', "const save = withHold('saving'"],
    ['src/screens/Import.jsx', "const commitReady = withHold('saving'"],
    ['src/screens/WalkIn.jsx', "const commitToUser = withHold('saving'"],
    ['src/screens/WalkIn.jsx', "const commitEntry = withHold('saving'"],
    ['src/screens/WalkIn.jsx', "const registerEntry = withHold('saving'"],
    ['src/screens/CsvImport.jsx', "const runJson = withHold('import'"],
    ['src/screens/Roster.jsx', "const run = withHold('saving'"],
    ['src/store.jsx', "withHold('import', importCsvText)"],
  ]
  for (const [f, s] of wraps) assert.ok(read(f).includes(s), `${f}: ${s}`)
})

test('数え始めが例外で失敗したら、画面を開かずにログアウトする（数えないまま開かない）', async () => {
  let outs = 0
  const err = console.error; console.error = () => {}
  try {
    assert.equal(await beginOrSignOut(async () => { throw new Error('壊れた') }, async () => { outs++ }), false)
    assert.equal(outs, 1)
    assert.equal(await beginOrSignOut(() => { throw new Error('同期でも') }, async () => { outs++; throw new Error('通信') }), false, 'ログアウトも失敗しても画面は開かない')
    assert.equal(outs, 2)
  } finally { console.error = err }
  assert.equal(await beginOrSignOut(async () => false, async () => { outs++ }), false, '期限切れ（false）は部品がログアウトする')
  assert.equal(await beginOrSignOut(async () => true, async () => { outs++ }), true)
  assert.equal(await beginOrSignOut(async () => 'yes', async () => { outs++ }), false, 'true 以外は開かない')
  assert.equal(outs, 2)
  const gate = read('src/ui/AuthGate.jsx')
  assert.match(gate, /beginOrSignOut\(\(\) => beginStaffIdle\(/)
  assert.ok(!/return true \}\)/.test(gate), '例外で画面を開く側（return true）に倒さない')
})

// 保存の口（関数の側）で札を出す。画面を足しても漏れないように、書き込みの口を一覧で固定する
const WRITE_FNS = {
  'src/lib/realdata.js': ['saveUserFields', 'createUserDoc', 'createUserWithNewId', 'saveMeasurement', 'saveKclAnswers', 'addUserMemo', 'saveInbody'],
  'src/lib/deletion.js': ['deleteUser', 'deleteMeasurement', 'deleteUsersBulk'],
  'src/lib/db.js': ['uploadSheetImage', 'bumpBatchUpload', 'rejectRecognition', 'deleteSheetImage', 'markBatchDone', 'sweepFinishedBatches', 'updateWalkin', 'deleteWalkin', 'clearWalkInFlag', 'createEvent', 'saveCertConfig', 'commitKclRecognition', 'commitRecognition', 'importNormalized'],
  'src/lib/techo.js': ['saveTechoProfile', 'addTechoLog', 'deleteTechoLog', 'issuePortalAccount'],
  'src/lib/merge.js': ['mergeUsers', 'undoMerge', 'applyWardChange', 'undoWardChange', 'setMeasurementProgram', 'undoMeasurementProgram'],
  'src/lib/staffAdmin.js': ['updateStaffName', 'revokeStaff'], // ★2026-12-24 addStaff は撤去（追加はサーバー。src/lib/staffAccounts.js の call が札を出す）
}
const bodyOf = (src, name) => { const i = src.indexOf('export async function ' + name + '('); if (i < 0) return null; const j = src.indexOf('\n}\n', i); return src.slice(i, j < 0 ? undefined : j + 2) }

test('保存の口: 書き込む関数はすべて、関数の側で札を出して finally で下げる', () => {
  for (const [f, names] of Object.entries(WRITE_FNS)) {
    const src = read(f)
    assert.match(src, /import \{ hold \} from '\.\/idle\.js'/, f)
    for (const n of names) {
      const b = bodyOf(src, n)
      assert.ok(b, `${f}: ${n} が無い`)
      assert.match(b, /^export async function [^\n]*\{\n  const release = hold\('saving'\)[^\n]*\n  try \{\n/, `${f}: ${n} の最初で札を出す`)
      assert.match(b, /\n  \} finally \{ release\(\) \}\n\}$/, `${f}: ${n} の最後に finally で下げる`)
    }
  }
})

test('保存の口: 書き込みの呼び出しがある関数は、すべて上の一覧に入っている（漏れの検出）', () => {
  const WRITE = /\b(setDoc|updateDoc|addDoc|deleteDoc|writeBatch|runTransaction|uploadBytes|deleteObject)\(|\.(set|update|delete|commit)\(/
  const listed = new Set(Object.values(WRITE_FNS).flat())
  const helpers = new Set(['createUserWithFreshId', 'createUserWithGivenId']) // userId.js: realdata の createUserDoc・createUserWithNewId からだけ呼ばれる
  const missing = []
  for (const f of readdirSync(join(ROOT, 'src/lib')).filter((x) => /\.js$/.test(x) && x !== 'cruto-idle.js')) {
    const src = read('src/lib/' + f)
    const re = /^export async function ([A-Za-z0-9_]+)\(/gm
    let m
    while ((m = re.exec(src))) {
      const b = bodyOf(src, m[1])
      if (b && WRITE.test(b) && !listed.has(m[1]) && !helpers.has(m[1])) missing.push(f + ':' + m[1])
    }
  }
  assert.deepEqual(missing, [], '札の無い書き込みの口')
})

test('保存の口: 札は処理の間だけ出て、失敗しても下がる（実物の関数・公開デモの設定で動かす）', async () => {
  const holds = globalThis.__crutoIdleHolds
  const before = holds.size
  const { uploadSheetImage } = await import('./db.js')
  await assert.rejects(uploadSheetImage({ name: 'a.jpg' }, { batchId: 'b', no: 1 }))
  assert.equal(holds.size, before, '失敗しても札が残らない')
})
