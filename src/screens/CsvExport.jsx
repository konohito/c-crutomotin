import D from '../data/engine.js'
import { useStore } from '../store.jsx'
import { eraOf, frailtyOf, FRAIL_LEVELS, commentFor } from '../lib/helpers.js'
import { kclScore, kclJudgeLabel, KCL_QUESTIONS, KCL_DOMAINS } from '../data/kihon.js'
import { wardLabel, dbEnabled } from '../lib/db.js'
import { districtOf } from '../lib/merge.js'
import { startEnd, measOfYear, ctypeRows, ctypeCsv, PROGRAM_GOV } from '../lib/ctype.js'
import { Card, Select, CheckRow, Overline, Segmented } from '../ui/kit.jsx'
import { Icon } from '../ui/icons.jsx'

const distinctSort = (arr) => [...new Set(arr.filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ja'))
/* 提出は地区（圏域・市町村・行政区）単位で出す。統合（同一人物の名寄せ）をした方は
   地区が変わりうるため、「その測定を行った当時の地区」を使う（districtOf）。
   統合していない方は履歴が空なので、従来どおり現在の地区がそのまま返る＝出力は変わらない。 */
const areaOf = (u, m) => districtOf(u, m)
// 対象地域スコープ（圏域/市町村）に属する利用者だけを返す。行政区の選択肢作成にも使う。
const inScopeArea = (u, scope, m) => {
  if (scope === 'all') return true
  const a = areaOf(u, m)
  if (scope.startsWith('region:')) return a.region === scope.slice(7)
  if (scope.startsWith('muni:')) return a.muni === scope.slice(5)
  return true
}

// ---- 県報告用 CSV の列定義 -----------------------------------------------------
// 列構成は県の指定様式に合わせてここで調整する
const BASE_COLS = [
  ['年度', (u, y) => eraOf(y) + '年度'],
  ['圏域', (u, y, m) => areaOf(u, m).region],
  ['市町村', (u, y, m) => areaOf(u, m).muniName],
  [wardLabel(), (u, y, m) => areaOf(u, m).ward],
  ['参加者ID', (u) => u.id],
  ['氏名', (u) => u.name],
  ['ふりがな', (u) => u.kana],
  ['性別', (u) => u.sexLabel],
  ['生年月日', (u) => u.birthDate],
  ['年齢', (u, y) => (u.birth ? y - u.birth : '')],
  ['測定日', (u, y, m) => m ? m.date : ''],
  ['５ｍ通常歩行(秒)', (u, y, m) => m ? fmtCsv(m.values.walk5, 1) : ''],
  ['開眼片足立ち右(秒)', (u, y, m) => m ? fmtCsv(m.values.balR, 1) : ''],
  ['開眼片足立ち左(秒)', (u, y, m) => m ? fmtCsv(m.values.balL, 1) : ''],
  ['握力右(kg)', (u, y, m) => m ? fmtCsv(m.values.gripR, 1) : ''],
  ['握力左(kg)', (u, y, m) => m ? fmtCsv(m.values.gripL, 1) : ''],
  ['TUG(秒)', (u, y, m) => m ? fmtCsv(m.values.tug, 1) : ''],
  ['身長(cm)', (u, y, m) => m ? fmtCsv(m.values.height, 1) : ''],
  ['体重(kg)', (u, y, m) => m ? fmtCsv(m.values.weight, 1) : ''],
  ['BMI', (u, y, m) => m ? fmtCsv(m.values.bmi, 1) : ''],
  ['総合スコア', (u, y, m) => (m && m.total != null ? m.total : '')],
]
const FRAIL_COLS = [
  ['フレイル該当項目数', (u, y, m, fr) => fr ? fr.n : ''],
  ['フレイル判定', (u, y, m, fr) => fr ? FRAIL_LEVELS[fr.level].label : ''],
  ['フレイル該当項目', (u, y, m, fr) => fr ? fr.hitShorts.join('・') : ''],
]
/* 体組成計から出す列は SMI（骨格筋指数）だけ。骨格筋量・体脂肪率・点数は出さない。
   未入力は空欄、0 は "0.0" と出るので「未入力」と「0」は取り違えられない。 */
const INBODY_COLS = [
  ['SMI(kg/m2)', (u, y, m, fr, ib) => (ib ? fmtCsv(ib.smi, 1) : '')],
]
/* 未回答は 0 点にしない。設問の欄は空、領域の欄はその領域を 1 問も答えていなければ空
   （答えた設問があれば、答えた分の合計）。 */
const pointCell = (kc, no) => (kc && kc.points[no] !== null && kc.points[no] !== undefined ? kc.points[no] : '')
const domCell = (kc, id) => (kc && kc.answeredIn[id] > 0 ? kc.domainCounts[id] : '')
const KCL_COLS = [
  ['基本CL合計点', (u, y, m, fr, ib, kc) => kc ? kc.total : ''],
  ['事業対象者判定', (u, y, m, fr, ib, kc) => kclJudgeLabel(kc)],
  ['該当理由', (u, y, m, fr, ib, kc) => kc ? kc.reasons.map(r => r.label).join('・') : ''],
].concat(KCL_DOMAINS.map(d => [
  'CL_' + d.label, (u, y, m, fr, ib, kc) => domCell(kc, d.id),
]))

/* ---- 自治体依頼向け：エリアごとの最新の状態 -------------------------------------
   自治体（熊本市・嘉島町）からの依頼測定は「事業対象者がどのエリアに居て、いま
   どういう状態か」を共有するのが主目的。連続性より最新の状態が重視されるため、
   1 人 1 行で「直近の測定」と「その前との比較」を並べる。地域包括支援センターへ渡す形。 */
const latestUpTo = (u, y) => measOfYear2(u, y).slice(-1)[0] || null
const prevUpTo = (u, y) => measOfYear2(u, y).slice(-2)[0] || null
// 選択年度までの測定を測定日順に並べる（「いまの状態」は年度またぎで見る）
function measOfYear2(u, y) {
  return ((u && u.series) || []).filter(r => Number(r.year) <= Number(y))
    .slice().sort((a, b) => String(a.date || a.year).localeCompare(String(b.date || b.year)))
}
const AREA_COLS = [
  ['圏域', (u, y, m) => areaOf(u, m).region],
  ['市町村', (u, y, m) => areaOf(u, m).muniName],
  [wardLabel() + '（団体）', (u, y, m) => areaOf(u, m).ward],
  ['参加者ID', (u) => u.id],
  ['氏名', (u) => u.name],
  ['ふりがな', (u) => u.kana],
  ['性別', (u) => u.sexLabel],
  ['生年月日', (u) => u.birthDate],
  ['年齢', (u, y) => (u.birth ? y - u.birth : '')],
  ['要介護度', (u) => u.careLevel || ''],
  ['電話番号', (u) => u.phone || ''],
  ['事業区分', (u) => (u.cType ? '短期集中予防サービス' : '一般介護予防')],
  ['直近の測定日', (u, y) => { const r = latestUpTo(u, y); return r ? (r.date || '') : '' }],
  ['直近の年度', (u, y) => { const r = latestUpTo(u, y); return r ? r.year : '' }],
  ['直近の総合スコア', (u, y) => { const r = latestUpTo(u, y); return r && r.total != null ? r.total : '' }],
  ['前回の測定日', (u, y) => { const r = prevUpTo(u, y); return r ? (r.date || '') : '' }],
  ['前回の総合スコア', (u, y) => { const r = prevUpTo(u, y); return r && r.total != null ? r.total : '' }],
  ['前回からの変化', (u, y) => {
    const a = prevUpTo(u, y), b = latestUpTo(u, y)
    if (!a || !b || a.total == null || b.total == null) return ''
    const d = b.total - a.total
    return (d >= 0 ? '+' : '') + d
  }],
  ['測定回数（累計）', (u, y) => measOfYear2(u, y).length],
  ['５ｍ通常歩行(秒)', (u, y) => { const r = latestUpTo(u, y); return r ? fmtCsv(r.values.walk5, 1) : '' }],
  ['開眼片足立ち(秒)', (u, y) => { const r = latestUpTo(u, y); return r ? fmtCsv(bestOf(r.values.balR, r.values.balL), 1) : '' }],
  ['握力(kg)', (u, y) => { const r = latestUpTo(u, y); return r ? fmtCsv(bestOf(r.values.gripR, r.values.gripL), 1) : '' }],
  ['TUG(秒)', (u, y) => { const r = latestUpTo(u, y); return r ? fmtCsv(r.values.tug, 1) : '' }],
  ['BMI', (u, y) => { const r = latestUpTo(u, y); return r ? fmtCsv(r.values.bmi, 1) : '' }],
  ['フレイル判定', (u, y, m, fr) => (fr ? FRAIL_LEVELS[fr.level].label : '')],
  ['フレイル該当項目数', (u, y, m, fr) => (fr ? fr.n : '')],
  ['基本CL合計点', (u, y, m, fr, ib, kc) => (kc ? kc.total : '')],
  ['事業対象者判定', (u, y, m, fr, ib, kc) => kclJudgeLabel(kc)],
  ['該当理由', (u, y, m, fr, ib, kc) => (kc ? kc.reasons.map(r => r.label).join('・') : '')],
]

// ---- ID・氏名シール差し込み用 -------------------------------------------------
// 問診票の右上に貼るシール(38.1×21.2mm)を Excel/Word の差し込み印刷で作るためのデータ。
// シール台紙のテンプレートに 1 桁ずつ配置できるよう、ID は 1 桁 = 1 列(ID 01〜ID 05)に分割する
// (1 マス 1 桁の活字になり、スキャン時の ID 読み取りが安定する)。
const idDigit = (u, i) => String(u.id || '').padStart(5, ' ')[i].trim()
const SEAL_COLS = [
  ['ID 01', (u) => idDigit(u, 0)],
  ['ID 02', (u) => idDigit(u, 1)],
  ['ID 03', (u) => idDigit(u, 2)],
  ['ID 04', (u) => idDigit(u, 3)],
  ['ID 05', (u) => idDigit(u, 4)],
  ['名前', (u) => u.name],
  ['ふりがな', (u) => u.kana],
  [wardLabel() + '_参考', (u) => u.venueName],
]

function fmtCsv(v, dec) {
  return v === null || v === undefined ? '' : Number(v).toFixed(dec)
}
function esc(v) {
  const s = String(v ?? '')
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s
}

// ---- 行政提出書式（ファイルメーカー取込形式・78 列）------------------------------
// 提出様式の列名・列順に完全一致させる。分類1〜7 = 領域別該当数、分類8 = No.1〜20 の合計。
// 「通常5m」は所要秒（測定値 秒/m × 5m）、片脚立位・握力は左右の良い方の値で出力する。
const hira = (kana) => String(kana || '').replace(/[ァ-ヶ]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0x60)).replace(/[\s　]/g, '')
// 圏域・市町村コードは「その測定当時の地区」から引く（統合しても提出先から見た地区は変わらない）
const regionCode = (u, m) => String((D.REGIONS.indexOf(areaOf(u, m).region) + 1) * 10)
const muniCode = (u, m) => String(D.MUNIS.findIndex(mu => mu.id === areaOf(u, m).muni) + 1).padStart(2, '0')
// 実データの介護度（careLevel）を優先。無ければ従来の推定にフォールバック。
const careLevel = (u) => (u.careLevel && u.careLevel !== '自立')
  ? u.careLevel
  : (u.theta < -1.7 ? '要支援2' : u.theta < -1.3 ? '要支援1' : 'なし')
const bestOf = (a, b) => (a === null || a === undefined ? b : (b === null || b === undefined ? a : Math.max(a, b)))
// 台帳に書かれていた文字をそのまま返す（無ければ空欄。推測で埋めない）
const ph = (se, phase, key) => ((se && se[phase] && se[phase][key]) || '')
// 開始時(start)/終了時(end)の測定から 1 項目を取り出して書式化する。その回が無ければ空欄
function phv(se, phase, pick) {
  const rec = se && se[phase]
  if (!rec || !rec.values) return ''
  const v = pick(rec.values)
  return (v === null || v === undefined) ? '' : fmtCsv(v, 1)
}
function ageAt(u, y, m) {
  // 評価日時点の満年齢（誕生日前後を考慮。日付が読めない場合は年度差で代用）
  const b = String(u.birthDate || '').match(/(\d{4})[/-](\d{1,2})[/-](\d{1,2})/)
  const d = m && String(m.date).match(/(\d{4})[/-](\d{1,2})[/-](\d{1,2})/)
  if (!b || !d) return u.birth ? y - u.birth : ''
  let age = +d[1] - +b[1]
  if (+d[2] < +b[2] || (+d[2] === +b[2] && +d[3] < +b[3])) age--
  return age
}
function prevMeas(u, y) {
  const ys = Object.keys(u.meas).map(Number).filter(x => x < y).sort((a, b) => b - a)
  return ys.length ? u.meas[ys[0]] : null
}
const GOV_COLS = [
  /* ★2026-12-08 現場報告「motionのCSVとファイルメーカー取り込み用とで行並びが違う」。
       いただいた提出様式（Excelシート.xlsx・78列）に列名・列順を完全一致させた。
       旧79列との違い:
       ・落ちた列 … 年度／評価開始時年齢／地区コード／市町村名／BMI／SWEET_開始時・終了時
       ・増えた列 … 住所・電話番号・備考・基本チェックリスト入力日・認知症評価_開始時/終了時
       ・改名     … 個人管理台帳:: の接頭辞なし／新総合事業→総合事業／評価日_開始時→評価開始日／
                    TUG→Timed up and go T／通常5m→5m通常歩行時間／
                    最大5m→5m通常最大時間(開始)・5m最大歩行時間(終了)※様式の表記のまま／
                    MNA→簡易栄養状態評価(MNA)／自己訓練有無→自己訓練／
                    補装具その他_開始時→補装具_開始時_その他／分類1〜7→領域の名前
       ・並び     … 基本チェックリストの領域の列（日常生活関連動作など）は、その領域の
                    設問の直後に挟まる（分類としてまとめて後ろに置かない）
       ★住所・認知症評価は台帳にデータが無いので空欄で出す（推測で埋めない）。 */
  ['ID', (u) => u.id],
  ['氏名', (u) => u.name],
  ['ふりがな', (u) => hira(u.kana)],
  ['性別', (u) => u.sexLabel],
  ['生年月日', (u) => u.birthDate],
  ['身長', (u, y, m) => m ? fmtCsv(m.values.height, 1) : ''],
  ['体重', (u, y, m) => m ? fmtCsv(m.values.weight, 1) : ''],
  ['地区・所属団体', (u, y, m) => areaOf(u, m).ward],
  ['圏域コード', (u, y, m) => regionCode(u, m)],
  ['市町村コード', (u, y, m) => muniCode(u, m)],
  ['住所', () => ''],
  ['電話番号', (u) => u.phone || ''],
  ['備考', (u) => u.note || ''],
  ['要介護度', (u) => careLevel(u)],
  ['総合事業', (u, y, m, fr, ib, kc, se) => PROGRAM_GOV[(se && se.program) || 'city']],
  ['総合事業_その他', () => ''],
  ['基本チェックリスト入力日', (u, y, m, fr, ib, kc) => (kc && kc.date) || ''],
]
/* 設問1〜25。領域の列（日常生活関連動作・運動器機能…）は、その領域の最後の設問の直後に挟む。
   領域の並びは KCL_DOMAINS の定義順（様式と同じ）。No.20 のあとだけ
   認知症 → 基本チェックリスト1-20（合計）の2列が続く。 */
const GOV_DOMAIN_LABEL = { iadl: '日常生活関連動作', motor: '運動器機能', nutrition: '低栄養状態',
  oral: '口腔機能', housebound: '閉じこもり', cognition: '認知症', depression: 'うつ' }
KCL_QUESTIONS.forEach(q => {
  GOV_COLS.push(['基本チェックリスト' + q.no, (u, y, m, fr, ib, kc) => pointCell(kc, q.no)])
  const dom = KCL_DOMAINS.find(d => d.nos[d.nos.length - 1] === q.no)
  if (dom) GOV_COLS.push([GOV_DOMAIN_LABEL[dom.id],
    (u, y, m, fr, ib, kc) => domCell(kc, dom.id)])
  if (q.no === 20) GOV_COLS.push(['基本チェックリスト1-20', (u, y, m, fr, ib, kc) => {
    return kc && kc.answered20 > 0 ? kc.first20 : ''
  }])
})
GOV_COLS.push(
  ['評価開始日', (u, y, m, fr, ib, kc, se) => (se && se.start ? se.start.date : '')],
  ['評価終了日', (u, y, m, fr, ib, kc, se) => (se && se.end ? se.end.date : '')],
  ['担当者', () => 'Cruto'],
  ['測定者', (u, y, m, fr, ib, kc, se) => ph(se, 'start', 'examiner')],
  ['訓練方法', (u, y, m, fr, ib, kc, se) => ph(se, 'start', 'trainingType')],
  ['自己訓練', (u, y, m, fr, ib, kc, se) => ph(se, 'start', 'selfTraining')],
  ['補装具_開始時', (u, y, m, fr, ib, kc, se) => ph(se, 'start', 'assistive')],
  ['補装具_開始時_その他', (u, y, m, fr, ib, kc, se) => ph(se, 'start', 'assistiveOther')],
  ['補装具_終了時', (u, y, m, fr, ib, kc, se) => ph(se, 'end', 'assistive')],
  ['補装具_終了時_その他', (u, y, m, fr, ib, kc, se) => ph(se, 'end', 'assistiveOther')],
  ['開眼片脚立位時間_開始時', (u, y, m, fr, ib, kc, se) => phv(se, 'start', v => bestOf(v.balR, v.balL))],
  ['開眼片脚立位時間_終了時', (u, y, m, fr, ib, kc, se) => phv(se, 'end', v => bestOf(v.balR, v.balL))],
  ['5m通常歩行時間_開始時', (u, y, m, fr, ib, kc, se) => phv(se, 'start', v => v.walk5)],
  ['5m通常歩行時間_終了時', (u, y, m, fr, ib, kc, se) => phv(se, 'end', v => v.walk5)],
  /* 様式の原文のまま（開始＝「5m通常最大時間」・終了＝「5m最大歩行時間」。直さない） */
  ['5m通常最大時間_開始時', (u, y, m, fr, ib, kc, se) => phv(se, 'start', v => v.walk5max)],
  ['5m最大歩行時間_終了時', (u, y, m, fr, ib, kc, se) => phv(se, 'end', v => v.walk5max)],
  ['Timed up and go T_開始時', (u, y, m, fr, ib, kc, se) => phv(se, 'start', v => v.tug)],
  ['Timed up and go T_終了時', (u, y, m, fr, ib, kc, se) => phv(se, 'end', v => v.tug)],
  ['握力_開始時', (u, y, m, fr, ib, kc, se) => phv(se, 'start', v => bestOf(v.gripR, v.gripL))],
  ['握力_終了時', (u, y, m, fr, ib, kc, se) => phv(se, 'end', v => bestOf(v.gripR, v.gripL))],
  ['簡易栄養状態評価(MNA)_開始時', () => ''],
  ['簡易栄養状態評価(MNA)_終了時', () => ''],
  ['認知症評価_開始時', () => ''],
  ['認知症評価_終了時', () => ''],
  /* コメントは現場が台帳に書いた文章をそのまま出す。
     アプリの所見文(commentFor)は本人にお渡しする結果票のための自動生成文なので、
     提出データに混ぜない。台帳に記録が無い行を所見文で埋めたい場合だけ、
     出力画面のチェックを入れる(既定は入れない＝書かれたとおりに出す)。 */
  ['開始時コメント', (u, y, m, fr, ib, kc, se, op) => ph(se, 'start', 'comment')
    || ((op && op.autoComment && se && se.start) ? commentFor(u, se.start, prevMeas(u, y)) : '')],
  ['終了時コメント', (u, y, m, fr, ib, kc, se, op) => ph(se, 'end', 'comment')
    || ((op && op.autoComment && se && se.end) ? commentFor(u, se.end, se.start) : '')],
  ['目標', (u, y, m, fr, ib, kc, se) => ph(se, 'start', 'goal')],
  ['自由記載', (u, y, m, fr, ib, kc, se) => ph(se, 'start', 'freeNote') || u.note || ''],
)

export function buildExport(state) {
  const y = state.expYear
  const scope = state.expScope
  const ward = state.expWard || 'all'
  // 絞り込みも「その年度の測定を行った当時の地区」で判定する
  // （統合していない方は現在の地区がそのまま返るため、従来と同じ結果になる）
  const inScope = (u) => {
    const m = u.meas[y] || null
    return inScopeArea(u, scope, m) && (ward === 'all' || areaOf(u, m).ward === ward)
  }
  let users = D.users.filter(inScope)
  /* C型 経過一覧は「短期集中予防サービスの対象者だけ・年度をまたいで」出す（市への報告用）。
     年度の絞り込みをかけないのは、介入の期が年度をまたぐ場合にも 1 行で出すため。 */
  if (state.expFormat === 'ctype') {
    const rows = ctypeRows(users.filter(u => u.cType))
    const csv = ctypeCsv(rows)
    return { header: csv.header, rows: csv.rows, count: csv.rows.length }
  }
  // エリア一覧は「その年度までの最新の状態」を出すので、その年度に測っていない方も対象
  if (state.expFormat === 'area') users = users.filter(u => latestUpTo(u, y))
  else if (state.expMeasuredOnly) users = users.filter(u => u.meas[y])
  users = users.slice().sort((a, b) => a.id.localeCompare(b.id))
  const cols = state.expFormat === 'gov'
    ? GOV_COLS
    : state.expFormat === 'seal'
      ? SEAL_COLS
      : state.expFormat === 'area'
        ? AREA_COLS
        : BASE_COLS.concat(state.expFrail ? FRAIL_COLS : [], state.expKcl ? KCL_COLS : [], state.expInbody ? INBODY_COLS : [])
  const header = cols.map(c => c[0])
  const opts = { autoComment: !!state.expAutoComment }
  const rows = []
  for (const u of users) {
    const list = measOfYear(u, y)
    /* 提出様式は 1 行 = 1 つの事業（新総合事業の欄が行ごとに 1 つ）。
       同じ方が同じ年度に 短期集中予防(C型) と 自治体依頼 の両方を受けることがあるため、
       行政提出書式では事業ごとに行を分ける。分けないと「サービスC」の行の終了時に
       自治体依頼の測定が入り、別の事業の測定を混ぜて提出することになる。
       ほかの書式は従来どおり 1 人 1 行（集計・確認用のため）。 */
    const progs = state.expFormat === 'gov'
      ? [...new Set(list.map(r => r.program || 'city'))]
      : [null]
    for (const pg of (progs.length ? progs : [null])) {
      const se = { ...startEnd(u, y, pg || undefined), program: pg || (list.some(r => r.program === 'cType') ? 'cType' : 'city') }
      // その行の代表の測定（身長・体重などはここから引く）
      const m = pg ? (se.end || se.start) : (u.meas[y] || null)
      const fr = m ? frailtyOf(u, y) : null
      const ib = u.inbody && u.inbody[y] ? u.inbody[y] : null
      const kc = kclScore(u, y)
      rows.push(cols.map(c => c[1](u, y, m, fr, ib, kc, se, opts)))
    }
  }
  return { header, rows, count: rows.length }
}

export function scopeLabel(state) {
  const ward = state.expWard && state.expWard !== 'all' ? ' · ' + state.expWard : ''
  if (state.expScope === 'all') return '全地域' + ward
  if (state.expScope.startsWith('region:')) return state.expScope.slice(7) + ward
  const mu = D.MUNIS.find(m => m.id === state.expScope.slice(5))
  return (mu ? mu.name : '全地域') + ward
}

const FORMAT_NAME = {
  gov: '行政提出用データ', seal: 'シール差し込み用データ', std: '体力測定データ',
  area: 'エリア別 対象者の最新状態', ctype: '短期集中予防C型 経過一覧',
}
export function fileNameOf(state) {
  const base = FORMAT_NAME[state.expFormat] || '体力測定データ'
  // C型 経過一覧は年度をまたいで出すので、ファイル名に年度を付けない
  if (state.expFormat === 'ctype') return `${base}_${scopeLabel(state)}.csv`
  return `${base}_${eraOf(state.expYear)}年度_${scopeLabel(state)}.csv`
}

export default function CsvExport() {
  const { state, set, showToast } = useStore()
  const { header, rows, count } = buildExport(state)

  const download = () => {
    const lines = [header, ...rows].map(r => r.map(esc).join(','))
    // BOM 付き UTF-8: Excel でそのまま文字化けせずに開ける
    const blob = new Blob(['\uFEFF' + lines.join('\r\n') + '\r\n'], { type: 'text/csv;charset=utf-8' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = fileNameOf(state)
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(a.href), 4000)
    showToast(`${count} 名分の CSV を出力しました（${eraOf(state.expYear)}年度 · ${scopeLabel(state)}）`)
  }

  const opt = (v, l) => ({ v, l })
  const scopeOpts = [opt('all', '全地域（すべての圏域・市町村）')]
    .concat(D.REGIONS.map(r => opt('region:' + r, '圏域: ' + r)))
    .concat(D.MUNIS.map(m => opt('muni:' + m.id, '市町村: ' + m.name)))
  // 選択中の地域スコープに属する行政区の選択肢
  // 現在の地区に加えて、統合で履歴に残った過去の地区も選べるようにする（提出の絞り込み用）
  const scopeWards = distinctSort(D.users.filter(u => inScopeArea(u, state.expScope))
    .flatMap(u => [u.venueName, ...((u.districtHistory || []).map(h => h.ward))]))
  const expWard = state.expWard || 'all'

  const previewCols = Math.min(header.length, 12)

  return (
    <div className="screen" style={{ maxWidth: 980 }}>
      {/* 出力条件 */}
      <Card pad>
        <div style={{ display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap' }}>
          <div style={{ width: 44, height: 44, borderRadius: 10, background: 'var(--brand-50)', color: 'var(--brand-600)', display: 'grid', placeItems: 'center', flexShrink: 0 }}>
            <Icon name="csvout" size={22} />
          </div>
          <div style={{ flex: 1, minWidth: 220 }}>
            <div style={{ fontSize: 15, fontWeight: 600 }}>県報告用 CSV 出力</div>
            <div style={{ fontSize: 12.5, color: 'var(--fg-3)', marginTop: 2 }}>年度と地域を指定して、指定様式の CSV を出力します（BOM 付き UTF-8 · Excel 対応）</div>
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 16, flexWrap: 'wrap' }}>
          <Overline>書式</Overline>
          <Segmented value={state.expFormat} onChange={(v) => set({ expFormat: v })}
            options={[{ v: 'std', l: '標準形式（集計・確認用）' }, { v: 'gov', l: '行政提出書式（78 列）' },
              { v: 'area', l: 'エリア別 最新状態（自治体・包括向け）' }, { v: 'ctype', l: 'C型 経過一覧（前後比較）' },
              { v: 'seal', l: 'シール差し込み用（ID・氏名）' }]} />
          {state.expFormat === 'gov' && (
            <span style={{ fontSize: 12, color: 'var(--fg-3)' }}>ファイルメーカー取込形式 — 列名・列順は提出様式と同一です</span>
          )}
          {state.expFormat === 'seal' && (
            <span style={{ fontSize: 12, color: 'var(--fg-3)' }}>問診票に貼る ID・氏名シール用 — ID は 1 桁 = 1 列（ID 01〜ID 05）で差し込み印刷に使えます</span>
          )}
          {state.expFormat === 'area' && (
            <span style={{ fontSize: 12, color: 'var(--fg-3)' }}>自治体依頼の共有用 — エリアごとに、対象者 1 人 1 行で「直近の測定と前回からの変化」を出します</span>
          )}
          {state.expFormat === 'ctype' && (
            <span style={{ fontSize: 12, color: 'var(--fg-3)' }}>短期集中予防サービス（C型）の対象者だけを、開始時 → 終了時の変化つきで出します（年度は問いません）</span>
          )}
        </div>
        <div className="form-duo" style={{ display: 'grid', gridTemplateColumns: scopeWards.length ? '0.9fr 1.3fr 1fr 1fr' : '1fr 1.4fr 1fr', gap: 14, marginTop: 14 }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div className="form-label">年度</div>
            <Select value={state.expYear} onChange={(e) => set({ expYear: Number(e.target.value) })}
              options={D.YEARS.slice().reverse().map(yy => opt(yy, eraOf(yy) + '年度（' + yy + '）'))} style={{ height: 40 }} />
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div className="form-label">対象地域</div>
            <Select value={state.expScope} onChange={(e) => set({ expScope: e.target.value, expWard: 'all' })} options={scopeOpts} style={{ height: 40 }} />
          </div>
          {scopeWards.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div className="form-label">{wardLabel()}</div>
              <Select value={expWard} onChange={(e) => set({ expWard: e.target.value })}
                options={[opt('all', 'すべての' + wardLabel())].concat(scopeWards.map(w => opt(w, w)))} style={{ height: 40 }} />
            </div>
          )}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div className="form-label">対象者</div>
            <Select value={state.expMeasuredOnly ? 'measured' : 'everyone'} onChange={(e) => set({ expMeasuredOnly: e.target.value === 'measured' })}
              options={[opt('measured', '年度の測定済のみ'), opt('everyone', '登録者全員（未測定含む）')]} style={{ height: 40 }} />
          </div>
        </div>
        {state.expFormat === 'std' ? (
          <div style={{ display: 'flex', alignItems: 'center', gap: 4, marginTop: 12, flexWrap: 'wrap' }}>
            <Overline style={{ marginRight: 8 }}>追加の列</Overline>
            <CheckRow on={state.expFrail} label="フレイル簡易評価（該当数・判定・該当項目）" onClick={() => set({ expFrail: !state.expFrail })} />
            <CheckRow on={state.expKcl} label="基本チェックリスト（合計点・事業対象者判定・領域別）" onClick={() => set({ expKcl: !state.expKcl })} />
            <CheckRow on={state.expInbody} label="SMI（骨格筋指数）" onClick={() => set({ expInbody: !state.expInbody })} />
          </div>
        ) : state.expFormat === 'gov' ? (
          <div style={{ marginTop: 12 }}>
            <div style={{ fontSize: 12, color: 'var(--fg-3)' }}>
              列構成は提出様式で固定です（基本チェックリスト 25 問の回答 0/1 と分類 1〜8 を含む 79 列）
            </div>
            <div style={{ marginTop: 8 }}>
              <CheckRow on={!!state.expAutoComment} onClick={() => set({ expAutoComment: !state.expAutoComment })}
                label="コメント欄が空の行に、アプリの所見文を入れる" />
              <div style={{ fontSize: 11.5, color: 'var(--fg-3)', marginTop: 2, lineHeight: 1.7 }}>
                通常は入れません（台帳に書かれたコメントだけを出します）。
                入れると、コメントの記録が無い行に測定結果から作った所見文が入ります
              </div>
            </div>
          </div>
        ) : (
          <div style={{ marginTop: 12, fontSize: 12, color: 'var(--fg-3)' }}>
            シール台紙（例: 38.1 × 21.2mm · A4 24 面）に Word の差し込み印刷で流し込んでください。1 行 = 1 名 = シール 1 枚です
          </div>
        )}
        <div style={{ display: 'flex', alignItems: 'center', gap: 14, marginTop: 14, paddingTop: 14, borderTop: '1px solid var(--border-subtle)', flexWrap: 'wrap' }}>
          <div style={{ fontSize: 13, color: 'var(--fg-2)' }}>
            <span className="t-num" style={{ fontSize: 20, fontWeight: 700, color: 'var(--fg-1)' }}>{count}</span> 名 ·
            <span className="t-num" style={{ marginLeft: 4 }}>{header.length}</span> 列
            <span style={{ color: 'var(--fg-3)', marginLeft: 10, fontSize: 12 }}>{fileNameOf(state)}</span>
          </div>
          <div style={{ flex: 1 }} />
          <button className="btn btn-primary btn-lg" onClick={download} disabled={count === 0}>
            <Icon name="download" size={17} strokeWidth={1.8} />
            CSV をダウンロード
          </button>
        </div>
      </Card>

      {/* プレビュー */}
      <Card style={{ overflow: 'hidden' }}>
        <div style={{ padding: '14px 20px 10px', display: 'flex', alignItems: 'baseline', justifyContent: 'space-between' }}>
          <div className="t-h4">プレビュー（先頭 8 行）</div>
          <div style={{ fontSize: 11.5, color: 'var(--fg-3)' }}>{header.length > previewCols ? `全 ${header.length} 列中 ${previewCols} 列を表示` : `全 ${header.length} 列`}</div>
        </div>
        <div style={{ overflowX: 'auto' }}>
          <table style={{ borderCollapse: 'collapse', width: '100%', fontSize: 12 }}>
            <thead>
              <tr>
                {header.slice(0, previewCols).map(h => (
                  <th key={h} style={{ padding: '7px 10px', background: 'var(--slate-25)', borderBottom: '1px solid var(--border-default)', borderRight: '1px solid var(--border-subtle)', textAlign: 'left', fontWeight: 600, whiteSpace: 'nowrap', color: 'var(--fg-2)' }}>{h}</th>
                ))}
                {header.length > previewCols && <th style={{ padding: '7px 10px', background: 'var(--slate-25)', borderBottom: '1px solid var(--border-default)', color: 'var(--fg-4)', fontWeight: 500 }}>…</th>}
              </tr>
            </thead>
            <tbody>
              {rows.slice(0, 8).map((r, i) => (
                <tr key={i}>
                  {r.slice(0, previewCols).map((c, j) => (
                    <td key={j} className="t-num" style={{ padding: '6px 10px', borderBottom: '1px solid var(--border-subtle)', borderRight: '1px solid var(--border-subtle)', whiteSpace: 'nowrap' }}>{c}</td>
                  ))}
                  {header.length > previewCols && <td style={{ padding: '6px 10px', borderBottom: '1px solid var(--border-subtle)', color: 'var(--fg-4)' }}>…</td>}
                </tr>
              ))}
              {rows.length === 0 && (
                <tr><td colSpan={previewCols} style={{ padding: '22px 10px', textAlign: 'center', color: 'var(--fg-3)', fontSize: 12.5 }}>条件に一致するデータがありません</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </Card>

      <Card pad>
        <div className="t-h4">様式について</div>
        {state.expFormat === 'gov' ? (
          <div style={{ fontSize: 12.5, color: 'var(--fg-2)', lineHeight: 1.8, marginTop: 8 }}>
            ・列名・列順は行政提出様式（ファイルメーカー取込形式・78 列）と同一です<br />
            ・「通常5m」は測定値（秒/m）を 5 m 所要秒に換算して出力します。「開眼片脚立位時間」「握力」は左右の良い方の値です<br />
            ・基本チェックリストは 25 問の回答（該当 = 1）と、分類 1〜7（領域別該当数）・分類 8（No.1〜20 の合計）を出力します<br />
            ・MNA・SWEET は未測定のため空欄です（様式上、未入力でも取り込み可能な項目）<br />
            ・測定者・訓練方法・自己訓練有無・補装具・コメント・目標・自由記載は、台帳に記録されたとおりに出します（記録が無ければ空欄）<br />
            ・「開始時」はその年度の最初の測定、「終了時」は最後の測定です。同じ年度に 2 回測った方（短期集中予防 C型 など）は両方が埋まります<br />
            ・圏域・市町村・地区コードは台帳側の設定値です。提出先のファイルメーカー設定に合わせて調整できます<br />
            ・BOM 付き UTF-8 のため Excel でダブルクリックしてもそのまま開けます
          </div>
        ) : (
          <div style={{ fontSize: 12.5, color: 'var(--fg-2)', lineHeight: 1.8, marginTop: 8 }}>
            ・列構成は県の指定様式に合わせて調整できます（現在は 基本情報 + 測定 8 項目 + BMI + 総合スコア{state.expFrail ? ' + フレイル評価' : ''}{state.expInbody ? ' + SMI' : ''}）<br />
            ・未測定の項目は空欄で出力されます（欠測扱い）<br />
            ・BOM 付き UTF-8 のため Excel でダブルクリックしてもそのまま開けます。県のシステムが Shift_JIS 指定の場合は Excel の「名前を付けて保存」で変換してください
          </div>
        )}
      </Card>
    </div>
  )
}
