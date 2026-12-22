/* 採点と空欄の扱いの決まり（2026-12-22 確定）を固定する。
 *
 *   1) 測っていない項目は採点から外す。総合点 = round(測った軸の合計 ÷ (測った軸の数×5) × 100)
 *      ★5 軸とも測った人は、これまでの式と 1 点も変わらない
 *   2) 過去の点数は計算し直さない（保存してある点が当時の式のままなら、そのまま出す）
 *   3) 空は空のまま（生年月日 → 1950、性別 → 女、問診の未回答 → 0 点 で埋めない）
 *   4) 行政提出用データの様式（78 列の列名・列順）は変えない
 *
 * 実行: node scripts/run-check.mjs scripts/check-score-rule.mjs
 * ★本番には繋がらない。保存する関数は 1 つも呼ばない（採点・読み込みの変換・CSV の組み立てだけ）。
 *   利用者は ID だけの作り物（氏名は使わない）。 */
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import D, { setUsers } from '../src/data/engine.js'
import { scoreOf, legacyScoreOf, resolveScore, axesOf, totalOf, scoreBlock, birthYearOf, AXIS_IDS } from '../src/data/score.js'
import { toEngineUser, rescoreUser } from '../src/lib/realdata.js'
import { kclScore, kclJudgeLabel, KCL_QUESTIONS } from '../src/data/kihon.js'
import { radarFns, commentFor, frailtyOf } from '../src/lib/helpers.js'
import { buildExport } from '../src/screens/CsvExport.jsx'

const root = process.cwd()
/* コメントを外してから見る（説明文そのものに当たらないように）。
   ★ `*​/` をまたがない書き方にしてある（またぐと、次のコメントまでの本物のコードを消してしまう） */
const strip = (s) => s
  .replace(/\{\s*\/\*(?:(?!\*\/)[\s\S])*\*\/\s*\}/g, '')
  .replace(/\/\*(?:(?!\*\/)[\s\S])*\*\//g, '')
  .replace(/^\s*\/\/[^\n]*/gm, '')
  .replace(/([;{}),])\s*\/\/[^\n]*/g, '$1')
const read = (p) => strip(readFileSync(join(root, p), 'utf8'))
const walk = (dir) => readdirSync(join(root, dir)).flatMap(f => {
  const p = dir + '/' + f
  return statSync(join(root, p)).isDirectory() ? walk(p) : [p]
})
const SRC = walk('src').filter(p => /\.(js|jsx)$/.test(p) && !/\.test\./.test(p))

let pass = 0, fail = 0
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('  ✗ ' + m) } }
const eq = (a, b, m) => ok(JSON.stringify(a) === JSON.stringify(b), `${m}（期待 ${JSON.stringify(b)} / 実際 ${JSON.stringify(a)}）`)

const WHO = (sex = 'F') => ({ sex, birth: 1948, birthDate: '1948/01/01' })
const FULL = { walk5: 4.2, walk5max: 3.1, balR: 30, balL: 12, gripR: 22, gripL: 20, tug: 7.5, height: 150, weight: 48 }

console.log('== 1. 5 軸とも測った人は、これまでの式と 1 点も変わらない ==')
{
  /* しきい値の境目をまたぐ値を総当たりする（男女 × 歩行 × 片足立ち × 握力 × TUG × 体格） */
  const walks = [2.9, 3.5, 3.75, 4.0, 4.25, 4.5, 5.0, 5.5, 7.0, 7.5, 9.9]
  const bals = [0, 2.9, 3, 8, 10, 20, 25, 45, 50, 60]
  const grips = [0, 15.5, 16, 19, 22, 25, 26, 30, 34, 38, 45]
  const tugs = [5.5, 6, 6.5, 7.5, 8, 9, 9.5, 12, 13, 20]
  const bodies = [[150, 49.5], [150, 55], [150, 58], [150, 62], [150, 70], [160, 40]]
  let n = 0, diff = 0
  for (const sex of ['M', 'F']) for (const w of walks) for (const b of bals) for (const g of grips) for (const t of tugs) for (const [h, kg] of bodies) {
    const v = { walk5: w, balR: b, balL: b / 2, gripR: g, gripL: g - 1, tug: t, height: h, weight: kg }
    const a = scoreOf(WHO(sex), v), old = legacyScoreOf(sex, v)
    n++
    if (a.total !== old.total || AXIS_IDS.some(k => a.axes[k] !== old.axes[k])) diff++
  }
  ok(n > 100000, `総当たりの件数が少ない（${n}）`)
  eq(diff, 0, `5 軸とも測った ${n} 通りのうち、点が変わった組み合わせ`)
  /* 片側だけ測った（右だけ・左だけ）も「測った」。これまでと同じ点 */
  const one = { ...FULL, balL: null, gripR: null }
  eq(scoreOf(WHO(), one).total, legacyScoreOf('F', one).total, '左右の片方だけ測った人の点が変わった')
}

console.log('== 2. 測っていない軸には点を付けない・総合点は測った軸だけで出す ==')
{
  const s = scoreOf(WHO(), { ...FULL, tug: null })
  eq(s.axes.mobility, null, '測っていない複合動作（TUG）に点が付いている')
  const got = AXIS_IDS.filter(k => s.axes[k] !== null)
  eq(got.length, 4, '測った軸の数')
  const sum = got.reduce((a, k) => a + s.axes[k], 0)
  eq(s.total, Math.round((sum / 20) * 100), '総合点が「測った軸の合計 ÷ (測った軸の数×5) × 100」になっていない')
  /* これまでの式は、測っていない歩行・複合動作に 5 点、ほかに 1 点を付けていた */
  ok(legacyScoreOf('F', { ...FULL, tug: null }).axes.mobility === 5, '（前提）以前の式は未測定の TUG に 5 点を付けていた')
  ok(legacyScoreOf('F', { ...FULL, gripR: null, gripL: null }).axes.grip === 1, '（前提）以前の式は未測定の握力に 1 点を付けていた')
  for (const k of ['walk5', 'tug']) eq(axesOf('F', { ...FULL, [k]: null })[k === 'walk5' ? 'walk' : 'mobility'], null, `${k} が空なのに点が付く`)
  eq(axesOf('F', { ...FULL, balR: null, balL: null }).balance, null, '片足立ちが両方空なのに点が付く')
  eq(axesOf('F', { ...FULL, gripR: null, gripL: null }).grip, null, '握力が両方空なのに点が付く')
  /* 体格（BMI）: 身長・体重のどちらかが無ければ測っていない扱い */
  eq(axesOf('F', { ...FULL, height: null }).body, null, '身長が無いのに体格に点が付く')
  eq(axesOf('F', { ...FULL, weight: null }).body, null, '体重が無いのに体格に点が付く')
  /* BMI の値が入っていれば、身長・体重が記録に無くても測った扱い（これまでと同じ点） */
  eq(axesOf('F', { ...FULL, height: null, bmi: 22 }).body, 5, 'BMI の値があるのに体格が未測定になる')
  eq(scoreOf(WHO(), { ...FULL, height: null, weight: null, bmi: 21.3 }).total, legacyScoreOf('F', { ...FULL, bmi: 21.3 }).total, 'BMI だけ入っている記録の点が変わった')
  /* 0 は「測った結果が 0」。欠測ではない */
  eq(axesOf('F', { ...FULL, gripR: 0, gripL: 0 }).grip, 1, '握力 0 を測っていない扱いにしている')
  /* 1 軸も測っていなければ総合点は無し（0 点にしない） */
  eq(scoreOf(WHO(), {}).total, null, '1 軸も測っていないのに総合点が出ている')
  eq(scoreOf(WHO(), { walk5max: 3.1 }).total, null, '採点に使わない項目だけなのに総合点が出ている')
  eq(totalOf({ walk: 5, balance: null, grip: null, mobility: null, body: null }), 100, '1 軸だけ測った人の総合点')
  eq(totalOf({ walk: 3, balance: 4, grip: null, mobility: null, body: null }), 70, '2 軸だけ測った人の総合点')
}

console.log('== 3. 性別が空の人は採点しない（生年月日は採点に使わない。保存は止めない） ==')
{
  eq(scoreOf({ sex: '', birth: 1948 }, FULL).total, null, '性別が空なのに採点している')
  eq(scoreOf({ sex: 'F' }, FULL).total, legacyScoreOf('F', FULL).total, '生年月日が空というだけで点が消える（採点に生年月日は使わない）')
  eq(scoreOf({ sex: 'F', birthDate: '—' }, FULL).axes, legacyScoreOf('F', FULL).axes, '生年月日が空の人の軸の点が変わった')
  eq(scoreOf({ sex: 'F', birthDate: '1948/5/12' }, FULL).total, legacyScoreOf('F', FULL).total, '生年月日（文字）が入っているのに採点しない')
  eq(scoreBlock({ sex: '', birth: 1948 }), '性別を入れてください', '性別が空のときの案内')
  eq(scoreBlock({ sex: 'F' }), '', '生年月日が空なだけで採点を止めている')
  eq(scoreBlock({ sex: 'M', birth: 1950 }), '', '入っているのに案内が出る')
  eq(birthYearOf(''), null, '空の生年月日から年が出ている（1950 などで埋めている）')
  eq(birthYearOf('—'), null, '「—」から年が出ている')
  eq(birthYearOf('1948/5/12'), 1948, '西暦の生年月日')
  eq(birthYearOf('昭和23年'), 1948, '和暦の生年月日')
  /* 値は消さない（採点しないだけ） */
  eq(scoreOf({ sex: '' }, FULL).values.walk5, 4.2, '採点しない人の測定値まで消している')
}

console.log('== 4. 過去の点数は計算し直さない ==')
{
  /* 当時の式で保存した点（未測定の TUG に 5 点が入っている）を持つ記録 → そのまま出す */
  const v = { ...FULL, tug: null }
  const old = legacyScoreOf('F', v)
  const kept = resolveScore(WHO(), v, { axes: old.axes, total: old.total })
  ok(kept.kept, '保存してある過去の点を使っていない')
  eq(kept.total, old.total, '保存してある過去の総合点が変わった')
  eq(kept.axes, old.axes, '保存してある過去の軸の点が変わった')
  ok(scoreOf(WHO(), v).total !== old.total, '（前提）この例は新旧の式で点が違う')
  /* 保存してある点が無い記録 → いまの決まりで採点する */
  eq(resolveScore(WHO(), v, null).total, scoreOf(WHO(), v).total, '保存の無い記録がいまの決まりで採点されていない')
  /* 測定値をあとから直していて、保存してある点が古い → 古い点を出さない */
  const stale = legacyScoreOf('F', { ...FULL, gripR: 10, gripL: 10 })
  const r = resolveScore(WHO(), FULL, { axes: stale.axes, total: stale.total })
  ok(!r.kept && r.total === scoreOf(WHO(), FULL).total, '測定値を直したのに、直す前の点を出している')
  /* いまの決まりで保存した点（未測定は null）→ 読み直しても同じ */
  const now = scoreOf(WHO(), v)
  eq(resolveScore(WHO(), v, { axes: now.axes, total: now.total }).total, now.total, 'いまの決まりで保存した点が読み直しで変わる')
  /* 読み込み（toEngineUser）を通しても同じ */
  const eu = toEngineUser({ id: '90001', sex: 'F', birth: 1948, birthDate: '1948/01/01' }, [
    { _id: '90001_20241001', year: 2024, date: '2024/10/01', values: v, axes: old.axes, total: old.total },
    { _id: '90001_20251001', year: 2025, date: '2025/10/01', values: v },
  ])
  eq(eu.meas[2024].total, old.total, '読み込みで過去の点（保存あり）が変わった')
  eq(eu.meas[2025].total, scoreOf(WHO(), v).total, '読み込みで保存の無い記録がいまの決まりになっていない')
  eq(eu.meas[2025].axes.mobility, null, '読み込みで未測定の軸に点が付いた')
}

console.log('== 5. 空は空のまま読み込む（女・1950 年・「—」で埋めない） ==')
{
  const eu = toEngineUser({ id: '90002', birthDate: '—' }, [{ _id: '90002_20251001', year: 2025, date: '2025/10/01', values: FULL }])
  eq(eu.sex, '', '性別が空の人に性別が入った')
  eq(eu.sexLabel, '', '性別が空の人の表示に「女」などが入った')
  eq(eu.birth, null, '生年月日が空の人に生まれた年が入った')
  eq(eu.birthDate, '', '生年月日の「—」が提出物に出る')
  eq(eu.age, null, '生年月日が空の人に年齢が入った')
  eq(eu.meas[2025].total, null, '性別・生年月日が空の人が採点されている')
  ok(!!eu.meas[2025], '採点しない人の測定の記録そのものが消えた')
  /* 性別・生年月日を入れたら、その場で点が出る */
  eu.sex = 'F'; eu.birth = 1948; rescoreUser(eu)
  eq(eu.meas[2025].total, legacyScoreOf('F', FULL).total, '性別・生年月日を入れても点が出ない')
  /* 台帳の値は読むだけ。1950 が入っている既存の人はそのまま採点する（書き換えない） */
  const ex = toEngineUser({ id: '90003', sex: 'F', birth: 1950, birthDate: '' }, [{ _id: '90003_20251001', year: 2025, date: '2025/10/01', values: FULL }])
  eq(ex.birth, 1950, '既存の値（生まれた年）を読むときに変えている')
  ok(ex.meas[2025].total !== null, '既存の人の点が消えた')
}

console.log('== 6. 総合点の式は 1 か所だけ ==')
{
  const dup = SRC.filter(p => p !== 'src/data/score.js' && /\/\s*25\s*\)\s*\*\s*100/.test(read(p)))
  eq(dup, [], '総合点の式（÷25×100）を写して書いているファイル')
  const th = SRC.filter(p => p !== 'src/data/score.js' && /function\s+(score4|bmiScore)\b/.test(read(p)))
  eq(th, [], '軸の点の付け方を写して書いているファイル')
  const fill = SRC.filter(p => /\b1950\b/.test(read(p)))
  eq(fill, [], '1950 で埋める書き方が残っているファイル')
  const fem = SRC.filter(p => /\|\|\s*'F'|\?\s*u\.sex\s*:\s*'F'|:\s*'F'\s*\)/.test(read(p)))
  eq(fem, [], '性別を女で埋める書き方が残っているファイル')
  const lab = SRC.filter(p => p !== 'src/data/score.js' && p !== 'src/data/engine.js' && /===\s*'M'\s*\?\s*'男'\s*:\s*'女'/.test(read(p)))
  eq(lab, [], '性別の表示を「男でなければ女」で決めているファイル')
  ok(/regSex:\s*''/.test(read('src/store.jsx')), '新規登録の性別の初期値が「未選択」になっていない')
  ok(/\{\s*v:\s*'',\s*l:\s*'未選択'\s*\}/.test(read('src/modals/EditModals.jsx')), '基本情報の編集に「未選択」が無い')
  ok(/\{\s*v:\s*'',\s*l:\s*'未選択'\s*\}/.test(read('src/screens/WalkIn.jsx')), '当日受付の性別に「未選択」が無い')
  ok(/doc\.axes\s*=\s*s\.axes;\s*doc\.total\s*=\s*s\.total/.test(read('src/lib/realdata.js')), '測定の保存で点を一緒に保存していない（測定値だけ直して点が古く残る）')
}

console.log('== 7. 平均は、その値がある人だけで出す ==')
{
  const mk = (id, total, axes) => ({ id, muni: 'zz', meas: { 2025: { total, axes, values: {} } } })
  const saved = D.users.slice()
  setUsers([
    mk('1', 80, { walk: 4, balance: 4, grip: 4, mobility: 4, body: 4 }),
    mk('2', 100, { walk: 5, balance: null, grip: null, mobility: null, body: null }),
    mk('3', null, { walk: null, balance: null, grip: null, mobility: null, body: null }),
  ])
  const a = D.agg(u => u.muni === 'zz', 2025)
  eq(a.total, 90, '総合点の平均に、総合点の無い人が混ざっている')
  eq(a.axes.walk, 4.5, '歩行の平均が、測った人だけの平均になっていない')
  eq(a.axes.balance, 4, 'バランスの平均に、測っていない人が混ざっている')
  eq(a.count, 3, '人数')
  setUsers([mk('3', null, { walk: null, balance: null, grip: null, mobility: null, body: null })])
  const b = D.agg(u => u.muni === 'zz', 2025)
  eq(b.total, null, '誰も総合点が無いのに平均が出ている')
  eq(b.axes.grip, null, '誰も測っていない軸に平均が出ている')
  setUsers(saved)
}

console.log('== 8. レーダーチャートは、測っていない軸を 0 点の位置に描かない ==')
{
  const g = radarFns((i, r) => `${i},${r}`, 100)
  eq(g.poly({ walk: 5, balance: 4, grip: 3, mobility: 2, body: 1 }).split(' ').length, 5, '5 軸の頂点の数')
  eq(g.poly({ walk: 5, balance: null, grip: 3, mobility: null, body: 1 }).split(' ').length, 3, '測っていない軸に頂点を打っている')
  eq(g.missing({ walk: 5, balance: null, grip: 3, mobility: null, body: 1 }), [1, 3], '測っていない軸の番号')
  eq(g.poly({ walk: null, balance: null, grip: null, mobility: null, body: null }), '', '全部測っていないのに多角形を描く')
  eq(g.poly(null), '', '点が無い記録で落ちる')
  ok(/未測定/.test(read('src/screens/Detail.jsx')), '個人の画面に「未測定」の表示が無い')
  ok(/未測定/.test(read('src/screens/PdfExport.jsx')), '結果票に「未測定」の表示が無い')
  ok(/scoreBlock/.test(read('src/screens/Detail.jsx')) && /scoreBlock/.test(read('src/screens/PdfExport.jsx')), '採点しない理由（性別・生年月日）を出していない')
  /* 所見文は、測っていない軸を「低い」と書かない */
  const c = commentFor({}, { axes: { walk: 5, balance: null, grip: null, mobility: null, body: 4 } }, null)
  ok(!/バランス|筋力|複合動作/.test(c), '測っていない軸について所見を書いている: ' + c)
  ok(typeof commentFor({}, { axes: { walk: null, balance: null, grip: null, mobility: null, body: null } }, null) === 'string', '点が無い記録の所見で落ちる')
  /* フレイルの握力は、性別が空なら判定しない（女性の基準で決めつけない） */
  const fu = { sex: '', meas: { 2025: { values: { gripR: 20, gripL: 20 } } } }
  eq(frailtyOf(fu, 2025).hits.grip, false, '性別が空の人の握力を女性の基準で判定している')
}

console.log('== 9. 問診の未回答は 0 点にしない ==')
{
  const allNo = {}; KCL_QUESTIONS.forEach(q => { if (q.pointOn !== 'bmi') allNo[q.no] = q.pointOn === 'yes' ? 'no' : 'yes' })
  const U = (raw, bmi = 22) => ({ kcl: { 2025: { raw, date: '2025/10/01' } }, meas: { 2025: { values: { bmi } } } })
  const full = kclScore(U(allNo), 2025)
  eq(full.total, 0, '全部答えて該当なしの人の合計')
  eq(full.target, false, '全部答えて該当なしの人は「非該当」')
  eq(full.unanswered, [], '全部答えた人に未回答がある')
  eq(kclJudgeLabel(full), '非該当', '表示')
  /* 1 問だけ未回答（No.16 = 閉じこもりは 1 問で該当が決まる）→ 決められない */
  const r16 = { ...allNo }; delete r16[16]
  const k16 = kclScore(U(r16), 2025)
  eq(k16.points[16], null, '未回答の設問に 0 点が入っている')
  eq(k16.target, null, '未回答があるのに「非該当」と決めつけている')
  eq(kclJudgeLabel(k16), '未回答があります', '表示')
  /* 未回答があっても、結果が変わりえないなら確定する（運動器 5 問のうち 1 問だけ未回答・他は 0 点） */
  const r6 = { ...allNo }; delete r6[6]
  eq(kclScore(U(r6), 2025).target, false, '未回答が結果を変えないのに決められない扱い')
  /* 答えた分だけで基準を満たしていれば、未回答があっても「該当」 */
  const hit = { ...allNo, 18: 'yes' }; delete hit[1]
  eq(kclScore(U(hit), 2025).target, true, '答えた分で基準を満たしているのに該当にならない')
  /* BMI が無ければ No.12 は未回答 */
  eq(kclScore(U(allNo, null), 2025).points[12], null, 'BMI が無いのに No.12 に 0 点が入っている')
  /* 何も答えていない */
  const none = kclScore(U({}), 2025)
  eq(none.target, null, '全部未回答なのに「非該当」')
  eq(none.unanswered.length, 24, '全部未回答（BMI あり）の未回答数')
  /* 画面と CSV が同じ判定の文字を使う */
  for (const p of ['src/screens/CsvExport.jsx']) ok(/kclJudgeLabel/.test(read(p)), p + ' が判定の文字を自前で決めている')
  const own = SRC.filter(p => /kc\.target\s*\?\s*'該当'\s*:\s*'非該当'/.test(read(p)))
  eq(own, [], '「該当でなければ非該当」と決めているファイル')
}

console.log('== 10. 行政提出用データ: 様式は変えない・空は空で出す ==')
{
  const saved = D.users.slice()
  const r16 = {}; KCL_QUESTIONS.forEach(q => { if (q.pointOn !== 'bmi' && q.no !== 16 && q.no > 5) r16[q.no] = q.pointOn === 'yes' ? 'no' : 'yes' })
  const docs = [
    // 性別・生年月日が空、問診は No.1〜5 と No.16 が未回答
    [{ id: '90011', name: '', kana: '' }, [{ _id: '90011_20251001', year: 2025, date: '2025/10/01', values: FULL, kclAnswers: r16 }]],
    // 全部そろっている人
    [{ id: '90012', name: '', kana: '', sex: 'M', birth: 1948, birthDate: '1948/01/01' }, [{ _id: '90012_20251001', year: 2025, date: '2025/10/01', values: FULL,
      kclAnswers: Object.fromEntries(KCL_QUESTIONS.filter(q => q.pointOn !== 'bmi').map(q => [q.no, q.pointOn === 'yes' ? 'no' : 'yes'])) }]],
  ]
  setUsers(docs.map(([u, m]) => toEngineUser(u, m)))
  const st = { expYear: 2025, expScope: 'all', expWard: 'all', expFormat: 'gov' }
  const { header, rows } = buildExport(st)
  eq(header.length, 78, '行政提出用データの列数')
  eq(createHash('sha256').update(header.join('\n')).digest('hex'),
    '1274fe88a140403e739d05483bf5beb7c1d295ee1b2e37a71e4db691fb5b9ee0', '行政提出用データの列名・列順が変わった')
  eq(rows.length, 2, '行数')
  const cell = (row, name) => row[header.indexOf(name)]
  const [a, b] = rows
  eq(cell(a, '性別'), '', '性別が空の人の「性別」に文字が入っている（女にしている）')
  eq(cell(a, '生年月日'), '', '生年月日が空の人の「生年月日」に文字が入っている')
  for (const n of [1, 2, 3, 4, 5, 16]) eq(cell(a, '基本チェックリスト' + n), '', `未回答の「基本チェックリスト${n}」に点が入っている`)
  eq(cell(a, '基本チェックリスト6'), 0, '答えた設問の点が出ていない')
  eq(cell(a, '日常生活関連動作'), '', '1 問も答えていない領域に 0 が入っている')
  eq(cell(a, '運動器機能'), 0, '答えた領域の点が出ていない')
  eq(cell(a, '閉じこもり'), 0, '一部だけ答えた領域（答えた分の合計）')
  eq(cell(b, '性別'), '男', '性別が入っている人の「性別」')
  eq(cell(b, '基本チェックリスト1'), 0, '全部答えた人の点')
  eq(cell(b, '基本チェックリスト1-20'), 0, '全部答えた人の No.1〜20 の合計')
  /* 標準の CSV: 総合スコアが出ない人は空（0 にしない）・判定は「未回答があります」 */
  const std = buildExport({ ...st, expFormat: 'std', expKcl: true })
  const sc = (row, name) => row[std.header.indexOf(name)]
  eq(sc(std.rows[0], '総合スコア'), '', '採点しない人の総合スコアに値が入っている')
  eq(sc(std.rows[0], '年齢'), '', '生年月日が空の人の年齢に値が入っている')
  eq(sc(std.rows[0], '事業対象者判定'), '未回答があります', '未回答がある人の判定')
  eq(sc(std.rows[1], '事業対象者判定'), '非該当', '全部答えた人の判定')
  ok(typeof sc(std.rows[1], '総合スコア') === 'number', '採点できる人の総合スコアが出ていない')
  setUsers(saved)
}

console.log(`\ncheck-score-rule: ${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
