/* 採点と空欄の決まり（2026-12-22）を、壊しに行く側から固定する（check-score-rule.mjs の続き）。
 *
 *   1) 全軸を測り、性別・生年月日がある人の点は、採点を変える前（main）と 1 点も変わらない
 *      → 変える前の式を、このファイルの中に「そのまま写したもの」と突き合わせる（約 14 万通り）
 *        ※製品側の legacyScoreOf は使わない（製品側の式と控えを同時に書き換えても気づけるように）
 *   2) 測っていない項目の扱い（空・空白だけ・「—」・全角数字・0・片側だけ）と、総合点の範囲
 *   3) 保存してある点をそのまま出す／出し直すの境目
 *   4) 行政提出用データ（78 列）: そろった人の行は 1 バイトも変わらない。
 *      変わってよい列（性別・生年月日・基本チェックリスト 1〜25・領域の合計・1-20）以外は、空欄のある人でも変わらない
 *      → 指紋は 2026-12-22 に main（a7002ee）で同じ作り物のデータを出力して取った値
 *   5) 問診: 未回答が混ざるときの判定（該当／非該当／未回答があります）を、総当たりの答え合わせで
 *   6) 空欄だらけの人で全画面・結果票・出力を描いて、「null」「NaN」「undefined」が出ない
 *
 * 実行: node scripts/run-check.mjs scripts/check-score-parity.mjs
 * ★本番には繋がらない。保存する関数は 1 つも呼ばない（採点・読み込みの変換・出力の組み立て・画面の描画だけ）。
 *   画面の描画は renderToStaticMarkup（useEffect は動かない＝読み込みも購読も起きない）。
 *   利用者は作り物（scripts/score-parity-fixture.mjs）。 */
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import D, { setUsers, replaceMunis, setYears } from '../src/data/engine.js'
import { scoreOf, resolveScore, axesOf, totalOf, hasValue, AXIS_IDS } from '../src/data/score.js'
import { toEngineUser, rescoreUser } from '../src/lib/realdata.js'
import { buildMeasurementDoc } from '../src/lib/db.js'
import { kclScore, kclJudgeLabel, kclUndecidedText, KCL_QUESTIONS, KCL_DOMAINS } from '../src/data/kihon.js'
import { commentFor, frailtyOf, radarFns } from '../src/lib/helpers.js'
import CsvExport, { buildExport } from '../src/screens/CsvExport.jsx'
import { StoreProvider } from '../src/store.jsx'
import Dashboard from '../src/screens/Dashboard.jsx'
import ImportScreen from '../src/screens/Import.jsx'
import CsvImport from '../src/screens/CsvImport.jsx'
import Roster from '../src/screens/Roster.jsx'
import Detail from '../src/screens/Detail.jsx'
import Analytics from '../src/screens/Analytics.jsx'
import Calendar from '../src/screens/Calendar.jsx'
import PdfExport from '../src/screens/PdfExport.jsx'
import SheetMaker from '../src/screens/SheetMaker.jsx'
import Techo from '../src/screens/Techo.jsx'
import TechoList from '../src/screens/TechoList.jsx'
import WalkIn from '../src/screens/WalkIn.jsx'
import Mobile from '../src/screens/Mobile.jsx'
import Staff from '../src/screens/Staff.jsx'
import MergeScreen from '../src/screens/Merge.jsx'
import Billing from '../src/screens/Billing.jsx'
import Certificate from '../src/screens/Certificate.jsx'
import Portal from '../src/screens/Portal.jsx'
import TechoBook from '../src/ui/techobook.jsx'
import { EditUserModal, EditMeasModal, EditKclModal } from '../src/modals/EditModals.jsx'
import { makeDocs, MUNIS, FULL_IDS, GOV_MAY_CHANGE, csvEsc, csvBytes, FULL as FX_FULL } from './score-parity-fixture.mjs'

const root = process.cwd()
const sha = (s) => createHash('sha256').update(s).digest('hex')
let pass = 0, fail = 0
const ok = (c, m) => { if (c) pass++; else { fail++; if (fail <= 60) console.log('  ✗ ' + m) } }
/* ★JSON.stringify は NaN・Infinity を null に、undefined を「無し」にしてしまう。
   そのまま比べると「null のはずが NaN」を見逃すので、区別できる形にしてから比べる */
const show = (x) => JSON.stringify(x, (k, v) => (typeof v === 'number' && !Number.isFinite(v) ? '#' + v : v === undefined ? '#undefined' : v))
const eq = (a, b, m) => ok(show(a) === show(b), `${m}（期待 ${show(b)} / 実際 ${show(a)}）`)
const clone = (x) => (x === undefined ? undefined : structuredClone(x))

/* ---- 採点を変える前（main a7002ee）の式。engine.js の axesOf と realdata.js の scoreOf をそのまま写した控え ----
   ★ここは直さない。製品側（score.js）を変えても、この控えは昔のまま残す。 */
const OLD_TH = {
  walk:  { M: [1.4, 1.0, 0.85, 0.7], F: [1.5, 1.1, 0.9, 0.75] },
  balance: { M: [3, 10, 25, 50], F: [3, 8, 20, 45] },
  grip:  { M: [26, 30, 34, 38], F: [16, 19, 22, 25] },
  mobility: { M: [12, 9, 7.5, 6], F: [13, 9.5, 8, 6.5] },
}
function oldScore4(t, v, low) {
  if (low) return v <= t[3] ? 5 : v <= t[2] ? 4 : v <= t[1] ? 3 : v <= t[0] ? 2 : 1
  return v >= t[3] ? 5 : v >= t[2] ? 4 : v >= t[1] ? 3 : v >= t[0] ? 2 : 1
}
function oldBmiScore(bmi) {
  const d = Math.abs(bmi - 22)
  return d <= 1.5 ? 5 : d <= 3 ? 4 : d <= 4.5 ? 3 : d <= 6.5 ? 2 : 1
}
function oldAxesOf(sex, v) {
  const bal = Math.max(v.balR, v.balL)
  const grip = Math.max(v.gripR, v.gripL)
  return {
    walk: oldScore4(OLD_TH.walk[sex], v.walk5 / 5, true),
    balance: oldScore4(OLD_TH.balance[sex], bal, false),
    grip: oldScore4(OLD_TH.grip[sex], grip, false),
    mobility: oldScore4(OLD_TH.mobility[sex], v.tug, true),
    body: oldBmiScore(v.bmi),
  }
}
function oldScoreOf(sex, v) {
  const vv = {
    walk5: v.walk5 ?? null, walk5max: v.walk5max ?? null,
    balR: v.balR ?? v.balL ?? null, balL: v.balL ?? v.balR ?? null,
    gripR: v.gripR ?? v.gripL ?? null, gripL: v.gripL ?? v.gripR ?? null,
    tug: v.tug ?? null, height: v.height ?? null, weight: v.weight ?? null,
    bmi: v.bmi ?? ((v.height && v.weight) ? Math.round((v.weight / Math.pow(v.height / 100, 2)) * 10) / 10 : null),
  }
  let axes, total
  try {
    axes = oldAxesOf(sex, vv)
    total = Math.round(((axes.walk + axes.balance + axes.grip + axes.mobility + axes.body) / 25) * 100)
  } catch {
    axes = { walk: 1, balance: 1, grip: 1, mobility: 1, body: 1 }; total = 0
  }
  return { values: vv, axes, total }
}

const BASE = { walk5: 4.2, walk5max: 3.1, balR: 30, balL: 12, gripR: 22, gripL: 20, tug: 7.5, height: 150, weight: 48 }
const WHO = (sex = 'F', birth = 1948) => ({ id: '90001', name: '検査', sex, birth, birthDate: birth + '/01/01' })
const load = (u, values, extra) => toEngineUser(clone(u), [{ _id: u.id + '_20241001', year: 2024, date: '2024/10/01', values: clone(values), ...(extra || {}) }]).meas[2024]

console.log('== 1. 全軸を測り、性別・生年月日がある人の点は、変える前と 1 点も変わらない ==')
{
  let n = 0, diff = 0
  const first = []
  /* stored: 保存してある点。無し／当時の式の点（読み取りの本登録が保存していた）／古くなった点 の 3 通りで見る */
  const cmp = (u, values, tag) => {
    const old = oldScoreOf(u.sex, values)
    const stale = oldScoreOf(u.sex, { ...values, gripR: 1, gripL: 1, tug: 99 })
    for (const stored of [null, { axes: old.axes, total: old.total }, { axes: stale.axes, total: stale.total }]) {
      const got = load(u, values, stored || undefined)
      n++
      const same = got.total === old.total && AXIS_IDS.every(k => got.axes[k] === old.axes[k]) && JSON.stringify(got.values) === JSON.stringify(old.values)
      if (!same) { diff++; if (first.length < 5) first.push(`${tag} ${u.sex} ${JSON.stringify(values)} 保存=${JSON.stringify(stored)} → 以前 ${old.total} ${JSON.stringify(old.axes)} / いま ${got.total} ${JSON.stringify(got.axes)}`) }
    }
    // 読み込みを通さない採点（保存・見本データが使う）も同じ
    const direct = scoreOf(u, values)
    n++
    if (direct.total !== old.total || AXIS_IDS.some(k => direct.axes[k] !== old.axes[k])) { diff++; if (first.length < 5) first.push(`${tag} scoreOf ${u.sex} ${JSON.stringify(values)}`) }
  }
  const eps = (xs) => [...new Set(xs.flatMap(x => [x - 0.1, x - 0.01, x, x + 0.01, x + 0.1]))].map(x => Math.round(x * 1000) / 1000)
  // しきい値ちょうど・その前後・0・負・極端に大きい値
  const walks = eps([3.5, 3.75, 4.25, 4.5, 5, 5.5, 7, 7.5]).concat([0, 0.1, 2.5, 13, 60, 9999, -1])
  const bals = eps([3, 8, 10, 20, 25, 45, 50]).concat([0, 60, 9999, -1])
  const grips = eps([16, 19, 22, 25, 26, 30, 34, 38]).concat([0, 0.5, 80, 9999, -1])
  const tugs = eps([6, 6.5, 7.5, 8, 9, 9.5, 12, 13]).concat([0, 2.8, 26, 9999, -1])
  const bmis = eps([15.5, 17.5, 19, 20.5, 22, 23.5, 25, 26.5, 28.5]).concat([5, 60])
  const bodies = bmis.map(b => [150, Math.round(b * 2.25 * 100) / 100]).concat([[150.4, 49.9], [139.5, 35.2], [181, 99.9], [100, 20], [220, 200]])
  // 軸ごと × 男女 × 年齢 40〜100（年齢は点に関わらない＝どの年齢でも同じ、を確かめる）
  for (const sex of ['M', 'F']) for (let age = 40; age <= 100; age += 10) {
    const u = WHO(sex, 2024 - age)
    for (const w of walks) cmp(u, { ...BASE, walk5: w }, '歩行')
    for (const b of bals) { cmp(u, { ...BASE, balR: b, balL: 0 }, '片足立ち'); cmp(u, { ...BASE, balR: null, balL: b }, '片足立ち 左だけ'); cmp(u, { ...BASE, balR: b, balL: null }, '片足立ち 右だけ') }
    for (const g of grips) { cmp(u, { ...BASE, gripR: g, gripL: 0 }, '握力'); cmp(u, { ...BASE, gripR: null, gripL: g }, '握力 左だけ'); cmp(u, { ...BASE, gripR: g, gripL: undefined }, '握力 右だけ') }
    for (const t of tugs) cmp(u, { ...BASE, tug: t }, 'TUG')
    for (const [hh, kg] of bodies) { cmp(u, { ...BASE, height: hh, weight: kg }, '体格'); cmp(u, { ...BASE, height: hh, weight: kg, bmi: Math.round(kg / (hh / 100) ** 2 * 10) / 10 }, '体格（BMI も保存済み）') }
  }
  // 0.01〜0.05 刻みの連続した値
  for (const sex of ['M', 'F']) {
    const u = WHO(sex)
    for (let i = 0; i <= 1500; i += 2) cmp(u, { ...BASE, walk5: i / 100 }, '歩行の連続')
    for (let i = 0; i <= 6500; i += 10) cmp(u, { ...BASE, balR: i / 100, balL: i / 200 }, '片足立ちの連続')
    for (let i = 0; i <= 6000; i += 10) cmp(u, { ...BASE, gripR: i / 100, gripL: i / 100 - 1 }, '握力の連続')
    for (let i = 0; i <= 3000; i += 5) cmp(u, { ...BASE, tug: i / 100 }, 'TUG の連続')
    for (let i = 2000; i <= 12000; i += 10) cmp(u, { ...BASE, weight: i / 100 }, '体重の連続')
    for (let i = 12000; i <= 20000; i += 20) cmp(u, { ...BASE, height: i / 100 }, '身長の連続')
  }
  // 境目どうしの組み合わせ
  const pickN = (xs, k) => xs.filter((_, i) => i % Math.ceil(xs.length / k) === 0)
  for (const sex of ['M', 'F']) {
    const u = { id: '90001', name: '検査', sex, birth: 1950, birthDate: '' } // 以前の「1950 年」が入っている既存の人
    for (const w of pickN(walks, 7)) for (const b of pickN(bals, 6)) for (const g of pickN(grips, 6)) for (const t of pickN(tugs, 6)) for (const [hh, kg] of pickN(bodies, 5))
      cmp(u, { walk5: w, balR: b, balL: b / 2, gripR: g, gripL: g - 1, tug: t, height: hh, weight: kg }, '組み合わせ')
  }
  // 文字で入っている数値・ばらばらの値
  let seed = 20261222; const R = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296)
  const r1 = (x) => Math.round(x * 10) / 10
  const asStr = (x) => (R() < 0.3 ? String(x) : x)
  for (let i = 0; i < 12000; i++) {
    const u = { id: '90001', name: '検査', sex: R() < 0.5 ? 'M' : 'F', birth: 1926 + Math.floor(R() * 60), birthDate: R() < 0.5 ? '1940/02/29' : '昭和15年3月1日' }
    cmp(u, { walk5: asStr(r1(R() * 14)), walk5max: asStr(r1(R() * 10)), balR: asStr(r1(R() * 62)), balL: asStr(r1(R() * 62)), gripR: asStr(r1(R() * 55)), gripL: asStr(r1(R() * 55)), tug: asStr(r1(R() * 28)), height: asStr(r1(120 + R() * 70)), weight: asStr(r1(25 + R() * 90)) }, 'ばらばらの値')
  }
  ok(n > 100000, `突き合わせの件数が少ない（${n}）`)
  /* ★レビューで見つかった 2 つ（2026-12-22）。どちらも変える前は点が出ていた
     ・性別あり・生年月日なし・全項目あり … 採点に生年月日は使わない。空でも同じ点
     ・BMI は入っているが身長か体重が無い … BMI の値があれば体格は測った扱い。同じ点 */
  for (const sex of ['M', 'F']) {
    for (const who of [{ id: '90001', name: '検査', sex }, { id: '90001', name: '検査', sex, birthDate: '—' }, { id: '90001', name: '検査', sex, birthDate: '', birth: null }]) {
      cmp(who, BASE, '生年月日なし')
      cmp(who, { ...BASE, walk5: 7.4, gripR: 16, gripL: 15.5, tug: 13 }, '生年月日なし')
    }
    for (const b of [15.4, 17.9, 21.3, 24.9, 28.6]) {
      cmp(WHO(sex), { ...BASE, height: null, weight: null, bmi: b }, 'BMI だけ（身長・体重なし）')
      cmp(WHO(sex), { ...BASE, height: null, bmi: b }, 'BMI あり・身長なし')
      cmp(WHO(sex), { ...BASE, weight: undefined, bmi: b }, 'BMI あり・体重なし')
    }
  }
  eq(diff, 0, `全軸を測った ${n} 通りのうち、変える前と点が違った数。例: ${first.join(' ／ ')}`)

  /* 読み取りの本登録（buildMeasurementDoc）が保存する点も、全軸そろっていれば変える前と同じ */
  let bd = 0
  for (const sex of ['M', 'F']) for (const w of pickN(walks, 9)) for (const t of pickN(tugs, 9)) {
    const fv = { ...BASE, walk5: String(w), tug: String(t) }
    const doc = buildMeasurementDoc({ id: '90001', sex, birth: 1948, venueCode: 17 }, fv, { year: 2024, date: '2024/10/01' })
    const old = oldScoreOf(sex, doc.values)
    if (doc.total !== old.total || AXIS_IDS.some(k => doc.axes[k] !== old.axes[k])) bd++
  }
  eq(bd, 0, '読み取りの本登録が保存する点が、変える前と違う組み合わせ')

  /* 同梱の見本データ（全員が全軸そろっている）も、変える前の式と同じ点 */
  let sd = 0, sn = 0
  for (const u of D.users) for (const m of Object.values(u.meas)) { sn++; const old = oldScoreOf(u.sex, m.values); if (old.total !== m.total || AXIS_IDS.some(k => old.axes[k] !== m.axes[k])) sd++ }
  ok(sn > 1000, `見本データの測定が少ない（${sn}）`)
  eq(sd, 0, `見本データ ${sn} 件のうち、変える前と点が違う件数`)
}

console.log('== 2. 測っていない項目の扱い・総合点の範囲 ==')
{
  /* 「入っていない」: null・undefined・空文字・空白だけ・「—」・全角数字・数字でない文字・真偽値・配列 */
  const BLANK = [null, undefined, '', ' ', '　', '—', '-', '４．２', 'abc', NaN, true, false, [], {}]
  for (const b of BLANK) ok(hasValue(b) === false, `入っていない扱いにならない値: ${JSON.stringify(b)}（${typeof b}）`)
  for (const v of [0, '0', 0.0, -1, 4.2, '4.2', ' 4.2 ', 9999]) ok(hasValue(v) === true, `入っている扱いにならない値: ${JSON.stringify(v)}`)
  for (const b of BLANK) {
    const tag = JSON.stringify(b) + '(' + typeof b + ')'
    eq(axesOf('F', { ...BASE, walk5: b }).walk, null, `歩行が ${tag} なのに点が付く`)
    eq(axesOf('F', { ...BASE, tug: b }).mobility, null, `TUG が ${tag} なのに点が付く`)
    eq(axesOf('F', { ...BASE, balR: b, balL: b }).balance, null, `片足立ちが左右とも ${tag} なのに点が付く`)
    eq(axesOf('F', { ...BASE, gripR: b, gripL: b }).grip, null, `握力が左右とも ${tag} なのに点が付く`)
    eq(axesOf('F', { ...BASE, height: b }).body, null, `身長が ${tag} なのに体格に点が付く`)
    eq(axesOf('F', { ...BASE, weight: b }).body, null, `体重が ${tag} なのに体格に点が付く`)
    // 片側だけ入っていれば、その値で採点する（入っていない側は無視する）
    eq(axesOf('F', { ...BASE, gripR: b, gripL: 20 }).grip, 3, `握力の右が ${tag}・左 20 のとき`)
    eq(axesOf('F', { ...BASE, balR: 30, balL: b }).balance, 4, `片足立ちの左が ${tag}・右 30 のとき`)
  }
  // 0 は測った結果（未測定ではない）
  eq(axesOf('F', { ...BASE, gripR: 0, gripL: 0 }).grip, 1, '握力 0')
  eq(axesOf('F', { ...BASE, balR: 0, balL: 0 }).balance, 1, '片足立ち 0')
  eq(axesOf('F', { ...BASE, balR: '0', balL: null }).balance, 1, '片足立ち "0"（文字）')
  // 軸を 1 つだけ測った
  for (const [k, v, ax] of [['walk5', 4.2, 'walk'], ['balR', 30, 'balance'], ['balL', 30, 'balance'], ['gripR', 22, 'grip'], ['gripL', 22, 'grip'], ['tug', 7.5, 'mobility']]) {
    const s = scoreOf(WHO(), { [k]: v })
    eq(AXIS_IDS.filter(a => s.axes[a] !== null), [ax], `${k} だけ測ったときに点が付く軸`)
    eq(s.total, Math.round((s.axes[ax] / 5) * 100), `${k} だけ測ったときの総合点`)
  }
  eq(scoreOf(WHO(), { height: 150 }).total, null, '身長だけで総合点が出る')
  eq(scoreOf(WHO(), { weight: 48 }).total, null, '体重だけで総合点が出る')
  eq(scoreOf(WHO(), { walk5max: 3.1 }).total, null, '採点に使わない項目だけで総合点が出る')
  eq(scoreOf(WHO(), null).total, null, '測定が無い（null）で落ちる・点が出る')
  eq(scoreOf(WHO(), undefined).total, null, '測定が無い（undefined）で落ちる・点が出る')
  eq(scoreOf(null, BASE).total, null, '利用者が無いときに落ちる・点が出る')
  eq(scoreOf(undefined, BASE).total, null, '利用者が無いときに落ちる・点が出る')

  /* 総合点は「無し（null）」か 20〜100 の整数。NaN・小数・範囲外にならない（どんな値が入っていても） */
  let seed = 7; const R = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296)
  const JUNK = [null, undefined, '', ' ', '—', '４', 'abc', NaN, Infinity, -Infinity, true, [], 0, '0', -5, 1e9, 0.001, '3.5', 7]
  const any = () => (R() < 0.5 ? JUNK[Math.floor(R() * JUNK.length)] : Math.round(R() * 1000) / 10)
  let bad = 0, sample = ''
  for (let i = 0; i < 40000; i++) {
    const v = { walk5: any(), walk5max: any(), balR: any(), balL: any(), gripR: any(), gripL: any(), tug: any(), height: any(), weight: any() }
    if (R() < 0.3) v.bmi = any()
    const u = { sex: ['M', 'F', '', null, '女', 'f'][Math.floor(R() * 6)], birth: [1948, null, 0, undefined][Math.floor(R() * 4)], birthDate: ['', '—', '1948/1/1', 'S23.1.1'][Math.floor(R() * 4)] }
    for (const s of [scoreOf(u, v), resolveScore(u, v, null), resolveScore(u, v, { axes: { walk: 5, balance: 1, grip: 1, mobility: 5, body: 1 }, total: 52 })]) {
      const t = s.total
      const axesOk = AXIS_IDS.every(k => s.axes[k] === null || [1, 2, 3, 4, 5].includes(s.axes[k]))
      const totalOk = t === null || (Number.isInteger(t) && t >= 20 && t <= 100)
      const consistent = s.kept || t === totalOf(s.axes)
      if (!axesOk || !totalOk || !consistent) { bad++; if (!sample) sample = JSON.stringify({ u, v, s }) }
    }
  }
  eq(bad, 0, '総合点・軸の点が決まりの範囲から外れた数。例: ' + sample)
  // 総合点の両端
  eq(totalOf({ walk: 1, balance: null, grip: null, mobility: null, body: null }), 20, '1 軸だけ・最低点')
  eq(totalOf({ walk: 5, balance: 5, grip: 5, mobility: 5, body: 5 }), 100, '5 軸・満点')
  eq(totalOf({ walk: 1, balance: 1, grip: 1, mobility: 1, body: 1 }), 20, '5 軸・最低点')
  eq(totalOf({}), null, '点が 1 つも無い')
  eq(totalOf(null), null, '点が無い（null）')
}

console.log('== 3. 保存してある点をそのまま出す／出し直すの境目 ==')
{
  const part = { ...BASE, tug: null }                    // TUG を測っていない
  const oldP = oldScoreOf('F', part)                     // 当時の式（TUG に 5 点）
  // 何も直していない過去の記録（当時の点が保存してある）→ 何度読み込んでも変わらない
  for (let i = 0; i < 3; i++) eq(load(WHO(), part, { axes: oldP.axes, total: oldP.total }).total, oldP.total, '保存してある過去の点が読み込みで変わった')
  // 測定値が文字で保存されていても同じ（型の違いで照合が外れない）
  eq(load(WHO(), { ...part, walk5: '4.2', balR: '30', gripR: '22.0', height: '150', weight: '48' }, { axes: oldP.axes, total: oldP.total }).total, oldP.total, '値が文字の記録で、保存してある点が変わった')
  // 左右の片方だけ保存されていた記録（過去データの取り込みは左右を埋めない）でも同じ
  const oneSide = { walk5: 4.2, balR: 30, gripL: 20, height: 150, weight: 48 }
  const oldO = oldScoreOf('F', oneSide)
  eq(load(WHO(), oneSide, { axes: oldO.axes, total: oldO.total }).total, oldO.total, '左右の片方だけの記録で、保存してある点が変わった')
  // 保存してある点の形が欠けている・壊れている → 落ちずに、いまの決まりで採点する
  for (const st of [{ axes: null, total: 88 }, { axes: {}, total: 88 }, { axes: { walk: 4 }, total: 88 }, { axes: oldP.axes, total: '88' }, { axes: oldP.axes, total: NaN }, { axes: oldP.axes }, { total: 88 }, { axes: 'x', total: 88 }]) {
    const got = load(WHO(), part, st)
    eq([got.total, got.axes.mobility], [scoreOf(WHO(), part).total, null], `保存してある点が ${JSON.stringify(st)} のとき`)
  }
  // 直したのに古い点が出続けない: 測定値を直した／性別を直した
  const u = toEngineUser({ id: '90001', name: '検査', sex: 'F', birth: 1948, birthDate: '1948/01/01' },
    [{ _id: '90001_20241001', year: 2024, date: '2024/10/01', values: { ...part, gripR: 30, gripL: 30 }, axes: oldP.axes, total: oldP.total }])
  ok(u.meas[2024].total !== oldP.total && u.meas[2024].axes.mobility === null, '測定値（握力）が直っているのに、直す前の点を出している')
  const u2 = toEngineUser({ id: '90001', name: '検査', sex: 'F', birth: 1948, birthDate: '1948/01/01' },
    [{ _id: '90001_20241001', year: 2024, date: '2024/10/01', values: { ...BASE, gripR: 30, gripL: 28 }, axes: oldScoreOf('F', { ...BASE, gripR: 30, gripL: 28 }).axes, total: oldScoreOf('F', { ...BASE, gripR: 30, gripL: 28 }).total }])
  const before = u2.meas[2024].total
  u2.sex = 'M'; rescoreUser(u2)
  eq(u2.meas[2024].total, oldScoreOf('M', { ...BASE, gripR: 30, gripL: 28 }).total, '性別を男に直したのに、女の基準の点のまま')
  ok(u2.meas[2024].total !== before, '（前提）この例は男女で点が違う')
  u2.sex = 'F'; rescoreUser(u2)
  eq(u2.meas[2024].total, before, '性別を元に戻したのに、点が元に戻らない')
  // 性別を消したら採点しない。入れ直したら元の点
  u2.sex = ''; rescoreUser(u2)
  eq(u2.meas[2024].total, null, '性別を消したのに点が残る')
  u2.sex = 'F'; rescoreUser(u2)
  eq(u2.meas[2024].total, before, '性別を入れ直したのに点が戻らない')
  // いまの決まりで保存した点（測っていない軸は null）は、読み直しても同じ
  for (const v of [part, { walk5: 4.2 }, { gripR: 0 }, {}, BASE]) {
    const now = scoreOf(WHO('M'), v)
    const back = load(WHO('M'), now.values, { axes: now.axes, total: now.total })
    eq([back.total, back.axes], [now.total, now.axes], `いまの決まりで保存した点が読み直しで変わる（${JSON.stringify(v)}）`)
  }
  // 採点できない人（性別なし）で保存した「点なし」は、性別を入れたら点が出る
  const blank = scoreOf({ sex: '' }, BASE)
  eq(blank.total, null, '（前提）性別なしは採点しない')
  eq(load(WHO(), blank.values, { axes: blank.axes, total: blank.total }).total, oldScoreOf('F', BASE).total, '性別を入れたあとも「点なし」のまま')
}

console.log('== 4. 行政提出用データ: そろった人は 1 バイトも変わらない・変わってよい列は決まった列だけ ==')
{
  /* 指紋は 2026-12-22 に main（a7002ee・採点を変える前）で同じデータを出力して取った値 */
  const GOLD = {
    govHeader: '1274fe88a140403e739d05483bf5beb7c1d295ee1b2e37a71e4db691fb5b9ee0',
    govFull: '04d8f34f076e783e695e1fe24f828753687f848d06e16a59b4593f1022da3782',
    govMasked: '08a9a9d956f2ea5ad3b8132843c248123433461ce9a3ee8356ffdebccb1f9546',
    std: '3:146a1a3194c5e35026caf28316dd089cb94af20e7a4e74cc2927f215290e7531',
    area: '3:1e1582cac1cc0582f9804e24e70d85d0b2af3ede94ce489a5bdf68639924922f',
    ctype: '1:23421813689d8da2d7933e4a2be294deed277dc02bd96a4d51bc7eaedef45789',
  }
  const savedUsers = D.users.slice(), savedMunis = clone(D.MUNIS)
  replaceMunis(clone(MUNIS))
  setUsers(makeDocs(KCL_QUESTIONS).map(([u, m]) => toEngineUser(clone(u), clone(m))))
  const st = (fmt) => ({ expYear: 2025, expScope: 'all', expWard: 'all', expFormat: fmt, expFrail: true, expKcl: true, expInbody: true, expAutoComment: false })
  const gov = buildExport(st('gov'))
  eq(gov.header.length, 78, '列数')
  eq(sha(gov.header.join('\n')), GOLD.govHeader, '列名・列順')
  eq(gov.rows.length, 9, '行数（同じ年度に 2 つの事業を受けた人は 2 行）')
  const fullRows = gov.rows.filter(r => FULL_IDS.includes(r[0]))
  eq(fullRows.length, 4, 'そろった人の行数')
  eq(sha(csvBytes(gov.header, fullRows)), GOLD.govFull, 'そろった人の行（BOM・改行・引用符を含めた全バイト）が、変える前と違う')
  const masked = gov.rows.map(r => r.map((c, j) => (GOV_MAY_CHANGE.includes(gov.header[j]) ? '' : c)))
  eq(sha(csvBytes(gov.header, masked)), GOLD.govMasked, '空欄のある人の行で、変わってよい列（性別・生年月日・基本チェックリスト）以外の列が変わった')
  ok(GOV_MAY_CHANGE.every(c => gov.header.includes(c)), '変わってよい列の名前が様式に無い')
  // 文字コード・BOM・改行・引用符
  const bytes = Buffer.from(csvBytes(gov.header, gov.rows), 'utf8')
  eq([bytes[0], bytes[1], bytes[2]], [0xEF, 0xBB, 0xBF], '先頭の BOM')
  ok(bytes.toString('utf8').endsWith('\r\n') && !/[^\r]\n/.test(bytes.toString('utf8').replace(/"[^"]*"/g, '')), '行の区切りが CRLF でない')
  ok(bytes.toString('utf8').includes('"備考, ""引用"" と\n改行"'), 'カンマ・引用符・改行を含む欄の囲み方が変わった')
  /* 画面の「ダウンロード」が、ここと同じ組み立て（BOM + CRLF + 末尾の改行・同じ引用符の付け方）のままであること */
  const src = readFileSync(join(root, 'src/screens/CsvExport.jsx'), 'utf8')
  ok(src.includes(`new Blob(['\\uFEFF' + lines.join('\\r\\n') + '\\r\\n'], { type: 'text/csv;charset=utf-8' })`), 'ダウンロードの組み立て（BOM・改行・文字コード）が変わった')
  ok(src.includes(`return /[",\\r\\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s`), '引用符の付け方が変わった')
  ok(src.includes(`const lines = [header, ...rows].map(r => r.map(esc).join(','))`), '行の組み立てが変わった')
  ok(csvEsc('a,b') === '"a,b"' && csvEsc('a"b') === '"a""b"' && csvEsc(0) === '0' && csvEsc(null) === '' && csvEsc(undefined) === '', '（検査側）引用符の付け方')
  // 出力の欄に null・undefined・NaN が入らない（空は空文字）
  for (const fmt of ['gov', 'std', 'seal', 'area', 'ctype']) for (const auto of [false, true]) {
    const ex = buildExport({ ...st(fmt), expAutoComment: auto, expMeasuredOnly: false })
    ex.rows.forEach((r, i) => r.forEach((c, j) => ok(c !== null && c !== undefined && !(typeof c === 'number' && !Number.isFinite(c)) && !/(^|[^A-Za-z])(null|undefined|NaN)($|[^A-Za-z])/.test(String(c)),
      `出力（${fmt}）${i + 1} 行目「${ex.header[j]}」に ${String(c)}`)))
    eq(ex.rows.every(r => r.length === ex.header.length), true, `出力（${fmt}）の行の列数が見出しと合わない`)
  }
  // ほかの書式も、そろった人の行は変わらない
  for (const fmt of ['std', 'area', 'ctype']) {
    const ex = buildExport(st(fmt))
    const idCol = ex.header.indexOf('参加者ID')
    const full = ex.rows.filter(r => FULL_IDS.includes(r[idCol]))
    eq(full.length + ':' + sha(full.map(r => r.map(csvEsc).join(',')).join('\r\n')), GOLD[fmt], `出力（${fmt}）のそろった人の行が、変える前と違う`)
  }
  // 変わってよい列の中身（決まりの表のとおり）
  const cell = (id, name) => gov.rows.find(r => r[0] === id)[gov.header.indexOf(name)]
  eq(cell('90011', '性別'), '', '性別なしの人の「性別」')
  eq(cell('90012', '生年月日'), '', '生年月日が「—」の人の「生年月日」')
  eq(cell('90012', '性別'), '女', '性別がある人の「性別」')
  eq([1, 2, 3, 4, 5, 16].map(n => cell('90011', '基本チェックリスト' + n)), ['', '', '', '', '', ''], '未回答の設問')
  eq([6, 7, 17, 25].map(n => cell('90011', '基本チェックリスト' + n)), [0, 0, 0, 0], '答えた設問')
  eq(cell('90011', '日常生活関連動作'), '', '1 問も答えていない領域')
  eq(cell('90011', '基本チェックリスト1-20'), 0, '一部を答えた人の No.1〜20 の合計（答えた分）')
  eq(cell('90013', '基本チェックリスト12'), '', 'BMI が無い人の No.12')
  eq(cell('90013', '低栄養状態'), 0, 'BMI が無い人の低栄養状態（No.11 は答えている）')
  eq(KCL_QUESTIONS.map(q => cell('90014', '基本チェックリスト' + q.no)).filter(c => c !== '').length, 1, '問診が全部未回答の人: 値が入るのは No.12（BMI から決まる）だけ')
  eq(cell('90014', '基本チェックリスト12'), 0, '問診が全部未回答でも、BMI があれば No.12 は決まる')
  eq(cell('90014', '基本チェックリスト1-20'), 0, '問診が全部未回答の人の No.1〜20（No.12 の分）')
  eq(cell('90015', '基本チェックリスト12'), '', '測定が無い人の No.12')
  setUsers(savedUsers); replaceMunis(savedMunis)
}

console.log('== 5. 問診: 未回答が混ざるときの判定（総当たりの答え合わせ） ==')
{
  /* 答え合わせの考え方: 未回答を全部 0 点にしても該当 → 「該当」。
     全部 1 点にしても非該当 → 「非該当」。どちらでもない → 「未回答があります」。
     判定そのもの（全部答えた場合）は変える前の式を写したもの */
  const judgeFull = (p) => {
    let f20 = 0; for (let n = 1; n <= 20; n++) f20 += p[n]
    if (f20 >= 10) return true
    for (const d of KCL_DOMAINS) {
      if (d.criterion === 'q16') { if (p[16] === 1) return true } else if (typeof d.criterion === 'number') { if (d.nos.reduce((s, n) => s + p[n], 0) >= d.criterion) return true }
    }
    return false
  }
  const fill = (p, x) => Object.fromEntries(Object.entries(p).map(([k, v]) => [k, v === null ? x : v]))
  let seed = 99; const R = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296)
  let bad = 0, sample = '', seen = { true: 0, false: 0, null: 0 }
  const tryOne = (pBlank, pHit) => {
    const raw = {}
    KCL_QUESTIONS.forEach(q => { if (q.pointOn === 'bmi') return; const r = R(); if (r < pBlank) return; const hit = R() < pHit; raw[q.no] = hit ? q.pointOn : (q.pointOn === 'yes' ? 'no' : 'yes') })
    const bmi = R() < 0.2 ? null : (R() < 0.3 ? 17 : 22)
    const kc = kclScore({ kcl: { 2025: { raw, date: '2025/10/01' } }, meas: { 2025: { values: { bmi } } } }, 2025)
    const p = {}
    KCL_QUESTIONS.forEach(q => { p[q.no] = q.pointOn === 'bmi' ? (bmi === null ? null : (bmi < 18.5 ? 1 : 0)) : (raw[q.no] ? (raw[q.no] === q.pointOn ? 1 : 0) : null) })
    const lo = judgeFull(fill(p, 0)), hi = judgeFull(fill(p, 1))
    const want = lo ? true : (hi ? null : false)
    seen[String(kc.target)]++
    const pointsOk = KCL_QUESTIONS.every(q => kc.points[q.no] === p[q.no])
    /* 未回答に数えるのは本人が答える 24 問だけ。No.12（BMI から出す）は別に bmiUnknown で持つ */
    const blanks = KCL_QUESTIONS.filter(q => q.pointOn !== 'bmi' && p[q.no] === null).map(q => q.no)
    const bmiOk = kc.bmiUnknown === (p[12] === null)
    const totalOk = kc.total === Object.values(p).reduce((a, b) => a + (b || 0), 0)
    const label = kclJudgeLabel(kc)
    const labelOk = label === (want === true ? '該当' : want === false ? '非該当' : (blanks.length ? '未回答があります' : '判定できません（身長・体重なし）'))
    if (!bmiOk || kc.target !== want || !pointsOk || !totalOk || !labelOk || JSON.stringify(kc.unanswered) !== JSON.stringify(blanks)) { bad++; if (!sample) sample = JSON.stringify({ raw, bmi, got: kc.target, want }) }
    // 全部答えた人（BMI あり）は、未回答なし・判定は true / false のどちらか
    if (!blanks.length && p[12] !== null) ok(kc.target === judgeFull(p), '全部答えた人の判定が、変える前の式と違う')
  }
  for (const pBlank of [0, 0.03, 0.1, 0.3, 0.6, 0.9]) for (const pHit of [0, 0.1, 0.3, 0.5, 0.8]) for (let i = 0; i < 700; i++) tryOne(pBlank, pHit)
  eq(bad, 0, '判定が答え合わせと違う件数。例: ' + sample)
  ok(seen.true > 500 && seen.false > 500 && seen.null > 500, `3 通りの判定をどれも十分に通っていない（${JSON.stringify(seen)}）`)

  /* 領域ごとの境目を名指しで */
  const allNo = {}; KCL_QUESTIONS.forEach(q => { if (q.pointOn !== 'bmi') allNo[q.no] = q.pointOn === 'yes' ? 'no' : 'yes' })
  const hit = (no) => KCL_QUESTIONS.find(q => q.no === no).pointOn
  const J = (raw, bmi = 22) => kclScore({ kcl: { 2025: { raw, date: null } }, meas: { 2025: { values: { bmi } } } }, 2025).target
  const withHits = (nos, blanks = []) => { const r = { ...allNo }; nos.forEach(n => { r[n] = hit(n) }); blanks.forEach(n => { delete r[n] }); return r }
  // 運動器（5 問中 3 問で該当）
  eq(J(withHits([6, 7, 8])), true, '運動器 3 問該当')
  eq(J(withHits([6, 7])), false, '運動器 2 問該当・未回答なし')
  eq(J(withHits([6, 7], [8])), null, '運動器 2 問該当・1 問未回答（未回答しだいで届く）')
  eq(J(withHits([6], [8])), false, '運動器 1 問該当・1 問未回答（届かない）')
  eq(J(withHits([6], [8, 9])), null, '運動器 1 問該当・2 問未回答（届く）')
  eq(J(withHits([6, 7, 8], [9, 10])), true, '運動器: 答えた分だけで基準を満たす')
  // 栄養（2 問とも該当。No.12 は BMI）
  eq(J(withHits([11]), 17), true, '栄養: 体重減少あり・BMI 18.5 未満')
  eq(J(withHits([11]), 18.5), false, '栄養: BMI ちょうど 18.5 は該当しない')
  eq(J(withHits([11]), 18.4), true, '栄養: BMI 18.4')
  eq(J(withHits([11]), null), null, '栄養: 体重減少あり・BMI が無い（決められない）')
  eq(J(withHits([]), null), false, '栄養: 体重減少なし・BMI が無い（届かない）')
  eq(J(withHits([], [11]), 17), null, '栄養: No.11 未回答・BMI 18.5 未満')
  eq(J(withHits([], [11]), 22), false, '栄養: No.11 未回答・BMI は普通（届かない）')
  // 口腔（3 問中 2 問）
  eq(J(withHits([13, 14])), true, '口腔 2 問該当')
  eq(J(withHits([13], [14])), null, '口腔 1 問該当・1 問未回答')
  eq(J(withHits([], [14])), false, '口腔 0 問該当・1 問未回答（届かない）')
  eq(J(withHits([], [14, 15])), null, '口腔 0 問該当・2 問未回答')
  // 閉じこもり（No.16 だけで決まる）
  eq(J(withHits([16])), true, '閉じこもり: No.16 該当')
  eq(J(withHits([17])), false, '閉じこもり: No.17 だけ該当（該当にならない）')
  eq(J(withHits([], [16])), null, '閉じこもり: No.16 未回答')
  eq(J(withHits([], [17])), false, '閉じこもり: No.17 未回答（判定に関わらない）')
  // 認知（3 問中 1 問）
  eq(J(withHits([19])), true, '認知 1 問該当')
  eq(J(withHits([], [20])), null, '認知 0 問該当・1 問未回答')
  // うつ（5 問中 2 問）
  eq(J(withHits([21, 25])), true, 'うつ 2 問該当')
  eq(J(withHits([21])), false, 'うつ 1 問該当・未回答なし')
  eq(J(withHits([21], [22])), null, 'うつ 1 問該当・1 問未回答')
  eq(J(withHits([], [22])), false, 'うつ 0 問該当・1 問未回答（届かない）')
  // 日常生活（基準なし）: 全部未回答でも、No.1〜20 の合計にしか関わらない
  eq(J(withHits([], [1, 2, 3, 4, 5])), false, '日常生活 5 問が未回答（ほかは全部非該当。合計 10 点に届かない）')
  // No.1〜20 の合計（10 点で該当）。領域の基準に掛からない組み合わせで 10 点: 日常 5 + 運動 2 + 口腔 1 + 閉じこもり(No.17) 1 + 栄養 1 = 10
  const ten = [1, 2, 3, 4, 5, 6, 7, 13, 17, 11]
  eq(J(withHits(ten)), true, 'No.1〜20 の合計がちょうど 10 点')
  eq(J(withHits(ten.slice(0, 9))), false, 'No.1〜20 の合計が 9 点・未回答なし')
  eq(J(withHits(ten.slice(0, 9), [11])), null, 'No.1〜20 の合計が 9 点・1 問未回答')
  eq(J(withHits(ten.slice(0, 8), [11])), false, 'No.1〜20 の合計が 8 点・1 問未回答（届かない）')
  // うつ（No.21〜25）は合計 10 点の判定に入らない
  eq(J(withHits(ten.slice(0, 9).concat([21]))), false, 'No.21 を足しても No.1〜20 の合計には入らない')
  // 記録が無い・回答の入れ物が壊れている
  eq(kclScore({ kcl: {}, meas: {} }, 2025), null, '問診の記録が無い')
  eq(kclJudgeLabel(null), '', '問診の記録が無いときの表示')
  for (const raw of [undefined, null, {}, { 1: 'はい', 2: true, 3: '', 4: 'YES' }]) {
    const kc = kclScore({ kcl: { 2025: { raw } }, meas: {} }, 2025)
    eq([kc.target, kc.total, kc.unanswered.length, kc.bmiUnknown], [null, 0, 24, true], `回答が ${JSON.stringify(raw)} のとき（はい/いいえ 以外は未回答）`)
  }
}

console.log('== 5b. 性別の書き方のゆれ・No.12 の扱い（レビューで見つかったもの） ==')
{
  /* 台帳の性別が 'M' / 'F' ちょうどでない人。変える前は「'M' でなければ女」と出していた。
     読むときに寄せる（台帳の値は書き換えない）。寄せられない文字は空（女と決めつけない） */
  const mainLabel = (sx) => (sx === 'M' ? '男' : '女') // 変える前の出し方（CsvExport の「性別」は u.sexLabel）
  const savedUsers = D.users.slice()
  for (const raw of ['F', '女', '女性', 'f', 'F ', ' F', 'Ｆ', 'female', 'Female']) {
    const doc = { id: '90021', name: '検査', sex: raw }
    const before = JSON.stringify(doc)
    const eu = toEngineUser(doc, [{ _id: '90021_20251001', year: 2025, date: '2025/10/01', values: clone(BASE) }])
    eq([eu.sex, eu.sexLabel], ['F', mainLabel(raw)], `性別「${raw}」の読み方（変える前と同じ「女」）`)
    eq(eu.meas[2025].total, oldScoreOf('F', BASE).total, `性別「${raw}」の人が採点されない`)
    eq(JSON.stringify(doc), before, `性別「${raw}」を読むときに、台帳の値を書き換えた`)
    setUsers([eu])
    for (const fmt of ['gov', 'std', 'area']) {
      const ex = buildExport({ expYear: 2025, expScope: 'all', expWard: 'all', expFormat: fmt })
      eq(ex.rows[0][ex.header.indexOf('性別')], mainLabel(raw), `出力（${fmt}）の「性別」が変える前と違う（台帳の値「${raw}」）`)
    }
  }
  /* 男の書き方のゆれ。変える前は 'M' ちょうど以外を「女」と出していた（誤り）。いまは「男」 */
  for (const raw of ['M', '男', '男性', 'm', 'M ', 'Ｍ', 'male']) {
    const eu = toEngineUser({ id: '90022', name: '検査', sex: raw }, [{ _id: '90022_20251001', year: 2025, date: '2025/10/01', values: clone(BASE) }])
    eq([eu.sex, eu.sexLabel, eu.meas[2025].total], ['M', '男', oldScoreOf('M', BASE).total], `性別「${raw}」の読み方`)
  }
  for (const raw of ['', null, undefined, '?', '不明', 'x', 0, 1, true]) {
    const eu = toEngineUser({ id: '90023', name: '検査', sex: raw }, [{ _id: '90023_20251001', year: 2025, date: '2025/10/01', values: clone(BASE) }])
    eq([eu.sex, eu.sexLabel, eu.meas[2025].total], ['', '', null], `読めない性別（${JSON.stringify(raw)}）を女・男と決めつけた`)
  }
  setUsers(savedUsers)
  /* No.12（BMI から出す設問）は「未回答」に数えない。判定できないときは別の文で出す */
  const all = Object.fromEntries(KCL_QUESTIONS.filter(q => q.pointOn !== 'bmi').map(q => [q.no, q.no === 11 ? 'yes' : (q.pointOn === 'yes' ? 'no' : 'yes')]))
  const kc = kclScore({ kcl: { 2025: { raw: all } }, meas: { 2025: { values: { bmi: null } } } }, 2025)
  eq([kc.unanswered.length, kc.bmiUnknown, kc.target, kc.points[12]], [0, true, null, null], '全部答えたが身長・体重が無い人（No.11 が該当 → 低栄養は No.12 しだい）')
  eq(kclJudgeLabel(kc), '判定できません（身長・体重なし）', '全部答えた人に「未回答があります」と出る')
  eq(kclUndecidedText(kc), '身長・体重が無いため No.12 を判定できません', '画面に出す理由')
  const kc2 = kclScore({ kcl: { 2025: { raw: { ...all, 1: undefined, 11: 'no' } } }, meas: { 2025: { values: { bmi: null } } } }, 2025)
  eq([kc2.unanswered, kc2.bmiUnknown], [[1], true], '未回答の一覧に No.12 が混ざっている')
  for (const p of ['src/screens/Detail.jsx', 'src/screens/PdfExport.jsx']) ok(/kclUndecidedText/.test(readFileSync(join(root, p), 'utf8')), p + ' が未回答の数を自前で書いている（No.12 を分けて出さない）')
}

console.log('== 6. 空欄だらけの人でも、画面・結果票・出力に「null」「NaN」「undefined」が出ない ==')
{
  const savedUsers = D.users.slice(), savedMunis = clone(D.MUNIS), savedYears = D.YEARS.slice()
  const Y = D.CUR
  const ans = (fn) => Object.fromEntries(KCL_QUESTIONS.filter(q => q.pointOn !== 'bmi').map(q => [q.no, fn(q)]).filter(([, v]) => v))
  const base = { ward: 'い地区', muni: 'm1', muniName: 'ま市', region: 'あ圏域' }
  const mk = (id, date, values, extra = {}) => ({ _id: id + '_' + date.replace(/\//g, ''), userId: id, year: +date.slice(0, 4), date, values, ...extra })
  const oldP = oldScoreOf('F', { ...BASE, tug: null })
  const list = [
    [{ id: '90001', name: '検査 一', kana: 'ケンサ イチ', sex: 'F', birth: 1948, birthDate: '1948/01/01', ...base }, [mk('90001', (Y - 1) + '/10/01', BASE, { kclAnswers: ans(() => 'no') }), mk('90001', Y + '/10/01', BASE, { kclAnswers: ans(() => 'yes') })]],
    [{ id: '90002', name: '検査 二', kana: '', ...base }, [mk('90002', Y + '/10/01', BASE)]],                                                    // 性別・生年月日なし
    [{ id: '90003', name: '検査 三', kana: 'ケンサ', sex: 'F', birth: 1940, birthDate: '1940/2/29', ...base }, []],                              // 測定が 1 つも無い
    [{ id: '90004', name: '検査 四', kana: 'ケンサ', sex: 'M', birth: 1940, birthDate: '1940/2/29', ...base }, [mk('90004', Y + '/10/01', {}, { kclAnswers: {} })]], // 値が全部空・問診が全部未回答
    [{ id: '90005', name: '検査 五', kana: 'ケンサ', sex: '', birthDate: '—', ...base }, [mk('90005', (Y - 1) + '/10/01', { gripR: 0 }), mk('90005', Y + '/10/01', { walk5: 3 }, { kclAnswers: ans(q => (q.no < 10 ? 'yes' : null)) })]],
    [{ id: '90006', name: '検査 六', kana: 'ケンサ', sex: 'F', birth: 1950, birthDate: '', ...base }, [mk('90006', (Y - 1) + '/10/01', { ...BASE, tug: null }), mk('90006', Y + '/10/01', { walk5: 4.2, height: 150 }, { kclAnswers: ans(() => 'no') })]],
    // 極端に長い氏名・全角半角とスペースの混在・和暦の生年月日・同じ年度に 2 回（終了時は身長体重なし）
    [{ id: '90007', name: '検　査 七'.repeat(30), kana: 'ｹﾝｻ　 ナナ', sex: 'M', birth: 1930, birthDate: '昭和5年2月29日', ...base, ward: 'ろ地区' }, [mk('90007', Y + '/06/01', BASE, { program: 'cType' }), mk('90007', Y + '/09/01', { ...BASE, height: null, weight: null }, { program: 'cType' })]],
    [{ id: '90008', name: '検査 八', kana: 'ケンサ', sex: 'F', birthDate: '1944/4/1', ...base }, [{ _id: '90008_' + Y, userId: '90008', year: Y, date: null, inbodyOnly: true, inbody: { smi: 6.1 }, kclAnswers: {} }]],
    // 生年月日なし・当時の式の点が保存してある
    [{ id: '90009', name: '検査 九', kana: 'ケンサ', sex: 'F', ...base }, [mk('90009', Y + '/10/01', { ...BASE, tug: null }, { axes: oldP.axes, total: oldP.total })]],
  ].map(([u, m]) => toEngineUser(u, m))
  replaceMunis([{ id: 'm1', name: 'ま市', region: 'あ圏域', tel: '', venues: [[900, 'い地区'], [901, 'ろ地区']] }])
  setYears(list.flatMap(u => u.series.map(r => r.year)))
  const SCREENS = { 'ダッシュボード': Dashboard, '取り込み': ImportScreen, '当日受付': WalkIn, '利用者情報取り込み': CsvImport, 'カレンダー': Calendar, '用紙作成': SheetMaker,
    '手帳一覧': TechoList, '手帳作成': Techo, '利用者台帳': Roster, '重複の確認・統合': MergeScreen, '用紙アップロード': Mobile, '集計分析': Analytics, 'PDF 出力': PdfExport,
    'CSV 出力': CsvExport, '請求突き合わせ': Billing, '卒業証書': Certificate, '個人詳細': Detail, '職員管理': Staff }
  const text = (html) => html.replace(/<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ').replace(/&[a-z#0-9]+;/g, ' ')
  const BAD = /(?<![A-Za-z])(null|NaN|undefined|Infinity)(?![A-Za-z])|\[object Object\]/
  const ATTR = /="[^"]*\b(NaN|undefined|null)\b[^"]*"/
  let n = 0
  const draw = (label, comp, initial, props) => {
    n++
    try {
      const html = renderToStaticMarkup(h(StoreProvider, { initial }, h(comp, props || null)))
      const t = text(html), m = t.match(BAD), a = html.match(ATTR)
      ok(!m, `${label}: 画面の文字に「${m && m[0]}」が出ている …${m ? t.slice(Math.max(0, m.index - 40), m.index + 30).replace(/\s+/g, ' ') : ''}…`)
      ok(!a, `${label}: グラフなどの属性に ${a && a[0].slice(0, 80)}`)
      return t
    } catch (e) { ok(false, `${label}: 画面が落ちる → ${e.message.split('\n')[0]}`); return '' }
  }
  for (const u of list) {
    setUsers([u, ...list.filter(x => x.id !== u.id)])
    for (const [name, C] of Object.entries(SCREENS)) draw(`${name}（${u.id} が先頭）`, C, { detId: u.id, pdfUser: u.id, pdfYear: Y, pdfMuni: 'm1', anaYear: Y, expYear: Y, shMuni: 'm1', regMuni: 'm1', csvMuni: 'm1', evMuni: 'm1' })
    for (const metric of ['total', 'walk5', 'gripR', 'tug', 'bmi']) draw(`個人詳細 ${u.id}（推移 ${metric}）`, Detail, { detId: u.id, detMetric: metric })
    for (const yy of [Y, Y - 1]) for (const mode of ['single', 'muni', 'date']) draw(`結果票 ${u.id}（${mode}・${yy}）`, PdfExport, { pdfMode: mode, pdfUser: u.id, pdfYear: yy, pdfMuni: 'm1', pdfDate: yy + '1001' })
    draw(`電子手帳 ${u.id}`, Portal, {}, { user: u, onSignOut: () => {} })
    /* 手帳の中身（からだの記録の表）は読み込みが済んでから出るので、読み込み済みの形を直接渡して描く */
    for (const large of [false, true]) draw(`手帳の中身 ${u.id}`, TechoBook, {}, { u, techo: { goal: '', interests: [], logs: [], portal: null }, large, onSaveProfile: () => {}, onAddLog: () => {}, onDeleteLog: () => {} })
    draw(`手帳一覧から開く ${u.id}`, TechoList, { tlId: u.id })
    // 手帳作成: その方 1 名分／台帳から印字（1 名 1 冊）
    draw(`手帳作成 ${u.id}（1 名分）`, Techo, { thUser: u.id, thKind: 'record' })
    draw(`手帳作成（台帳から印字・${u.id} が先頭）`, Techo, { thKind: 'record', thName: 'print', thMuni: 'm1' })
    draw(`基本情報の編集 ${u.id}`, EditUserModal, { editUser: u.id })
    if (u.series[0]) draw(`測定の編集 ${u.id}`, EditMeasModal, { editMeas: { id: u.id, year: u.series[0].year, key: u.series[0].key } })
    draw(`問診の編集 ${u.id}`, EditKclModal, { editKcl: { id: u.id, year: Y } })
  }
  setUsers(list)
  for (const f of ['gov', 'std', 'seal', 'area', 'ctype']) for (const yy of [Y, Y - 1]) draw(`CSV 出力（${f}・${yy}）`, CsvExport, { expFormat: f, expYear: yy, expMeasuredOnly: false, expAutoComment: true })
  for (const unit of ['ward', 'region', 'muni']) for (const item of ['gripR', 'walk5', 'total']) draw(`集計分析（${unit}・${item}）`, Analytics, { anaUnit: unit, anaItem: item, anaYear: Y })
  // 採点できる人が 1 人もいない（平均が出せない）
  setUsers(list.filter(u => ['90002', '90003', '90004', '90005'].includes(u.id)))
  for (const [name, C] of Object.entries(SCREENS)) draw(`${name}（採点できる人が 0 人）`, C, { pdfMuni: 'm1', anaYear: Y })
  const a0 = D.agg(() => true, Y)
  eq([a0.total, ...AXIS_IDS.map(k => a0.axes[k])], [null, null, null, null, null, null], '採点できる人が 0 人のときの平均（0 や NaN を出さない）')
  // 0 人（個人詳細は開く相手が居ないので対象外。台帳が空のときは一覧から開けない）
  setUsers([])
  for (const [name, C] of Object.entries(SCREENS)) if (C !== Detail) draw(`${name}（0 人）`, C, {})
  const z = D.agg(() => true, Y)
  eq([z.count, z.total, z.axes.walk, z.cols.walk5], [0, null, null, null], '0 人のときの平均')
  ok(n > 300, `描いた画面の数が少ない（${n}）`)

  /* 言葉の中身: 採点しない人には理由を出す・測っていない軸は「未測定」・年齢は「null 歳」にしない */
  setUsers(list)
  const d2 = draw('個人詳細 90002', Detail, { detId: '90002' })
  ok(/性別を入れてください/.test(d2) && /生年月日を入れてください/.test(d2), '性別・生年月日が無い人の個人詳細に「入れてください」が出ていない')
  ok(/未測定/.test(d2), '採点しない人の個人詳細に「未測定」が出ていない')
  ok(!/\d+\s*歳/.test(d2.slice(0, d2.indexOf('基本情報') > 0 ? d2.indexOf('基本情報') : 400)), '生年月日が無い人に年齢が出ている')
  const p2 = draw('結果票 90002', PdfExport, { pdfMode: 'single', pdfUser: '90002', pdfYear: Y, pdfMuni: 'm1' })
  ok(/性別を入れてください/.test(p2) && /未測定/.test(p2), '性別・生年月日が無い人の結果票に「入れてください」「未測定」が出ていない')
  const d6 = draw('個人詳細 90006', Detail, { detId: '90006' })
  ok(/未測定/.test(d6), '一部だけ測った人の個人詳細に「未測定」が出ていない')
  // 所見文・フレイル・レーダーは、点や値が無くても落ちない・測っていない軸に触れない
  for (const ax of [null, undefined, {}, { walk: null, balance: null, grip: null, mobility: null, body: null }]) {
    ok(typeof commentFor({}, { axes: ax }, null) === 'string' && typeof commentFor({}, { axes: ax }, { axes: ax }) === 'string', `点が ${JSON.stringify(ax)} の記録の所見文で落ちる`)
    eq(radarFns((i, r) => `${i},${r}`, 100).poly(ax), '', `点が ${JSON.stringify(ax)} のレーダー`)
  }
  ok(!/null|NaN|undefined/.test(commentFor({}, { axes: { walk: 5, balance: null, grip: null, mobility: null, body: null } }, { axes: { walk: null, balance: 3, grip: null, mobility: null, body: null } })), '前回と今回で測った軸が重ならないときの所見文')
  for (const sex of ['', null, undefined, '女']) eq(frailtyOf({ sex, meas: { 2025: { values: { gripR: 10, gripL: 10 } } } }, 2025).hits.grip, false, `性別が ${JSON.stringify(sex)} の人の握力を判定している`)
  ok(frailtyOf({ sex: 'F', meas: { 2025: { values: {} } } }, 2025) !== undefined, '値が空の記録のフレイル判定で落ちる')
  setUsers(savedUsers); replaceMunis(savedMunis); setYears(savedYears)
}

console.log(`\ncheck-score-parity: ${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
