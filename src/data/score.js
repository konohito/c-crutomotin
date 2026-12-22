/* 体力測定の採点（5 つの軸の点と総合点）。★採点の式はこのファイル 1 か所だけに置く。
   画面・保存・取り込み・見本データは、すべてここの関数を呼ぶ（式を写して書かない）。

   確定した決まり（2026-12-22）
   ・測っていない軸には点を付けない（null）。5 点にも 1 点にもしない。
   ・総合点 = round( 測った軸の点の合計 ÷ (測った軸の数 × 5) × 100 )。
     5 軸とも測った人は、これまでの式 round(合計 ÷ 25 × 100) と必ず同じ点になる。
   ・1 軸も測っていなければ総合点は無し（null。画面では「—」）。
   ・体格（BMI）は、身長と体重のどちらかが無ければ測っていない扱い。
   ・性別か生年月日が入っていない人は採点しない（どの軸も null・総合点も null）。
   ・過去の記録は計算し直さない（resolveScore を参照）。

   このファイルは何も import しない（検査から素の node で読めるようにするため）。 */

export const AXIS_IDS = ['walk', 'balance', 'grip', 'mobility', 'body']

const TH = {
  // walk の閾値は 1m あたりの秒数(歩行速度の逆数。0.75 秒/m ≒ 1.33m/s)。
  // 記録用紙・実データの walk5 は「5m 合計の秒数」なので、採点時に 5 で割って比較する
  walk:  { M: [1.4, 1.0, 0.85, 0.7], F: [1.5, 1.1, 0.9, 0.75] },  // low better(秒/m)
  balance: { M: [3, 10, 25, 50], F: [3, 8, 20, 45] },              // high better
  grip:  { M: [26, 30, 34, 38], F: [16, 19, 22, 25] },             // high better
  mobility: { M: [12, 9, 7.5, 6], F: [13, 9.5, 8, 6.5] },          // low better
}
function score4(t, v, low) {
  if (low) return v <= t[3] ? 5 : v <= t[2] ? 4 : v <= t[1] ? 3 : v <= t[0] ? 2 : 1
  return v >= t[3] ? 5 : v >= t[2] ? 4 : v >= t[1] ? 3 : v >= t[0] ? 2 : 1
}
function bmiScore(bmi) {
  const d = Math.abs(bmi - 22)
  return d <= 1.5 ? 5 : d <= 3 ? 4 : d <= 4.5 ? 3 : d <= 6.5 ? 2 : 1
}

/* 値が入っているか。0 は「測った結果が 0」なので入っている扱い（欠測ではない）。
   ★`Number(v)` にそのまま通さないこと。空白だけの文字・true/false・[] を黙って 0 や 1 にしてしまい、
     測っていない歩行・TUG に 5 点（満点）が付く。数字と、数字として読める文字だけを「入っている」とする
     （realdata.js の numeric と同じ考え方）。 */
export const hasValue = (v) => {
  if (typeof v === 'number') return !Number.isNaN(v)
  if (typeof v !== 'string') return false
  const t = v.trim()
  return t !== '' && !Number.isNaN(Number(t))
}
const bestOf2 = (a, b) => (hasValue(a) && hasValue(b) ? Math.max(a, b) : hasValue(a) ? a : hasValue(b) ? b : null)
const r1 = (n) => Math.round(n * 10) / 10
export const bmiFrom = (h, w) => (h && w ? r1(w / Math.pow(h / 100, 2)) : null)

export const isSex = (s) => s === 'M' || s === 'F'
/* 台帳の性別の文字を M / F に寄せて読む（前後の空白・大文字小文字・全角・「男／女／男性／女性」）。
   読めなければ ''。★読むだけ。台帳に保存してある値は書き換えない。
   以前は 'M' と完全に一致しないものを全部「女」と出していた。寄せずに空にすると、
   「女」「f」「F 」と保存してある人の性別が黙って消え、採点もされなくなる。 */
export function normSex(s) {
  const t = String(s == null ? '' : s).trim().toUpperCase().replace(/Ｍ/g, 'M').replace(/Ｆ/g, 'F')
  if (t === 'M' || t === 'MALE' || t === '男' || t === '男性') return 'M'
  if (t === 'F' || t === 'FEMALE' || t === '女' || t === '女性') return 'F'
  return ''
}
export const sexLabelOf = (s) => (s === 'M' ? '男' : s === 'F' ? '女' : '')

/* 生年月日の文字から生まれた年を読む。読めなければ null（★1950 などで埋めない）。 */
export function birthYearOf(sv) {
  const s = String(sv == null ? '' : sv)
  let m = s.match(/(\d{4})/); if (m) return +m[1]
  m = s.match(/[SsＳ昭]\D*(\d{1,2})/); if (m) return 1925 + +m[1]
  m = s.match(/[TtＴ大]\D*(\d{1,2})/); if (m) return 1911 + +m[1]
  return null
}
export const hasBirth = (u) => !!(u && (u.birth || birthYearOf(u.birthDate)))

/* 採点できない理由（画面にそのまま出す文）。採点できるなら ''。
   ★採点に要るのは性別だけ（点の境目が男女で違う）。生年月日は採点に使わないので、
     空でも採点する。生年月日が要るのは年齢・年代を出す場面だけ。 */
export function scoreBlock(u) {
  return (!u || !normSex(u.sex)) ? '性別を入れてください' : ''
}

const emptyAxes = () => ({ walk: null, balance: null, grip: null, mobility: null, body: null })

/* 5 つの軸の点。測っていない軸は null。性別が無ければ全部 null。 */
export function axesOf(sex, v) {
  if (!isSex(sex) || !v) return emptyAxes()
  const bal = bestOf2(v.balR, v.balL)
  const grip = bestOf2(v.gripR, v.gripL)
  /* 体格: BMI の値が入っていれば測った扱い（身長・体重が記録に無くても。これまでと同じ点）。
     BMI が無いときは身長・体重の両方から出す。どちらかが無ければ測っていない。 */
  const bmi = hasValue(v.bmi) ? Number(v.bmi)
    : (hasValue(v.height) && hasValue(v.weight) ? bmiFrom(Number(v.height), Number(v.weight)) : null)
  return {
    walk: hasValue(v.walk5) ? score4(TH.walk[sex], v.walk5 / 5, true) : null, // 5m 合計秒 → 秒/m(例: 3.0秒 → 0.6 → 5点)
    balance: bal !== null ? score4(TH.balance[sex], bal, false) : null,
    grip: grip !== null ? score4(TH.grip[sex], grip, false) : null,
    mobility: hasValue(v.tug) ? score4(TH.mobility[sex], v.tug, true) : null,
    body: bmi !== null ? bmiScore(bmi) : null,
  }
}

export const measuredAxes = (axes) => AXIS_IDS.filter(k => axes && typeof axes[k] === 'number')

/* 総合点。測った軸だけで 100 点満点に直す。1 軸も無ければ null。 */
export function totalOf(axes) {
  const ks = measuredAxes(axes)
  if (!ks.length) return null
  const sum = ks.reduce((a, k) => a + axes[k], 0)
  return Math.round((sum / (ks.length * 5)) * 100)
}

/* 測定値の形をそろえる（左右の片方だけ測ったときは良い方として両方に入れる・BMI は身長体重から）。 */
export function normValues(v) {
  v = v || {}
  return {
    walk5: v.walk5 ?? null, walk5max: v.walk5max ?? null,
    balR: v.balR ?? v.balL ?? null, balL: v.balL ?? v.balR ?? null,
    gripR: v.gripR ?? v.gripL ?? null, gripL: v.gripL ?? v.gripR ?? null,
    tug: v.tug ?? null, height: v.height ?? null, weight: v.weight ?? null,
    bmi: v.bmi ?? bmiFrom(v.height, v.weight),
  }
}

/* 採点する。user は { sex, birth, birthDate } を持つもの。
   戻り値: { values, axes, total }。採点できない人は axes が全部 null・total が null。 */
export function scoreOf(user, v) {
  const values = normValues(v)
  if (scoreBlock(user)) return { values, axes: emptyAxes(), total: null }
  const axes = axesOf(normSex(user.sex), values)
  return { values, axes, total: totalOf(axes) }
}

/* ---- 過去の記録を計算し直さないための照合 ------------------------------------
   2026-12-22 より前の式。測っていない軸にも点が付く（歩行・複合動作は 5 点、ほかは 1 点）。
   ★新しい採点には使わない。保存済みの点が「当時の式で付けた点のまま」かを確かめるためだけに残す。 */
export function legacyScoreOf(sex, v) {
  const vv = normValues(v)
  try {
    const axes = {
      walk: score4(TH.walk[sex], vv.walk5 / 5, true),
      balance: score4(TH.balance[sex], Math.max(vv.balR, vv.balL), false),
      grip: score4(TH.grip[sex], Math.max(vv.gripR, vv.gripL), false),
      mobility: score4(TH.mobility[sex], vv.tug, true),
      body: bmiScore(vv.bmi),
    }
    return { values: vv, axes, total: Math.round(((axes.walk + axes.balance + axes.grip + axes.mobility + axes.body) / 25) * 100) }
  } catch {
    return { values: vv, axes: { walk: 1, balance: 1, grip: 1, mobility: 1, body: 1 }, total: 0 }
  }
}

const sameAxes = (a, b) => !!a && !!b && AXIS_IDS.every(k => a[k] === b[k])

/* 画面に出す点を決める。
   stored = 記録に保存してある { axes, total }（無ければ null）。
   ・保存してある点が、いまの測定値を当時の式で採点した結果と同じ
       → 過去の記録。保存してある点をそのまま出す（計算し直さない）。
   ・保存してある点が無い、または測定値をあとから直していて点が古い
       → いまの決まりで採点する。
   戻り値: { values, axes, total, kept }（kept=true は保存してある点をそのまま出した） */
export function resolveScore(user, v, stored) {
  if (stored && typeof stored.total === 'number' && stored.axes) {
    const old = legacyScoreOf(user ? normSex(user.sex) : undefined, v)
    if (old.total === stored.total && sameAxes(old.axes, stored.axes)) {
      return { values: old.values, axes: { ...stored.axes }, total: stored.total, kept: true }
    }
  }
  return { ...scoreOf(user, v), kept: false }
}

/* ---- 「測定値が変わったか」の比べ方（ここ 1 か所） --------------------------------
   保存してある値の形はまちまち（数値が文字で入っている・空が null でなく未設定・BMI だけある）。
   形の違いを「変わった」と読むと、何も直していない保存で過去の点を付け直してしまう。
   ・"12.5" と 12.5 は同じ。空（null・未設定・''）どうしは同じ
   ・左右の片方だけの値は、補ってから比べる
   ・BMI は、身長・体重が両方あれば計算値どうしで比べる（保存してある BMI の端数の違いを見ない）
   ・BMI だけある記録（身長・体重なし）は、新しい側に BMI が無ければ保存してある BMI を保ったまま比べる
   ★丸めて比べない。0.01 でも直したら「変わった」になる（画面の丸めは formValuesOf が持ち込まない）。 */
const numOf = (x) => (hasValue(x) ? Number(x) : null)
const hasBoth = (o) => !!numOf(o.height) && !!numOf(o.weight)
/* BMI だけある記録の BMI を、新しい値に引き継ぐ（入力欄に BMI が無いので、引き継がないと消える） */
export function keepBmi(existing, v) {
  const e = existing || {}, n = { ...(v || {}) }
  if (!hasValue(n.bmi) && !hasBoth(n) && hasValue(e.bmi) && !hasBoth(e)) n.bmi = e.bmi
  return n
}
function canonValues(v) {
  v = v || {}
  const c = {}
  for (const k of ['walk5', 'walk5max', 'balR', 'balL', 'gripR', 'gripL', 'tug', 'height', 'weight']) c[k] = numOf(v[k])
  if (c.balR === null) c.balR = c.balL; if (c.balL === null) c.balL = c.balR
  if (c.gripR === null) c.gripR = c.gripL; if (c.gripL === null) c.gripL = c.gripR
  c.bmi = (c.height && c.weight) ? bmiFrom(c.height, c.weight) : numOf(v.bmi)
  return c
}
export const sameValues = (existing, v) => JSON.stringify(canonValues(existing)) === JSON.stringify(canonValues(keepBmi(existing, v)))

/* 編集画面の入力欄（文字）→ 保存する測定値。
   ★さわっていない欄は、保存してある値をそのまま返す（画面の 2 桁丸めを持ち込まない）。
     身長・体重をさわっていなければ、保存してある BMI もそのまま返す。
     これが無いと、開いて保存しただけで値が変わり、過去の点を付け直してしまう。
   orig = 保存してある values（新しく足すときは {}）、form = 入力欄の文字、keys = 入力欄の項目。 */
export const formTextOf = (x) => (x == null ? '' : String(x))
export function formValuesOf(orig, form, keys) {
  orig = orig || {}
  const touched = (k) => form[k] !== formTextOf(orig[k])
  const values = {}
  for (const k of keys) {
    const x = String(form[k] ?? '').trim()
    if (x === '') values[k] = null
    else if (!touched(k) && hasValue(orig[k])) values[k] = Number(orig[k])
    else values[k] = Math.round(parseFloat(x) * 100) / 100
  }
  if (!touched('height') && !touched('weight') && hasValue(orig.bmi)) values.bmi = Number(orig.bmi)
  else if (values.height && values.weight) values.bmi = bmiFrom(values.height, values.weight)
  return values
}

/* 測定を保存するときに、点（axes / total）も一緒に保存するか。保存するならその点、しないなら null。
   ★保存した点が正（画面を開くたびの計算に頼らない）。ただし過去の点は付け直さない:
   ・性別が読めない人 … 採点できないので書かない（保存してあった点を null で上書きしない）
   ・もう点が保存してあり、測定値が 1 つも変わっていない … 書かない（過去の点・固定した点をそのまま残す）
   ・それ以外（新しい測定・測定値を直した） … いまの決まりの点を書く
   existing = 台帳にいまある測定の中身（無ければ null）。個別の保存・読み取りの本登録・名簿の一括取り込みが使う。 */
export function scoreToStore(existing, user, v) {
  if (scoreBlock(user)) return null
  if (existing && typeof existing.total === 'number' && sameValues(existing.values, v)) return null
  const s = scoreOf(user, v)
  return { axes: s.axes, total: s.total }
}
