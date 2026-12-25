import D from '../data/engine.js'

// 年度 → 元号表記。一覧に無い年度（新しい年度など）も計算で出す
export const eraOf = (y) => D.ERA[y] || D.eraLabel(y)

export const fmtD = (v, dec) => D.fmt(v, dec)

/* 'YYYY/MM/DD' → '2026年9月17日'。年度の表示に評価日を併記するために使う。
   年度だけを出すと「2026年2月なのに令和7年度」が誤りに見えるため、元の日付を必ず並べる。 */
export const jpDate = (ds) => {
  const m = String(ds || '').match(/(\d{4})\D+(\d{1,2})\D+(\d{1,2})/)
  return m ? `${+m[1]}年${+m[2]}月${+m[3]}日` : String(ds || '')
}

/* バッチID(例: 20260915-ab12x)から「用紙を撮影した日」を取り出す。読めなければ今日。
   評価日はこの撮影日を使う。取り込んだ日を使うと、後日まとめて取り込んだときに
   実際の測定日とずれる（2026/09/15 に測った 6 名が 9/17 で記録されていた）。 */
export function batchDate(batchId) {
  const m = String(batchId || '').match(/^(\d{4})(\d{2})(\d{2})/)
  if (m) return `${m[1]}/${m[2]}/${m[3]}`
  const d = new Date()
  return `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}`
}

// 前回比の表示テキストと色（better: 'low' | 'high' | 'none'）
export function deltaOf(cur, prev, dec, better) {
  if (cur === null || cur === undefined || prev === null || prev === undefined) return { txt: '—', fg: 'var(--fg-4)' }
  const d = Math.round((cur - prev) * 10) / 10
  const txt = (d > 0 ? '+' : '') + fmtD(d, dec)
  if (d === 0) return { txt: '±0', fg: 'var(--fg-3)' }
  if (better === 'none') return { txt, fg: 'var(--fg-3)' }
  const good = better === 'low' ? d < 0 : d > 0
  return { txt, fg: good ? 'var(--success-700)' : 'var(--danger-700)' }
}

// '2025/09/24' → '9/24（水）'
export function mdw(ds) {
  const m = String(ds || '').match(/(\d{4})\/(\d{1,2})\/(\d{1,2})/)
  if (!m) return String(ds || '')
  const dt = new Date(+m[1], +m[2] - 1, +m[3])
  return (+m[2]) + '/' + (+m[3]) + '（' + '日月火水木金土'[dt.getDay()] + '）'
}

export function addDays(ds, n) {
  const m = ds.split('/').map(Number)
  const dt = new Date(m[0], m[1] - 1, m[2] + n)
  return dt.getFullYear() + '/' + String(dt.getMonth() + 1).padStart(2, '0') + '/' + String(dt.getDate()).padStart(2, '0')
}

// ---- chart geometry ---------------------------------------------------------
export function linePts(series, years, x0, x1, vTop, vBot, yTop, yBot) {
  const n = years.length
  const xs = (i) => x0 + (n > 1 ? (i * (x1 - x0)) / (n - 1) : 0)
  const ys = (v) => yTop + ((vTop - v) * (yBot - yTop)) / (vTop - vBot)
  return series.filter(p => p.v !== null && p.v !== undefined).map(p => {
    const i = years.indexOf(p.year)
    return { x: Math.round(xs(i)), y: Math.round(Math.max(yTop - 6, Math.min(yBot + 4, ys(p.v)))), v: p.v, year: p.year }
  })
}
export const pathOf = (pts) => (pts.length ? pts.map((p, i) => (i ? 'L' : 'M') + p.x + ' ' + p.y).join(' ') : '')
export const dotsOf = (pts) => pts.map(p => ({ x: p.x, y: p.y, ly: p.y < 34 ? p.y + 18 : p.y - 9, v: p.v, year: p.year }))

// 値域を自動決定してポリラインを作る。
// 縦軸の目盛りは「きりのいい値」（10/5/2/1、狭い範囲のみ 0.5/0.1）に揃えて整数表示にする。
/* 測定を「測定日順の配列」で取り出す。
   実データ(Firestore)は 1 測定 = 1 ドキュメントなので u.series をそのまま使う。
   公開デモ(シード)には series が無いため、年度キーの meas から組み立てる。
   同じ年度に複数回測っていても、ここでは全部が別の要素として並ぶ。 */
export function seriesOf(u) {
  if (!u || !u.meas) return []
  const arr = Array.isArray(u.series) ? u.series.slice() : []
  const have = new Set(arr.map(r => r.key))
  // series に載っていない年度キーの測定（公開デモのシード、メモリ上の CSV 取り込みなど）も拾う
  Object.keys(u.meas).map(Number).forEach(y => {
    const m = u.meas[y]
    if (!m) return
    const k = m.key || `${u.id}_${y}`
    if (!have.has(k)) { arr.push({ ...m, year: m.year != null ? m.year : y, key: k }); have.add(k) }
  })
  const sk = (r) => {
    const m = String(r.date || '').match(/(\d{4})\D+(\d{1,2})\D+(\d{1,2})/)
    return m ? m[1] + m[2].padStart(2, '0') + m[3].padStart(2, '0') : `${r.year}0000`
  }
  return arr.sort((a, b) => (sk(a) < sk(b) ? -1 : sk(a) > sk(b) ? 1 : 0))
}
// 推移グラフの横軸ラベル。同じ年度に複数回あるので「年度」ではなく測定日で示す
export const measAxisLabel = (r, fmt) => {
  if (!r) return ''
  if (r.date) {
    const [y, m, d] = String(r.date).split('/')
    return `${fmt === 'west' ? y : eraOf(+y)}.${+m}/${+d}`
  }
  return eraOf(r.year) + '年度'
}

export function autoLines(seriesList, years, x0, x1, yTop, yBot) {
  const vals = []
  seriesList.forEach(sr => sr.pts.forEach(p => { if (p.v !== null && p.v !== undefined) vals.push(p.v) }))
  if (!vals.length) return { lines: seriesList.map(sr => ({ ...sr, path: '', pts: [] })), ticks: [] }
  let lo = Math.min(...vals), hi = Math.max(...vals)
  if (lo === hi) { lo -= 1; hi += 1 }
  const pad = (hi - lo) * 0.14
  const canNeg = lo < 0
  lo -= pad; hi += pad
  if (!canNeg && lo < 0) lo = 0
  const span = hi - lo
  const step = span >= 30 ? 10 : span >= 12 ? 5 : span >= 6 ? 2 : span >= 2.5 ? 1 : span >= 1.2 ? 0.5 : 0.1
  lo = Math.floor(lo / step) * step
  hi = Math.ceil(hi / step) * step
  const xs = (i) => x0 + (years.length > 1 ? (i * (x1 - x0)) / (years.length - 1) : 0)
  const ys = (v) => yTop + ((hi - v) * (yBot - yTop)) / (hi - lo)
  const lines = seriesList.map(sr => {
    // years は「横軸の並び」。年度の配列でも、測定キーの配列でもよい（p.year がその要素に対応する）
    const pts = sr.pts.filter(p => p.v !== null && p.v !== undefined).map(p => ({ x: Math.round(xs(years.indexOf(p.year))), y: Math.round(ys(p.v)), v: p.v, year: p.year, label: p.label }))
    return { ...sr, path: pathOf(pts), pts }
  })
  const ticks = []
  for (let v = lo; v <= hi + step / 2; v += step) {
    const vv = Math.round(v * 10) / 10
    ticks.push({ y: Math.round(ys(vv)), v: vv, label: step >= 1 ? String(Math.round(vv)) : vv.toFixed(1) })
  }
  return { lines, ticks }
}

/* レーダーチャートの多角形。★測っていない軸（点が null）は頂点を打たない。
   0 点や最低点の位置に描くと「低い」と読まれてしまうため、測った軸だけを結ぶ。
   pt(i, r) = i 番目の軸で中心から r の位置。画面用・結果票用の両方がここを使う。 */
export const RADAR_AXES = ['walk', 'balance', 'grip', 'mobility', 'body']
export function radarFns(pt, RR) {
  const val = (ax, i) => (ax && typeof ax[RADAR_AXES[i]] === 'number' ? ax[RADAR_AXES[i]] : null)
  const idx = [0, 1, 2, 3, 4]
  const at = (ax, i) => pt(i, (RR * Math.max(0.4, val(ax, i))) / 5)
  return {
    poly: (ax) => idx.filter(i => val(ax, i) !== null).map(i => at(ax, i)).join(' '),
    // 測った軸の頂点（測った軸が 1〜2 本だと多角形にならないので、点でも示す）
    verts: (ax) => idx.filter(i => val(ax, i) !== null).map(i => { const [x, y] = at(ax, i).split(','); return { i, x, y } }),
    // 測っていない軸の番号
    missing: (ax) => idx.filter(i => val(ax, i) === null),
  }
}

// ---- radar geometry (260 × 232, 中心 130,112, 半径 84) -------------------------
let _rg = null
export function radarGeo() {
  if (_rg) return _rg
  const cx = 130, cy = 112, RR = 84
  const ang = (i) => (-90 + i * 72) * Math.PI / 180
  const pt = (i, r) => (cx + r * Math.cos(ang(i))).toFixed(1) + ',' + (cy + r * Math.sin(ang(i))).toFixed(1)
  const rings = [1, 2, 3, 4, 5].map(s => [0, 1, 2, 3, 4].map(i => pt(i, (RR * s) / 5)).join(' '))
  const labels = ['歩行速度', 'バランス', '筋力', '複合動作', '体格']
  const axesGeo = labels.map((label, i) => {
    const x2 = cx + RR * Math.cos(ang(i)), y2 = cy + RR * Math.sin(ang(i))
    const lx = cx + (RR + 22) * Math.cos(ang(i)), ly = cy + (RR + 22) * Math.sin(ang(i)) + 4
    return { x2: x2.toFixed(1), y2: y2.toFixed(1), lx: lx.toFixed(1), ly: ly.toFixed(1), label }
  })
  _rg = { rings, axesGeo, ...radarFns(pt, RR) }
  return _rg
}

// ---- metric helpers -----------------------------------------------------------
export const colsPlus = () => D.COLS.concat([{ id: 'bmi', label: 'BMI', short: 'BMI', unit: '', dec: 1, better: 'none' }])
export const betterNote = (col) => (col.better === 'low' ? '値が小さいほど良好' : col.better === 'high' ? '値が大きいほど良好' : '')

export function itemAvg(usersArr, y, cid) {
  let sum = 0, n = 0
  usersArr.forEach(u => {
    const m = u.meas[y]
    if (!m) return
    const v = cid === 'total' ? m.total : m.values[cid]
    if (v !== null && v !== undefined && !isNaN(v)) { sum += v; n++ }
  })
  return n ? sum / n : null
}

export function muniBmiAvg(muni, y) {
  const rows = D.users.filter(x => x.muni === muni && x.meas[y] && x.meas[y].values.bmi !== null)
  if (!rows.length) return null
  return rows.reduce((a, x) => a + x.meas[y].values.bmi, 0) / rows.length
}

// ---- CSV --------------------------------------------------------------------
export function csvSplit(line) {
  const out = []; let cur = '', q = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (q) { if (ch === '"') { if (line[i + 1] === '"') { cur += '"'; i++ } else q = false } else cur += ch }
    else if (ch === '"') q = true
    else if (ch === ',') { out.push(cur); cur = '' }
    else cur += ch
  }
  out.push(cur); return out
}

// ---- フレイル簡易評価（J-CHS 基準を参考にした体力測定版） -------------------------
// 測定値から判定できる 5 項目。3 項目以上該当でフレイル相当、1〜2 項目でプレフレイル相当。
// 問診（疲労感・活動量）を含む正式なフレイル診断ではない点に注意。
export const FRAIL_ITEMS = [
  { id: 'walk',   label: '歩行速度の低下', short: '歩行',    desc: '５ｍ通常歩行 1.0 秒 以上' },
  { id: 'grip',   label: '筋力の低下',    short: '筋力',    desc: '握力 男性 28kg / 女性 18kg 未満' },
  { id: 'bal',    label: 'バランスの低下', short: 'バランス', desc: '開眼片足立ち 5 秒未満' },
  { id: 'tug',    label: '複合動作の低下', short: '複合動作', desc: 'TUG 13.5 秒以上' },
  { id: 'weight', label: '低栄養の傾向',  short: '体重',    desc: 'BMI 18.5 未満 または 前年比 -2kg 以上' },
]

export const FRAIL_LEVELS = {
  frail: { label: 'フレイル相当', bg: 'var(--danger-50)', fg: 'var(--danger-700)', bar: 'var(--danger-500)' },
  pre:   { label: 'プレフレイル相当', bg: 'var(--warning-50)', fg: 'var(--warning-700)', bar: 'var(--warning-500)' },
  ok:    { label: '良好', bg: 'var(--success-50)', fg: 'var(--success-700)', bar: 'var(--success-500)' },
}

export function frailtyOf(u, y) {
  const m = u.meas[y]
  if (!m) return null
  const v = m.values
  const prevYs = Object.keys(u.meas).map(Number).filter(x => x < y).sort((a, b) => b - a)
  const prev = prevYs.length ? u.meas[prevYs[0]] : null
  const grip = Math.max(v.gripR ?? -1, v.gripL ?? -1)
  const bal = Math.max(v.balR ?? -1, v.balL ?? -1)
  const hits = {
    walk: v.walk5 !== null && v.walk5 !== undefined && v.walk5 >= 5.0, // 歩行速度 1.0m/s 未満(5m に 5 秒以上)
    // 握力の基準は男女で違う。性別が入っていない人は判定しない（女性の基準で決めつけない）
    grip: (u.sex === 'M' || u.sex === 'F') && grip >= 0 && grip < (u.sex === 'M' ? 28 : 18),
    bal: bal >= 0 && bal < 5,
    tug: v.tug !== null && v.tug !== undefined && v.tug >= 13.5,
    weight: (v.bmi !== null && v.bmi !== undefined && v.bmi < 18.5) ||
      (!!prev && v.weight !== null && prev.values.weight !== null && prev.values.weight - v.weight >= 2),
  }
  const n = Object.values(hits).filter(Boolean).length
  const level = n >= 3 ? 'frail' : n >= 1 ? 'pre' : 'ok'
  const hitShorts = FRAIL_ITEMS.filter(it => hits[it.id]).map(it => it.short)
  return { hits, n, pct: n * 20, level, hitShorts }
}

// 結果票・行政提出データ共通の総合コメント自動生成（前回測定との比較ベース）
// 結果票のコメント欄（罫線 2 行 ≒ 57 字）に収まる長さで生成する
export function commentFor(u, m, prev) {
  const NAMES = { walk: '歩行速度', balance: 'バランス', grip: '筋力（握力）', mobility: '複合動作（TUG）', body: '体格' }
  const ADVICE = { walk: '大股歩きを意識した散歩', balance: '机につかまっての片足立ち練習', grip: 'タオル絞りなどの手指の運動', mobility: '椅子からの立ち座り運動', body: '毎日の体重測定と食事の記録' }
  const tail = (t) => (t.length <= 44 ? t + '次回もお待ちしています。' : t)
  // 測った軸だけで書く（測っていない軸を「低い」「下がった」と書かない）
  const has = (ax, k) => !!ax && typeof ax[k] === 'number'
  const mine = RADAR_AXES.filter(k => has(m.axes, k))
  if (!mine.length) return '測定おつかれさまでした。次回もお待ちしています。'
  if (!prev) {
    const best = mine.reduce((a, b) => (m.axes[a] >= m.axes[b] ? a : b))
    const worst = mine.reduce((a, b) => (m.axes[a] <= m.axes[b] ? a : b))
    return tail('初回の測定おつかれさまでした。' + NAMES[best] + 'は良好です。' + NAMES[worst] + 'には' + ADVICE[worst] + 'がおすすめです。')
  }
  const dts = mine.filter(k => has(prev.axes, k)).map(k => ({ k, d: m.axes[k] - prev.axes[k] }))
  if (!dts.length) return '測定おつかれさまでした。無理のない範囲で活動量を保ちましょう。'
  const up = dts.slice().sort((a, b) => b.d - a.d)[0]
  const down = dts.slice().sort((a, b) => a.d - b.d)[0]
  let t = up.d > 0 ? NAMES[up.k] + 'が昨年より改善しています。' : '全体として昨年の水準を維持できています。'
  t += down.d < 0 ? NAMES[down.k] + 'は低下傾向のため、' + ADVICE[down.k] + 'がおすすめです。' : '無理のない範囲で活動量を保ちましょう。'
  return tail(t)
}

// ログイン時刻と季節でひとことが変わる、さりげない掛け声。
// 時間帯(朝/昼/夕/夜/深夜) × 季節(春夏秋冬)で「あいさつ」と「ひとこと」を返す。
// 介護予防の現場向けに、体調を気づかう穏やかなトーンにしている。
export function loginGreeting(now = new Date()) {
  const h = now.getHours()
  const m = now.getMonth() + 1
  const time = h < 5 ? 'late' : h < 11 ? 'morning' : h < 17 ? 'day' : h < 21 ? 'evening' : 'night'
  const season = (m >= 3 && m <= 5) ? 'spring' : (m >= 6 && m <= 8) ? 'summer' : (m >= 9 && m <= 11) ? 'autumn' : 'winter'
  const hello = {
    morning: 'おはようございます',
    day: 'おつかれさまです',
    evening: 'おつかれさまです',
    night: 'こんばんは',
    late: '遅くまでおつかれさまです',
  }[time]
  const asides = {
    spring: { morning: '桜のころ、あたたかくなってきましたね', day: '春の陽気が心地よい一日です', evening: '日が長くなってきましたね', night: '夜風がやわらかい季節です', late: '朝晩はまだ冷えます、ご無理なく' },
    summer: { morning: '暑くなりそうです、水分補給をお忘れなく', day: '暑い日が続きます、こまめに休憩を', evening: '夕暮れが涼しくなってきますね', night: '寝苦しい頃です、お体を大切に', late: '暑さの残る夜、ご無理なく' },
    autumn: { morning: '秋晴れが気持ちいい朝ですね', day: '過ごしやすい季節になりました', evening: '日暮れが早くなってきましたね', night: '虫の音が心地よい頃ですね', late: '朝晩は冷えます、暖かくして' },
    winter: { morning: '冷え込む朝、暖かくしてどうぞ', day: '寒い日が続きます、ご自愛ください', evening: '早い日暮れ、足元にお気をつけて', night: '冷えますね、暖かくしてお過ごしを', late: '底冷えする夜、ご無理なく' },
  }
  return { hello, aside: asides[season][time], time, season }
}

/* ---- 行政区（地区）まわりの共通処理 -------------------------------------------
   参加者 ID は「行政区コード(先頭2桁) + 連番」で採番する（engine.newUserId）。
   新規登録と当日受付の両方で同じ規則を使うため、ここに 1 本化しておく。 */

// その行政区の既存参加者 ID の先頭 2 桁（一番多いもの）＝採番コード。
// 例: 三郎無田 の既存 ID が 17010, 17045… なら 17 → 新規は 17901 から採番。
export function wardIdCode(ward) {
  if (!ward) return null
  const cnt = {}
  D.users.filter(u => u.venueName === ward && /^\d{5}$/.test(String(u.id))).forEach(u => {
    const c = String(u.id).slice(0, 2)
    cnt[c] = (cnt[c] || 0) + 1
  })
  const top = Object.entries(cnt).sort((a, b) => b[1] - a[1])[0]
  return top ? +top[0] : null
}

/* 行政区から市町村を引く（台帳でその行政区に登録されている人が一番多い市町村）。
   当日受付の仮登録が市町村マスタの先頭に固定されていたため、
   熊本市の行政区を選んでも市町村が嘉島町になる、という食い違いが起きていた。その再発防止。 */
export function muniOfWard(ward) {
  if (!ward) return null
  const cnt = {}
  D.users.filter(u => u.venueName === ward && u.muniName).forEach(u => {
    const k = u.muniName
    cnt[k] = cnt[k] || { n: 0, u }
    cnt[k].n++
  })
  const top = Object.values(cnt).sort((a, b) => b.n - a.n)[0]
  if (!top) return null
  return { id: top.u.muni, name: top.u.muniName, region: top.u.region }
}
