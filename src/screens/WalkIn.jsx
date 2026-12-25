import { useEffect, useRef, useState } from 'react'
import D from '../data/engine.js'
import { useStore } from '../store.jsx'
import { dbEnabled, wardLabel, watchWalkins, updateWalkin, deleteWalkin, clearWalkInFlag, commitRecognition, commitKclRecognition, deleteSheetImage, sheetImageUrl } from '../lib/db.js'
import { createUserWithNewId, saveUserFields, saveMeasurement, measKey } from '../lib/realdata.js'
import { wardIdCode, muniOfWard, batchDate } from '../lib/helpers.js'
import { findExisting } from '../lib/merge.js'
import { Card, Select, Help } from '../ui/kit.jsx'
import { Icon } from '../ui/icons.jsx'
import { KclAnswerChips, kclSideList, ansKind, ANS_STYLE } from '../ui/kclanswers.jsx'
import { checkValues } from '../lib/validate.js'
import { errText, failText } from '../lib/errmsg.js'
import { withHold } from '../lib/idle.js'

/* 当日受付 取り込み — 台帳に登録の無い当日参加者の受付キュー。
   当日受付用の記録用紙・問診票(様式 R7-02W / R7-03W)をスキャンすると、通常の取り込みではなくここに届く。
   流れ: pending(受付待ち)
     → 仮登録して取り込み(利用者を walkIn フラグ付きで作成 + 測定値を本登録。台帳一覧にはまだ出ない)
     → この時点で結果用紙(PDF 出力)が使える
     → 正式登録(walkIn フラグを外す)で利用者台帳に載る */

const distinct = (arr) => [...new Set(arr.filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ja'))

// 公開デモ用のサンプル(Firebase 未設定時のみ。流れを画面上で試せる)
const DEMO_ENTRIES = [
  {
    id: 'demo-1', walkinStatus: 'pending', batchId: 'demo', ocrName: '当日 一郎', ocrKana: 'とうじつ いちろう',
    fields: { height: { value: 158.2 }, weight: { value: 54.0 }, gripR: { value: 28.5 }, gripL: { value: 27.0 }, walk5: { value: 3.4 }, walk5max: { value: 2.8 }, tug: { value: 7.9 }, balR: { value: 42.0 }, balL: { value: 38.5 } },
  },
  {
    id: 'demo-2', walkinStatus: 'pending', batchId: 'demo', ocrName: '当日 花子', ocrKana: 'とうじつ はなこ',
    kcl: { side: 'front', readable: true, answers: { 1: 'no', 2: 'no', 3: 'yes', 4: 'no', 5: 'no', 6: 'no', 7: 'yes', 8: 'no', 9: 'no', 10: 'yes', 11: 'no', 13: 'multi' } },
  },
]

const CHIP = {
  pending: ['受付待ち', 'var(--warn-600, #b45309)', 'var(--warn-50, #fef3c7)'],
  committed: ['仮登録済み（結果出力可）', 'var(--brand-600)', 'var(--brand-50)'],
  registered: ['台帳登録済み', 'var(--success-600, #047857)', 'var(--success-50, #ecfdf5)'],
}

function ValueSummary({ fields }) {
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 14px', fontSize: 12, color: 'var(--fg-2)' }}>
      {D.SHEET_COLS.map(cid => {
        const col = D.COLS.find(c => c.id === cid)
        const v = fields && fields[cid] ? fields[cid].value : null
        return <span key={cid}>{col.label} <b className="t-num">{v === null || v === undefined ? '—' : v}</b></span>
      })}
    </div>
  )
}

export default function WalkIn() {
  const { state, set, showToast } = useStore()
  const [entries, setEntries] = useState(dbEnabled() ? [] : DEMO_ENTRIES)
  const [busy, setBusy] = useState('')
  /* 仮登録の途中で失敗したとき、その読み取りのために作った利用者を覚えておく（読み取り ID → 利用者）。
     覚えていないと、やり直すたびに別の番号でもう 1 人できる（利用者だけ残って測定が無い人が増える）。 */
  const made = useRef({})
  // 一覧を読めなかったとき（0 件と見分けるため）
  const [loadErr, setLoadErr] = useState('')
  // 仮登録フォーム(開いているエントリ 1 件分)
  const [openId, setOpenId] = useState('')
  const [f, setF] = useState({ name: '', kana: '', sex: '', birth: '', ward: '' })
  // 原本画像(エントリIDごとにキャッシュ)と拡大表示・台帳検索
  const [imgs, setImgs] = useState({})
  const [zoomImg, setZoomImg] = useState('')
  const [linkQ, setLinkQ] = useState('')
  // 登録前の読み取り内容の修正(読み取りミスをそのまま登録しない):
  // vals = 記録用紙の測定値(文字列) / ans = 問診票のはい・いいえ(null=未回答)
  // 新規の仮登録・既存への紐づけのどちらでも、修正後の内容で登録される
  const [vals, setVals] = useState({})
  const [ans, setAns] = useState({})
  // あり得ない値でも「用紙のとおり」と職員が確認したときだけ取り込みを通す
  const [force, setForce] = useState(false)

  useEffect(() => {
    if (!dbEnabled()) return
    let unsub = () => {}
    const fail = (e) => { console.error('watchWalkins failed:', e && e.code); setLoadErr(errText(e)) }
    watchWalkins((list) => { setEntries(list); setLoadErr('') }, fail).then(fn => { unsub = fn }).catch(fail)
    return () => unsub()
  }, [])

  const mu = D.MUNIS[0]
  const wards = distinct(D.users.map(u => u.venueName))
  const openForm = (e) => {
    setOpenId(e.id)
    setLinkQ('')
    setF({ name: e.ocrName || '', kana: e.ocrKana || '', sex: '', birth: '', ward: wards[0] || '' })
    // 読み取り結果を編集用にコピー(二重塗り・読取不可は未回答で初期化し、職員が確定する)
    const v0 = {}
    D.SHEET_COLS.forEach(cid => { const v = e.fields && e.fields[cid] ? e.fields[cid].value : null; v0[cid] = v == null ? '' : String(v) })
    setVals(v0)
    const a0 = {}
    Object.entries((e.kcl && e.kcl.answers) || {}).forEach(([k, v]) => { a0[k] = (v === 'yes' || v === 'no') ? v : null })
    setAns(a0)
    // 原本画像を読み込む(手書きの氏名を見ながら登録・紐づけできるように)
    if (e.storagePath && !imgs[e.id]) {
      sheetImageUrl(e.storagePath)
        .then(u => setImgs(prev => ({ ...prev, [e.id]: u || 'none' })))
        .catch(() => setImgs(prev => ({ ...prev, [e.id]: 'none' })))
    }
  }

  /* 同一人物の紐づけ用の道具。
     当日受付は 1 人につき用紙が最大 3 枚(記録用紙 + 問診票おもて/うら)届き、
     1 枚ずつ氏名を打ち直すと打ち間違いで別人として登録される事故が起きやすい。
     2 枚目以降は「本日仮登録した人」への紐づけボタンで取り込めるようにする。 */
  const dayOf = (bid) => String(bid || '').slice(0, 8)
  // 氏名の比較用の正規化(空白除去・カタカナ→ひらがな)
  const nrm = (s) => String(s || '').replace(/[\s　]/g, '').replace(/[ァ-ヶ]/g, c => String.fromCharCode(c.charCodeAt(0) - 0x60))
  // エントリの読み取り氏名と利用者の近さ(大きいほど近い。0 = 手がかりなし)
  const nameScore = (e, u) => {
    const n = nrm(e.ocrName), k = nrm(e.ocrKana), un = nrm(u.name), uk = nrm(u.kana)
    if (n && n === un) return 4
    if (k && uk && k === uk) return 3
    if (n && un && (un.includes(n) || n.includes(un))) return 2
    if (k && uk && (uk.includes(k) || k.includes(uk))) return 1
    return 0
  }
  // このエントリと同じ日に仮登録/紐づけした人(重複なし・名前の近い順)
  const sameDayUsers = (e) => {
    const seen = new Set()
    const out = []
    for (const x of entries) {
      if (x.id === e.id || !x.userId || seen.has(x.userId)) continue
      if (dayOf(x.batchId) !== dayOf(e.batchId)) continue
      seen.add(x.userId)
      const u = D.users.find(uu => uu.id === x.userId)
      if (u) out.push(u)
    }
    return out.sort((a, b) => nameScore(e, b) - nameScore(e, a))
  }

  // フォームで修正した後の値(登録に使う確定値)。フォームを開かず呼ばれることはない
  const finalValuesOf = () => {
    const fv = {}
    D.SHEET_COLS.forEach(cid => { const x = String(vals[cid] ?? '').trim(); fv[cid] = x === '' ? null : x })
    return fv
  }
  /* 入力中の測定値の点検（体重 591kg のような、あり得ない値を取り込む前に止める）。
     BMI は身長・体重から出るので、ここでも同じ式で足してから点検する。 */
  const numValuesOf = () => {
    const o = {}
    D.SHEET_COLS.forEach(cid => { const x = String(vals[cid] ?? '').trim(); o[cid] = x === '' ? null : Math.round(parseFloat(x) * 10) / 10 })
    if (o.height && o.weight) o.bmi = Math.round((o.weight / Math.pow(o.height / 100, 2)) * 10) / 10
    return o
  }
  const valIssues = checkValues(numValuesOf())
  const valHasError = valIssues.some(x => x.level === 'error')

  // 既存の利用者にこの用紙を紐づけて取り込む(新規の利用者は作らない)
  const commitToUser = withHold('saving', async (e, u) => {
    if (!u || busy) return
    if (!e.kcl && valHasError && !force) { showToast('あり得ない値が残っています。値を直すか、確認のうえチェックを入れてください'); return }
    setBusy(e.id)
    try {
      if (e.kcl) {
        // 問診票も測定日（撮影日）を渡す（渡さないと「今日」の文書に入り、測定と分かれる）
        const kDate = batchDate(e.batchId)
        const kYear = D.fiscalYearOfDate(kDate) ?? D.CUR
        if (dbEnabled()) await commitKclRecognition({ batchId: e.batchId, recognitionId: e.recognitionId || e.id, user: u, answers: ans, year: kYear, date: kDate })
        const clean = {}
        Object.entries(ans).forEach(([k, v]) => { if (v === 'yes' || v === 'no') clean[k] = v })
        u.kcl[kYear] = { raw: { ...((u.kcl[kYear] || {}).raw || {}), ...clean }, date: (u.kcl[kYear] || {}).date || kDate }
      } else {
        const finalValues = finalValuesOf()
        /* 保存先の測定は measKey で名指しする（CSV取り込みと同じ渡し方）。
           名指ししないと、その年度に既に測定がある方では前の測定を今回の日付へ
           引っ越して無効化してしまう。 */
        const mDate = batchDate(e.batchId)
        const mYear = D.fiscalYearOfDate(mDate) ?? D.CUR
        if (dbEnabled()) await commitRecognition({ batchId: e.batchId, recognitionId: e.recognitionId || e.id, user: u, finalValues, meta: { year: mYear, date: mDate } })
        const nums = {}
        D.SHEET_COLS.forEach(cid => { nums[cid] = finalValues[cid] == null ? null : Math.round(parseFloat(finalValues[cid]) * 10) / 10 })
        await saveMeasurement(u.id, mYear, nums, mDate, measKey(u.id, mDate, mYear), { force })
      }
      // 台帳登録済みの利用者に紐づけた場合は、このエントリの正式登録も済んだ扱いにする
      const st = u.walkIn ? 'committed' : 'registered'
      await updateWalkin(e.id, { walkinStatus: st, userId: u.id, userName: u.name })
      deleteSheetImage(e.storagePath).catch(() => {})
      if (!dbEnabled()) setEntries(prev => prev.map(x => x.id === e.id ? { ...x, walkinStatus: st, userId: u.id, userName: u.name } : x))
      setOpenId('')
      set(s2 => ({ rev: s2.rev + 1 }))
      showToast(`${u.name} さん（ID ${u.id}）として${e.kcl ? '問診回答' : '測定値'}を取り込みました`)
    } catch (err) { showToast(failText('取り込みに失敗しました', err)) }
    setBusy('')
  })

  // 仮登録して取り込み: 利用者作成(walkIn) + 測定値の本登録
  const commitEntry = withHold('saving', async (e) => {
    if (!f.name.trim()) { showToast('氏名を入力してください'); return }
    if (!e.kcl && valHasError && !force) { showToast('あり得ない値が残っています。値を直すか、確認のうえチェックを入れてください'); return }
    const ward = (f.ward || '').trim()
    /* 二重登録の防止。以前は「同じ日に仮登録した人」としか照合しておらず、
       台帳に既にいる方や、別の地区で登録済みの方を見落として別人として登録されていた。
       ここでは地区・市町村をまたいで台帳全体を照合する。 */
    /* やり直しのとき、前回の途中で作ったこの方自身は「すでに居る方」に数えない */
    const mine = made.current[e.id]
    const hits = findExisting({ name: f.name, kana: f.kana, birthDate: f.birth, sex: f.sex }).filter(h => !(mine && h.user.id === mine.id))
    if (hits.length) {
      const h = hits[0]
      const where = `${h.user.muniName} ${h.user.venueName || '—'}`
      const msg = `すでに台帳に「${h.user.name}」さん（ID ${h.user.id} · ${where}）がいます。\n（${h.reasons.join(' · ')}）\n\n`
        + `同じ方なら「キャンセル」を押し、上の「台帳から検索して紐づけ」で ${h.user.name} さんに取り込んでください。\n`
        + `別の地区で登録されている方でも、同じ方なら紐づけてください（測定の履歴が分かれてしまいます）。\n\n`
        + `それでも別人として新規登録しますか？`
      if (!window.confirm(msg)) return
    }
    setBusy(e.id)
    /* どこまでできたか（失敗の知らせに使う）。id = 登録できた利用者、saved = 測定値・問診回答まで保存できた */
    let step = { id: '', saved: false }
    try {
      const code = wardIdCode(ward) ?? (mu.venues && mu.venues[0] ? mu.venues[0][0] : 900)
      // 市町村は選んだ行政区から引く。以前はマスタ先頭（利用者数の一番多い市町村）に固定されており、
      // 熊本市の行政区を選んでも市町村だけ嘉島町になる、という食い違いが起きていた
      const owner = muniOfWard(ward) || mu
      // 生年月日・性別が空なら空のまま登録する（1950 年・女で埋めない）
      const birth = D.birthYearOf(f.birth)
      let u = made.current[e.id] || null
      if (u) {
        /* 前回の途中まで（利用者の登録まで）はできている。同じ方を使い、入力を直していればそれだけ保存する */
        const patch = {}
        if (f.name.trim() !== u.name) patch.name = f.name.trim()
        if (f.kana.trim() !== u.kana) patch.kana = f.kana.trim()
        if (f.sex !== u.sex) patch.sex = f.sex
        if (f.birth.trim() !== (u.birthDate || '')) patch.birthDate = f.birth.trim()
        if (Object.keys(patch).length) await saveUserFields(u.id, patch)
      } else {
        u = {
          id: '', name: f.name.trim(), kana: f.kana.trim(),
          sex: f.sex, sexLabel: D.sexLabelOf(f.sex), birth,
          birthDate: f.birth.trim(), age: birth ? D.CUR - birth : null,
          muni: owner.id, muniName: owner.name, region: owner.region,
          venueCode: code, venueName: ward, phone: '', careLevel: '',
          joined: D.CUR, isNew: true, walkIn: true, theta: 0, meas: {}, inbody: {}, kcl: {},
        }
        /* 参加者 ID は保存と同時に決まる（2 台で同時に仮登録しても同じ番号にならない）。
           名簿に足すのは保存できてから（先に足すと、保存に失敗した方が画面にだけ残る）。 */
        await createUserWithNewId(u, code)
        D.users.push(u)
        made.current[e.id] = u
      }
      step = { id: u.id, saved: false }
      // 問診票(R7-03W)の読み取りは回答を保存して終了(測定値は記録用紙側で登録)
      if (e.kcl) {
        // 仮登録した方の問診票も測定日（撮影日）を渡す（上と同じ理由）
        const kDate = batchDate(e.batchId)
        const kYear = D.fiscalYearOfDate(kDate) ?? D.CUR
        if (dbEnabled()) await commitKclRecognition({ batchId: e.batchId, recognitionId: e.recognitionId || e.id, user: u, answers: ans, year: kYear, date: kDate })
        const clean = {}
        Object.entries(ans).forEach(([k, v]) => { if (v === 'yes' || v === 'no') clean[k] = v })
        u.kcl[kYear] = { raw: clean, date: kDate }
        step.saved = true
        await updateWalkin(e.id, { walkinStatus: 'committed', userId: u.id, userName: u.name })
        delete made.current[e.id]
        deleteSheetImage(e.storagePath).catch(() => {})
        if (!dbEnabled()) setEntries(prev => prev.map(x => x.id === e.id ? { ...x, walkinStatus: 'committed', userId: u.id, userName: u.name } : x))
        setOpenId('')
        set(s2 => ({ rev: s2.rev + 1 }))
        showToast(`仮登録して問診回答を取り込みました（ID ${u.id}）`)
        setBusy('')
        return
      }
      const finalValues = finalValuesOf()
      // 仮登録した方の測定も、保存先を measKey で名指しして渡す（上と同じ理由）
      const mDate = batchDate(e.batchId)
      const mYear = D.fiscalYearOfDate(mDate) ?? D.CUR
      if (dbEnabled()) {
        await commitRecognition({ batchId: e.batchId, recognitionId: e.recognitionId || e.id, user: u, finalValues, meta: { year: mYear, date: mDate } })
      }
      const nums = {}
      D.SHEET_COLS.forEach(cid => { nums[cid] = finalValues[cid] == null ? null : Math.round(parseFloat(finalValues[cid]) * 10) / 10 })
      await saveMeasurement(u.id, mYear, nums, mDate, measKey(u.id, mDate, mYear), { force })
      step.saved = true
      await updateWalkin(e.id, { walkinStatus: 'committed', userId: u.id, userName: u.name })
      delete made.current[e.id]
      deleteSheetImage(e.storagePath).catch(() => {})
      if (!dbEnabled()) setEntries(prev => prev.map(x => x.id === e.id ? { ...x, walkinStatus: 'committed', userId: u.id, userName: u.name } : x))
      setOpenId('')
      set(s => ({ rev: s.rev + 1 }))
      showToast(`仮登録して測定値を取り込みました（ID ${u.id}）。結果用紙が出力できます`)
    } catch (err) {
      /* 何ができて何ができなかったかを出す（全部失敗したように見せない）。
         やり直しは同じ ID の続きから（made が覚えている）。 */
      const what = e.kcl ? '問診回答' : '測定値'
      if (step.saved) showToast(failText(`ID ${step.id} の利用者と${what}は保存できました。この一覧の更新だけできていません。もう一度押してください`, err))
      else if (step.id) showToast(failText(`ID ${step.id} で利用者は登録できましたが、${what}を保存できませんでした。もう一度押すと同じ ID のまま続きから保存します`, err))
      else showToast(failText('仮登録に失敗しました', err))
      if (step.id) set(s2 => ({ rev: s2.rev + 1 }))
    }
    setBusy('')
  })

  // 正式登録: walkIn フラグを外して利用者台帳へ
  const registerEntry = withHold('saving', async (e) => {
    setBusy(e.id)
    try {
      // 保存できてから画面の名簿を直す（先に直すと、失敗しても登録済みに見える）
      await clearWalkInFlag(e.userId)
      await updateWalkin(e.id, { walkinStatus: 'registered' })
      const u = D.users.find(x => x.id === e.userId)
      if (u) u.walkIn = false
      if (!dbEnabled()) setEntries(prev => prev.map(x => x.id === e.id ? { ...x, walkinStatus: 'registered' } : x))
      set(s => ({ rev: s.rev + 1 }))
      showToast('利用者台帳に登録しました')
    } catch (err) { showToast(failText('登録に失敗しました', err)) }
    setBusy('')
  })

  const resultSheet = (e) => set({ screen: 'pdf', pdfMode: 'single', pdfUser: e.userId })

  // エントリの削除(誤スキャン・重複・テスト読み取りの整理)。画像も削除する。
  // 仮登録済みの利用者データ(測定値・回答)は消さない — エントリ(受付キュー)のみ消える。
  const deleteEntry = async (e) => {
    const warn = e.walkinStatus === 'pending'
      ? 'この読み取りを削除しますか？\n（スキャン画像も削除され、元に戻せません）'
      : 'この読み取りを一覧から削除しますか？\n（仮登録した利用者と測定データは残ります）'
    if (!window.confirm(warn)) return
    setBusy(e.id)
    try {
      await deleteWalkin(e.id)
      deleteSheetImage(e.storagePath).catch(() => {})
      if (!dbEnabled()) setEntries(prev => prev.filter(x => x.id !== e.id))
      if (openId === e.id) setOpenId('')
      showToast('一覧から削除しました')
    } catch (err) { showToast(failText('削除に失敗しました', err)) }
    setBusy('')
  }

  const list = entries.filter(e => e.walkinStatus !== 'dismissed')
  const nPending = list.filter(e => e.walkinStatus === 'pending').length

  return (
    <div className="screen" style={{ maxWidth: 980 }}>
      <Card pad style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
        <div style={{ width: 44, height: 44, borderRadius: 10, background: 'var(--brand-50)', color: 'var(--brand-600)', display: 'grid', placeItems: 'center', flexShrink: 0 }}>
          <Icon name="walkin" size={22} />
        </div>
        <div style={{ flex: 1, minWidth: 220 }}>
          <div style={{ fontSize: 15, fontWeight: 600 }}>当日受付 取り込み</div>
          <Help style={{ fontSize: 12.5, marginTop: 2 }} label="仮登録 → 結果用紙出力 → 正式登録の順に進めます">
            当日受付用の記録用紙・問診票（様式 R7-02W / R7-03W）を送信すると、読み取った結果がここに届きます。
          </Help>
        </div>
        <div style={{ fontSize: 13, color: 'var(--fg-2)' }}>受付待ち <b className="t-num" style={{ fontSize: 18 }}>{nPending}</b> 件</div>
      </Card>

      {!dbEnabled() && (
        <Card pad style={{ fontSize: 12.5, color: 'var(--fg-3)', lineHeight: 1.7 }}>
          見本を 1 件表示しています。実際には、様式 R7-02W / R7-03W を送信すると自動でここに届きます。
        </Card>
      )}

      {loadErr && (
        <div role="alert" style={{ background: 'var(--danger-50)', border: '1px solid var(--danger-500)', borderRadius: 12, padding: 20, lineHeight: 1.8 }}>
          <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--danger-700)' }}>当日受付の一覧を読み込めませんでした</div>
          <div style={{ fontSize: 12.5, color: 'var(--fg-2)' }}>読み取りが 0 件なのではなく、<b>一覧を取得できていません</b>。{loadErr}</div>
          <button className="btn btn-outline btn-sm" style={{ marginTop: 8 }} onClick={() => window.location.reload()}>読み込み直す</button>
        </div>
      )}

      {!loadErr && list.length === 0 && (
        <Card pad style={{ textAlign: 'center', color: 'var(--fg-3)', fontSize: 13, padding: 40 }}>
          当日受付の読み取りはまだありません。用紙作成の「当日受付用 記録用紙」（R7-02W / R7-03W）を印刷し、記入後にアップロードしてください。
        </Card>
      )}

      {list.map(e => {
        const [label, fg, bg] = CHIP[e.walkinStatus] || CHIP.pending
        return (
          <Card key={e.id} pad>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
              <div style={{ flex: 1, minWidth: 200 }}>
                <div style={{ fontSize: 15.5, fontWeight: 700 }}>
                  {e.userName || e.ocrName || '（氏名 読み取りなし）'}
                  {e.ocrKana ? <span style={{ fontSize: 12, color: 'var(--fg-3)', fontWeight: 400, marginLeft: 8 }}>（{e.ocrKana}）</span> : null}
                </div>
                <div style={{ fontSize: 11.5, color: 'var(--fg-3)', marginTop: 2 }}>読み取り元: {e.batchId}{e.userId ? ` · ID ${e.userId}` : ''}</div>
              </div>
              <span style={{ fontSize: 12, fontWeight: 700, color: fg, background: bg, borderRadius: 999, padding: '4px 12px' }}>{label}</span>
            </div>
            <div style={{ marginTop: 10 }}>{e.kcl ? <KclAnswerChips kcl={e.kcl} /> : <ValueSummary fields={e.fields} />}</div>

            <div style={{ display: 'flex', gap: 8, marginTop: 12, flexWrap: 'wrap' }}>
              {e.walkinStatus === 'pending' && openId !== e.id && (
                <button className="btn btn-primary" onClick={() => openForm(e)}>仮登録して取り込み</button>
              )}
              {(e.walkinStatus === 'committed' || e.walkinStatus === 'registered') && (
                <button className="btn" onClick={() => resultSheet(e)}>
                  <Icon name="pdf" size={15} strokeWidth={1.8} /> 結果用紙を出力
                </button>
              )}
              {e.walkinStatus === 'committed' && (
                <button className="btn btn-primary" disabled={busy === e.id} onClick={() => registerEntry(e)}>正式登録（台帳へ）</button>
              )}
              {e.walkinStatus === 'registered' && (
                <button className="btn" onClick={() => set({ screen: 'ros' })}>台帳で確認</button>
              )}
              <span style={{ flex: 1 }} />
              <button className="btn btn-ghost" disabled={busy === e.id} onClick={() => deleteEntry(e)}
                style={{ color: 'var(--danger-700, #b91c1c)' }} title="この読み取りを削除">
                削除
              </button>
            </div>

            {openId === e.id && (
              <div style={{ marginTop: 14, borderTop: '1px solid var(--border-subtle)', paddingTop: 14, display: 'flex', gap: 16, alignItems: 'flex-start', flexWrap: 'wrap' }}>
                {/* 原本画像: 手書きの氏名を見ながら「誰の用紙か」を確かめられるようにする */}
                {imgs[e.id] && imgs[e.id] !== 'none' && (
                  <div style={{ flexShrink: 0 }}>
                    <img src={imgs[e.id]} alt="用紙の原本" onClick={() => setZoomImg(imgs[e.id])}
                      style={{ maxWidth: 250, maxHeight: 330, borderRadius: 8, border: '1px solid var(--border-subtle)', cursor: 'zoom-in', objectFit: 'contain', background: 'var(--bg-subtle)' }} />
                    <div style={{ fontSize: 11, color: 'var(--fg-4)', marginTop: 4, textAlign: 'center' }}>クリックで拡大（手書きの氏名を確認）</div>
                  </div>
                )}
                <div style={{ flex: 1, minWidth: 300 }}>
                {/* ★2026-10-02 現場報告:
                     「登録押し漏れ」「登録ボタンが見切れてスクロールで押せない」
                     問診票は質問が多く、この開いたフォームが縦に長くなるため、
                     いちばん下の「この内容で仮登録」が画面の外に出ていた。
                     ① ここで「まだ保存されていない」ことを先に伝える
                     ② 下のボタンを画面下に貼り付く形（sticky）にして、スクロール中も必ず押せるようにする */}
                <div style={{ border: '1px solid var(--warn-300, #E7C66B)', background: 'var(--warn-50, #FDF6E3)',
                  borderRadius: 10, padding: '9px 12px', marginBottom: 10, fontSize: 12.5, lineHeight: 1.7, color: 'var(--fg-1)' }}>
                  <b>まだ登録されていません。</b>内容を確かめたら、下の「<b>この内容で仮登録</b>」を押してください。
                  押すまでは保存されず、結果用紙も出せません。
                </div>
                {/* ① 読み取り内容の確認・修正。修正後の内容は下の紐づけ・新規仮登録のどちらでも使われる
                    (読み取りミスのまま登録して後から直す手間をなくす) */}
                <div style={{ border: '1px solid var(--border-subtle)', borderRadius: 10, padding: '10px 12px', marginBottom: 12 }}>
                  <div style={{ fontSize: 12.5, fontWeight: 700 }}>読み取り内容の確認・修正</div>
                  <div style={{ fontSize: 11.5, color: 'var(--fg-3)', marginTop: 2 }}>
                    用紙の画像と見比べて、違うところを直してください（直した内容で登録されます）
                  </div>
                  {e.kcl ? (
                    <div style={{ display: 'flex', flexDirection: 'column', marginTop: 8 }}>
                      {kclSideList(e.kcl.side).map(({ no, paper, text }) => {
                        const k = ansKind(e.kcl.answers, no)
                        const [rl, rf, rb] = ANS_STYLE[k]
                        const v = ans[no] ?? null
                        const seg = (val, lb) => (
                          <button key={lb} onClick={() => setAns(prev => ({ ...prev, [no]: val }))}
                            style={{ height: 25, padding: '0 9px', fontSize: 11.5, fontWeight: 600, borderRadius: 6, cursor: 'pointer',
                              border: `1px solid ${v === val ? 'var(--brand-500)' : 'var(--border-default)'}`,
                              background: v === val ? 'var(--brand-50)' : 'var(--bg-surface)',
                              color: v === val ? 'var(--brand-700)' : 'var(--fg-2)' }}>{lb}</button>
                        )
                        return (
                          <div key={no} style={{ display: 'grid', gridTemplateColumns: '30px 1fr 76px auto', gap: 8, alignItems: 'center', padding: '4px 0', borderBottom: '1px solid var(--border-subtle)' }}>
                            <span className="t-num" title={no.startsWith('ex') ? '' : `公式 No.${no}`} style={{ fontSize: 12, fontWeight: 700 }}>{paper}</span>
                            <span style={{ fontSize: 12, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={text}>{text}</span>
                            {/* 読み取り結果。修正は右のボタンで */}
                            <span style={{ fontSize: 11, fontWeight: 700, textAlign: 'center', borderRadius: 6, padding: '2px 0', color: rf, background: rb, border: k === 'empty' ? '1px solid var(--border-subtle)' : 'none' }}>{rl}</span>
                            <span style={{ display: 'flex', gap: 4 }}>{seg('yes', 'はい')}{seg('no', 'いいえ')}{seg(null, '未回答')}</span>
                          </div>
                        )
                      })}
                    </div>
                  ) : (
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(108px, 1fr))', gap: 8, marginTop: 8 }}>
                      {D.SHEET_COLS.map(cid => {
                        const col = D.COLS.find(c => c.id === cid)
                        return (
                          <div key={cid}>
                            <div className="form-label" style={{ fontSize: 11 }}>{col.short || col.label}{col.unit ? `（${col.unit}）` : ''}</div>
                            <input className="field t-num" inputMode="decimal" style={{ height: 32, fontSize: 12.5 }}
                              value={vals[cid] ?? ''} placeholder="—"
                              onChange={(ev) => setVals(prev => ({ ...prev, [cid]: ev.target.value }))} />
                          </div>
                        )
                      })}
                    </div>
                  )}
                  {/* 人体としてあり得ない値（小数点の読み落とし等）はここで止める */}
                  {!e.kcl && valIssues.length > 0 && (
                    <div style={{ marginTop: 8, borderRadius: 8, padding: '8px 10px', lineHeight: 1.6,
                      border: '1px solid ' + (valHasError ? 'var(--danger-200, #f3c2c2)' : 'var(--warning-200, #f0dcae)'),
                      background: valHasError ? 'var(--danger-50)' : 'var(--warning-50)' }}>
                      <div style={{ fontSize: 11.5, fontWeight: 700, marginBottom: 3 }}>
                        {valHasError ? '入力をお確かめください（このままでは取り込めません）' : '念のためご確認ください'}
                      </div>
                      {valIssues.map((x, i) => (
                        <div key={i} style={{ fontSize: 11.5, color: x.level === 'error' ? 'var(--danger-700)' : 'var(--fg-2)' }}>・{x.message}</div>
                      ))}
                      {valHasError && (
                        <label style={{ display: 'flex', gap: 6, alignItems: 'center', marginTop: 6, fontSize: 11.5, cursor: 'pointer' }}>
                          <input type="checkbox" checked={force} onChange={(ev) => setForce(ev.target.checked)} />
                          用紙のとおりで間違いないので、この値のまま取り込む
                        </label>
                      )}
                    </div>
                  )}
                </div>
                {/* 紐づけ候補: 1 人の用紙は最大 3 枚届くため、2 枚目以降は打ち直さずワンクリックで同じ人に */}
                {(() => {
                  const cands = sameDayUsers(e)
                  const candIds = new Set(cands.map(u => u.id))
                  /* 台帳全体（地区・市町村をまたぐ）から同じ方を自動で探す。
                     地区が違うだけで別 ID になってしまうため、ここで拾えないと履歴が分断される。 */
                  const rosterHits = findExisting({ name: f.name || e.ocrName, kana: f.kana || e.ocrKana, sex: f.sex })
                    .filter(h => !candIds.has(h.user.id)).slice(0, 5)
                  const qt = linkQ.trim().toLowerCase()
                  // 検索対象は台帳の利用者 + 本日仮登録した人(他日の仮登録中の人は誤紐づけ防止のため除く)
                  const found = qt ? D.users.filter(u => (!u.walkIn || candIds.has(u.id))
                    && (u.name.toLowerCase().includes(qt) || u.kana.toLowerCase().includes(qt) || String(u.id).includes(qt))).slice(0, 5) : []
                  return (
                    <div style={{ background: 'var(--brand-50)', border: '1px solid var(--border-subtle)', borderRadius: 10, padding: '10px 12px', marginBottom: 12 }}>
                      <div style={{ fontSize: 12.5, fontWeight: 700 }}>同じ人の別の用紙ではありませんか？</div>
                      <div style={{ fontSize: 11.5, color: 'var(--fg-3)', marginTop: 2 }}>
                        1 人の用紙は最大 3 枚届きます。同じ方なら下のボタンで結びつけてください（二重登録を防げます）
                      </div>
                      {cands.length > 0 && (
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
                          {cands.slice(0, 8).map(u => (
                            <button key={u.id} className="btn btn-sm" disabled={busy === e.id}
                              style={nameScore(e, u) >= 2 ? { borderColor: 'var(--brand-500)', color: 'var(--brand-700)', fontWeight: 700 } : {}}
                              onClick={() => commitToUser(e, u)}>
                              {u.name} さんとして取り込む{nameScore(e, u) >= 2 ? '（名前が一致）' : ''}
                            </button>
                          ))}
                        </div>
                      )}
                      {cands.length === 0 && (
                        <div style={{ fontSize: 11.5, color: 'var(--fg-4)', marginTop: 6 }}>本日仮登録した人はまだいません（この用紙が 1 枚目なら下のフォームで仮登録してください）</div>
                      )}
                      {/* 台帳（他の地区を含む）で見つかった同姓同名・同ふりがなの方 */}
                      {rosterHits.length > 0 && (
                        <div style={{ marginTop: 10, borderTop: '1px dashed var(--border-default)', paddingTop: 8 }}>
                          <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--danger-700, #b91c1c)' }}>台帳に同じ方がいるかもしれません（別の{wardLabel()}も含めて検索）</div>
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
                            {rosterHits.map(h => (
                              <button key={h.user.id} className="btn btn-sm" disabled={busy === e.id} onClick={() => commitToUser(e, h.user)}
                                style={{ borderColor: 'var(--brand-500)', color: 'var(--brand-700)', fontWeight: 700 }}
                                title={h.reasons.join(' · ')}>
                                {h.user.name}（ID {h.user.id} · {h.user.muniName} {h.user.venueName || '—'}）として取り込む
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                      <div style={{ display: 'flex', gap: 6, marginTop: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                        <input className="field" style={{ maxWidth: 240, height: 32, fontSize: 12.5 }}
                          placeholder="台帳から検索して紐づけ（氏名・ID）"
                          value={linkQ} onChange={(ev) => setLinkQ(ev.target.value)} />
                        {found.map(u => (
                          <button key={u.id} className="btn btn-sm" disabled={busy === e.id} onClick={() => commitToUser(e, u)}>
                            {u.name}（ID {u.id}）として取り込む
                          </button>
                        ))}
                      </div>
                    </div>
                  )
                })()}
                <div style={{ fontSize: 12.5, fontWeight: 700, marginBottom: 8 }}>該当が無ければ、新しい人として仮登録:</div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 10 }}>
                <div>
                  <div className="form-label">氏名（用紙の手書きを確認）</div>
                  <input className="field" value={f.name} onChange={(ev) => setF({ ...f, name: ev.target.value })} />
                </div>
                <div>
                  <div className="form-label">ふりがな</div>
                  <input className="field" value={f.kana} onChange={(ev) => setF({ ...f, kana: ev.target.value })} />
                </div>
                <div>
                  <div className="form-label">性別</div>
                  <Select value={f.sex} onChange={(ev) => setF({ ...f, sex: ev.target.value })} options={[{ v: '', l: '未選択' }, { v: 'F', l: '女' }, { v: 'M', l: '男' }]} style={{ width: '100%' }} />
                </div>
                <div>
                  <div className="form-label">生年（西暦・任意）</div>
                  <input className="field t-num" value={f.birth} onChange={(ev) => setF({ ...f, birth: ev.target.value })} placeholder="例: 1948" />
                </div>
                <div>
                  <div className="form-label">{wardLabel()}</div>
                  <Select value={f.ward} onChange={(ev) => setF({ ...f, ward: ev.target.value })} options={wards.map(w => ({ v: w, l: w }))} style={{ width: '100%' }} />
                </div>
                {/* ★画面下に貼り付く（sticky）。フォームが長くてもスクロール中ずっと押せる。
                     grid の 1 列に収めると幅が足りないので、列いっぱいに広げる。 */}
                <div style={{ gridColumn: '1 / -1', position: 'sticky', bottom: 0, zIndex: 3,
                  display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap',
                  margin: '4px -12px -10px', padding: '10px 12px',
                  background: 'var(--bg-surface)', borderTop: '1px solid var(--border-default)',
                  boxShadow: '0 -6px 14px -10px rgba(0,0,0,.25)' }}>
                  <button className="btn btn-primary" disabled={busy === e.id} onClick={() => commitEntry(e)}>この内容で仮登録</button>
                  <button className="btn" onClick={() => setOpenId('')}>閉じる</button>
                  <span style={{ fontSize: 11.5, color: 'var(--fg-3)' }}>押すまで保存されません</span>
                </div>
                </div>
                </div>
              </div>
            )}
          </Card>
        )
      })}

      {/* 原本画像の拡大表示 */}
      {zoomImg && (
        <div onClick={() => setZoomImg('')}
          style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.82)', zIndex: 300, display: 'grid', placeItems: 'center', cursor: 'zoom-out', padding: 20 }}>
          <img src={zoomImg} alt="用紙の原本" style={{ maxWidth: '96vw', maxHeight: '94vh', borderRadius: 8 }} />
        </div>
      )}
    </div>
  )
}
