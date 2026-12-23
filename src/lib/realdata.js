/* 実データ（Firestore）の読み込み → エンジンの利用者配列に差し込む継ぎ目。
   VITE_FIREBASE_CONFIG があり、認証済みで、Firestore に users がある場合のみ実データを使う。
   未設定・データ無しなら false を返し、従来のシードデモのまま。
   個人情報を含むため、実データはログイン内（認証後）でのみ読み込む。 */
import D, { setUsers, replaceMunis, setYears } from '../data/engine.js'
import { scoreOf, resolveScore, normSex, sameValues, keepBmi, sexLabelOf, birthYearOf } from '../data/score.js'
import { dbEnabled, getFs } from './db.js'
import { assertSavable, assertSmiSavable } from './validate.js'
import { createUserWithFreshId, createUserWithGivenId } from './userId.js'
import { errText } from './errmsg.js'
import { hold } from './idle.js'

export const realDataEnabled = () => dbEnabled()

/* 所属者未確定の測定（unassigned: true）。読み込みのたびに入れ替える。
   利用者に紐づいていないので台帳・集計・提出物には一切出ない。点検パネルの表示用。 */
const _unassigned = []
export const unassignedMeasurements = () => _unassigned.slice()

/* 採点は src/data/score.js の 1 か所（scoreOf / resolveScore）。ここに式を書かない。
   保存してある点（axes / total）を持つ過去の記録は、その点をそのまま出す（計算し直さない）。 */
const storedOf = (m) => ((m && (m.axes || typeof m.total === 'number')) ? { axes: m.axes || null, total: typeof m.total === 'number' ? m.total : null } : null)

/* 性別・生年月日を直したあと、その人の記録の点を出し直す（保存してある過去の点はそのまま）。 */
export function rescoreUser(u) {
  if (!u) return
  const recs = new Set([...(u.series || []), ...Object.values(u.meas || {})])
  recs.forEach(r => {
    if (!r || !r.values) return
    const s = resolveScore(u, r.values, r.stored || null)
    r.axes = s.axes; r.total = s.total
  })
}

/* 測定ドキュメント ID。
   旧: `{利用者ID}_{年度}` … 1 年度 1 件しか持てず、同じ年度に 2 回測ると
       後の測定が前の測定を上書きして消していた（熊本市の C 型・短期集中は
       開始時と終了時を約 3 か月間隔で測るため、開始時が毎回消えていた）。
   新: `{利用者ID}_{測定日}` … 測定日ごとに 1 件。同じ年度に何回でも入る。
   評価日が未記入のものだけ、従来どおり年度キーにフォールバックする。 */
// 評価日 → YYYYMMDD。「2026/09/7」のように 0 詰めされていない表記も揃える
export const compactDate = (date) => {
  const s = String(date || '')
  /* 区切りの無い 8 桁（20260907）もそのまま受ける（2026-09-24）。
     PDF一括印刷の測定日のプルダウンは、選んだ値をこの 8 桁で持っている。
     ここで受けないと、選んだ直後に空に戻り「測定日を選んでください」のままになる。 */
  const m8 = s.match(/^\s*(\d{4})(\d{2})(\d{2})\s*$/)
  if (m8) return m8[1] + m8[2] + m8[3]
  const m = s.match(/(\d{4})\D+(\d{1,2})\D+(\d{1,2})/)
  return m ? m[1] + m[2].padStart(2, '0') + m[3].padStart(2, '0') : ''
}
/* 保存する評価日は必ず 0 詰めの YYYY/MM/DD に揃える。
   「2026/09/7」のような書き方が混ざると、同じ日が別の日として数えられてしまう。 */
export const normDate = (v) => {
  const m = String(v ?? '').match(/(\d{4})\D+(\d{1,2})\D+(\d{1,2})/)
  return m ? `${m[1]}/${m[2].padStart(2, '0')}/${m[3].padStart(2, '0')}` : null
}
export const measKey = (id, date, year) => {
  const d = compactDate(date)
  return d ? `${id}_${d}` : `${id}_${year}`
}
// 並べ替え用のキー。評価日が無いものは年度の頭に置く
const sortKeyOf = (m) => compactDate(m.date) || `${m.year}0000`

/* 体力測定の項目（身長・体重・BMI は体格なので入れない）。
   InBody 単独の記録は身長・体重しか持たないので、ここで分かれる。 */
export const FITNESS_KEYS = Object.freeze(['walk5', 'walk5max', 'balR', 'balL', 'gripR', 'gripL', 'tug'])

/* 数字として読める値か。
   ★`Number(x)` にそのまま通さないこと。`Number` は 空白だけの文字 → 0、
     true → 1、false → 0、[] → 0、[5] → 5 と黙って数字にしてしまう。
     そのまま使うと、値が入っていない記録を「値がある」と数えてしまう。 */
function numeric(x) {
  if (typeof x === 'number') return Number.isFinite(x)
  if (typeof x !== 'string') return false          // 真偽値・配列・オブジェクトは値ではない
  const s = x.trim()
  if (s === '') return false
  return Number.isFinite(Number(s))
}

/* その測定に**体力測定の値が実際に入っているか**。
   ★この判定はここ 1 か所だけに置く。2 か所に書くと必ず食い違う。 */
export function hasFitnessValues(values) {
  if (!values || typeof values !== 'object' || Array.isArray(values)) return false
  return FITNESS_KEYS.some((k) => numeric(values[k]))
}

/* 推移グラフ・スコア・参加年に数えない記録か。
   `inbodyOnly` は「体力測定が無い記録」の印で、スコア 0 の点が推移グラフに出るのを
   防ぐために付ける（merge.js / etl-inbody.py / db.js が付ける）。

   ★印だけを見てはいけない。印が付いたあとに体力測定の値が入ることがある
     （例: InBody 単独で先に作られた記録へ、あとから紙の測定値を足した）。
     そのとき印が残っていると、**値は入っているのに画面に 1 つも出ない**。
     2026-11-11 に本番で実際に起きていた（20 件・R7 の推移グラフが空のままだった）。
   → **値があるかどうかを先に見る。** 値があれば印は古いものとして扱い、測定として数える。
     値が無いときだけ印に従う（従来どおりの動き）。 */
export function isInbodyOnlyRecord(m) {
  if (!m || !m.inbodyOnly) return false
  return !hasFitnessValues(m.values)
}

// Firestore の user ドキュメント + 測定群 → エンジン形式の利用者オブジェクト
// (電子手帳のポータル読み込み(techo.js)からも使う)
/* 以前は生年月日が空のとき「—」という文字を保存していた。読むときは空として扱う
   （台帳の値は書き換えない。提出物に「—」が出るのを防ぐ）。 */
const cleanBirthDate = (s) => { const t = String(s || '').trim(); return t === '—' || t === '-' ? '' : t }

export function toEngineUser(u, measList) {
  /* 性別・生年月日が入っていない人は、空のまま持つ（女・1950 年などで埋めない）。 */
  const who = { sex: normSex(u.sex), birth: u.birth || null, birthDate: cleanBirthDate(u.birthDate) }
  const meas = {}, inbody = {}, kcl = {}, series = []
  for (const m of measList) {
    // 評価年の修正で別年度に移した元ドキュメント。監査のため残すが表示・集計には使わない
    if (m.voided) continue
    // InBody(体組成): ETL(etl-inbody.py)が突合して測定に付与した inbody を読む。旧 inbodySmi も後方互換。
    if (m.inbody) {
      const ib = m.inbody
      inbody[m.year] = {
        smm: ib.smm ?? null, smi: ib.smi ?? null, fatPct: ib.fatPct ?? null,
        score: ib.score ?? null, weight: ib.weight ?? (m.values ? m.values.weight : null) ?? null,
        date: ib.testDate || m.date || null,
      }
    } else if (m.inbodySmi != null) {
      inbody[m.year] = { smi: m.inbodySmi, smm: null, fatPct: null, score: null }
    }
    // InBody 単独の記録（その年の体力測定が台帳に無い。例: 令和5年度）は
    // 参加履歴・スコアには入れず、InBody 欄にのみ表示する。
    // 問診票の実回答(kclAnswers)。kihon.js の kclScore が読む raw 形式に変換する
    if (m.kclAnswers) kcl[m.year] = { raw: { ...((kcl[m.year] || {}).raw || {}), ...m.kclAnswers }, date: m.date || null }
    if (isInbodyOnlyRecord(m)) continue
    const s = resolveScore(who, m.values || {}, storedOf(m))
    series.push({
      values: s.values, axes: s.axes, total: s.total, stored: storedOf(m), frozenBy: m.scoreFrozenBy || '', date: m.date || null, review: !!m.review,
      year: Number(m.year), key: m._id || measKey(u.id, m.date, m.year),
      source: m.source || '',
      /* 測定の目的。'cType' = 短期集中予防サービス（通所型サービスC）の介入前後の測定、
         'city' = 自治体依頼のエリア報告向けの測定（既定）。
         同じ方が両方を受けうるため、利用者ではなく測定の属性として持つ。 */
      program: m.program === 'cType' ? 'cType' : 'city',
      /* 台帳(熊本市の個人管理台帳)にしか無い記入項目。提出 CSV はここから出す。
         アプリ側で作文・推定しない(以前は測定者が空、コメントが自動生成文、
         補装具が備考からの推測、訓練方法が全員「集団」になっていた)。 */
      examiner: m.examiner || '', trainingType: m.trainingType || '',
      selfTraining: m.selfTraining || '', goal: m.goal || '', freeNote: m.freeNote || '',
      assistive: m.assistive || '', assistiveOther: m.assistiveOther || '',
      comment: m.comment || '',
    })
  }
  // 測定日の昇順。同じ年度に複数回あってもすべて残す（推移はこの配列を見る）
  series.sort((a, b) => (sortKeyOf(a) < sortKeyOf(b) ? -1 : sortKeyOf(a) > sortKeyOf(b) ? 1 : 0))
  // 年度キーの参照（既存画面との互換）。同じ年度に複数あるときは「その年度の最新」を代表にする
  for (const r of series) {
    const cur = meas[r.year]
    if (!cur || sortKeyOf(r) >= sortKeyOf(cur)) meas[r.year] = r
  }
  const years = Object.keys(meas).map(Number)
  return {
    id: u.id, name: u.name || '', kana: u.kana || '',
    sex: who.sex, sexLabel: sexLabelOf(who.sex),
    birth: u.birth || null, birthDate: cleanBirthDate(u.birthDate),
    age: u.birth ? (D.CUR - u.birth) : (u.age || null),
    muni: u.muni || 'kashima', muniName: u.muniName || '嘉島町', region: u.region || '嘉島町圏域',
    venueCode: u.venueCode || 900, venueName: u.ward || u.venueName || '',
    phone: u.phone || '', careLevel: u.careLevel || '',
    joined: years.length ? Math.min(...years) : D.CUR, theta: 0,
    note: u.note || '', flags: u.flags || [], walkIn: !!u.walkIn,
    /* 気づきメモ。利用者文書の配列項目に残す（以前は画面の中だけに置いていたため、
       「登録しました」と出ても再読み込みで消えていた）。 */
    memos: Array.isArray(u.memos) ? u.memos : [],
    portal: u.portal || null, // 電子手帳アカウント { loginId, issuedAt }
    // 統合（同一人物の名寄せ）関連。archived な方は台帳・集計・出力に出さない
    archived: !!u.archived, mergedInto: u.mergedInto || null, extId: u.extId || '',
    /* 短期集中予防サービス（C型）の対象者か。
       正は測定側の program（測定の属性）。利用者側はそこから導くだけで二重に持たない
       （別々に持つと必ず食い違うため）。C型の測定を 1 件でも持てば対象者。 */
    cType: series.some(r => r.program === 'cType'),
    // 地区（行政区）の履歴。[{ ward, muni, muniName, region, venueCode, dates:[測定日] }]
    // 行政提出 CSV / 結果票は「その測定当時の地区」をここから引く
    districtHistory: u.districtHistory || [],
    meas, inbody, kcl, series,
  }
}

// ---- 編集（Phase③）: メモリ即時反映 + Firestore 保存 --------------------------
/* 利用者の基本情報を更新（氏名・かな・性別・生年月日・市町村/行政区・介護度・電話）。
   districtChange は地区（市町村・行政区）を変えたときの扱い:
     'fix'   … 入力の誤りを直す。過去の測定もまとめて新しい地区で扱う（既定。提出 CSV は今までどおり）
     'moved' … 引っ越し・所属変更。これまでの測定は前の地区のまま出す（履歴に残す）
   誤りの訂正で勝手に履歴が増えると、提出 CSV が過去の誤った地区のまま出てしまうため既定は 'fix'。 */
export async function saveUserFields(id, patch, districtChange = 'fix') {
  const release = hold('saving') // 保存の途中は自動ログアウトで切らない（src/lib/idle.js）
  try {
  const u = D.users.find(x => x.id === id)
  // 地区が変わるか（変わる場合、'moved' なら変更前の地区をこれまでの測定日つきで履歴に残す）
  let history = null
  if (u && districtChange === 'moved') {
    const wardChanged = patch.venueName !== undefined && patch.venueName !== u.venueName
    const muniChanged = patch.muniName !== undefined && patch.muniName !== u.muniName
    if (wardChanged || muniChanged) {
      const dates = (u.series || []).map(r => r.date).filter(Boolean)
      history = [...(u.districtHistory || []), {
        ward: u.venueName || '', muni: u.muni || '', muniName: u.muniName || '',
        region: u.region || '', venueCode: u.venueCode ?? null,
        dates, fromUserId: u.id, source: 'edit', at: new Date().toISOString(),
      }]
    }
  }
  /* 先に台帳へ保存し、保存できてから画面の名簿を直す。
     以前は先に名簿を書き換えていたため、保存に失敗しても画面には直した内容が出ていた
     （「保存に失敗しました」と出ているのに直って見え、読み込み直すと元に戻る）。 */
  /* 生年月日を書き換えたときだけ、生まれた年も合わせる。消したら生まれた年も空にする
     （1950 年などで埋めない）。生年月日に触っていない保存では、生まれた年は動かさない。 */
  let newBirth = u ? (u.birth ?? null) : null
  const birthChanged = patch.birthDate !== undefined && (!u || String(patch.birthDate) !== String(u.birthDate || ''))
  if (birthChanged) newBirth = birthYearOf(patch.birthDate)
  const sexChanged = patch.sex !== undefined && (!u || patch.sex !== u.sex)
  if (dbEnabled()) {
    const { fs, db } = await getFs()
    const doc = {}
    for (const k of ['name', 'kana', 'sex', 'birthDate', 'careLevel', 'phone']) {
      if (patch[k] !== undefined) doc[k] = patch[k]
    }
    if (patch.muniName !== undefined) { doc.muniName = patch.muniName; doc.muni = patch.muniName }
    if (patch.venueName !== undefined) doc.ward = patch.venueName
    if (birthChanged) doc.birth = newBirth
    if (history) doc.districtHistory = history
    await fs.setDoc(fs.doc(db, 'users', id), doc, { merge: true })
  }
  if (u) {
    Object.assign(u, patch)
    if (patch.sex !== undefined) u.sexLabel = sexLabelOf(patch.sex)
    if (birthChanged) { u.birth = newBirth; u.age = newBirth ? D.CUR - newBirth : null }
    if (birthChanged || sexChanged) rescoreUser(u)
    // 市町村は名前で登録・編集する（新しい市町村名を打てば自動で選択肢に増える）。
    if (patch.muniName !== undefined) u.muni = patch.muniName
    if (history) u.districtHistory = history
  }
  } finally { release() }
}

// 新規利用者の文書の中身。venueName＝行政区。muni はメモリの id と一致させる（再読込後もフィルタが揃うように）。
function userDocOf(u) {
  return {
    name: u.name || '', kana: u.kana || '', sex: normSex(u.sex),
    birth: u.birth ?? null, birthDate: u.birthDate || '',
    muni: u.muni || '', muniName: u.muniName || '', region: u.region || '',
    ward: u.venueName || '', venueCode: u.venueCode ?? null,
    phone: u.phone || '', careLevel: u.careLevel || '',
    walkIn: !!u.walkIn, // 当日受付の仮登録(正式登録で false に。true の間は台帳一覧に出さない)
  }
}

/* ID が決まっている新規利用者を Firestore に保存（CSV に ID が書いてある行など）。
   ★その ID がもう台帳に在れば書かない（失敗にする。e.idTaken = true）。上書きしない。 */
export async function createUserDoc(u) {
  const release = hold('saving') // 保存の途中は自動ログアウトで切らない（src/lib/idle.js）
  try {
  if (!dbEnabled()) return
  const { fs, db } = await getFs()
  await createUserWithGivenId({ fs, db }, { id: u.id, docOf: () => userDocOf(u) })
  } finally { release() }
}

/* 参加者 ID を採番して新規利用者を保存する。u.id に決まった ID を入れて返す。
   ★ID を先に決めて createUserDoc を呼ぶ形にしないこと。2 台で同時に登録すると同じ番号が出て、
     後の人が前の人を上書きする（src/lib/userId.js の説明を参照）。
   ★メモリ（D.users）への追加は、これが成功してから呼び出し側で行う。 */
export async function createUserWithNewId(u, code) {
  const release = hold('saving') // 保存の途中は自動ログアウトで切らない（src/lib/idle.js）
  try {
  const firstId = D.newUserId(code)
  if (!dbEnabled()) { u.id = firstId; return firstId }
  const { fs, db } = await getFs()
  u.id = await createUserWithFreshId({ fs, db }, {
    firstId,
    taken: (id) => D.users.some(x => x.id === id),
    docOf: () => userDocOf(u),
  })
  return u.id
  } finally { release() }
}

// 年度の測定値を更新（5領域・総合スコアを再計算 + Firestore 保存）
// date(評価日)を渡すと合わせて保存する(undefined なら触らない。'' は未記入=null 扱い)
// key を渡すと その測定ドキュメントを更新する（同じ年度に複数回ある場合の指定用）。
// 省略時は「その年度の最新の測定」、それも無ければ評価日から新しいドキュメントを作る。
// opts.force=true で範囲チェックを素通しする（職員が「この値のまま保存」を選んだとき）。
export async function saveMeasurement(id, year, values, date, key, opts = {}) {
  const release = hold('saving') // 保存の途中は自動ログアウトで切らない（src/lib/idle.js）
  try {
  /* 人体としてあり得ない値（体重 591kg・身長 51.6cm・握力 222kg など）は、
     台帳にもメモリにも一切触れる前にここで止める。保存経路はすべてこの関数を通るため、
     ここが最後の砦になる。しきい値と根拠は src/lib/validate.js を参照。 */
  assertSavable(values, opts)
  const u = D.users.find(x => x.id === id)
  // 評価日は 0 詰めに正規化して保存する（書式のゆれで同じ日が分かれるのを防ぐ）
  let d = date === undefined ? undefined : (normDate(date) || null)
  /* opts.create=true は「過去の測定を新しく足す」とき。既存の測定を掴まないようにする。
     これが無いと、年度だけ指定して保存したときに その年度の既存の測定を上書きしてしまう。 */
  const target = opts.create ? null
    : ((u && u.series || []).find(r => key ? r.key === key : false)
      || (key ? null : (u && u.meas[year]) || null))
  const oldKey = target ? target.key : null
  // BMI だけある記録（身長・体重なし）は、入力欄に BMI が無いので、保存してある BMI を引き継ぐ
  const s = scoreOf(u, target ? keepBmi(target.values, values) : values)
  /* 保存してある点（axes / total）を書き換えるのは「測定値が変わったとき」だけ。
     ・測定値が 1 つも変わっていない保存（評価日だけ直した等）では点に触らない
       ＝過去の記録の点を、日付の訂正のついでに新しい式で付け直さない
     ・性別が入っていない人は採点できないので、保存してあった点を null で上書きしない */
  /* 比べ方は score.js の sameValues（文字と数値・空の書き方・BMI の端数の違いを「変わった」と読まない）。
     変わっていなければ測定値も書かない（書くと保存してある値の形が変わり、保存してある点と合わなくなる） */
  const same = !!target && sameValues(target.values, values)
  const writeScore = !!u && !!normSex(u.sex) && !same
  /* 新規の測定で評価日が渡されなかった場合は「今日」を入れる。
     日付が無いと年度キーのままになり、同じ年度に 2 回測ったときに
     また上書きで消えてしまうため（この不具合の再発防止）。 */
  if (!target && (d === undefined || d === null)) {
    const t = new Date()
    d = `${t.getFullYear()}/${String(t.getMonth() + 1).padStart(2, '0')}/${String(t.getDate()).padStart(2, '0')}`
  }
  // 評価日を変えたら、ドキュメント ID も新しい日付のものに移す（ID と評価日を食い違わせない）
  const newKey = measKey(id, d !== undefined ? d : (target && target.date), year)
  /* 先に台帳へ保存し、保存できてから画面の名簿に入れる（失敗したのに画面にだけ出る、を防ぐ）。 */
  if (dbEnabled()) {
    const { fs, db } = await getFs()
    const doc = { userId: id, year: Number(year), ...(same ? {} : { values: s.values }) }
    /* 点も一緒に保存する（これ以降は「保存してある点」がこの記録の点になる）。
       測定値だけ直して点が古いまま残る、を防ぐ。writeScore の決まりは上を参照。 */
    if (writeScore) {
      doc.axes = s.axes; doc.total = s.total
      /* 配信前に固定した過去の点（scripts/freeze-past-scores.mjs）を付け直したら、
         「固定した」の印は外す（もう固定した点ではない。戻す道具もこの記録には触らなくなる） */
      if (target && target.frozenBy) { doc.scoreFrozenAt = fs.deleteField(); doc.scoreFrozenBy = fs.deleteField() }
    }
    if (d !== undefined) doc.date = d
    /* 過去の測定を足すとき、その評価日に無効化済みのドキュメントが残っていることがある
       （引っ越しや訂正のあと）。merge で書くと voided が立ったままになり、
       「追加したのに画面に出ない」状態になるため、ここで必ず有効に戻す。 */
    if (opts.create) doc.voided = false
    if (oldKey && oldKey !== newKey) {
      // 日付が変わってドキュメントが引っ越すとき。中身を引き継いでから元を無効化する
      const snap = await fs.getDoc(fs.doc(db, 'measurements', oldKey))
      const base = snap.exists() ? snap.data() : {}
      delete base.voided
      /* ★2026-10-02: ここは merge 無しの setDoc だった。
         引っ越し先（newKey）に問診票の回答(kclAnswers)が既に入っていると、
         日付を直しただけで**その回答が丸ごと消えて**いた。
         現場は読み取りの修正で評価日を直すので、実際に踏む経路。
         merge: true にして、引っ越し先にしか無い項目（問診回答など）を残す。
         voided は merge だと引っ越し先の古い true が残ってしまうため、
         ここで必ず false を書いて有効に戻す（上の delete base.voided と同じ意図）。 */
      // 測定値が変わっていない引っ越しは、元の文書の値をそのまま運ぶ（元の文書が読めなければ手元の値を書く）
      const carried = (base.values === undefined && doc.values === undefined) ? { values: s.values } : {}
      await fs.setDoc(fs.doc(db, 'measurements', newKey), { ...base, ...doc, ...carried, voided: false }, { merge: true })
      await fs.setDoc(fs.doc(db, 'measurements', oldKey), { userId: id, year: Number(year), voided: true }, { merge: true })
    } else {
      await fs.setDoc(fs.doc(db, 'measurements', newKey), doc, { merge: true })
    }
    // 電子手帳（本人ログイン）は list が使えず文書 ID 指定でしか読めないため、
    // 利用者文書に測定キーの索引を持たせておく（techo.js の loadPortalData が読む）
    try {
      await fs.setDoc(fs.doc(db, 'users', id), { measKeys: fs.arrayUnion(newKey) }, { merge: true })
    } catch (e) { console.warn('measKeys index update failed:', e && e.message) }
  }
  if (u) {
    const rec = target || { values: {}, axes: null, total: null, date: null, review: false, year: Number(year), key: newKey, source: '' }
    if (!same) rec.values = s.values
    if (writeScore) {
      rec.axes = s.axes; rec.total = s.total
      rec.stored = { axes: s.axes, total: s.total }
      rec.frozenBy = ''
    } else {
      // 点を保存し直していないので、保存してある点（あれば）から出し直すだけ
      const r = resolveScore(u, rec.values, rec.stored || null)
      rec.axes = r.axes; rec.total = r.total
    }
    if (d !== undefined) rec.date = d
    if (!rec.date) rec.date = null
    rec.year = Number(year); rec.key = newKey
    u.series = u.series || []
    if (!target) u.series.push(rec)
    u.series.sort((a, b) => (sortKeyOf(a) < sortKeyOf(b) ? -1 : sortKeyOf(a) > sortKeyOf(b) ? 1 : 0))
    /* 年度の代表（その年度の最新）を全年度ぶん取り直す。
       評価日を変えると年度も変わるため、元の年度の代表が古い記録を指したままにならないようにする。 */
    u.meas = {}
    for (const r of u.series) {
      const cur = u.meas[r.year]
      if (!cur || sortKeyOf(r) >= sortKeyOf(cur)) u.meas[r.year] = r
    }
    const ys = Object.keys(u.meas).map(Number)
    if (ys.length) u.joined = Math.min(...ys)
    // 評価日は測定ドキュメント共通のため、同年の問診カードの表示日も揃える
    if (d !== undefined && u.kcl && u.kcl[year]) u.kcl[year].date = d
  }
  return s
  } finally { release() }
}

/* 評価年の付け替え(moveMeasurementYear)は廃止した。
   year 項目だけを書き換える作りだったため、ドキュメントのキー({利用者ID}_{測定日})と
   評価日はそのままで年度だけがずれ、「評価日は本日・年度は昨年」という食い違った記録ができた。
   その状態で評価日を直すとドキュメントごと引っ越し、本日の測定が消える事故が起きた(2026/09/17)。
   いまは年度を評価日から自動で決めるため(fiscalYearOfDate)、この関数は不要。
   過去の測定を足したいときは saveMeasurement(..., { create: true }) で新しい測定を作る。 */

// 年度の基本チェックリスト回答を保存（はい/いいえのみ残し、丸ごと置き換える）
// 誤読の訂正で「未回答」に戻した設問がきちんと消えるように、
// setDoc(merge) のキー単位マージではなく updateDoc でマップごと置き換える。
// date(評価日)を渡すと合わせて保存する(undefined なら触らない。'' は未記入=null 扱い)
export async function saveKclAnswers(id, year, answers, date) {
  const release = hold('saving') // 保存の途中は自動ログアウトで切らない（src/lib/idle.js）
  try {
  const clean = {}
  Object.entries(answers || {}).forEach(([k, v]) => { if (v === 'yes' || v === 'no') clean[k] = v })
  const d = date === undefined ? undefined : (normDate(date) || null)
  const u = D.users.find(x => x.id === id)
  // 先に台帳へ保存し、保存できてから画面の名簿を直す
  if (dbEnabled()) {
    const { fs, db } = await getFs()
    // 問診票はその年度の測定と同じドキュメントに入れる（同年度に複数あるときは最新＝代表）
    const rep = u && u.meas[year]
    const ref = fs.doc(db, 'measurements', (rep && rep.key) || measKey(id, d !== undefined ? d : (rep && rep.date), year))
    // セキュリティルールが userId/year を要求するため、先に merge で確保しておく
    const base = { userId: id, year: Number(year) }
    if (d !== undefined) base.date = d
    await fs.setDoc(ref, base, { merge: true })
    await fs.updateDoc(ref, { kclAnswers: clean })
  }
  if (u) {
    u.kcl = u.kcl || {}
    const prevDate = (u.kcl[year] || {}).date || null
    u.kcl[year] = { raw: clean, date: d !== undefined ? d : prevDate }
    // 評価日は測定ドキュメント共通のため、同年の測定側の表示日も揃える
    if (d !== undefined && u.meas[year]) u.meas[year].date = d
  }
  return clean
  } finally { release() }
}

/* 気づきメモを 1 件追加する（利用者文書の memos 配列に足す）。
   arrayUnion で足すので、同じ方を 2 台の端末で同時に開いていても取りこぼさない。
   メモは消さない（訂正は追記で残す）＝台帳の監査性を測定値と揃える。 */
export async function addUserMemo(id, memo) {
  const release = hold('saving') // 保存の途中は自動ログアウトで切らない（src/lib/idle.js）
  try {
  const entry = { date: memo.date || '', text: String(memo.text || ''), by: memo.by || '', at: new Date().toISOString() }
  if (dbEnabled()) {
    const { fs, db } = await getFs()
    await fs.setDoc(fs.doc(db, 'users', id), { memos: fs.arrayUnion(entry) }, { merge: true })
  }
  const u = D.users.find(x => x.id === id)
  if (u) { u.memos = [...(u.memos || []), entry] }
  return entry
  } finally { release() }
}

/* InBody(体組成)の値を、その年度の測定ドキュメントに保存する。
   CSV の紐づけ取り込みから呼ぶ（以前は画面の中だけに入れていたため再読み込みで消えていた）。
   測定値(values)には触らない。ルールが userId/year を要求するので必ず一緒に書く。 */
export async function saveInbody(id, year, inbody, date) {
  const release = hold('saving') // 保存の途中は自動ログアウトで切らない（src/lib/idle.js）
  try {
  const u = D.users.find(x => x.id === id)
  // SMI は画面に出す唯一の値なので、あり得ない値はここで止める（桁の打ち間違い対策）
  assertSmiSavable(inbody && inbody.smi, u ? u.sex : '')
  const rep = u && u.meas && u.meas[year]
  const d = normDate(date) || (rep && rep.date) || null
  const key = (rep && rep.key) || measKey(id, d, year)
  const clean = {}
  for (const k of ['smm', 'smi', 'fatPct', 'score', 'weight']) {
    clean[k] = (inbody && inbody[k] != null) ? inbody[k] : null
  }
  clean.testDate = d
  if (dbEnabled()) {
    const { fs, db } = await getFs()
    await fs.setDoc(fs.doc(db, 'measurements', key), {
      userId: id, year: Number(year), ...(d ? { date: d } : {}), inbody: clean,
    }, { merge: true })
  }
  if (u) { u.inbody = u.inbody || {}; u.inbody[year] = { ...clean, date: d } }
  return clean
  } finally { release() }
}

// Firestore から全利用者・全測定を読み込み、エンジンへ適用する。
// 戻り値: { loaded: 実データを適用したか, denied: 権限なし(未承認の職員) }
export async function loadRealData() {
  if (!dbEnabled()) return { loaded: false }
  try {
    const { fs, db } = await getFs()
    const usnap = await fs.getDocs(fs.collection(db, 'users'))
    // 本番(Firebase 設定あり)では、データが無くてもシード(ダミー)を表示しない。空の台帳にする。
    if (usnap.empty) { setUsers([]); return { loaded: true, empty: true } }
    const msnap = await fs.getDocs(fs.collection(db, 'measurements'))
    const byUser = {}
    // ドキュメント ID（＝測定日キー）も渡す。同じ年度に複数回ある測定を区別するのに使う
    _unassigned.length = 0
    msnap.forEach(d => {
      const m = d.data()
      /* 持ち主が分からない測定（台帳の取り違えで別の方に付いていたもの）。
         利用者に紐づけずに保持し、点検パネルに出して担当者に確認してもらう。
         勝手に利用者を作らない・値は 1 項目も捨てない、という方針のための置き場。 */
      if (m.unassigned) { _unassigned.push({ ...m, _id: d.id }); return }
      ;(byUser[m.userId] ||= []).push({ ...m, _id: d.id })
    })
    // 統合でアーカイブした方は台帳から外す（削除はしていないので、統合画面から元に戻せる）
    const list = usnap.docs.map(d => toEngineUser({ id: d.id, ...d.data() }, byUser[d.id] || []))
      .filter(u => u.name && !u.archived)
    // 市町村と行政区を選択肢に登録(複数市町村に対応: 嘉島町 + 熊本市各区 など)。
    // 利用者数の多い市町村を先頭にする(当日受付などの既定値が従来どおり嘉島町になるように)
    const muniIds = [...new Set(list.map(u => u.muni).filter(Boolean))]
      .sort((a, b) => list.filter(u => u.muni === b).length - list.filter(u => u.muni === a).length)
    let vc = 900
    const munis = muniIds.map((id) => {
      const us = list.filter(u => u.muni === id)
      const wards = [...new Set(us.map(u => u.venueName).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ja'))
      return { id, name: us[0].muniName || String(id), region: us[0].region || '', tel: '', venues: wards.map(w => [vc++, w]) }
    })
    replaceMunis(munis.length ? munis : [{ id: 'kashima', name: '嘉島町', region: '嘉島町圏域', tel: '', venues: [] }])
    // 年度の選択肢を実データに合わせる（今年度＋データにある年度。固定しない）
    setYears(list.flatMap(u => (u.series || []).map(r => Number(r.year))))
    setUsers(list)
    return { loaded: true }
  } catch (e) {
    if (e && e.code === 'permission-denied') return { loaded: false, denied: true }
    /* 読み込みに失敗したときに、そのまま画面を出してはいけない。
       本番の台帳が 1 件も入っていない状態（＝見本用のダミーの名簿）のまま業務画面が開き、
       「データが消えた」ように見えるうえ、その上から登録・編集ができてしまう。
       失敗は失敗として画面に出し、やり直せるようにする。 */
    console.error('loadRealData failed:', e)
    return { loaded: false, error: errText(e) }
  }
}
