/* 過去の測定の点を、いま画面に出ている点のまま固定する（★2026-12-22 新設・発注者確定）
 *
 * ★何のためか
 *   採点の決まりを変えた（測っていない項目に点を付けない。src/data/score.js）。
 *   点を保存していない過去の測定は、画面を開くたびに計算しているので、
 *   そのまま配信すると **過去の点の表示が変わる**（本番実測: 159 件・118 名）。
 *   発注者の確定:「過去の表示を 1 件も変えない。新しい決まりはこれからの測定だけ」。
 *   → 配信の **前** に、点の保存が無い過去の測定へ、いま画面に出ている点（＝変える前の式の点）を書き込む。
 *     アプリは「保存してある点が、当時の式の点のまま」なら、その点をそのまま出す（score.js の resolveScore）。
 *
 * ★対象
 *   `measurements` のうち、`total` が数値で保存されていないもの。次は除く:
 *     ・無効にした記録（voided）
 *     ・持ち主が決まっていない記録（unassigned）
 *     ・体力測定が無い記録（realdata.js の isInbodyOnlyRecord。判定はそこ 1 か所）
 *     ・持ち主が `users` に居ない記録
 *     ・`--before <日時>` より後に作られた記録（新しい版が作った記録に、変える前の式の点を書かないため）
 *     ・変える前の版で採点に失敗していた記録（性別が 'M' / 'F' ちょうどでない＝画面は 0 点だった）
 *       → 書かずに件数だけ出す（0 点を「正しい点」として固定しないため）
 *
 * ★書く値（この 4 項目だけ。ほかは 1 文字も変えない）
 *     total         … 変える前の式の総合点（score.js の legacyScoreOf＝変える前の式の控え）
 *     axes          … 同じく 5 つの軸の点（読み取りの本登録が保存していたのと同じ形）
 *     scoreFrozenAt … 固定した日時（ISO 文字列。mergedAt / archivedAt と同じ書き方）
 *     scoreFrozenBy … 'backfill-20261222'
 *   何も測っていない記録も、変える前の画面どおりの点を書く
 *   （変える前の式は、空の歩行・TUG に 5 点、ほかに 1 点を付けていた → 52 点）。
 *
 * ★安全のきまり
 *   ★配信の前に 1 回だけ流す。配信のあとは流さない（途中で止まったときのやり直しも配信の前に限る）。
 *     新しい版は「測定値も点も無い記録」（問診だけ等）を作る。配信のあとに流すと、そこへ 52 点を書いてしまう。
 *     その守りとして、書くときは `--before <ISO 日時>`（配信より前の時刻）が必須。それより後に作られた記録は対象にしない
 *   ・既定は **下見だけ**（何も書かない）。書くには `--write` と `--project cruto-motion` の両方が要る
 *   ・知らない引数・`--revert=場所` のような書き方は、何もせずに止まる
 *   ・最初にプロジェクトを表示し、cruto-motion 以外なら止まる
 *   ・書く前に、対象の文書の書き換え前の中身を控える
 *       ~/cruto-data-archive/motion-score-freeze-<日時>/before.jsonl（リポジトリの外・権限 600）
 *   ・1 件ずつ書く。読んだあとに誰かが直した文書には書かない（更新時刻が変わっていたら断られる）
 *     どこまで済んだかは progress.log に 1 件ずつ残る
 *   ・もう一度流しても二重に書かない（`total` がある文書は飛ばす）
 *   ・書いたあと読み直して件数を確かめる
 *   ・氏名・生年月日は読まないし出さない（利用者は性別だけを読む）。画面に出すのは件数と点の分布だけ
 *
 * ★使い方
 *     node scripts/freeze-past-scores.mjs                                   # 下見（何も書かない）
 *     node scripts/freeze-past-scores.mjs --write --project cruto-motion --before 2026-12-23T00:00:00+09:00   # 固定する
 *     node scripts/freeze-past-scores.mjs --revert <控えの場所>             # 戻す下見
 *     node scripts/freeze-past-scores.mjs --revert <控えの場所> --write --project cruto-motion   # 戻す
 *   ADC が要る: gcloud auth application-default login
 *
 * ★戻す（--revert）
 *   控えにある文書のうち「この道具が固定したまま」のものだけ、足した 4 項目を消す
 *   （控えに元の値があった項目は元の値に戻す）。固定のあとで測定値を直した記録は、
 *   もうこの道具の点ではないので触らない。
 *   固定のあとで評価日を直した記録は、文書が引っ越している（ID が変わる）ので、戻す対象に入らない（件数は出る）。
 *
 * 検査: scripts/check-score-freeze.mjs（差し替えの台帳。本番には繋がない） */
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync, appendFileSync, readFileSync, chmodSync, existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { isInbodyOnlyRecord } from '../src/lib/realdata.js'
import { legacyScoreOf, scoreOf, resolveScore, AXIS_IDS, hasValue, bmiFrom, sameValues, formValuesOf, formTextOf } from '../src/data/score.js'

export const ALLOWED_PROJECT = 'cruto-motion'
export const FROZEN_BY = 'backfill-20261222'
export const FREEZE_FIELDS = ['total', 'axes', 'scoreFrozenAt', 'scoreFrozenBy']

const hasTotal = (m) => typeof m.total === 'number' && Number.isFinite(m.total)
const sameAxes = (a, b) => !!a && !!b && AXIS_IDS.every(k => a[k] === b[k])

/* ---- 何を書くかを決める（読むだけ。台帳には触らない） ----------------------------
   users: [{ id, data: { sex } }]  measurements: [{ id, data, updateTime, raw }]
   戻り値: { targets: [{ id, updateTime, raw, total, axes }], report } */
const KEYS9 = ['walk5', 'walk5max', 'balR', 'balL', 'gripR', 'gripL', 'tug', 'height', 'weight']
/* 保存してある値の形（開いて保存しただけで「変わった」と読まれやすい形）を数える */
function shapeOf(v) {
  v = v || {}
  const all = [...KEYS9, 'bmi']
  const both = hasValue(v.height) && hasValue(v.weight) && Number(v.height) && Number(v.weight)
  return {
    strNum: all.some(k => typeof v[k] === 'string' && hasValue(v[k])),
    dec3: all.some(k => hasValue(v[k]) && Math.round(Number(v[k]) * 100) / 100 !== Number(v[k])),
    bmiDiff: !!both && hasValue(v.bmi) && Number(v.bmi) !== bmiFrom(Number(v.height), Number(v.weight)),
    bmiOnly: hasValue(v.bmi) && !both,
  }
}
/* 編集画面を開いて、何も直さずに保存したときの値（アプリと同じ関数で作る） */
function noopSaveChanges(v) {
  v = v || {}
  const form = Object.fromEntries(KEYS9.map(k => [k, formTextOf(v[k])]))
  return !sameValues(v, formValuesOf(v, form, KEYS9))
}

export function planFreeze(users, measurements, { before } = {}) {
  const limit = before ? Date.parse(before) : Date.now()
  const sexOf = new Map(users.map(u => [String(u.id), u.data ? u.data.sex : undefined]))
  const report = {
    all: measurements.length, voided: 0, unassigned: 0, inbodyOnly: 0, noOwner: 0,
    before: new Date(limit).toISOString(),
    createdAfter: 0,    // --before より後に作られた（作成日時が読めないものを含む。書かない）
    shape: { strNum: 0, dec3: 0, bmiDiff: 0, bmiOnly: 0 },   // 固定する対象のうち、保存値の形が揃っていない件数
    noopChanged: 0,     // 固定する対象のうち、何も直さず保存しても「変わった」と判定される件数（0 のはず）
    scored: 0,          // 採点の対象になる測定
    hasScore: 0,        // すでに点がある（触らない）
    frozenBefore: 0,    // そのうち、この道具が前に固定したもの
    storedStale: 0,     // そのうち、保存してある点がいまの画面の点と違い、配信で表示が変わるもの（触らない。件数だけ）
    failedOnMain: 0,    // 変える前の版で採点に失敗していた（書かない）
    targets: 0,         // 書く予定
    wouldChange: 0,     // 固定しなかった場合に表示が変わる件数（総合点か軸の点が違う）
    wouldChangeTotal: 0, // そのうち総合点が違う件数
    wouldChangeOwners: 0,
    nothingMeasured: 0, // 何も測っていない記録（変える前の画面どおりの点を書く）
    dist: {},           // 書く予定の総合点の分布（10 点刻み）
  }
  const targets = []
  const changedOwners = new Set()
  for (const d of measurements) {
    const m = d.data || {}
    if (m.voided) { report.voided++; continue }
    if (m.unassigned) { report.unassigned++; continue }
    if (isInbodyOnlyRecord(m)) { report.inbodyOnly++; continue }
    const owner = String(m.userId ?? '')
    if (!sexOf.has(owner)) { report.noOwner++; continue }
    report.scored++
    if (hasTotal(m)) {
      report.hasScore++
      if (m.scoreFrozenBy === FROZEN_BY) report.frozenBefore++
      /* 変える前の版は保存してある点を見ず、毎回計算して出していた。保存してある点がその計算と違う記録は、
         新しい版では新しい決まりで採点される。ここでは書かず、何件あるかだけ知らせる。 */
      const raw = sexOf.get(owner)
      const was = legacyScoreOf(raw, m.values || {})
      const will = resolveScore({ sex: raw }, m.values || {}, { axes: m.axes, total: m.total })
      if (will.total !== was.total || !sameAxes(will.axes, was.axes)) report.storedStale++
      continue
    }
    /* 新しい版が作った記録には書かない（作成日時が読めないものも書かない） */
    const made = d.createTime ? Date.parse(d.createTime) : NaN
    if (!(made < limit)) { report.createdAfter++; continue }
    /* 変える前の版は、台帳の性別の文字をそのまま採点に渡していた。
       'M' / 'F' ちょうどでなければ採点に失敗し、画面は 0 点だった → 固定しない */
    const sex = sexOf.get(owner)
    if (sex !== 'M' && sex !== 'F') { report.failedOnMain++; continue }
    const old = legacyScoreOf(sex, m.values || {})
    const now = scoreOf({ sex }, m.values || {})
    const axesDiffer = !sameAxes(old.axes, now.axes)
    if (old.total !== now.total || axesDiffer) { report.wouldChange++; changedOwners.add(owner) }
    if (old.total !== now.total) report.wouldChangeTotal++
    if (AXIS_IDS.every(k => now.axes[k] === null)) report.nothingMeasured++
    const band = old.total >= 100 ? '100' : `${Math.floor(old.total / 10) * 10}-${Math.floor(old.total / 10) * 10 + 9}`
    report.dist[band] = (report.dist[band] || 0) + 1
    const sh = shapeOf(m.values)
    for (const k of Object.keys(report.shape)) if (sh[k]) report.shape[k]++
    if (noopSaveChanges(m.values)) report.noopChanged++
    targets.push({ id: d.id, updateTime: d.updateTime, raw: d.raw, total: old.total, axes: old.axes })
  }
  report.targets = targets.length
  report.wouldChangeOwners = changedOwners.size
  return { targets, report }
}

export function printReport(r, log = console.log) {
  log(`measurements 全件 ${r.all} 件`)
  log(`  除いたもの: 無効 ${r.voided} / 持ち主が未定 ${r.unassigned} / 体力測定なし ${r.inbodyOnly} / 持ち主が台帳に居ない ${r.noOwner}`)
  log(`  採点の対象になる測定 ${r.scored} 件`)
  log(`    すでに点がある（触らない） ${r.hasScore} 件${r.frozenBefore ? `（うち、この道具が前に固定した ${r.frozenBefore} 件）` : ''}`)
  if (r.storedStale) log(`      ★うち、保存してある点がいまの画面の点と違い、配信で表示が変わる ${r.storedStale} 件（この道具は触りません。判断が要ります）`)
  log(`    変える前の版で採点に失敗していた（性別が M / F でない。書かない） ${r.failedOnMain} 件`)
  log(`    ${r.before} より後に作られた（書かない） ${r.createdAfter} 件`)
  log(`    ★点の保存が無く、固定する対象 ${r.targets} 件`)
  log(`       うち、固定しなかった場合に表示が変わる ${r.wouldChange} 件（${r.wouldChangeOwners} 名）／総合点が変わる ${r.wouldChangeTotal} 件`)
  log(`       うち、何も測っていない記録 ${r.nothingMeasured} 件（変える前の画面どおりの点を書く）`)
  log(`       保存値の形: 数値が文字 ${r.shape.strNum} 件 / 小数 3 桁以上 ${r.shape.dec3} 件 / BMI が身長・体重からの計算値と違う ${r.shape.bmiDiff} 件 / BMI だけある ${r.shape.bmiOnly} 件`)
  log(`       うち、何も直さず保存しても「変わった」と判定される ${r.noopChanged} 件${r.noopChanged ? '（★0 のはず。固定の前に知らせてください）' : ''}`)
  const bands = Object.keys(r.dist).sort((a, b) => parseInt(a, 10) - parseInt(b, 10))
  if (bands.length) log('  書く予定の総合点の分布: ' + bands.map(b => `${b} 点 ${r.dist[b]} 件`).join(' / '))
}

/* ---- 固定する（1 件ずつ。store は本物の台帳か、検査の差し替え） -------------------
   store.update(id, { set: {項目: 値}, remove: [項目], updateTime }) … 指定した項目だけを書く */
export async function applyFreeze(store, targets, { nowIso, onProgress = () => {} }) {
  let done = 0, failed = 0
  for (const t of targets) {
    try {
      await store.update(t.id, {
        set: { total: t.total, axes: t.axes, scoreFrozenAt: nowIso, scoreFrozenBy: FROZEN_BY },
        remove: [], updateTime: t.updateTime,
      })
      done++; onProgress(t.id, 'ok')
    } catch (e) {
      failed++; onProgress(t.id, 'ng ' + String((e && e.message) || e).slice(0, 160))
    }
  }
  return { done, failed }
}

/* ---- 戻す ---------------------------------------------------------------------
   backups: 控え（書き換え前の文書）[{ id, data }]。current: いまの文書 Map(id → { data, updateTime })
   この道具が固定したままの文書だけ、足した項目を消す（控えに元の値があればその値に戻す）。 */
export function planRevert(backups, current) {
  const plan = [], skip = { gone: 0, notOurs: 0 }   // gone には、評価日を直して引っ越した文書（ID が変わった）も入る
  for (const b of backups) {
    const cur = current.get(b.id)
    if (!cur) { skip.gone++; continue }
    if (cur.data.scoreFrozenBy !== FROZEN_BY) { skip.notOurs++; continue }
    const set = {}, remove = []
    for (const k of FREEZE_FIELDS) {
      if (b.data && Object.prototype.hasOwnProperty.call(b.data, k)) set[k] = b.data[k]
      else remove.push(k)
    }
    plan.push({ id: b.id, set, remove, updateTime: cur.updateTime })
  }
  return { plan, skip }
}
export async function applyRevert(store, plan, { onProgress = () => {} } = {}) {
  let done = 0, failed = 0
  for (const p of plan) {
    try { await store.update(p.id, { set: p.set, remove: p.remove, updateTime: p.updateTime }); done++; onProgress(p.id, 'ok') }
    catch (e) { failed++; onProgress(p.id, 'ng ' + String((e && e.message) || e).slice(0, 160)) }
  }
  return { done, failed }
}

/* 固定したあとの確かめ: 固定した記録は、いまのアプリでも変える前と同じ点が出るか */
export function verifyFrozen(users, measurements) {
  const sexOf = new Map(users.map(u => [String(u.id), u.data ? u.data.sex : undefined]))
  let frozen = 0, mismatch = 0
  for (const d of measurements) {
    const m = d.data || {}
    if (m.scoreFrozenBy !== FROZEN_BY) continue
    frozen++
    const sex = sexOf.get(String(m.userId ?? ''))
    const old = legacyScoreOf(sex, m.values || {})
    const shown = resolveScore({ sex }, m.values || {}, { axes: m.axes, total: m.total })
    if (shown.total !== old.total || !sameAxes(shown.axes, old.axes)) mismatch++
  }
  return { frozen, mismatch }
}

/* ---- Firestore の REST（ADC）。既存の fix-stale-inbody-only.mjs と同じやり方 ---------- */
export function plain(f) {
  if (!f) return null
  if ('stringValue' in f) return f.stringValue
  if ('booleanValue' in f) return f.booleanValue
  if ('integerValue' in f) return Number(f.integerValue)
  if ('doubleValue' in f) return f.doubleValue
  if ('nullValue' in f) return null
  if ('timestampValue' in f) return f.timestampValue
  if ('arrayValue' in f) return (f.arrayValue.values || []).map(plain)
  if ('mapValue' in f) {
    const o = {}
    for (const [k, v] of Object.entries(f.mapValue.fields || {})) o[k] = plain(v)
    return o
  }
  return null
}
export function encode(v) {
  if (v === null || v === undefined) return { nullValue: null }
  if (typeof v === 'boolean') return { booleanValue: v }
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v }
  if (typeof v === 'string') return { stringValue: v }
  if (Array.isArray(v)) return { arrayValue: { values: v.map(encode) } }
  return { mapValue: { fields: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, encode(x)])) } }
}
const plainDoc = (doc) => Object.fromEntries(Object.entries(doc.fields || {}).map(([k, v]) => [k, plain(v)]))

export function restStore({ project, token, fetchFn = fetch }) {
  const BASE = `https://firestore.googleapis.com/v1/projects/${project}/databases/(default)/documents`
  const H = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', 'x-goog-user-project': project }
  return {
    /* 全件めくる。mask を渡すとその項目だけ読む（利用者は性別だけ。氏名は読まない） */
    async list(col, mask) {
      const out = []
      let pageToken = null
      do {
        const q = new URLSearchParams({ pageSize: '300' })
        if (pageToken) q.set('pageToken', pageToken)
        for (const m of (mask || [])) q.append('mask.fieldPaths', m)
        const res = await fetchFn(`${BASE}/${col}?${q}`, { headers: H })
        if (!res.ok) throw new Error(`${col} を読めませんでした（${res.status}）: ${(await res.text()).slice(0, 200)}`)
        const body = await res.json()
        for (const doc of body.documents || []) out.push({ id: doc.name.split('/').pop(), data: plainDoc(doc), updateTime: doc.updateTime, createTime: doc.createTime, raw: doc })
        pageToken = body.nextPageToken || null
      } while (pageToken)
      return out
    },
    /* 指定した項目だけを書く（updateMask）。読んだあとに変わっていたら断られる（updateTime）。
       文書が無ければ作らずに断られる（exists=true は updateTime と同時に付けられないので、updateTime が兼ねる）。 */
    async update(id, { set, remove, updateTime }) {
      const q = new URLSearchParams()
      const mask = [...Object.keys(set), ...remove]
      /* 項目の指定が無い PATCH は文書を丸ごと置き換える。絶対に送らない */
      if (!mask.length || mask.some(k => !FREEZE_FIELDS.includes(k))) throw new Error('書く項目の指定がおかしいので書きません')
      for (const k of mask) q.append('updateMask.fieldPaths', k)
      if (updateTime) q.set('currentDocument.updateTime', updateTime)
      else q.set('currentDocument.exists', 'true')
      const fields = Object.fromEntries(Object.entries(set).map(([k, v]) => [k, encode(v)]))
      const res = await fetchFn(`${BASE}/measurements/${encodeURIComponent(id)}?${q}`, { method: 'PATCH', headers: H, body: JSON.stringify({ fields }) })
      if (!res.ok) throw new Error(`${res.status} ${(await res.text()).slice(0, 160)}`)
    },
  }
}

/* ---- ここから下は、直接実行したときだけ動く（検査から import しても何も起きない） ---- */
export function parseArgs(argv) {
  /* 知らない引数・`--revert=場所` の形・値の無い引数は、取り違えのもとなので error にする（main は何もせずに止まる） */
  const out = { project: undefined, revert: null, before: undefined, askedWrite: false, error: '' }
  const takes = { '--project': 'project', '--revert': 'revert', '--before': 'before' }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--write') { out.askedWrite = true; continue }
    if (takes[a]) {
      const v = argv[++i]
      if (v === undefined || v === '' || v.startsWith('--')) { out.error = `${a} のあとに値がありません`; break }
      out[takes[a]] = v; continue
    }
    out.error = `知らない引数です: ${a}`; break
  }
  if (!out.error && out.before !== undefined && !Number.isFinite(Date.parse(out.before))) out.error = '--before の日時が読めません（例 2026-12-23T00:00:00+09:00）'
  if (!out.error && out.before !== undefined && Date.parse(out.before) > Date.now()) out.error = '--before に先の日時は指定できません'
  /* 書くのは --write と --project cruto-motion の両方があるときだけ。固定は --before も要る */
  if (!out.error && out.askedWrite && out.project === ALLOWED_PROJECT && out.revert === null && out.before === undefined) {
    out.error = '固定するには --before <ISO 日時>（配信より前の時刻。例 いまの時刻）が要ります'
  }
  out.write = !out.error && out.askedWrite && out.project === ALLOWED_PROJECT
  return out
}

async function main() {
  const a = parseArgs(process.argv.slice(2))
  if (a.error) { console.log(`★${a.error}。何もせずに止めます。`); process.exit(2) }
  const project = a.project || ALLOWED_PROJECT
  console.log(`プロジェクト: ${project}`)
  if (project !== ALLOWED_PROJECT) { console.log(`★${ALLOWED_PROJECT} 以外では動かしません。止めます。`); process.exit(2) }
  if (a.askedWrite && !a.write) { console.log(`★書くには --write と --project ${ALLOWED_PROJECT} の両方が要ります。何も書かずに止めます。`); process.exit(2) }
  console.log(a.write ? '★書き込みます' : '下見です（何も書きません）')

  let token
  try { token = execFileSync('gcloud', ['auth', 'application-default', 'print-access-token'], { encoding: 'utf8' }).trim() }
  catch { console.log('ADC が取れません。gcloud auth application-default login を先に実行してください。'); process.exit(1) }
  if (!token || token.length < 40) { console.log('ADC が取れません（期限切れの可能性）。'); process.exit(1) }
  const store = restStore({ project, token })

  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')
  const users = await store.list('users', ['sex'])
  const meas = await store.list('measurements')

  if (a.revert !== null) {
    const dir = resolve(a.revert)
    const file = join(dir, 'before.jsonl')
    if (!existsSync(file)) { console.log('控えが見つかりません: ' + file); process.exit(1) }
    const backups = readFileSync(file, 'utf8').split('\n').filter(Boolean).map(l => { const doc = JSON.parse(l); return { id: doc.name.split('/').pop(), data: plainDoc(doc) } })
    const current = new Map(meas.map(d => [d.id, d]))
    const { plan, skip } = planRevert(backups, current)
    console.log(`控え ${backups.length} 件 / 戻す対象 ${plan.length} 件 / 触らない: もうこの道具の点ではない ${skip.notOurs} 件・文書が無い ${skip.gone} 件`)
    if (skip.gone) console.log('  ※「文書が無い」には、固定のあとで評価日を直して文書が引っ越した記録が入ります。この道具では戻せません。')
    if (!a.write) { console.log('下見だけで終わりました。**何も書き込んでいません。**'); process.exit(0) }
    const logFile = join(dir, `revert-${stamp}.log`)
    writeFileSync(logFile, '', { mode: 0o600 })
    const r = await applyRevert(store, plan, { onProgress: (id, s) => appendFileSync(logFile, `${id}\t${s}\n`) })
    console.log(`戻しました: ${r.done} 件${r.failed ? ` / 失敗: ${r.failed} 件（${logFile} を見てください）` : ''}`)
    const after = await store.list('measurements')
    const left = backups.filter(b => { const c = after.find(d => d.id === b.id); return c && c.data.scoreFrozenBy === FROZEN_BY }).length
    console.log(`読み直し: 控えにある文書のうち、まだ固定の印が残っているもの ${left} 件`)
    process.exit(left === 0 && r.failed === 0 ? 0 : 1)
  }

  const { targets, report } = planFreeze(users, meas, { before: a.before })
  printReport(report)
  if (!targets.length) { console.log('固定するものはありません。'); process.exit(0) }
  if (!a.write) {
    console.log('\n下見だけで終わりました。**何も書き込んでいません。**')
    console.log(`固定するには --write --project ${ALLOWED_PROJECT} --before <ISO 日時> をつけてください（配信の前に 1 回だけ）。`)
    process.exit(0)
  }

  /* 書く前に、書き換え前の中身を控える（リポジトリの外・自分だけが読める） */
  const dir = join(homedir(), 'cruto-data-archive', `motion-score-freeze-${stamp}`)
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  chmodSync(dir, 0o700)
  const before = join(dir, 'before.jsonl'), logFile = join(dir, 'progress.log')
  writeFileSync(before, targets.map(t => JSON.stringify(t.raw)).join('\n') + '\n', { mode: 0o600 })
  writeFileSync(logFile, '', { mode: 0o600 })
  writeFileSync(join(dir, 'report.json'), JSON.stringify({ project, at: new Date().toISOString(), by: FROZEN_BY, report }, null, 2), { mode: 0o600 })
  const saved = readFileSync(before, 'utf8').split('\n').filter(Boolean).length
  if (saved !== targets.length) { console.log(`★控えの件数が合いません（${saved} / ${targets.length}）。書かずに止めます。`); process.exit(1) }
  console.log(`\n控えを保存しました: ${dir}（${saved} 件）`)

  let n = 0
  const r = await applyFreeze(store, targets, {
    nowIso: new Date().toISOString(),
    onProgress: (id, s) => { appendFileSync(logFile, `${id}\t${s}\n`); if (++n % 100 === 0) console.log(`  ${n} / ${targets.length} 件`) },
  })
  console.log(`固定しました: ${r.done} 件${r.failed ? ` / 失敗: ${r.failed} 件（${logFile} を見てください。もう一度流すと残りだけ書きます）` : ''}`)

  /* 読み直して確かめる（書いたつもりで終わらせない） */
  const after = await store.list('measurements')
  const again = planFreeze(users, after, { before: a.before })
  const v = verifyFrozen(users, after)
  console.log(`読み直し: まだ点の保存が無い対象 ${again.report.targets} 件 / 固定の印がある ${v.frozen} 件 / 固定した点が画面の点と合わない ${v.mismatch} 件`)
  console.log(`戻すとき: node scripts/freeze-past-scores.mjs --revert ${dir} --write --project ${ALLOWED_PROJECT}`)
  process.exit(again.report.targets === 0 && r.failed === 0 && v.mismatch === 0 ? 0 : 1)
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((e) => { console.log('止まりました: ' + String((e && e.message) || e)); process.exit(1) })
}
