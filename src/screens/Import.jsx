import { useEffect, useRef, useState } from 'react'
import D from '../data/engine.js'
import { useStore, pendingSheets, sheetsAll, batchN, flagsFor, flaggedCols, needsReview, openSheetVals, CONF_THRESHOLD } from '../store.jsx'
import { fmtD, batchDate } from '../lib/helpers.js'
import { ocrEnabled, recognizeSheet, matchUser } from '../lib/ocr.js'
import { dbEnabled, watchBatches, watchRecognitions, commitRecognition, commitKclRecognition, rejectRecognition, sheetImageUrl, deleteSheetImage, markBatchDone, sweepFinishedBatches, batchAllDone } from '../lib/db.js'
import { saveMeasurement, measKey } from '../lib/realdata.js'
import { Card, Pill, Modal, ModalHead, Select, ConfirmModal, Help } from '../ui/kit.jsx'
import { Icon } from '../ui/icons.jsx'
import { kclSideList, ansKind, ANS_STYLE, kclStats, kclAutoOk } from '../ui/kclanswers.jsx'
import { checkValues } from '../lib/validate.js'
import { errText, failText } from '../lib/errmsg.js'
import { withHold } from '../lib/idle.js'


const GRID = '42px 168px repeat(8, 1fr) 92px 128px'

/* 読み取り結果(recognition)の測定値を点検する。
   体重 591kg のような、小数点の読み落としによるあり得ない値をここで拾う。 */
function recIssues(rec) {
  const v = {}
  D.SHEET_COLS.forEach(cid => { v[cid] = rec && rec.fields && rec.fields[cid] ? rec.fields[cid].value : null })
  if (v.height && v.weight) v.bmi = Math.round((v.weight / Math.pow(v.height / 100, 2)) * 10) / 10
  return checkValues(v)
}


// 実バックエンド(Document AI)で 1 枚読み取るライブ確認パネル。
// VITE_OCR_ENDPOINT が設定されている時だけ表示される(デモ環境では非表示)。
function LiveOcrCard() {
  const inputRef = useRef(null)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState(null)
  const [error, setError] = useState('')

  const onPick = withHold('ocr', async (e) => {
    const file = e.target.files && e.target.files[0]
    if (!file) return
    setBusy(true); setError(''); setResult(null)
    try { setResult(await recognizeSheet(file)) }
    catch (err) { setError(failText('読み取れませんでした', err)) }
    finally { setBusy(false); if (inputRef.current) inputRef.current.value = '' }
  })

  return (
    <Card pad style={{ borderColor: 'var(--brand-200)' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <div style={{ width: 36, height: 36, borderRadius: 8, background: 'var(--brand-50)', color: 'var(--brand-600)', display: 'grid', placeItems: 'center', flexShrink: 0 }}>
          <Icon name="camera" size={18} />
        </div>
        <div style={{ flex: 1, minWidth: 200 }}>
          <div style={{ fontSize: 14, fontWeight: 600 }}>1 枚だけ読み取りを試す</div>
          <div style={{ fontSize: 12, color: 'var(--fg-3)', marginTop: 1 }}>記録用紙の写真を 1 枚選ぶと、その場で読み取り結果を表示します（登録はされません）</div>
        </div>
        <input ref={inputRef} type="file" accept="image/*" capture="environment" onChange={onPick} style={{ display: 'none' }} />
        <button className="btn btn-primary" disabled={busy} onClick={() => inputRef.current && inputRef.current.click()}>
          {busy ? '読み取り中…' : '画像を選ぶ'}
        </button>
      </div>

      {error && (
        <div style={{ marginTop: 12, fontSize: 12.5, color: 'var(--danger-700)', background: 'var(--danger-50)', borderRadius: 8, padding: '8px 12px' }}>{error}</div>
      )}

      {result && (
        <div style={{ marginTop: 14 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 14, fontWeight: 600 }}>{result.ocrName || '（氏名未取得）'}</span>
            {result.ocrKana && <span style={{ fontSize: 12, color: 'var(--fg-3)' }}>{result.ocrKana}</span>}
            {result.matched
              ? <Pill bg="var(--success-50)" fg="var(--success-700)">台帳に一致 · ID {result.userId}</Pill>
              : <Pill bg="var(--warning-50)" fg="var(--warning-700)">台帳に一致なし</Pill>}
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(120px, 1fr))', gap: 8, marginTop: 12 }}>
            {D.SHEET_COLS.map(cid => {
              const col = D.COLS.find(c => c.id === cid)
              const f = result.fields[cid]
              const low = f.conf > 0 && f.conf < CONF_THRESHOLD
              const blank = f.value === null
              return (
                <div key={cid} style={{ border: `1px solid ${low ? 'var(--warning-500)' : 'var(--border-subtle)'}`, background: low ? 'var(--warning-50)' : 'var(--bg-surface)', borderRadius: 8, padding: '7px 10px' }}>
                  <div style={{ fontSize: 11, color: 'var(--fg-3)' }}>{col.short}</div>
                  <div className="t-num" style={{ fontSize: 16, fontWeight: 700, color: blank ? 'var(--fg-4)' : 'var(--fg-1)' }}>
                    {blank ? '—' : fmtD(f.value, col.dec)}<span style={{ fontSize: 10, fontWeight: 400, color: 'var(--fg-4)', marginLeft: 2 }}>{col.unit}</span>
                  </div>
                  <div className="t-num" style={{ fontSize: 10, color: low ? 'var(--warning-700)' : 'var(--fg-4)' }}>確からしさ {f.conf}%</div>
                </div>
              )
            })}
          </div>
          <div style={{ fontSize: 11.5, color: 'var(--fg-3)', marginTop: 10 }}>
            黄色は読み取りの確からしさが {CONF_THRESHOLD}% 未満の項目です。取り込みのときは自動で「要確認」に回ります。
          </div>
        </div>
      )}
    </Card>
  )
}

// ---- 本番: 読み取りキューの確認・修正・本登録 --------------------------------
// スマホ「用紙アップロード」→ Storage → onSheetImageUpload(Document AI) → batches/{id}/recognitions
// に届いた読み取り結果を、職員が確認して本登録する画面。
function RecReviewModal({ rec, batchId, onClose, onDone }) {
  const { showToast } = useStore()
  const auto = matchUser(rec)
  const [uid, setUid] = useState(auto ? auto.id : '')
  const [q, setQ] = useState('')
  const [vals, setVals] = useState(() => {
    const o = {}
    D.SHEET_COLS.forEach(cid => { const f = rec.fields && rec.fields[cid]; o[cid] = f && f.value != null ? String(f.value) : '' })
    return o
  })
  const [busy, setBusy] = useState(false)
  // あり得ない値でも「原本のとおり」と職員が確認したときだけ本登録を通す
  const [force, setForce] = useState(false)
  // アップロードされた原本画像（読み取り値と見比べるため表示。クリックで拡大）
  const [img, setImg] = useState(null)
  const [zoom, setZoom] = useState(false)
  useEffect(() => {
    let alive = true
    setImg(null)
    if (!rec.storagePath) { setImg('none'); return }
    sheetImageUrl(rec.storagePath)
      .then(u => { if (alive) setImg(u || 'none') })
      .catch(() => { if (alive) setImg('none') })
    return () => { alive = false }
  }, [rec.storagePath])
  const sel = D.users.find(u => u.id === uid)
  const qt = q.trim().toLowerCase()
  const cands = qt ? D.users.filter(u => u.name.toLowerCase().includes(qt) || u.kana.toLowerCase().includes(qt) || u.id.includes(qt)).slice(0, 6) : []

  // 画面に入っている値（職員が直したあとの値）を点検する
  const editedValues = () => {
    const o = {}
    D.SHEET_COLS.forEach(cid => { const t = String(vals[cid] ?? '').trim(); o[cid] = t === '' ? null : Math.round(parseFloat(t) * 10) / 10 })
    if (o.height && o.weight) o.bmi = Math.round((o.weight / Math.pow(o.height / 100, 2)) * 10) / 10
    return o
  }
  const issues = checkValues(editedValues())
  const hasError = issues.some(x => x.level === 'error')

  const save = withHold('saving', async () => {
    if (!sel) { showToast('本登録する利用者を選択してください'); return }
    if (hasError && !force) { showToast('あり得ない値が残っています。値を直すか、確認のうえチェックを入れてください'); return }
    setBusy(true)
    const finalValues = {}
    D.SHEET_COLS.forEach(cid => { const t = String(vals[cid] ?? '').trim(); finalValues[cid] = t === '' ? null : t })
    try {
      /* 測定日は用紙を撮影した日（バッチID）。年度も測定日から決める。
         CSV取り込み(store.jsx)と同じく、保存先の測定を measKey で名指しして渡す。
         渡さないと saveMeasurement が「その年度の代表（＝前回の測定）」を書き換え先だと
         解釈し、前の測定を今回の日付へ引っ越して無効化してしまう
         （短期集中予防(C型)は開始時と終了時を同じ年度に測るため、開始時の記録が消える）。 */
      const mDate = batchDate(batchId)
      const mYear = D.fiscalYearOfDate(mDate) ?? D.CUR
      await commitRecognition({ batchId, recognitionId: rec.id, user: sel, finalValues, meta: { year: mYear, date: mDate } })
      // メモリの台帳にも反映（個人詳細・台帳の表示を即時更新）
      const nums = {}
      D.SHEET_COLS.forEach(cid => { nums[cid] = finalValues[cid] === null ? null : Math.round(parseFloat(finalValues[cid]) * 10) / 10 })
      await saveMeasurement(sel.id, mYear, nums, mDate, measKey(sel.id, mDate, mYear), { force })
      showToast(`${sel.name} さんを本登録しました`)
      onDone()
      onClose()
    } catch (e) { showToast(failText('本登録に失敗しました', e)); setBusy(false) }
  })

  return (
    <Modal onClose={onClose} width={img !== 'none' ? 'min(1080px, 96vw)' : 560}>
      <ModalHead icon="imp" iconBg="var(--brand-50)" iconFg="var(--brand-600)"
        title={`読み取り結果の確認（No.${rec.no ?? '—'}）`} sub={`読み取り氏名: ${rec.ocrName || '（未取得）'}${rec.ocrId ? ' · ID ' + rec.ocrId : ''}`} onClose={onClose} />
      <div style={{ padding: 20, display: 'flex', gap: 18, alignItems: 'stretch', flexWrap: 'wrap', maxHeight: 'calc(100vh - 170px)', overflow: 'auto' }}>
        {/* 原本画像（読み取り値と見比べる。クリックで拡大） */}
        {img !== 'none' && (
          <div style={{ flex: '1.2 1 360px', minWidth: 280, display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--fg-2)' }}>アップロードされた記録用紙</div>
            <div style={{ flex: 1, minHeight: 280, maxHeight: '64vh', overflow: 'auto', border: '1px solid var(--border-subtle)', borderRadius: 10, background: 'var(--slate-100)' }}>
              {img === null ? (
                <div style={{ display: 'grid', placeItems: 'center', height: '100%', minHeight: 280, fontSize: 12.5, color: 'var(--fg-3)' }}>画像を読み込み中…</div>
              ) : (
                <img src={img} alt={`記録用紙 No.${rec.no ?? ''}`} onClick={() => setZoom(z => !z)}
                  style={{ width: zoom ? '190%' : '100%', display: 'block', cursor: zoom ? 'zoom-out' : 'zoom-in' }} />
              )}
            </div>
            <div style={{ fontSize: 11, color: 'var(--fg-4)', display: 'flex', justifyContent: 'space-between', gap: 8 }}>
              <span>画像をクリックで拡大／縮小</span>
              {img && <a href={img} target="_blank" rel="noreferrer" style={{ color: 'var(--brand-600)' }}>新しいタブで開く</a>}
            </div>
          </div>
        )}
        <div style={{ flex: '1 1 330px', minWidth: 300, display: 'flex', flexDirection: 'column', gap: 14 }}>
        {/* 利用者照合 */}
        <div>
          <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--fg-2)', marginBottom: 6 }}>本登録する利用者</div>
          {sel ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 12px', borderRadius: 8, background: 'var(--success-50)', border: '1px solid var(--success-500)' }}>
              <Icon name="check" size={15} strokeWidth={2.4} style={{ color: 'var(--success-700)' }} />
              <div style={{ flex: 1 }}>
                <span style={{ fontSize: 13.5, fontWeight: 600 }}>{sel.name}</span>
                <span className="t-num" style={{ fontSize: 11.5, color: 'var(--fg-3)', marginLeft: 8 }}>ID {sel.id} · {sel.venueName || sel.muniName}</span>
              </div>
              <button className="btn btn-ghost btn-sm" onClick={() => setUid('')}>変更</button>
            </div>
          ) : (
            <div>
              <input className="field" placeholder="氏名・かな・ID で台帳を検索…" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
              <div style={{ display: 'flex', flexDirection: 'column', gap: 2, marginTop: 6 }}>
                {cands.map(u => (
                  <div key={u.id} onClick={() => { setUid(u.id); setQ('') }}
                    style={{ display: 'flex', gap: 8, padding: '7px 10px', borderRadius: 8, cursor: 'pointer', alignItems: 'baseline' }} className="tbl-row clickable">
                    <span style={{ fontSize: 13, fontWeight: 500 }}>{u.name}</span>
                    <span className="t-num" style={{ fontSize: 11, color: 'var(--fg-3)' }}>ID {u.id} · {u.venueName || ''}</span>
                  </div>
                ))}
                {qt && !cands.length && <div style={{ fontSize: 12, color: 'var(--fg-3)', padding: '6px 2px' }}>一致する利用者がいません</div>}
              </div>
            </div>
          )}
        </div>
        {/* 測定値（読み取り結果を修正できる） */}
        <div>
          <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--fg-2)', marginBottom: 6 }}>測定値（読み取りに自信がない項目は黄色。空欄 = 未測定）</div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10 }}>
            {D.SHEET_COLS.map(cid => {
              const col = D.COLS.find(c => c.id === cid)
              const f = rec.fields && rec.fields[cid]
              const low = f && f.conf > 0 && f.conf < CONF_THRESHOLD
              return (
                <label key={cid} style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                  <span style={{ fontSize: 11, color: low ? 'var(--warning-700)' : 'var(--fg-3)' }}>
                    {col.short || col.label}（{col.unit}）{f ? ` · ${f.conf}%` : ''}
                  </span>
                  <input className="field t-num" inputMode="decimal" value={vals[cid]}
                    onChange={(e) => setVals(s => ({ ...s, [cid]: e.target.value }))}
                    style={low ? { borderColor: 'var(--warning-500)', background: 'var(--warning-50)' } : undefined} placeholder="—" />
                </label>
              )
            })}
          </div>
        </div>
        {issues.length > 0 && (
          <div style={{ marginTop: 10, borderRadius: 8, padding: '10px 12px', lineHeight: 1.6,
            border: '1px solid ' + (hasError ? 'var(--danger-200, #f3c2c2)' : 'var(--warning-200, #f0dcae)'),
            background: hasError ? 'var(--danger-50)' : 'var(--warning-50)' }}>
            <div style={{ fontSize: 12, fontWeight: 700, marginBottom: 4 }}>
              {hasError ? '読み取った値をお確かめください（このままでは本登録できません）' : '念のためご確認ください'}
            </div>
            {issues.map((x, i) => (
              <div key={i} style={{ fontSize: 12, color: x.level === 'error' ? 'var(--danger-700)' : 'var(--fg-2)' }}>・{x.message}</div>
            ))}
            {hasError && (
              <label style={{ display: 'flex', gap: 6, alignItems: 'center', marginTop: 8, fontSize: 12, cursor: 'pointer' }}>
                <input type="checkbox" checked={force} onChange={(e) => setForce(e.target.checked)} />
                原本のとおりで間違いないので、この値のまま本登録する
              </label>
            )}
          </div>
        )}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 'auto' }}>
          <button className="btn btn-outline" onClick={onClose} disabled={busy}>キャンセル</button>
          <button className="btn btn-primary" onClick={save} disabled={busy || !sel || (hasError && !force)}>{busy ? '登録中…' : 'この内容で本登録'}</button>
        </div>
        </div>
      </div>
    </Modal>
  )
}

function ProdImport() {
  const { set, showToast } = useStore()
  // batches は常に配列。読み込み済みかどうかは別のフラグで持つ
  // (null を混ぜると参照のたびに空チェックが要り、抜けると画面全体が落ちるため)
  const [batches, setBatches] = useState([])
  const [batchesLoaded, setBatchesLoaded] = useState(false)
  // 読み込みに失敗したときは「取り込みがありません」ではなく失敗として出す
  const [batchesErr, setBatchesErr] = useState('')
  /* 一覧は「測定日(撮影日)」単位でまとめる。同じ日に何回かに分けてアップロードしても
     (バッチは回ごとに分かれる)、現場で見たいのは日付ごとの1つのリストのため。
     各行の操作は行が属するバッチ(rec.batchId)に対して行う。 */
  const [dateKey, setDateKey] = useState('')
  const sweptRef = useRef(false)
  const [queue, setQueue] = useState([])
  const [review, setReview] = useState(null)
  const [bulkBusy, setBulkBusy] = useState(false)
  const [rejTarget, setRejTarget] = useState(null)
  const [rejBusy, setRejBusy] = useState(false)
  const [bulkRejOpen, setBulkRejOpen] = useState(false)
  const [bulkRejBusy, setBulkRejBusy] = useState(false)

  useEffect(() => {
    let unsub = () => {}
    watchBatches((list) => {
      setBatches(list); setBatchesLoaded(true); setBatchesErr('')
      const open = list.filter(b => !b.finishedAt)
      setDateKey(prev => prev || (open[0] ? batchDate(open[0].id) : ''))
      if (!sweptRef.current) { sweptRef.current = true; sweepFinishedBatches(list).catch(() => {}) }
    }, (e) => { setBatchesLoaded(true); setBatchesErr(errText(e)) }).then(fn => { unsub = fn })
      .catch((e) => { setBatches([]); setBatchesLoaded(true); console.error('watchBatches failed:', e && e.code); setBatchesErr(errText(e)) })
    return () => unsub()
  }, [])

  // 選択中の日付に属するバッチ群(古いアップロード回から順に並べる)
  const group = batches.filter(b => batchDate(b.id) === dateKey).slice().reverse()
  const groupKey = group.map(b => b.id).join(',')
  useEffect(() => {
    if (!groupKey) { setQueue([]); return }
    const ids = groupKey.split(',')
    const rows = {}
    const unsubs = []
    let alive = true
    const flush = () => {
      if (!alive) return
      setQueue(ids.flatMap(bid => rows[bid] || []))
    }
    for (const bid of ids) {
      watchRecognitions(bid, (list) => {
        rows[bid] = list.map(r => ({ ...r, batchId: r.batchId || bid }))
        flush()
      }, (e) => { if (alive) setBatchesErr(errText(e)) })
        .then(fn => { if (alive) unsubs.push(fn); else fn() })
        .catch((e) => { console.error('watchRecognitions failed:', e && e.code); if (alive) setBatchesErr(errText(e)) })
    }
    return () => { alive = false; unsubs.forEach(fn => fn()) }
  }, [groupKey])

  // 却下済みは一覧から隠す（文書は監査のため Firestore に残る）
  // 当日受付用紙(R7-02W)は専用の「当日受付 取り込み」画面で扱うため、通常キューには出さない
  // 送信枚数と読み取り件数の差(＝まだ読み取れていない用紙)
  const uploadedN = group.reduce((s, b) => s + (b.uploadCount || 0), 0)
  const missingN = Math.max(0, uploadedN - queue.length)
  const nWalkIn = queue.filter(r => r.walkIn && r.status !== 'rejected').length
  const enriched = queue.filter(r => r.status !== 'rejected' && !r.walkIn).map(rec => ({ rec, u: matchUser(rec) }))
  const nDone = enriched.filter(x => x.rec.status === 'committed').length
  const nErr = enriched.filter(x => x.rec.status === 'error').length
  // 用紙の様式番号(暗号)による区分で取り込みモードを変える:
  // 記録用紙 → 測定値の本登録 / 問診票(rec.kcl) → 回答の本登録(kclAnswers)
  const kclOk = (r) => kclAutoOk(r.kcl)
  /* 読み取り値に人体としてあり得ない値（小数点の読み落とし等）が含まれる用紙は、
     自動判定にせず必ず職員の目を通す。一括本登録で誤った値が入るのを防ぐ。 */
  const rangeOk = (r) => recIssues(r).every(x => x.level !== 'error')
  const autoOk = (x) => !!x.u && (x.rec.kcl ? kclOk(x.rec) : (!x.rec.needsReview && rangeOk(x.rec)))
  const ready = enriched.filter(x => x.rec.status === 'recognized' && autoOk(x))
  const nNeed = enriched.filter(x => x.rec.status === 'recognized' && !autoOk(x)).length

  // 問診票の確認モーダル(設問別の読み取り結果の確認・修正 + 台帳照合 + 本登録)
  const [assign, setAssign] = useState(null)
  const [assignQ, setAssignQ] = useState('')
  const [assignU, setAssignU] = useState(null)
  const [ansEdit, setAnsEdit] = useState({})
  const [assignImg, setAssignImg] = useState('')
  const openKclReview = (rec, u) => {
    setAssign(rec)
    setAssignU(u || null)
    setAssignQ('')
    // 原本画像(本登録/却下までは Storage に残っている)
    setAssignImg('')
    if (rec.storagePath) sheetImageUrl(rec.storagePath).then(setAssignImg).catch(() => {})
    // 読み取り結果を編集用にコピー(multi は未回答扱いで初期化し、職員が確定する)
    const init = {}
    Object.entries((rec.kcl && rec.kcl.answers) || {}).forEach(([k, v]) => { init[k] = (v === 'yes' || v === 'no') ? v : null })
    setAnsEdit(init)
  }
  const doCommitKcl = async () => {
    if (!assignU) { showToast('利用者を選択してください'); return }
    try {
      // 問診票も測定日（撮影日）を渡す（渡さないと「今日」の文書に入り、測定と分かれる）
      const kDate = batchDate(assign.batchId)
      const kYear = D.fiscalYearOfDate(kDate) ?? D.CUR
      await commitKclRecognition({ batchId: assign.batchId, recognitionId: assign.id, user: assignU, answers: ansEdit, year: kYear, date: kDate })
      const clean = {}
      Object.entries(ansEdit).forEach(([k, v]) => { if (v === 'yes' || v === 'no') clean[k] = v })
      assignU.kcl[kYear] = { raw: { ...((assignU.kcl[kYear] || {}).raw || {}), ...clean }, date: kDate }
      deleteSheetImage(assign.storagePath).catch(() => {})
      setAssign(null); setAssignU(null)
      set(s2 => ({ rev: s2.rev + 1 }))
      showToast(`${assignU.name} さんの問診回答を本登録しました`)
    } catch (err) { showToast(failText('登録に失敗しました', err)) }
  }
  const doAssign = async (rec, u) => {
    try {
      await commitOne({ rec, u })
      setAssign(null); setAssignQ('')
      set(s2 => ({ rev: s2.rev + 1 }))
      showToast(`${u.name} さんの問診回答を本登録しました`)
    } catch (err) { showToast(failText('登録に失敗しました', err)) }
  }

  // 全件が本登録/却下になったらバッチを処理完了にし、プルダウンから消す
  // 送信枚数に読み取りが追いついていない間は完了にしない
  // (先に処理できた 1 枚を登録した時点でバッチが消え、遅れて届いた用紙が
  //  一覧から見えなくなる取りこぼしを防ぐ)
  const markedRef = useRef(new Set())
  useEffect(() => {
    if (!groupKey || !queue.length) return
    for (const batch of group) {
      const rows = queue.filter(r => r.batchId === batch.id)
      if (rows.length && batchAllDone(batch, rows) && !markedRef.current.has(batch.id)) {
        markedRef.current.add(batch.id)
        markBatchDone(batch.id).catch(() => {})
      }
    }
  }, [queue, groupKey, batches])

  const doReject = async () => {
    if (!rejTarget || rejBusy) return
    setRejBusy(true)
    try {
      await rejectRecognition({ batchId: rejTarget.batchId, recognitionId: rejTarget.id })
      deleteSheetImage(rejTarget.storagePath).catch(() => {})
      showToast('読み取りを却下しました')
      setRejTarget(null)
    } catch (e) { showToast(failText('却下に失敗しました', e)) }
    setRejBusy(false)
  }

  const commitOne = async ({ rec, u }) => {
    // 問診票(様式 R7-03)の読み取りは回答のみを保存し、測定値の記録には触れない
    if (rec.kcl) {
      /* 問診票も測定日（撮影日）を渡す。渡さないと「今日」の文書に入り、
         同じ測定会の測定（撮影日の文書）と別々に分かれて余分な記録になる。 */
      const kDate = batchDate(rec.batchId)
      const kYear = D.fiscalYearOfDate(kDate) ?? D.CUR
      await commitKclRecognition({ batchId: rec.batchId, recognitionId: rec.id, user: u, answers: rec.kcl.answers, year: kYear, date: kDate })
      const clean = {}
      Object.entries(rec.kcl.answers || {}).forEach(([k, v]) => { if (v === 'yes' || v === 'no') clean[k] = v })
      u.kcl[kYear] = { raw: { ...((u.kcl[kYear] || {}).raw || {}), ...clean }, date: kDate }
      deleteSheetImage(rec.storagePath).catch(() => {})
      return
    }
    /* 一括本登録の安全弁。あり得ない値の用紙は ready に入らない作りだが、
       念のためここでも、Firestore に何か書く前に止める（中途半端に書き込まれるのを防ぐ）。 */
    const bad = recIssues(rec).filter(x => x.level === 'error')
    if (bad.length) throw new Error(bad[0].message)
    const finalValues = {}
    D.SHEET_COLS.forEach(cid => { finalValues[cid] = rec.fields && rec.fields[cid] ? rec.fields[cid].value : null })
    /* 一括本登録も 1 件ずつの本登録と同じ渡し方。測定日＝撮影日、年度は測定日から決め、
       保存先の測定は measKey で名指しする（名指ししないと同じ年度の前の測定を消す）。 */
    const mDate = batchDate(rec.batchId)
    const mYear = D.fiscalYearOfDate(mDate) ?? D.CUR
    await commitRecognition({ batchId: rec.batchId, recognitionId: rec.id, user: u, finalValues, meta: { year: mYear, date: mDate } })
    const nums = {}
    D.SHEET_COLS.forEach(cid => { nums[cid] = finalValues[cid] == null ? null : Math.round(parseFloat(finalValues[cid]) * 10) / 10 })
    await saveMeasurement(u.id, mYear, nums, mDate, measKey(u.id, mDate, mYear))
    deleteSheetImage(rec.storagePath).catch(() => {})
  }

  const commitReady = withHold('saving', async () => {
    if (!ready.length || bulkBusy) return
    setBulkBusy(true)
    let ok = 0, ng = 0
    for (const x of ready) {
      try { await commitOne(x); ok++ } catch (e) { ng++; console.error('一括本登録で 1 件失敗:', e && (e.code || e.message)) }
    }
    setBulkBusy(false)
    set(s => ({ rev: s.rev + 1 }))
    showToast(ng ? `${ok} 件を本登録しました。${ng} 件は登録できませんでした（一覧に残っています。1 件ずつ開いて確認してください）` : `${ok} 件を本登録しました`)
  })

  // 一括却下: 本登録していない行(要確認・エラー含む)をまとめて却下する
  // (テスト撮影や撮り直し前の分を 1 件ずつ消さなくて済むように)
  const pending = enriched.filter(x => x.rec.status !== 'committed')
  const rejectPending = async () => {
    if (!pending.length || bulkRejBusy) return
    setBulkRejBusy(true)
    let ok = 0, ng = 0
    for (const { rec } of pending) {
      try {
        await rejectRecognition({ batchId: rec.batchId, recognitionId: rec.id })
        deleteSheetImage(rec.storagePath).catch(() => {})
        ok++
      } catch (e) { ng++; console.error('一括却下で 1 件失敗:', e && e.code) }
    }
    setBulkRejBusy(false)
    setBulkRejOpen(false)
    showToast(ng ? `${ok} 件を却下しました。${ng} 件は却下できませんでした（一覧に残っています）` : `${ok} 件を却下しました`)
  }

  return (
    <div className="screen">
      {/* バッチ選択 */}
      <Card pad style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
        <div style={{ width: 44, height: 44, borderRadius: 10, background: 'var(--brand-50)', color: 'var(--brand-600)', display: 'grid', placeItems: 'center', flexShrink: 0 }}>
          <Icon name="imp" size={22} />
        </div>
        <div style={{ flex: 1, minWidth: 220 }}>
          <div style={{ fontSize: 15, fontWeight: 600 }}>読み取り待ちの一覧</div>
          <div style={{ fontSize: 12.5, color: 'var(--fg-3)', marginTop: 2 }}>
            スマホの「用紙アップロード」から送信すると、自動読み取りの結果がここに届きます
            {nWalkIn > 0 && <span style={{ color: 'var(--brand-600)', fontWeight: 600 }}>　·　当日受付用紙 {nWalkIn} 件は「当日受付 取り込み」に振り分けました</span>}
          </div>
          {missingN > 0 && (
            <div style={{ marginTop: 6, fontSize: 12.5, color: 'var(--danger-700)', background: 'var(--danger-50)', borderRadius: 8, padding: '6px 10px' }}>
              送信 <b className="t-num">{uploadedN}</b> 枚に対して読み取りが <b className="t-num">{queue.length}</b> 件です。
              <b className="t-num"> {missingN}</b> 枚がまだ読み取れていません（処理中の可能性があります。1 分ほど待っても増えない場合は、その用紙をもう一度送信してください）。
            </div>
          )}
        </div>
        {batches.length > 0 && (() => {
          /* 日付ごとに1つの選択肢にまとめる(同じ日の複数アップロード回を合算)。
             全バッチが処理完了の日付は選択中でない限り隠す(従来のバッチと同じ扱い) */
          const byDate = []
          for (const b of batches) {
            const d = batchDate(b.id)
            let o = byDate.find(x => x.d === d)
            if (!o) { o = { d, n: 0, open: false }; byDate.push(o) }
            o.n += b.uploadCount || b.sheetCount || 0
            if (!b.finishedAt) o.open = true
          }
          const visible = byDate.filter(o => o.open || o.d === dateKey)
          if (!visible.length) return null
          return (
            <Select value={dateKey} onChange={(e) => setDateKey(e.target.value)}
              options={visible.map(o => ({ v: o.d, l: `${o.d}（${o.n} 枚）` }))} />
          )
        })()}
        {queue.length > 0 && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <Pill lg bg="var(--success-50)" fg="var(--success-700)">登録済 <span className="t-num" style={{ fontWeight: 600 }}>{nDone}</span></Pill>
            <Pill lg bg="var(--warning-50)" fg="var(--warning-700)">要確認 <span className="t-num" style={{ fontWeight: 600 }}>{nNeed}</span></Pill>
            {nErr > 0 && <Pill lg bg="var(--danger-50)" fg="var(--danger-700)">エラー <span className="t-num" style={{ fontWeight: 600 }}>{nErr}</span></Pill>}
            {ready.length > 0 && (
              <button className="btn btn-primary" style={{ height: 36 }} disabled={bulkBusy} onClick={commitReady}>
                {bulkBusy ? '登録中…' : `自動判定 ${ready.length} 件を一括本登録`}
              </button>
            )}
            {pending.length > 0 && (
              <button className="btn btn-outline" style={{ height: 36, color: 'var(--danger-700)', borderColor: 'var(--danger-500)' }}
                disabled={bulkRejBusy} onClick={() => setBulkRejOpen(true)}>
                {bulkRejBusy ? '却下中…' : `未登録 ${pending.length} 件を一括却下`}
              </button>
            )}
          </div>
        )}
      </Card>

      {/* 読み込み失敗（0 件と見分けがつくように分けて出す） */}
      {batchesErr && (
        <div style={{ background: 'var(--danger-50)', border: '1px solid var(--danger-500)', borderRadius: 12, padding: '20px', lineHeight: 1.8 }}>
          <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--danger-700)' }}>読み取り待ちの一覧を読み込めませんでした</div>
          <div style={{ fontSize: 12.5, color: 'var(--fg-2)' }}>
            取り込みが 0 件なのではなく、<b>一覧を取得できていません</b>。{batchesErr}
          </div>
          <button className="btn btn-outline btn-sm" style={{ marginTop: 8 }} onClick={() => window.location.reload()}>読み込み直す</button>
        </div>
      )}

      {/* 空状態 */}
      {batchesLoaded && !batchesErr && batches.length === 0 && (
        <div style={{ background: 'var(--bg-surface)', border: '1px dashed var(--border-strong)', borderRadius: 12, padding: '44px 20px', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10 }}>
          <Icon name="camera" size={30} style={{ color: 'var(--slate-300)' }} />
          <div style={{ fontSize: 14, fontWeight: 500, color: 'var(--fg-2)' }}>まだ取り込みがありません</div>
          <div style={{ fontSize: 12.5, color: 'var(--fg-3)', textAlign: 'center', maxWidth: 460, lineHeight: 1.7 }}>
            スマホでログインし「用紙アップロード」から記録用紙の写真を送信してください。自動読み取りが終わると、このページに確認リストが表示されます。
          </div>
          <button className="btn btn-outline btn-sm" onClick={() => set({ screen: 'mob' })}>用紙アップロードを開く</button>
        </div>
      )}

      {/* キュー一覧 */}
      {queue.length > 0 && (
        <Card style={{ overflowX: 'auto' }}>
          <div style={{ minWidth: 1060 }}>
            <div className="tbl-head" style={{ display: 'grid', gridTemplateColumns: GRID, gap: 0, padding: '0 12px', height: 40, alignItems: 'center' }}>
              <div className="t-overline">No</div>
              <div className="t-overline">氏名（台帳）</div>
              {['身長', '体重', '握力 右', '握力 左', '5m通常', '5m最大', 'TUG', '片足 右/左'].map(h => (
                <div key={h} className="t-overline" style={{ textAlign: 'right' }}>{h}</div>
              ))}
              <div className="t-overline" style={{ paddingLeft: 12 }}>状態</div>
              <div />
            </div>
            {enriched.map(({ rec, u }) => {
              const okAuto = autoOk({ rec, u })
              const st = rec.status === 'committed' ? ['登録済', 'var(--success-50)', 'var(--success-700)']
                : rec.status === 'error' ? ['エラー', 'var(--danger-50)', 'var(--danger-700)']
                : !okAuto ? ['要確認', 'var(--warning-50)', 'var(--warning-700)']
                : ['自動判定', 'var(--slate-100)', 'var(--slate-600)']
              const cellIds = ['height', 'weight', 'gripR', 'gripL', 'walk5', 'walk5max', 'tug']
              return (
                <div key={rec.id} style={{ display: 'grid', gridTemplateColumns: GRID, gap: 0, padding: '5px 12px', alignItems: 'center', borderBottom: '1px solid var(--border-subtle)' }}>
                  <div className="t-num" style={{ fontSize: 12, color: 'var(--fg-3)' }}>{rec.no ?? '—'}</div>
                  <div style={{ minWidth: 0, paddingRight: 8 }}>
                    <div style={{ fontSize: 13, fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{u ? u.name : (rec.ocrName || '（氏名未取得）')}</div>
                    <div className="t-num" style={{ fontSize: 11, color: u ? 'var(--fg-3)' : 'var(--danger-700)' }}>{u ? `ID ${u.id} · 台帳に一致` : '台帳に一致なし'}</div>
                  </div>
                  {rec.kcl ? (
                    <div style={{ gridColumn: '3 / 11', display: 'flex', alignItems: 'center', gap: 10, padding: '5px 6px', minWidth: 0 }}>
                      <Pill bg="var(--brand-50)" fg="var(--brand-700)">問診票{rec.kcl.side === 'front' ? '（おもて）' : rec.kcl.side === 'back' ? '（うら）' : ''}</Pill>
                      <span className="t-num" style={{ fontSize: 12.5, color: 'var(--fg-2)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {(() => {
        const st = kclStats(rec.kcl)
                          return rec.kcl.readable
                            ? `読み取り ${st.read}/${st.total} 問${st.empty ? ` · 未回答 ${st.empty}` : ''}${st.multi ? ` · 二重塗り ${st.multi}` : ''}`
                            : `マークを読み取れませんでした（${rec.kcl.reason || '用紙を確認してください'}）`
                        })()}
                      </span>
                    </div>
                  ) : cellIds.map(cid => {
                    const f = rec.fields && rec.fields[cid]
                    const low = f && f.conf > 0 && f.conf < CONF_THRESHOLD
                    return (
                      <div key={cid} className="t-num" style={{ fontSize: 13, textAlign: 'right', padding: '5px 6px', borderRadius: 4, margin: '0 1px', background: low ? 'var(--warning-50)' : 'transparent', color: low ? 'var(--warning-700)' : (f && f.value != null ? 'var(--fg-1)' : 'var(--fg-4)') }}>
                        {f && f.value != null ? fmtD(f.value, 1) : '—'}
                      </div>
                    )
                  })}
                  {!rec.kcl && <div className="t-num" style={{ fontSize: 12, textAlign: 'right', padding: '5px 6px', color: 'var(--fg-2)' }}>
                    {['balR', 'balL'].map(cid => {
                      const f = rec.fields && rec.fields[cid]
                      return f && f.value != null ? fmtD(f.value, 1) : '—'
                    }).join(' / ')}
                  </div>}
                  <div style={{ paddingLeft: 12 }}>
                    <Pill bg={st[1]} fg={st[2]}>{st[0]}</Pill>
                  </div>
                  <div style={{ textAlign: 'right', display: 'flex', gap: 4, justifyContent: 'flex-end' }}>
                    {rec.status === 'recognized' && !rec.kcl && (
                      <button className="btn btn-outline btn-sm" style={{ height: 28, padding: '0 10px', fontSize: 12 }} onClick={() => setReview(rec)}>確認する</button>
                    )}
                    {rec.status === 'recognized' && rec.kcl && (
                      <button className="btn btn-outline btn-sm" style={{ height: 28, padding: '0 10px', fontSize: 12 }} onClick={() => openKclReview(rec, u)}>確認する</button>
                    )}
                    {rec.status !== 'committed' && (
                      <button className="btn btn-ghost btn-sm" title="この読み取りを却下（一覧から取り除く）"
                        style={{ height: 28, padding: '0 8px', fontSize: 12, color: 'var(--danger-700)' }} onClick={() => setRejTarget(rec)}>却下</button>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        </Card>
      )}

      {review && (
        <RecReviewModal rec={review} batchId={review.batchId} onClose={() => setReview(null)}
          onDone={() => set(s => ({ rev: s.rev + 1 }))} />
      )}

      {assign && (
        <Modal onClose={() => setAssign(null)} width="min(1060px, 96vw)">
          <ModalHead title={`問診票の確認（${assign.kcl && assign.kcl.side === 'front' ? 'おもて面' : assign.kcl && assign.kcl.side === 'back' ? 'うら面' : '面不明'}）`}
            sub={`読み取り氏名: ${assign.ocrName || '（未取得）'}${assign.ocrId ? ' · ID ' + assign.ocrId : ''}`} onClose={() => setAssign(null)} />
          <div style={{ padding: '14px 20px', display: 'grid', gridTemplateColumns: 'minmax(280px, 1fr) minmax(320px, 1fr)', gap: 16, maxHeight: '74vh' }}>
            {/* 原本画像(クリックで新しいタブ表示) */}
            <div style={{ overflowY: 'auto', borderRadius: 10, background: 'var(--slate-100)', display: 'flex', alignItems: 'flex-start', justifyContent: 'center' }}>
              {assignImg
                ? <a href={assignImg} target="_blank" rel="noreferrer" title="新しいタブで拡大表示">
                    <img src={assignImg} alt="アップロードされた問診票" style={{ maxWidth: '100%', display: 'block', borderRadius: 10 }} />
                  </a>
                : <div style={{ fontSize: 12.5, color: 'var(--fg-3)', padding: 40 }}>画像を読み込み中…</div>}
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12, overflowY: 'auto', minWidth: 0 }}>
            {/* データの確からしさ(読取率) */}
            {(() => {
              // 「はい/いいえ」が取れた設問だけを読取率に数える。
              // 未回答は本当に無回答か読み落としか画面では区別できないため、確認対象として出す。
              const st = kclStats(assign.kcl)
              const ngN = st.empty + st.multi + st.unread
              return (
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', fontSize: 12.5, color: 'var(--fg-2)' }}>
                  <span>マーク読取率 <b className="t-num" style={{ fontSize: 16, color: ngN ? 'var(--warning-700)' : 'var(--success-700)' }}>{st.rate}%</b>（{st.read} / {st.total} 問）</span>
                  {ngN > 0 && (
                    <span style={{ color: 'var(--warning-700)' }}>
                      要確認 {ngN} 問（{[st.empty && `未回答 ${st.empty}`, st.multi && `二重塗り ${st.multi}`, st.unread && `読取不可 ${st.unread}`].filter(Boolean).join('・')}）は下で確定してください
                    </span>
                  )}
                  {assign.kcl && !assign.kcl.readable && assign.kcl.reason && (
                    <span style={{ width: '100%', color: 'var(--danger-700)', background: 'var(--danger-50)', borderRadius: 8, padding: '6px 10px' }}>
                      マークを読み取れませんでした: {assign.kcl.reason}
                    </span>
                  )}
                </div>
              )
            })()}
            {/* 読み取り診断。バックエンドが保存した設問ごとの濃度・位置補正を表示し、
                読み落としの原因(位置ずれ / 塗りが薄い / 枠線を見失った)を現地で切り分けられるようにする */}
            {assign.kcl && assign.kcl.debug && (() => {
              const dbg = assign.kcl.debug
              const rows = kclSideList(assign.kcl.side)
              const srcLabel = (s) => (s === 'text' ? '文字範囲' : s === 'bright' ? '明るさ' : s === 'rows' ? '設問行から直接' : String(s || '—'))
              const gateLabel = { rows: '設問行の突き合わせ', colX: '列見出しの位置(横)', colY: '列見出しの位置(縦)', orient: '写真の向きの確定' }
              return (
                <details style={{ fontSize: 11.5, color: 'var(--fg-3)' }}>
                  <summary style={{ cursor: 'pointer' }}>読み取り診断</summary>
                  <div style={{ marginTop: 6, border: '1px solid var(--border-subtle)', borderRadius: 8, padding: '8px 10px' }}>
                    {/* 読取不可のとき: 検算した位置合わせ候補と却下理由の一覧 */}
                    {dbg.tried && (
                      <div className="t-num" style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                        {dbg.tried.map((t, i) => (
                          <div key={i}>
                            候補{i + 1}: {srcLabel(t.src)} / 向き{t.o ?? '—'} / δ {t.delta != null ? (t.delta * 100).toFixed(2) + '%' : '—'}
                            {' '}/ 残差 {t.mad != null ? (t.mad * 100).toFixed(2) + '%' : '—'}
                            {t.xe != null ? ` / 見出し横 ${(t.xe * 100).toFixed(2)}%` : ''}
                            {t.ye != null ? ` / 見出し縦 ${(t.ye * 100).toFixed(2)}%` : ''}
                            {t.note ? ` / ${t.note}` : ''}
                            {' → '}{t.gate ? `却下(${gateLabel[t.gate] || t.gate})` : '合格'}
                          </div>
                        ))}
                      </div>
                    )}
                    {dbg.src != null && (
                    <div>
                      位置決め: {srcLabel(dbg.src)}
                      {dbg.delta != null && <>　·　行補正 δ <span className="t-num">{(dbg.delta * 100).toFixed(2)}%</span></>}
                      　·　検算 <span className="t-num">{dbg.rows}</span> 行
                      {dbg.o != null && <>　·　向き <span className="t-num">{dbg.o}</span>(文字の写り <span className="t-num">{dbg.oCover}</span>)</>}
                    </div>
                    )}
                    {/* ビジョン AI が呼べなかったときはその理由を表示(権限・API 無効などの切り分け) */}
                    {dbg.visionError && (
                    <div style={{ marginTop: 4, color: 'var(--danger-700)' }}>
                      画像の読み取りエラー: {dbg.visionError}
                    </div>
                    )}
                    {/* ビジョン AI の読み取り統合の内訳(一致=幾何ロジックと同じ読み / 補完=AIだけが読めた / 衝突=正反対で要確認へ) */}
                    {dbg.vision && (
                    <div style={{ marginTop: 4 }}>
                      画像の読み取り: {dbg.visionModel || '—'}
                      {dbg.vision.agree != null && <>　·　一致 <span className="t-num">{dbg.vision.agree}</span></>}
                      {dbg.vision.filled != null && <>　·　補完 <span className="t-num">{dbg.vision.filled}</span></>}
                      {dbg.vision.conflicts != null && <>　·　衝突 <span className="t-num">{dbg.vision.conflicts}</span></>}
                      {dbg.vision.unclear != null && <>　·　判定不能 <span className="t-num">{dbg.vision.unclear}</span></>}
                    </div>
                    )}
                    {dbg.perQ && (
                    <div className="t-num" style={{ display: 'grid', gridTemplateColumns: '36px 1fr 1fr 1fr 1fr', gap: '1px 10px', marginTop: 6 }}>
                      <b>No</b><b>はい濃度</b><b>いいえ濃度</b><b>行ずれ</b><b>枠線</b>
                      {rows.flatMap(q => {
                        const d = dbg.perQ[q.no]
                        if (!d) return []
                        return [
                          <span key={q.no + 'n'} style={{ fontWeight: 700 }}>{q.paper}</span>,
                          <span key={q.no + 'y'}>{Math.round(d.fy * 100)}%</span>,
                          <span key={q.no + 'i'}>{Math.round(d.fn * 100)}%</span>,
                          <span key={q.no + 'd'}>{(d.dy * 100).toFixed(2)}%</span>,
                          <span key={q.no + 'r'}>{d.ring}</span>,
                        ]
                      })}
                    </div>
                    )}
                    {/* 下の説明は上の濃度の表(perQ)の読み方。表が無い読み取り方のときは出さない
                        （Gemini だけで読んだ用紙には濃度が無く、説明だけが残ると意味が通らない） */}
                    {dbg.perQ && (
                    <div style={{ marginTop: 5, color: 'var(--fg-4)' }}>
                      濃度 30% 以上で塗りと判定。行ずれは版面高さ比の補正量、枠線は楕円の輪郭の検出強度。
                    </div>
                    )}
                  </div>
                </details>
              )
            })()}
            {/* 台帳照合 */}
            <div style={{ border: '1px solid var(--border-subtle)', borderRadius: 10, padding: '10px 12px' }}>
              {assignU ? (
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <span style={{ fontSize: 13.5, fontWeight: 700 }}>{assignU.name}</span>
                  <span className="t-num" style={{ fontSize: 12, color: 'var(--fg-3)' }}>ID {assignU.id} · {assignU.venueName || ''}</span>
                  <span style={{ flex: 1 }} />
                  <button className="btn btn-ghost btn-sm" style={{ height: 26 }} onClick={() => setAssignU(null)}>変更</button>
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <input className="field" autoFocus placeholder="氏名・かな・ID で台帳を検索" value={assignQ} onChange={(e) => setAssignQ(e.target.value)} />
                  {assignQ.trim() && D.users.filter(x => {
                    const q = assignQ.trim().toLowerCase()
                    return String(x.id).includes(q) || (x.name || '').toLowerCase().includes(q) || (x.kana || '').toLowerCase().includes(q)
                  }).slice(0, 6).map(x => (
                    <button key={x.id} className="btn btn-ghost btn-sm" style={{ justifyContent: 'flex-start', height: 34 }} onClick={() => setAssignU(x)}>
                      <span style={{ fontWeight: 600 }}>{x.name}</span>
                      <span className="t-num" style={{ fontSize: 12, color: 'var(--fg-3)', marginLeft: 8 }}>ID {x.id} · {x.venueName || ''}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
            {/* 設問別の読み取り結果と修正 */}
            <div style={{ display: 'flex', flexDirection: 'column' }}>
              {kclSideList(assign.kcl && assign.kcl.side).map(({ no, paper, text }) => {
                const k = ansKind(assign.kcl && assign.kcl.answers, no)
                const [label, fg, bg] = ANS_STYLE[k]
                const v = ansEdit[no] ?? null
                const seg = (val, lb) => (
                  <button key={lb} onClick={() => setAnsEdit(prev => ({ ...prev, [no]: val }))}
                    style={{ height: 26, padding: '0 10px', fontSize: 12, fontWeight: 600, borderRadius: 6, cursor: 'pointer',
                      border: `1px solid ${v === val ? 'var(--brand-500)' : 'var(--border-default)'}`,
                      background: v === val ? 'var(--brand-50)' : 'var(--bg-surface)',
                      color: v === val ? 'var(--brand-700)' : 'var(--fg-2)' }}>{lb}</button>
                )
                return (
                  <div key={no} style={{ display: 'grid', gridTemplateColumns: '34px 1fr 92px auto', gap: 8, alignItems: 'center', padding: '5px 0', borderBottom: '1px solid var(--border-subtle)' }}>
                    {/* 番号は用紙の印刷どおり(公式 No.12=BMI は用紙に無いため連番を振り直してある) */}
                    <span className="t-num" title={no.startsWith('ex') ? '' : `公式 No.${no}`} style={{ fontSize: 12.5, fontWeight: 700 }}>{paper}</span>
                    <span style={{ fontSize: 12.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={text}>{text}</span>
                    {/* 読み取り結果(確からしさ)。修正は右のボタンで */}
                    <span style={{ fontSize: 11.5, fontWeight: 700, textAlign: 'center', borderRadius: 6, padding: '3px 0', color: fg, background: bg, border: k === 'empty' ? '1px solid var(--border-subtle)' : 'none' }}>{label}</span>
                    <span style={{ display: 'flex', gap: 4 }}>{seg('yes', 'はい')}{seg('no', 'いいえ')}{seg(null, '未回答')}</span>
                  </div>
                )
              })}
              {/* 公式 No.12(BMI)が一覧に無い理由の説明。「設問が抜けている」という問い合わせ対策 */}
              {assign.kcl && assign.kcl.side !== 'back' && (
                <Help style={{ fontSize: 11.5, padding: '7px 2px 0' }} label="番号は用紙の印刷どおりです（No.12 は一覧にありません）">
                  基本チェックリスト公式 No.12「BMIが18.5未満ですか」は本人が回答する設問ではないため、用紙にもこの一覧にもありません。
                  当日の身長・体重の測定値から自動で採点されます（25点満点には含まれます）。
                </Help>
              )}
            </div>
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <button className="btn" onClick={() => setAssign(null)}>閉じる</button>
              <button className="btn btn-primary" disabled={!assignU} onClick={doCommitKcl}>この内容で本登録</button>
            </div>
            </div>
          </div>
        </Modal>
      )}
      {rejTarget && (
        <ConfirmModal danger icon="warn"
          title={`No.${rejTarget.no ?? '—'} の読み取りを却下`}
          body="関係ない画像や誤アップロードを一覧から取り除きます。却下した読み取りは一覧に表示されなくなります（記録自体は監査のため残ります）。"
          confirmLabel="却下する" busy={rejBusy}
          onConfirm={doReject} onClose={() => { if (!rejBusy) setRejTarget(null) }} />
      )}
      {bulkRejOpen && (
        <ConfirmModal danger icon="warn"
          title={`未登録 ${pending.length} 件をまとめて却下`}
          body="この日付の一覧に残っている、まだ本登録していない読み取りをすべて却下します（テスト撮影や撮り直し前の分を一度に片づける操作です。記録自体は監査のため残ります）。"
          confirmLabel="すべて却下する" busy={bulkRejBusy}
          onConfirm={rejectPending} onClose={() => { if (!bulkRejBusy) setBulkRejOpen(false) }} />
      )}
    </div>
  )
}

function DemoImport() {
  const { state, set, setState, showToast } = useStore()
  const scanT = useRef(null)
  const N = batchN()
  const shown = state.imp === 'idle' ? [] : sheetsAll().slice(0, state.imp === 'run' ? state.impCount : N)
  const pend = pendingSheets(state)

  useEffect(() => () => clearInterval(scanT.current), [])

  const startScan = () => {
    set({ imp: 'run', impCount: 0 })
    scanT.current = setInterval(() => {
      setState(s => {
        const n = s.impCount + 1
        if (n >= N) { clearInterval(scanT.current); return { ...s, impCount: n, imp: 'scanned' } }
        return { ...s, impCount: n }
      })
    }, 90)
  }

  const commitAll = () => {
    if (pendingSheets(state).length > 0) { showToast('要確認の用紙が残っています'); return }
    sheetsAll().forEach(sh => {
      const res = state.resolved[sh.no]
      let values = {}
      if (res) { values = res.values }
      else { D.SHEET_COLS.forEach(cid => { values[cid] = sh.fields[cid].raw === '' ? null : sh.fields[cid].value }) }
      D.commitSheet(res && res.userId ? { ...sh, userId: res.userId } : sh, values)
    })
    set(s => ({ imp: 'committed', rev: s.rev + 1 }))
    showToast(N + ' 件を本登録しました')
  }

  const openSheet = (no) => {
    const patch = openSheetVals(state, no)
    if (patch) set(patch)
  }

  return (
    <div className="screen">
      {/* Document AI エンドポイントのみ設定時の単票読み取り（キュー未使用時の確認用） */}
      {ocrEnabled() && !dbEnabled() && <LiveOcrCard />}

      {/* バッチヘッダー */}
      <Card pad style={{ display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap' }}>
        <div style={{ width: 44, height: 44, borderRadius: 10, background: 'var(--brand-50)', color: 'var(--brand-600)', display: 'grid', placeItems: 'center', flexShrink: 0 }}>
          <Icon name="imp" size={22} />
        </div>
        <div style={{ flex: 1, minWidth: 220 }}>
          <div style={{ fontSize: 15, fontWeight: 600 }}>{D.batchMeta.venue} — {D.fiscalEra()} 測定会</div>
          <div style={{ fontSize: 12.5, color: 'var(--fg-3)', marginTop: 2 }}>
            測定日 <span className="t-num">{D.batchMeta.date}</span> · 記録用紙 <span className="t-num">{N}</span> 枚 · モバイル撮影から受信済み
          </div>
        </div>
        {state.imp === 'idle' && (
          <button className="btn btn-primary" onClick={startScan}>読み取りを開始</button>
        )}
        {state.imp === 'run' && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <div style={{ width: 18, height: 18, borderRadius: '50%', border: '2px solid var(--brand-200)', borderTopColor: 'var(--brand-500)', animation: 'spin 700ms linear infinite' }} />
            <div style={{ fontSize: 13, color: 'var(--fg-2)' }}>手書き数値を読み取り中 <span className="t-num" style={{ fontWeight: 600 }}>{state.impCount} / {N}</span></div>
          </div>
        )}
        {state.imp === 'scanned' && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <Pill lg bg="var(--success-50)" fg="var(--success-700)">自動判定 <span className="t-num" style={{ fontWeight: 600 }}>{shown.filter(sh => !needsReview(sh)).length}</span></Pill>
            <Pill lg bg="var(--warning-50)" fg="var(--warning-700)">要確認 <span className="t-num" style={{ fontWeight: 600 }}>{pend.length}</span></Pill>
            <button className={`btn${pend.length > 0 ? ' disabled' : ' btn-primary'}`} style={{ height: 36 }} onClick={commitAll}>本登録する</button>
          </div>
        )}
        {state.imp === 'committed' && (
          <Pill lg bg="var(--success-50)" fg="var(--success-700)" style={{ height: 28, padding: '0 12px', fontSize: 12.5 }}>
            <Icon name="check" size={14} strokeWidth={2} />
            {N} 件を本登録しました
          </Pill>
        )}
      </Card>

      {/* アイドル時のプレースホルダー */}
      {state.imp === 'idle' && (
        <div style={{ background: 'var(--bg-surface)', border: '1px dashed var(--border-strong)', borderRadius: 12, padding: '44px 20px', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12 }}>
          <svg width="88" height="60" viewBox="0 0 88 60" fill="none" aria-hidden="true">
            <rect x="27" y="4" width="34" height="52" rx="3" fill="var(--bg-surface)" stroke="var(--slate-300)" strokeWidth="2" />
            <path d="M34 14h20M34 21h20M34 28h12M34 46h14" stroke="var(--slate-200)" strokeWidth="2" strokeLinecap="round" />
            <path d="M12 16V9a4 4 0 0 1 4-4h6" stroke="var(--brand-300)" strokeWidth="2.5" strokeLinecap="round" />
            <path d="M76 16V9a4 4 0 0 0-4-4h-6" stroke="var(--brand-300)" strokeWidth="2.5" strokeLinecap="round" />
            <path d="M12 44v7a4 4 0 0 0 4 4h6" stroke="var(--brand-300)" strokeWidth="2.5" strokeLinecap="round" />
            <path d="M76 44v7a4 4 0 0 1-4 4h-6" stroke="var(--brand-300)" strokeWidth="2.5" strokeLinecap="round" />
            <line x1="16" y1="36" x2="72" y2="36" stroke="var(--brand-500)" strokeWidth="2.5" strokeLinecap="round" strokeDasharray="5 6" />
          </svg>
          <div style={{ fontSize: 14, fontWeight: 500, color: 'var(--fg-2)' }}>受信済みの記録用紙 <span className="t-num">{N}</span> 枚が読み取りを待っています</div>
          <div style={{ fontSize: 12.5, color: 'var(--fg-3)', textAlign: 'center', maxWidth: 480, lineHeight: 1.7 }}>
            「読み取りを開始」を押すと、手書きの数値をまとめて読み取ります。読み取りに自信がないものは自動では登録されず、確認の一覧に回ります。
          </div>
        </div>
      )}

      {/* 読み取り結果テーブル */}
      {state.imp !== 'idle' && (
        <Card style={{ overflowX: 'auto' }}>
          <div style={{ minWidth: 1060 }}>
          <div className="tbl-head" style={{ display: 'grid', gridTemplateColumns: GRID, gap: 0, padding: '0 12px', height: 40, alignItems: 'center' }}>
            <div className="t-overline">No</div>
            <div className="t-overline">氏名（台帳）</div>
            {['5m歩行', '片足 右', '片足 左', '握力 右', '握力 左', 'TUG', '身長', '体重'].map(h => (
              <div key={h} className="t-overline" style={{ textAlign: 'right' }}>{h}</div>
            ))}
            <div className="t-overline" style={{ paddingLeft: 12 }}>状態</div>
            <div />
          </div>
          {shown.map(sh => {
            const res = state.resolved[sh.no]
            const flags = flagsFor(sh)
            const need = flags.length > 0 && !res
            const fcols = flaggedCols(sh)
            const nameFlag = flags.some(f => f.type === 'name')
            const u = D.users.find(x => x.id === ((res && res.userId) || sh.userId))
            let st
            if (need) st = ['要確認', 'var(--warning-50)', 'var(--warning-700)']
            else if (res) st = [state.imp === 'committed' ? '登録済' : '修正済', 'var(--success-50)', 'var(--success-700)']
            else st = [state.imp === 'committed' ? '登録済' : '自動判定', state.imp === 'committed' ? 'var(--success-50)' : 'var(--slate-100)', state.imp === 'committed' ? 'var(--success-700)' : 'var(--slate-600)']
            return (
              <div key={sh.no} style={{ display: 'grid', gridTemplateColumns: GRID, gap: 0, padding: '5px 12px', alignItems: 'center', borderBottom: '1px solid var(--border-subtle)', animation: 'rowIn 200ms var(--ease-standard)' }}>
                <div className="t-num" style={{ fontSize: 12, color: 'var(--fg-3)' }}>{sh.no}</div>
                <div style={{ minWidth: 0, paddingRight: 8 }}>
                  <div style={{ fontSize: 13, fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {nameFlag && !res ? sh.ocrName : (u ? u.name : sh.ocrName)}
                  </div>
                  <div className="t-num" style={{ fontSize: 11, color: nameFlag && !res ? 'var(--danger-700)' : 'var(--fg-3)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {nameFlag && !res ? '台帳に一致なし · 確からしさ ' + sh.nameConf + '%' : 'ID ' + ((res && res.userId) || sh.userId) + (res ? ' · 修正済' : ' · 確からしさ ' + sh.nameConf + '%')}
                  </div>
                </div>
                {D.SHEET_COLS.map(cid => {
                  const col = D.COLS.find(c => c.id === cid)
                  const f = sh.fields[cid]
                  let cell
                  if (res) {
                    const v = res.values[cid]
                    const fixed = fcols.has(cid)
                    cell = { raw: v === null ? '欠測' : fmtD(v, col.dec), bg: fixed ? 'var(--success-50)' : 'transparent', fg: fixed ? 'var(--success-700)' : (v === null ? 'var(--fg-4)' : 'var(--fg-1)'), bs: 'solid', bc: 'transparent' }
                  } else if (fcols.has(cid)) {
                    cell = { raw: f.raw === '' ? '—' : f.raw, bg: 'var(--warning-50)', fg: 'var(--warning-700)', bs: 'dashed', bc: 'var(--warning-500)' }
                  } else {
                    cell = { raw: f.raw, bg: 'transparent', fg: 'var(--fg-1)', bs: 'solid', bc: 'transparent' }
                  }
                  return (
                    <div key={cid} className="t-num" style={{ fontSize: 13, textAlign: 'right', padding: '5px 6px', borderRadius: 4, margin: '0 1px', background: cell.bg, color: cell.fg, border: `1px ${cell.bs} ${cell.bc}` }}>
                      {cell.raw}
                    </div>
                  )
                })}
                <div style={{ paddingLeft: 12 }}>
                  <Pill bg={st[1]} fg={st[2]}>{st[0]}</Pill>
                </div>
                <div style={{ textAlign: 'right' }}>
                  {need && (
                    <button className="btn btn-outline btn-sm" style={{ height: 28, padding: '0 10px', fontSize: 12 }} onClick={() => openSheet(sh.no)}>確認する</button>
                  )}
                </div>
              </div>
            )
          })}
          </div>
        </Card>
      )}
    </div>
  )
}

export default function ImportScreen() {
  // 本番(実データ)は読み取りキュー画面、公開デモは従来の演出付きデモを表示する
  return dbEnabled() ? <ProdImport /> : <DemoImport />
}
