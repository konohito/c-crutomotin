import { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react'
import D from './data/engine.js'
import { csvSplit } from './lib/helpers.js'
import { dbEnabled } from './lib/db.js'
import { createUserDoc, createUserWithNewId, saveUserFields, saveMeasurement, saveInbody, measKey } from './lib/realdata.js'
import { failText, isFailMsg } from './lib/errmsg.js'
import { withHold } from './lib/idle.js'

// 読み取り設定（プロトタイプの props 相当）
export const CONF_THRESHOLD = 80  // 信頼度しきい値(%)
export const BATCH_SIZE = 24      // 1 バッチの読み取り枚数

const StoreCtx = createContext(null)

const initialState = {
  screen: 'dash', q: '', navOpen: false,
  // OCR 取り込み
  imp: 'idle', impCount: 0, resolved: {}, mdNo: null, mdVals: {}, mdUser: null,
  // 台帳
  rosRegion: 'all', rosMuni: 'all', rosWard: 'all', rosStatus: 'all', rosSort: 'id', rosPage: 0,
  // 個人詳細
  detId: null, detMetric: 'total',
  // 編集（実データ）
  editUser: null, editMeas: null, editKcl: null, editBusy: false,
  // 分析
  // 本番(単一圏域)は圏域別を出さず、行政区別を既定にする
  anaYear: D.CUR, anaRegion: 'all', anaWard: 'all', anaUnit: dbEnabled() ? 'ward' : 'region', anaItem: 'gripR',
  dashItem: 'gripR', exItem: 'gripR', exSex: 'all', exAge: 'all', exCohort: 'all', exFrom: D.YEARS[0],
  // PDF
  pdfMode: 'single', pdfUser: null, pdfMuni: 'sakuragawa', pdfWard: 'all', pdfYear: D.CUR, pdfQ: '',
  pdfDate: '',   // 測定日で一括出力するときの日付（2026-09-23 ユーザー依頼）
  /* ★2026-10-08 現場報告「同日に2グループ測定した時の、PDF出力→印刷がダブって
     出てくるので、分けて出力できるとすごいスムーズかと思いました」。
     測定日で出すとき、その日に測ったどの団体を出すかを選べるようにした。
     'all' のままなら今までどおり、その日の全員が出る。
     ※市町村モードの pdfWard とは別に持つ（同じキーを使うと互いに書き換えてしまう）。 */
  pdfDateWard: 'all',
  incRadar: true, incTrend: true, incPrev: true, incAvg: true, incComment: true, incFrail: true, incInbody: true, incKcl: true,
  // 用紙作成（本番は測定会イベントが無いので市町村＋行政区で選ぶ）
  shMode: dbEnabled() ? 'muni' : 'event', shEvent: '', shMuni: 'sakuragawa', shWard: 'all', shBlank: 0, shLimit: 0, shKind: 'meas', shEra: 0,
  // モバイル
  mob: 'home', mShots: 0, mSent: 0,
  // カレンダー
  calY: D.jstNow().getFullYear(), calM: D.jstNow().getMonth() + 1,
  evOpen: false, evDate: '', evKind: 'meas', evTitle: '', evVenue: '', evMuni: 'sakuragawa', evTime: '',
  customMunis: [], evNewMuni: '', evNewRegion: '', evStaff: [],
  eventsErr: false,   // 予定を読めなかった（0 件と見分ける）
  // 承認済み職員（測定者の選択肢）と、古いIDの対応表。どちらも Firestore から読む
  staffList: [], legacyExaminers: {},
  // 本番(実データ)ではダミーのサンプル予定は出さない
  customEvents: dbEnabled() ? [] : [
    { date: '2025/09/26', kind: 'class', title: 'いきいき百歳体操 教室', venue: '第一地区公民館', time: '10:00〜11:30' },
    { date: '2025/09/30', kind: 'meet', title: '圏域連絡会議', venue: '県庁 3F 会議室', time: '14:00〜' },
  ],
  // 卒業証書（短期集中予防C型の修了者へ）
  certYear: 'all', certPicked: {}, certDate: '', certIssuer: 0,
  // 請求突き合わせ（期間は既定で直近2か月。画面側で今日から算出）
  bilFrom: '', bilTo: '', bilRegion: 'all', bilMuni: 'all',
  // CSV 出力
  expYear: D.CUR, expScope: 'all', expWard: 'all', expMeasuredOnly: true, expFrail: true, expInbody: true, expKcl: true, expFormat: 'std', expAutoComment: false,
  // メモ / CSV / 新規登録
  memos: {}, memoDraft: '', csvMuni: 'sakuragawa', csvDrag: false,
  regOpen: false, regName: '', regKana: '', regBirth: '', regSex: '', regMuni: 'sakuragawa', regWard: '', regCare: '', regPhone: '', regError: '',
  toast: null,
  // グラフの年表示（era=令和 / west=西暦）
  yearFmt: 'era',
  // パスワード変更モーダル
  pwOpen: false,
  // データ変更カウンタ（D を直接ミューテートした際の再描画用）
  rev: 0,
}

export const EV_KINDS = {
  meas: ['測定会', 'var(--brand-100)', 'var(--brand-800)'],
  class: ['体操教室', 'var(--info-50)', 'var(--info-700)'],
  meet: ['会議・研修', 'var(--slate-100)', 'var(--slate-600)'],
  other: ['その他', 'var(--slate-100)', 'var(--slate-600)'],
}

// 会場マスタ由来の測定会イベント（不変なのでモジュールスコープで 1 回だけ構築）
const VENUE_EVENTS = (() => {
  const evs = []
  D.MUNIS.forEach(mu => mu.venues.forEach(v => {
    const code = v[0]
    /* ★見本の予定に測定者は入れない（実在の氏名をコードに置かないため）。
         本番の予定（Firestore）は承認済み職員のIDを持つ。 */
    Object.keys(D.DATES[code]).forEach(yy => evs.push({ date: D.DATES[code][yy], kind: 'meas', venue: v[1], muni: mu.name, code, time: '受付 9:30〜', staff: [] }))
  }))
  return evs
})()

// initial は検査用（npm run check）に初期状態を差し込むためだけのもの。本番では渡さない
export function StoreProvider({ children, initial }) {
  const [state, setState] = useState(initial ? { ...initialState, ...initial } : initialState)
  const timers = useRef({})

  const set = useCallback((patch) => {
    setState(s => ({ ...s, ...(typeof patch === 'function' ? patch(s) : patch) }))
  }, [])

  const showToast = useCallback((msg) => {
    clearTimeout(timers.current.toast)
    setState(s => ({ ...s, toast: msg }))
    /* 失敗の知らせは理由が続くので長めに出す（2.8 秒では読み切れない）。判定は errmsg.js の 1 か所 */
    const bad = isFailMsg(msg)
    timers.current.toast = setTimeout(() => setState(s => ({ ...s, toast: null })), bad ? 7000 : 2800)
  }, [])

  const value = useMemo(() => ({ state, set, setState, showToast, timers }), [state, set, showToast])
  return <StoreCtx.Provider value={value}>{children}</StoreCtx.Provider>
}

export function useStore() {
  return useContext(StoreCtx)
}

// ============ 派生ヘルパー（state 依存） ============

export const batchN = () => Math.min(BATCH_SIZE, D.sheets.length)
export const sheetsAll = () => D.sheets.slice(0, batchN())

// 用紙のフラグ（脚本フラグ + 信頼度しきい値による自動フラグ）
export function flagsFor(sheet) {
  const t = CONF_THRESHOLD
  const out = sheet.flags.slice()
  const scripted = new Set(out.map(f => f.field).filter(Boolean))
  const hasNameFlag = out.some(f => f.type === 'name')
  D.SHEET_COLS.forEach(cid => {
    const f = sheet.fields[cid]
    if (!scripted.has(cid) && f.conf > 0 && f.conf < t) {
      out.push({ type: 'digit', field: cid, message: '読み取りの確からしさが ' + t + '% 未満の項目があります。' })
    }
  })
  if (!hasNameFlag && sheet.nameConf < t) out.push({ type: 'name', message: '氏名がはっきり読み取れなかった用紙です。台帳のどなたかを確認してください。' })
  return out
}
export const flaggedCols = (sheet) => new Set(flagsFor(sheet).map(f => f.field).filter(Boolean))
export const needsReview = (sheet) => flagsFor(sheet).length > 0

export function pendingSheets(state) {
  if (state.imp === 'idle') return []
  const upto = state.imp === 'run' ? state.impCount : batchN()
  return sheetsAll().slice(0, upto).filter(s => needsReview(s) && !state.resolved[s.no])
}

// ============ カレンダー / イベント ============

export const allMunis = (state) => D.MUNIS.concat(state.customMunis)
export const muniByName = (state, name) => allMunis(state).find(x => x.name === name)
// 本番(実データ)では会場マスタ由来のダミー測定会イベントは出さない（イベントは未移行のため）
export const allEvents = (state) => (dbEnabled() ? [] : VENUE_EVENTS).concat(state.customEvents)
/* 測定者のIDから氏名へ。**氏名はコードに持たない**（承認済み職員＝Firestore の staff から引く）。
   ★古いID（st01〜st10）は、氏名の対応表が Firestore の config/legacyExaminers にあれば使う。
     無いあいだは「以前の担当者」と出す。人数は分かるので黙って消さない。 */
export const staffNames = (ids, staffList, legacy) => (ids || []).map(id => {
  const hit = (staffList || []).find(x => x.uid === id)
  if (hit) return String(hit.name || '').trim() || null
  const old = (legacy || {})[id]
  if (old && String(old.name || '').trim()) return String(old.name).trim()
  if (D.isLegacyExaminerId(id)) return '以前の担当者'
  return null
}).filter(Boolean)

// ============ メモ ============

export function memosFor(state, u) {
  // 画面で足した直後の分（state）→ 台帳に保存済みの分（Firestore 由来の u.memos）→ 旧 note の順
  if (state.memos[u.id]) return state.memos[u.id]
  if (Array.isArray(u.memos) && u.memos.length) return u.memos
  if (!u.note) return []
  const last = Object.values(u.meas).slice(-1)[0]
  return [{ date: last ? last.date : '2024/10/01', text: u.note, by: '測定時記録' }]
}

// ============ OCR 取り込み操作 ============

export function openSheetVals(state, no) {
  const sheet = sheetsAll().find(x => x.no === no)
  if (!sheet) return null
  const res = state.resolved[no]
  const vals = {}
  D.SHEET_COLS.forEach(cid => {
    if (res) { vals[cid] = res.values[cid] === null ? '' : String(res.values[cid]); return }
    const fl = sheet.flags.find(f => f.field === cid)
    const f = sheet.fields[cid]
    if (fl && fl.type === 'blank') vals[cid] = ''
    else if (fl && fl.type === 'range' && fl.suggest === 'swap') vals[cid] = cid === 'height' ? String(sheet.fields.weight.value) : (cid === 'weight' ? String(sheet.fields.height.value) : D.fmt(f.value, 1))
    else if (fl && fl.type === 'range' && fl.suggest) vals[cid] = fl.suggest
    else if (fl && fl.candidates) vals[cid] = fl.candidates[0]
    else vals[cid] = f.raw === '' ? '' : String(f.value)
  })
  return { mdNo: no, mdVals: vals, mdUser: (res && res.userId) || sheet.userId }
}

// ============ CSV 取り込み ============

/* CSV の取り込み。
   以前はここで D.users をメモリ上だけ書き換えており、「取り込みました」と出しても
   Firestore には 1 件も入らず、再読み込みで丸ごと消えていた（現場で「入力が翌日に戻る」
   と言われていた症状そのもの）。本番（Firebase 設定あり）では 1 件ずつ台帳へ保存し、
   保存できなかった件数を必ず画面に出す。 */
export async function importCsvText({ text, fname, state, set, showToast }) {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter(l => l.trim())
  if (lines.length < 2) { showToast('CSV にデータ行が見つかりません'); return }
  /* ★2026-11-24 InBody(LookinBody)の生エクスポート（英語ヘッダ）にも対応する。
     ・ヘッダ先頭の番号プレフィックス「1.」「15.」を外す（"1. Name"→"Name"。etl-inbody.py と同じ）。
     ・基準値の列（"Lower Limit (Weight Normal Range)" 等）を誤って拾わないよう limit/range/標準 を除外。 */
  const head = csvSplit(lines[0]).map(h => h.replace(/[\s　"]/g, '').replace(/^\d+\./, ''))
  const fi = (f) => head.findIndex(f)
  const noLim = (h) => !/limit|range|標準|norm/i.test(h)   // 基準値・正常範囲の列を外す
  const iId = fi(h => /ID|ＩＤ|番号/i.test(h) && !/会場|電話|郵便|ＦＡＸ|FAX/i.test(h))
  const iName = fi(h => (h.includes('氏名') || h.includes('名前') || /^name$/i.test(h)) && !/かな|カナ|ふりがな|フリガナ|nickname/i.test(h))
  const iKana = fi(h => /かな|カナ|ふりがな|フリガナ/.test(h))
  const iBirth = fi(h => h.includes('生年月日'))
  const iSex = fi(h => h.includes('性別'))
  const iTel = fi(h => h.includes('電話'))
  const iWalk = fi(h => h.includes('歩行') || /5m|５ｍ/i.test(h))
  const iBalR = fi(h => h.includes('片足') && h.includes('右'))
  const iBalL = fi(h => h.includes('片足') && h.includes('左'))
  const iGripR = fi(h => h.includes('握力') && h.includes('右'))
  const iGripL = fi(h => h.includes('握力') && h.includes('左'))
  const iTug = fi(h => /TUG|ＴＵＧ/i.test(h))
  const iHt = fi(h => (h.includes('身長') || /^height$/i.test(h)) && noLim(h))
  const iWt = fi(h => (h.includes('体重') || /^weight$/i.test(h)) && noLim(h))
  if (iName < 0) { showToast('「氏名」列が見つかりません。ヘッダー行をご確認ください'); return }

  // 体組成計の書き出し形式の判別: 骨格筋量・体脂肪率・SMI などの列があれば紐づけ取り込みにする
  //   ★英語ヘッダ(LookinBody 生エクスポート)にも対応。基準値列は noLim で除外。
  //   ★SMM(骨格筋量・全身)と SMI(骨格筋指数)は別物。SMI は smm を含まない 'smi' で拾う（etl と同じ）。
  const iSmm = fi(h => (h.includes('骨格筋量') || /skeletalmusclemass/i.test(h) || /^smm$/i.test(h)) && noLim(h))
  const iFat = fi(h => (h.includes('体脂肪') || /percentbodyfat/i.test(h) || /^pbf$/i.test(h)) && noLim(h))
  const iSmi = fi(h => (/骨格筋指数/.test(h) || /skeletalmuscleindex/i.test(h) || /asmi/i.test(h)
    || /smi/i.test(h.toLowerCase().replace(/smm/g, ''))) && noLim(h))
  const iScore = fi(h => /InBody点数|ＩｎＢｏｄｙ点数|inbodyscore/i.test(h) || h === '点数')
  if (iSmm >= 0 || iSmi >= 0 || iFat >= 0) {
    let linked = 0, unmatched = 0, failed = 0
    const iWtLocal = fi(h => (h.includes('体重') || /^weight$/i.test(h)) && noLim(h))
    for (const line of lines.slice(1)) {
      const c = csvSplit(line)
      const val = (i) => (i >= 0 && i < c.length ? String(c[i]).trim() : '')
      const name = val(iName).replace(/[\s　]+/g, '')
      if (!name) continue
      const id = val(iId).replace(/[^\d]/g, '')
      const u = (id && D.users.find(x => x.id === id)) || D.users.find(x => x.name.replace(/[\s　]/g, '') === name)
      if (!u) { unmatched++; continue }
      const num = (i) => { const sv = val(i).replace(/[^\d.\-]/g, ''); if (!sv) return null; const n = parseFloat(sv); return isNaN(n) ? null : n }
      const ib = {
        weight: num(iWtLocal) ?? (u.meas[D.CUR] ? u.meas[D.CUR].values.weight : null),
        smm: num(iSmm), fatPct: num(iFat), smi: num(iSmi), score: num(iScore),
      }
      try {
        // saveInbody がメモリ（u.inbody）と Firestore の両方を更新する
        await saveInbody(u.id, D.CUR, ib, (u.meas[D.CUR] && u.meas[D.CUR].date) || D.TODAY)
        linked++
      } catch (e) {
        console.error('体組成計データの保存に失敗:', u.id, e)
        failed++
      }
    }
    set(s => ({ rev: s.rev + 1 }))
    showToast('「' + fname + '」から体組成計のデータ ' + linked + ' 名分を台帳に保存しました'
      + (unmatched ? '（未一致 ' + unmatched + ' 件）' : '')
      + (failed ? '　※ ' + failed + ' 件は保存できませんでした。通信を確認してやり直してください' : ''))
    return
  }

  const mu = D.MUNIS.find(x => x.id === state.csvMuni) || D.MUNIS[0]
  const live = dbEnabled()
  let added = 0, updated = 0, measN = 0, failedUser = 0, failedMeas = 0
  const takenIds = [] // ID がもう台帳に在って書かなかった行（画面の名簿に出ていない方の ID）
  for (const line of lines.slice(1)) {
    const c = csvSplit(line)
    const val = (i) => (i >= 0 && i < c.length ? String(c[i]).trim() : '')
    const name = val(iName).replace(/[\s　]+/g, '')
    if (!name) continue
    const id = val(iId).replace(/[^\d]/g, '')
    let u = (id && D.users.find(x => x.id === id)) || D.users.find(x => x.name.replace(/[\s　]/g, '') === name)
    const sexRaw = val(iSex)
    // 性別が書いていない行は空のまま取り込む（女と決めつけない）
    const sex = /女|F/i.test(sexRaw) ? 'F' : (/男|M/i.test(sexRaw) ? 'M' : '')
    let isNewRow = false
    if (!u) {
      const code = mu.venues[0][0]
      // 生年月日が読めない行は空のまま取り込む（1950 年で埋めない）
      const by = D.birthYearOf(val(iBirth))
      u = {
        id: id || '', name, kana: val(iKana) || '', sex,
        sexLabel: D.sexLabelOf(sex), birth: by, birthDate: val(iBirth) || '', age: by ? D.CUR - by : null,
        muni: mu.id, muniName: mu.name, region: mu.region, venueCode: code, venueName: mu.venues[0][1],
        phone: val(iTel), joined: D.CUR, isNew: true, theta: 0, meas: {}, inbody: {}, kcl: {},
      }
      isNewRow = true
    }
    // 台帳（Firestore）へ保存してからメモリに足す。保存できなかった行は取り込まない
    // （画面にだけ出て翌日に消える、という状態を作らないため）。
    try {
      if (isNewRow) {
        /* ID が書いていない行は、保存と同時に採番する（同時に登録している別の端末と
           同じ番号にならないように）。ID が書いてある行は、その ID のまま保存する。 */
        if (u.id) { if (live) await createUserDoc(u) }
        else await createUserWithNewId(u, u.venueCode)
        D.users.push(u); added++
      } else {
        if (val(iTel) && val(iTel) !== u.phone) {
          if (live) await saveUserFields(u.id, { phone: val(iTel) })
          else u.phone = val(iTel)
        }
        updated++
      }
    } catch (e) {
      console.error('利用者の保存に失敗:', e && e.code)
      if (e && e.idTaken) takenIds.push(u.id)
      else failedUser++
      continue
    }
    const num = (i) => { const sv = val(i).replace(/[^\d.\-]/g, ''); if (!sv) return null; const n = parseFloat(sv); return isNaN(n) ? null : n }
    let walk5 = num(iWalk), balR = num(iBalR), balL = num(iBalL), gripR = num(iGripR), gripL = num(iGripL), tug = num(iTug), height = num(iHt), weight = num(iWt)
    if (balR === null && balL !== null) balR = balL
    if (balL === null && balR !== null) balL = balR
    if (gripR === null && gripL !== null) gripR = gripL
    if (gripL === null && gripR !== null) gripL = gripR
    if (walk5 !== null && balR !== null && gripR !== null && tug !== null) {
      const v = { walk5, walk5max: null, balR, balL, gripR, gripL, tug, height, weight }
      try {
        /* saveMeasurement はあり得ない値（体重 591kg など）をここで弾き、
           メモリと Firestore の両方を同じ内容に揃える。
           評価日を渡さないと年度キーの文書になり、同じ年度の 2 回目で上書きされて
           前の測定が消えるため、必ず今日の日付を入れる。
           さらに「その日の測定」を文書キーで名指しして渡す。名指ししないと
           saveMeasurement が「その年度の代表（＝前回の測定）」を書き換え先だと解釈し、
           同じ年度の前の測定を今日の日付へ引っ越して無効化してしまう。
           熊本市の短期集中予防（C型）は開始時と終了時を同じ年度に測るため、
           これをやると開始時の記録が消える。 */
        if (live) await saveMeasurement(u.id, D.CUR, v, D.TODAY, measKey(u.id, D.TODAY, D.CUR))
        else {
          // 身長か体重が無ければ BMI は空のまま（22 で埋めない）。採点は score.js の 1 か所
          const sc = D.scoreOf(u, v)
          u.meas[D.CUR] = { values: sc.values, axes: sc.axes, total: sc.total, date: D.TODAY }
          D.ensureKcl(u, D.CUR, D.TODAY)
        }
        measN++
      } catch (e) {
        console.error('測定値の保存に失敗:', u.id, e)
        failedMeas++
      }
    }
  }
  set(s => ({ screen: 'ros', rosStatus: 'all', rosRegion: 'all', rosMuni: 'all', rosSort: 'id', rosPage: 0, rev: s.rev + 1 }))
  const ng = failedUser + failedMeas
  const takenNote = takenIds.length
    ? `　※ 参加者 ID がすでに台帳にある ${takenIds.length} 行は書き込んでいません（ID ${takenIds.slice(0, 5).join('・')}${takenIds.length > 5 ? ' ほか' : ''}）。ファイルの ID を確かめてください`
    : ''
  showToast('「' + fname + '」から ' + (added + updated) + ' 名を台帳に保存しました（新規 ' + added + ' / 測定結果 ' + measN + ' 件）'
    + (ng ? '　※ ' + ng + ' 件は保存できませんでした（利用者 ' + failedUser + ' / 測定 ' + failedMeas + '）。内容と通信を確認してやり直してください' : '')
    + takenNote)
}

export function readCsvFile({ file, state, set, showToast }) {
  if (!file) return
  if (!/\.csv$|text\/csv/i.test(file.name + '|' + file.type)) { showToast('CSV ファイルを選択してください'); return }
  const fname = file.name
  const reader = new FileReader()
  reader.onload = () => {
    let text
    const buf = new Uint8Array(reader.result)
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(buf) }
    catch { try { text = new TextDecoder('shift-jis').decode(buf) } catch { text = new TextDecoder().decode(buf) } }
    showToast('「' + fname + '」を取り込んでいます…')
    // 取り込みは 1 件ずつ台帳へ保存する。途中で落ちても必ず画面に出す（黙って終わらせない）
    // 取り込みの途中は自動ログアウトで切らない（src/lib/idle.js）
    withHold('import', importCsvText)({ text, fname, state, set, showToast })
      .catch((e) => { console.error('CSV 取り込みに失敗:', e); showToast(failText('取り込みに失敗しました', e)) })
  }
  reader.readAsArrayBuffer(file)
}
