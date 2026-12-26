import { useState } from 'react'
import D from '../data/engine.js'
import { useStore, memosFor } from '../store.jsx'
import { deltaOf, eraOf, fmtD, radarGeo, colsPlus, itemAvg, autoLines, muniBmiAvg, frailtyOf, FRAIL_LEVELS, seriesOf, measAxisLabel } from '../lib/helpers.js'
import { kclScore, kclLevel, kclUndecidedText, KCL_LEVELS, KCL_DOMAINS } from '../data/kihon.js'
import { realDataEnabled, addUserMemo } from '../lib/realdata.js'
import { planUserDeletion, deleteUser } from '../lib/deletion.js'
import { wardLabel } from '../lib/db.js'
import { useAuth } from '../ui/AuthGate.jsx'
import { useChartWidth, ChartDots, YearFmtSwitch, yearLabel, AxisFrame } from '../ui/chart.jsx'
import { Card, Select, Help } from '../ui/kit.jsx'
import { Icon } from '../ui/icons.jsx'
import { failText } from '../lib/errmsg.js'
import { isCommitEnter } from '../lib/enterKey.js'

function LegendSwatch({ kind, color, label }) {
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11.5, color: 'var(--fg-2)' }}>
      {kind === 'line' && <span style={{ width: 14, height: 3, borderRadius: 2, background: color }} />}
      {kind === 'dash' && <span style={{ width: 14, height: 0, borderTop: `2px dashed ${color}` }} />}
      {kind === 'dot' && <span style={{ width: 14, height: 0, borderTop: `2px dotted ${color}` }} />}
      {label}
    </span>
  )
}

export default function Detail() {
  const { state, set, setState, showToast } = useStore()
  const { profile: staffProfile, enabled: authOn } = useAuth()
  const u = D.users.find(x => x.id === state.detId) || D.users[0]
  /* 測定日順の一覧。同じ年度に 2 回測っていても両方ここに並ぶ（熊本市 C 型の開始時・終了時など）。
     「前回」は年度ではなく 1 つ前の測定を指す。 */
  const sr = seriesOf(u)
  const last = sr.length ? sr[sr.length - 1] : null
  const lastY = last ? last.year : D.CUR
  const prev = sr.length > 1 ? sr[sr.length - 2] : null
  const muniAgg = D.agg(x => x.muni === u.muni, lastY)
  const g = radarGeo()
  const td = deltaOf(last ? last.total : null, prev ? prev.total : null, 0, 'high')
  const colsBmi = colsPlus()

  const detRows = last ? colsBmi.map(c => {
    const d = deltaOf(last.values[c.id], prev ? prev.values[c.id] : null, c.dec, c.better)
    const avg = c.id === 'bmi' ? muniBmiAvg(u.muni, lastY) : muniAgg.cols[c.id]
    return { id: c.id, label: c.short || c.label, unit: c.unit, cur: fmtD(last.values[c.id], c.dec), delta: d.txt, deltaFg: d.fg, avg: avg === null || avg === undefined ? '—' : fmtD(avg, c.dec) }
  }) : []

  const mcol = state.detMetric === 'total' ? { id: 'total', label: '総合スコア', unit: '', dec: 0 } : (colsBmi.find(c => c.id === state.detMetric) || colsBmi[0])
  /* 推移グラフの横軸は「測定した回」。1 年度に 2 回測れば点も 2 つ並ぶ。
     測定が 1 回以下のときは、従来どおり年度の目盛りを並べて位置関係が分かるようにする。 */
  const axisRecs = sr.length > 1 ? sr : D.YEARS.map(y => (u.meas[y] ? sr.find(r => r.key === u.meas[y].key) || u.meas[y] : { year: y, key: `_y${y}`, values: {}, total: null }))
  const axis = axisRecs.map(r => r.key)
  const axisLabels = axisRecs.map(r => (sr.length > 1 ? measAxisLabel(r, state.yearFmt) : yearLabel(r.year, state.yearFmt)))
  const valOf = (r) => (!r || !r.values ? null : mcol.id === 'total' ? (r.total ?? null) : (r.values[mcol.id] ?? null))
  const pSeries = axisRecs.map(r => ({ year: r.key, label: measAxisLabel(r, state.yearFmt), v: valOf(r) }))
  const muniPool = D.users.filter(x => x.muni === u.muni)
  const mSeries = axisRecs.map(r => ({ year: r.key, label: measAxisLabel(r, state.yearFmt), v: itemAvg(muniPool, r.year, mcol.id) }))
  const [trRef, trW] = useChartWidth(520)
  /* ★2026-12-24 横軸のいちばん右の文字（例「令和8.10/2」）が SVG の右端で切れていた。
     右の余白を、最後の文字の幅の半分（中央揃えではみ出す分）より狭くしない。
     幅は文字から見積もる（全角 1 文字＝文字の大きさ、半角＝その 0.62 倍）。 */
  const axisFs = axisLabels.length > 6 ? 9 : 10.5
  const halfW = (t) => [...String(t || '')].reduce((a, ch) => a + (ch.charCodeAt(0) < 0x2000 ? 0.62 : 1) * axisFs, 0) / 2
  const trR = trW - Math.max(18, Math.ceil(halfW(axisLabels[axisLabels.length - 1])) + 4)
  const trX = (i) => Math.round(44 + (axisLabels.length > 1 ? (i * (trR - 44)) / (axisLabels.length - 1) : 0))
  const tAuto = autoLines([{ pts: pSeries }, { pts: mSeries }], axis, 44, trR, 18, 170)

  const detMult = D.COLS.map(c => {
    const vals = sr.filter(r => r.values[c.id] !== null && r.values[c.id] !== undefined).map(r => r.values[c.id])
    const d = deltaOf(last ? last.values[c.id] : null, prev ? prev.values[c.id] : null, c.dec, c.better)
    let spark = ''
    if (vals.length > 1) {
      const mn = Math.min(...vals), mx = Math.max(...vals), rg = mx - mn || 1
      spark = vals.map((v, i) => (4 + (i * 112) / (vals.length - 1)).toFixed(1) + ',' + (29 - ((v - mn) * 24) / rg).toFixed(1)).join(' ')
    }
    return { id: c.id, label: c.label, unit: c.unit, val: last ? fmtD(last.values[c.id], c.dec) : '—', delta: d.txt, deltaFg: d.fg, spark }
  })

  const canEdit = realDataEnabled()
  /* 参加履歴。1 年度に複数回測っている場合は、その回数ぶん行を出す
     （従来は年度ごとに 1 行しか出せず、開始時の測定が見えなかった）。 */
  const histYears = [...new Set([...D.YEARS, ...sr.map(r => r.year)])].sort((a, b) => a - b)
  const hist = []
  histYears.forEach(y => {
    const rs = sr.filter(r => r.year === y)
    if (rs.length) {
      rs.forEach((m, i) => hist.push({
        rowKey: m.key, era: eraOf(y) + (rs.length > 1 ? `（${i + 1}回目）` : ''), year: y, measKey: m.key,
        measured: true, review: !!m.review, date: m.date || '—', total: m.total, suffix: '/100',
        st: ['測定', 'var(--success-50)', 'var(--success-700)'],
      }))
    } else {
      const pre = y < u.joined
      hist.push({
        rowKey: '_y' + y, era: eraOf(y), year: y, measKey: null, measured: false, review: false,
        date: '—', total: '—', suffix: '',
        st: pre ? ['登録前', 'transparent', 'var(--fg-4)'] : (y === D.CUR ? ['未測定', 'var(--warning-50)', 'var(--warning-700)'] : ['欠席', 'var(--slate-100)', 'var(--slate-600)']),
      })
    }
  })

  const frail = last ? frailtyOf(u, lastY) : null
  const fl = frail ? FRAIL_LEVELS[frail.level] : null

  // ---- 基本チェックリスト（問診票） ----
  const kcl = kclScore(u, lastY)
  const kclL = kcl ? KCL_LEVELS[kclLevel(kcl.total)] : null
  const kclSeries = D.YEARS.map(y => ({ year: y, v: (u.kcl && u.kcl[y]) ? (kclScore(u, y) || {}).total : null }))
  const kclAuto = autoLines([{ pts: kclSeries }], D.YEARS, 40, 250, 12, 78)
  const kclLine = kclAuto.lines[0] || { path: '', pts: [] }

  const ibYears = Object.keys(u.inbody || {}).map(Number).sort((a, b) => a - b)
  const ibLast = ibYears.length ? u.inbody[ibYears[ibYears.length - 1]] : null
  const ibPrev = ibYears.length > 1 ? u.inbody[ibYears[ibYears.length - 2]] : null
  const ibLastY = ibYears.length ? ibYears[ibYears.length - 1] : null
  // SMI の基準は男女で違う。性別が入っていない人には基準を当てない（女性の基準で決めつけない）
  const smiCut = u.sex === 'M' ? 7.0 : u.sex === 'F' ? 5.7 : null
  const scoreNote = D.scoreBlock(u)
  const missLast = last ? g.missing(last.axes) : []

  const memos = memosFor(state, u)
  const [memoBusy, setMemoBusy] = useState(false)
  /* 気づきメモは台帳（Firestore の利用者文書）に保存してから画面に足す。
     以前は画面の中だけに持っていたため、「登録しました」と出ても再読み込みで消えていた。 */
  const memoAdd = async () => {
    const t = state.memoDraft.trim()
    if (!t || memoBusy) return
    // 投稿者名と日付は本番ではログイン職員・実際の今日を使う
    const byName = authOn ? ((staffProfile && staffProfile.name) || '職員') : '職員'
    const today = authOn ? new Date().toLocaleDateString('sv-SE').replace(/-/g, '/') : D.TODAY
    setMemoBusy(true)
    try {
      const saved = await addUserMemo(u.id, { date: today, text: t, by: byName })
      const arr = memos.concat([saved])
      setState(s => ({ ...s, memos: { ...s.memos, [u.id]: arr }, memoDraft: '' }))
      showToast('気づきを登録しました')
    } catch (e) {
      // 入力は消さない（打ち直しにならないように）
      showToast(failText('気づきを保存できませんでした', e))
    }
    setMemoBusy(false)
  }

  // 統合（同一人物の名寄せ）で引き継いだ過去の地区。測定当時の地区はここから辿れる
  const dHist = u.districtHistory || []
  const profile = [
    { k: '参加者 ID', v: u.id }, { k: '生年月日', v: u.birthDate }, { k: '電話番号', v: u.phone || '—' },
    { k: wardLabel(), v: u.venueName }, { k: '参加開始', v: eraOf(u.joined) + '年度' }, { k: '備考', v: u.note || '—' },
  ].concat(dHist.length ? [{
    k: wardLabel() + 'の履歴',
    v: dHist.map(h => `${h.muniName} ${h.ward || '—'}（${(h.dates || []).join('、') || '評価日なし'}）`).join(' / '),
  }] : [])

  return (
    <div className="screen">
      <div>
        <button className="btn btn-ghost btn-sm" style={{ paddingLeft: 6 }} onClick={() => set({ screen: 'ros' })}>
          <Icon name="back" size={16} />
          利用者台帳へ戻る
        </button>
      </div>

      {/* プロフィールヘッダー */}
      <Card style={{ padding: '20px 24px', display: 'flex', alignItems: 'center', gap: 20, flexWrap: 'wrap' }}>
        <div style={{ width: 52, height: 52, borderRadius: '50%', background: 'linear-gradient(135deg, var(--brand-50), var(--brand-100))', color: 'var(--brand-700)', display: 'grid', placeItems: 'center', fontSize: 19, fontWeight: 700, flexShrink: 0, boxShadow: 'inset 0 0 0 1px var(--brand-200)' }}>{u.name.charAt(0)}</div>
        <div style={{ flex: 1, minWidth: 220 }}>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 22, fontWeight: 700 }}>{u.name}</span>
            <span style={{ fontSize: 12, color: 'var(--fg-3)' }}>{u.kana}</span>
          </div>
          <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
            <span className="chip t-num" style={{ height: 22, fontSize: 11.5 }}>ID {u.id}</span>
            <span className="chip" style={{ height: 22, fontSize: 11.5 }}>{u.age != null ? <><span className="t-num">{u.age}</span> 歳</> : '年齢 — 生年月日を入れてください'} · {u.sexLabel || '性別 未選択'}</span>
            <span className="chip" style={{ height: 22, fontSize: 11.5 }}>{u.muniName} · {u.venueName}</span>
            {/* 測定「回」数は測定日ごとの件数（同じ年度に 2 回測れば 2 回と数える） */}
            <span className="chip" style={{ height: 22, fontSize: 11.5, background: 'var(--brand-50)', color: 'var(--brand-700)' }}>測定 <span className="t-num" style={{ margin: '0 3px' }}>{sr.length}</span> 回</span>
            {frail && (
              <span className="chip" title={'該当: ' + (frail.hitShorts.join('・') || 'なし')} style={{ height: 22, fontSize: 11.5, background: fl.bg, color: fl.fg, fontWeight: 600 }}>
                {fl.label} <span className="t-num" style={{ marginLeft: 3 }}>{frail.n}/5</span>
              </span>
            )}
            {kcl && kcl.target === null && (
              <span className="chip" title={kcl.unanswered.length ? '未回答の設問: No.' + kcl.unanswered.join('・') : kclUndecidedText(kcl)} style={{ height: 22, fontSize: 11.5, background: 'var(--warning-50)', color: 'var(--warning-700)', fontWeight: 600 }}>
                {kcl.unanswered.length ? '問診 未回答があります' : '問診 No.12 を判定できません'}
              </span>
            )}
            {kcl && kcl.target && (
              <span className="chip" title={kcl.reasons.map(r => r.label).join(' / ')} style={{ height: 22, fontSize: 11.5, background: 'var(--danger-50)', color: 'var(--danger-700)', fontWeight: 600 }}>
                事業対象者 該当
              </span>
            )}
          </div>
        </div>
        {/* ★2026-12-24 携帯の幅で「結果票 PDF」が右端で切れていた。折り返して全部見せる */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
          <div style={{ textAlign: 'right' }}>
            <div className="t-overline">最新の総合スコア</div>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 6, justifyContent: 'flex-end' }}>
              <span className="t-num" style={{ fontSize: 30, fontWeight: 700, color: 'var(--brand-600)' }}>{last && last.total != null ? last.total : '—'}</span>
              <span style={{ fontSize: 12, color: 'var(--fg-3)' }}>/100</span>
              <span className="t-num" style={{ fontSize: 12.5, fontWeight: 600, color: td.fg }}>{td.txt}</span>
            </div>
            {last && last.total == null && scoreNote && <div style={{ fontSize: 12, color: 'var(--warning-700)' }}>{scoreNote}</div>}
          </div>
          {canEdit && (
            <button className="btn btn-outline" onClick={() => set({ editUser: u.id })} title="基本情報を編集">
              <Icon name="ros" size={16} strokeWidth={1.8} />
              編集
            </button>
          )}
          <button className="btn btn-outline" onClick={() => set({ screen: 'techolist', tlId: u.id })} title="この方の電子手帳（記録・アカウント発行・印刷）">
            <Icon name="techo" size={16} strokeWidth={1.8} />
            手帳
          </button>
          <button className="btn btn-primary" onClick={() => set({ screen: 'pdf', pdfMode: 'single', pdfUser: u.id, pdfYear: lastY, pdfQ: '' })}>
            <Icon name="download" size={16} strokeWidth={1.8} />
            結果票 PDF
          </button>
        </div>
      </Card>

      <div className="detail-grid" style={{ display: 'grid', gridTemplateColumns: '340px 1fr', gap: 16, alignItems: 'start' }}>
        {/* 左カラム */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <Card pad>
            <div className="t-h4">基本情報</div>
            <div style={{ display: 'flex', flexDirection: 'column', marginTop: 10 }}>
              {profile.map(p => (
                <div key={p.k} style={{ display: 'grid', gridTemplateColumns: '92px 1fr', gap: 10, padding: '7px 0', borderBottom: '1px solid var(--border-subtle)', alignItems: 'baseline' }}>
                  <div style={{ fontSize: 12, color: 'var(--fg-3)' }}>{p.k}</div>
                  <div className="t-num" style={{ fontSize: 13 }}>{p.v}</div>
                </div>
              ))}
            </div>
          </Card>

          <Card pad>
            <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between' }}>
              <div className="t-h4">気づきメモ</div>
              <div className="t-num" style={{ fontSize: 12, color: 'var(--fg-3)' }}>{memos.length} 件</div>
            </div>
            {memos.length === 0 && (
              <div style={{ fontSize: 12, color: 'var(--fg-3)', padding: '10px 0 2px', lineHeight: 1.6 }}>まだ登録がありません。測定時の様子や体調の変化を残せます。</div>
            )}
            <div style={{ display: 'flex', flexDirection: 'column', marginTop: 4 }}>
              {memos.slice().reverse().map((mm, i) => (
                <div key={i} style={{ padding: '8px 0', borderBottom: '1px solid var(--border-subtle)' }}>
                  <div style={{ fontSize: 12.5, lineHeight: 1.6 }}>{mm.text}</div>
                  <div className="t-num" style={{ fontSize: 10.5, color: 'var(--fg-4)', marginTop: 3 }}>{mm.date} · {mm.by}</div>
                </div>
              ))}
            </div>
            <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
              <input
                className="field" style={{ flex: 1, height: 36, fontSize: 12.5, minWidth: 0 }}
                value={state.memoDraft}
                onChange={(e) => set({ memoDraft: e.target.value })}
                onKeyDown={(e) => { if (isCommitEnter(e)) memoAdd() }}
                placeholder="例: 右膝の痛みを訴え"
              />
              <button className="btn btn-primary" style={{ height: 36, fontSize: 12.5, flexShrink: 0 }} onClick={memoAdd} disabled={memoBusy}>{memoBusy ? '保存中…' : '追加'}</button>
            </div>
          </Card>

          <Card pad>
            <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between' }}>
              <div className="t-h4">参加履歴</div>
              <div style={{ display: 'flex', alignItems: 'baseline', gap: 10 }}>
                {/* 昨年など過去の測定を「足す」ための入口。
                    これが無いと、現場は今ある測定を開いて評価日を書き換えるしかなく、
                    その測定そのものが引っ越して今日の記録が消えてしまう（2026/09/17 の事故）。 */}
                {canEdit && (
                  <button className="btn btn-outline btn-sm" style={{ height: 26, padding: '0 10px', fontSize: 12, display: 'inline-flex', alignItems: 'center', gap: 4 }}
                    onClick={() => set({ editMeas: { id: u.id, isNew: true } })}>
                    <Icon name="plus" size={13} />昨年などの測定を追加
                  </button>
                )}
                <div style={{ fontSize: 12, color: 'var(--fg-3)' }}>{canEdit ? '測定した年をクリックで編集' : '年 1 回測定'}</div>
              </div>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', marginTop: 8 }}>
              {hist.map(h => {
                const editable = canEdit && h.measured
                return (
                  <div key={h.rowKey} onClick={editable ? () => set({ editMeas: { id: u.id, year: h.year, key: h.measKey } }) : undefined}
                    title={editable ? `${h.era}年度の測定値を編集` : undefined}
                    style={{ display: 'grid', gridTemplateColumns: '58px 1fr 56px 74px 18px', gap: 8, padding: '7px 4px', borderBottom: '1px solid var(--border-subtle)', alignItems: 'center', cursor: editable ? 'pointer' : 'default', borderRadius: 6 }}
                    onMouseEnter={editable ? (e) => e.currentTarget.style.background = 'var(--bg-hover)' : undefined}
                    onMouseLeave={editable ? (e) => e.currentTarget.style.background = 'transparent' : undefined}>
                    <div style={{ fontSize: 12.5, fontWeight: 600 }}>{h.era}</div>
                    <div className="t-num" style={{ fontSize: 12, color: 'var(--fg-3)', display: 'flex', alignItems: 'center', gap: 5 }}>
                      {h.date}
                      {h.review && <span title="要確認（年度間で値が食い違います）" style={{ fontSize: 9.5, fontWeight: 700, color: 'var(--warning-700)', background: 'var(--warning-50)', borderRadius: 999, padding: '0 6px' }}>要確認</span>}
                    </div>
                    <div style={{ textAlign: 'right' }}>
                      <span className="t-num" style={{ fontSize: 13, fontWeight: 600 }}>{h.total != null ? h.total : '—'}</span>
                      <span style={{ fontSize: 10, color: 'var(--fg-4)' }}> {h.suffix}</span>
                    </div>
                    <div style={{ textAlign: 'right' }}>
                      <span style={{ display: 'inline-flex', alignItems: 'center', height: 20, padding: '0 8px', borderRadius: 999, fontSize: 10.5, fontWeight: 600, background: h.st[1], color: h.st[2] }}>{h.st[0]}</span>
                    </div>
                    <div style={{ textAlign: 'right', color: 'var(--fg-4)' }}>{editable && <Icon name="chevR" size={13} />}</div>
                  </div>
                )
              })}
            </div>
          </Card>

          <Card pad>
            <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between' }}>
              <div className="t-h4">最新の測定値</div>
              <div style={{ display: 'flex', alignItems: 'baseline', gap: 10 }}>
                {canEdit && last && (
                  <button className="btn btn-ghost btn-sm" style={{ height: 22, padding: '0 6px', fontSize: 11.5 }} onClick={() => set({ editMeas: { id: u.id, year: lastY } })}>編集</button>
                )}
                <div className="t-num" style={{ fontSize: 12, color: 'var(--fg-3)' }}>{last ? last.date : '—'}</div>
              </div>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 64px 70px 60px', gap: 6, alignItems: 'center', marginTop: 12, paddingBottom: 6, borderBottom: '1px solid var(--border-default)' }}>
              <div className="t-overline">項目</div>
              <div className="t-overline" style={{ textAlign: 'right' }}>今回</div>
              <div className="t-overline" style={{ textAlign: 'right' }}>前回比</div>
              <div className="t-overline" style={{ textAlign: 'right' }}>市平均</div>
            </div>
            {detRows.map(r => (
              <div key={r.id} style={{ display: 'grid', gridTemplateColumns: '1fr 64px 70px 60px', gap: 6, alignItems: 'baseline', padding: '6px 0', borderBottom: '1px solid var(--border-subtle)' }}>
                <div style={{ fontSize: 12.5 }}>{r.label} <span style={{ fontSize: 10.5, color: 'var(--fg-4)' }}>{r.unit}</span></div>
                <div className="t-num" style={{ fontSize: 13.5, fontWeight: 600, textAlign: 'right' }}>{r.cur}</div>
                <div className="t-num" style={{ fontSize: 12, fontWeight: 600, textAlign: 'right', color: r.deltaFg }}>{r.delta}</div>
                <div className="t-num" style={{ fontSize: 12, color: 'var(--fg-3)', textAlign: 'right' }}>{r.avg}</div>
              </div>
            ))}
          </Card>

          {/* 体組成計から取り込むのは SMI（骨格筋指数）だけを出す。
              骨格筋量・体脂肪率・点数は画面に出さない（データは台帳に残してあり、
              記録用紙との体重の食い違い点検には引き続き使っている）。
              SMI が無い方にはカードごと出さない（「—」だけの枠を作らないため）。 */}
          {ibLast && ibLast.smi != null && (
            <Card pad>
              <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between' }}>
                <div className="t-h4">骨格筋指数（SMI）</div>
                <div className="t-num" style={{ fontSize: 12, color: 'var(--fg-3)' }}>{eraOf(ibLastY)}年度 · {ibLast.date}</div>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', marginTop: 8 }}>
                {[
                  ['SMI（骨格筋指数）', ibLast.smi, 'kg/m²', ibPrev?.smi ?? null, 'high', 1],
                ].map(([label, v, unit, pv, better, dec]) => {
                  const d = deltaOf(v, pv ?? null, dec, better)
                  const low = String(label).startsWith('SMI') && v !== null && v < smiCut
                  return (
                    <div key={label} style={{ display: 'grid', gridTemplateColumns: '1fr 70px 64px', gap: 6, alignItems: 'baseline', padding: '6px 0', borderBottom: '1px solid var(--border-subtle)' }}>
                      <div style={{ fontSize: 12.5 }}>
                        {label} <span style={{ fontSize: 10.5, color: 'var(--fg-4)' }}>{unit}</span>
                        {low && <span style={{ marginLeft: 6, fontSize: 10, fontWeight: 700, color: 'var(--danger-700)', background: 'var(--danger-50)', borderRadius: 999, padding: '1px 7px' }}>基準未満</span>}
                      </div>
                      <div className="t-num" style={{ fontSize: 13.5, fontWeight: 600, textAlign: 'right', color: low ? 'var(--danger-700)' : 'var(--fg-1)' }}>{fmtD(v, dec)}</div>
                      <div className="t-num" style={{ fontSize: 12, fontWeight: 600, textAlign: 'right', color: d.fg }}>{d.txt}</div>
                    </div>
                  )
                })}
              </div>
              <Help style={{ fontSize: 11, marginTop: 8, lineHeight: 1.6 }} label="SMI 男性 7.0 / 女性 5.7 kg/m² 未満は筋肉量低下（サルコペニア）の指標">体組成計から書き出した CSV から取り込めます。</Help>
            </Card>
          )}

          {kcl && (
            <Card pad>
              <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 }}>
                <div className="t-h4">基本チェックリスト（問診）</div>
                <div style={{ display: 'flex', alignItems: 'baseline', gap: 10 }}>
                  {canEdit && (
                    <button className="btn btn-ghost btn-sm" style={{ height: 22, padding: '0 6px', fontSize: 11.5 }}
                      onClick={() => set({ editKcl: { id: u.id, year: lastY } })} title="はい/いいえの回答を訂正">編集</button>
                  )}
                  <div className="t-num" style={{ fontSize: 12, color: 'var(--fg-3)' }}>{eraOf(lastY)}年度 · {kcl.date}</div>
                </div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 10 }}>
                <div style={{ textAlign: 'center', minWidth: 74, padding: '8px 10px', borderRadius: 10, background: kclL.bg }}>
                  <div style={{ display: 'flex', alignItems: 'baseline', gap: 2, justifyContent: 'center' }}>
                    <span className="t-num" style={{ fontSize: 26, fontWeight: 700, color: kclL.fg }}>{kcl.total}</span>
                    <span style={{ fontSize: 11, color: kclL.fg }}>/25</span>
                  </div>
                  <div style={{ fontSize: 11, fontWeight: 600, color: kclL.fg }}>{kclL.label}</div>
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  {kcl.target ? (
                    <div style={{ fontSize: 12.5, lineHeight: 1.55 }}>
                      <span style={{ fontWeight: 700, color: 'var(--danger-700)' }}>事業対象者に該当</span><br />
                      <span style={{ color: 'var(--fg-3)', fontSize: 11.5 }}>{kcl.reasons.map(r => r.label).join(' / ')}</span>
                    </div>
                  ) : kcl.target === null ? (
                    <div style={{ fontSize: 12.5, color: 'var(--warning-700)' }}>{kclUndecidedText(kcl)}。事業対象者の判定はまだ決められません</div>
                  ) : (
                    <div style={{ fontSize: 12.5, color: 'var(--fg-2)' }}>事業対象者の該当基準には当てはまりません</div>
                  )}
                </div>
              </div>

              {/* 領域別 該当項目数 */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 7, marginTop: 12 }}>
                {KCL_DOMAINS.map(d => {
                  const c = kcl.domainCounts[d.id], max = d.nos.length
                  const hit = c > 0
                  return (
                    <div key={d.id} style={{ display: 'grid', gridTemplateColumns: '68px 1fr 42px', gap: 10, alignItems: 'center' }}>
                      <div style={{ fontSize: 12, color: hit ? 'var(--fg-1)' : 'var(--fg-3)', fontWeight: hit ? 600 : 400 }}>{d.label}</div>
                      <div style={{ display: 'flex', gap: 3 }}>
                        {Array.from({ length: max }, (_, i) => (
                          <div key={i} style={{ flex: 1, height: 7, borderRadius: 2, background: i < c ? kclL.bar : 'var(--slate-100)' }} />
                        ))}
                      </div>
                      <div className="t-num" style={{ fontSize: 11.5, color: 'var(--fg-3)', textAlign: 'right' }}>{c}/{max}</div>
                    </div>
                  )
                })}
              </div>

              {/* 合計点の推移 */}
              <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', marginTop: 14 }}>
                <div className="t-overline">合計点の推移</div>
                <div style={{ fontSize: 10.5, color: 'var(--fg-4)' }}>点が低いほど良好</div>
              </div>
              <svg width="100%" height="88" viewBox="0 0 280 96" preserveAspectRatio="none" style={{ display: 'block', marginTop: 4 }}>
                {/* §7.5: 補助線なし・目盛り外向き・軸は黒・縦軸は上端に蓋 */}
                <AxisFrame x0={27} xEnd={272} yTop={6} yBottom={82} tick={4}
                  yTicks={kclAuto.ticks.map(tk => tk.y)}
                  xTicks={D.YEARS.map((_, i) => Math.round(40 + (i * (250 - 40)) / 5))} />
                {kclAuto.ticks.map((tk, i) => (
                  <text key={i} x="21" y={tk.y + 3.5} textAnchor="end" fontSize="9" fill="var(--fg-3)" fontFamily="Inter" style={{ fontVariantNumeric: 'tabular-nums' }}>{tk.v}</text>
                ))}
                <path d={kclLine.path} fill="none" stroke={kclL.bar} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
                {kclLine.pts.map((p, i) => (
                  <g key={i}>
                    <circle cx={p.x} cy={p.y} r="3.2" fill="var(--bg-surface)" stroke={kclL.bar} strokeWidth="2" />
                    <text x={p.x} y={p.y < 20 ? p.y + 15 : p.y - 8} textAnchor="middle" fontSize="10" fontWeight="600" fill="var(--slate-700)" fontFamily="Inter">{p.v}</text>
                  </g>
                ))}
                {D.YEARS.map((y, i) => (
                  <text key={y} x={Math.round(40 + (i * (250 - 40)) / 5)} y="92" textAnchor="middle" fontSize="9" fill="var(--slate-500)">{eraOf(y).replace('令和', 'R')}</text>
                ))}
              </svg>

              {/* 該当した設問 */}
              {kcl.hitQuestions.length > 0 && (
                <div style={{ marginTop: 10, paddingTop: 10, borderTop: '1px solid var(--border-subtle)' }}>
                  <div className="t-overline" style={{ marginBottom: 6 }}>該当した設問（{kcl.hitQuestions.length} 件）</div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                    {kcl.hitQuestions.map(q => (
                      <div key={q.no} style={{ display: 'flex', gap: 7, alignItems: 'flex-start', fontSize: 11.5, lineHeight: 1.5 }}>
                        <span className="t-num" style={{ color: 'var(--fg-4)', flexShrink: 0, minWidth: 18 }}>{q.no}.</span>
                        <span style={{ color: 'var(--fg-2)' }}>{q.text}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
              <div style={{ fontSize: 10.5, color: 'var(--fg-4)', marginTop: 10, lineHeight: 1.6 }}>設問により「はい／いいえ」どちらで1点かが異なります。No.12（BMI 18.5 未満）は測定値から自動判定。</div>
            </Card>
          )}
        </div>

        {/* 右カラム */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16, minWidth: 0 }}>
          <div className="radar-trend" style={{ display: 'grid', gridTemplateColumns: '290px 1fr', gap: 16, alignItems: 'stretch' }}>
            <Card pad>
              <div className="t-h4">5領域評価</div>
              <svg width="100%" viewBox="0 0 260 232" style={{ display: 'block', marginTop: 4 }}>
                {/* §7.5: 同心の格子は 1点刻みの読み取りに必要な最小限だけ薄く残し、
                       外周（＝軸の輪郭）と5本の軸ははっきりした黒で描く */}
                {g.rings.map((rg, i) => (
                  <polygon key={i} points={rg} fill="none"
                    stroke={i === g.rings.length - 1 ? 'var(--slate-900)' : 'var(--slate-100)'}
                    strokeWidth={i === g.rings.length - 1 ? 1.5 : 1} />
                ))}
                {g.axesGeo.map((ax, i) => (
                  <g key={i}>
                    <line x1="130" y1="112" x2={ax.x2} y2={ax.y2} stroke="var(--slate-900)" strokeWidth="0.8" />
                    <text x={ax.lx} y={ax.ly} textAnchor="middle" fontSize="11" fontWeight="600" fill="var(--slate-700)">{ax.label}</text>
                    {missLast.includes(i) && <text x={ax.lx} y={+ax.ly + 10} textAnchor="middle" fontSize="9" fill="var(--slate-500)">未測定</text>}
                  </g>
                ))}
                {muniAgg.count > 0 && <polygon points={g.poly(muniAgg.axes)} fill="none" stroke="var(--info-500)" strokeWidth="1.5" strokeDasharray="3 3" />}
                {prev && <polygon points={g.poly(prev.axes)} fill="none" stroke="var(--slate-400)" strokeWidth="1.5" strokeDasharray="5 3" />}
                {last && <polygon points={g.poly(last.axes)} fill="rgba(242,106,31,0.14)" stroke="var(--brand-500)" strokeWidth="2" strokeLinejoin="round" />}
                {last && missLast.length > 0 && g.verts(last.axes).map(v => <circle key={v.i} cx={v.x} cy={v.y} r="3" fill="var(--brand-500)" />)}
              </svg>
              <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginTop: 6 }}>
                <LegendSwatch kind="line" color="var(--brand-500)" label="今回" />
                <LegendSwatch kind="dash" color="var(--slate-400)" label="前回" />
                <LegendSwatch kind="dot" color="var(--info-500)" label="市町村平均" />
              </div>
            </Card>
            <Card pad style={{ minWidth: 0 }}>
              <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                <div className="t-h4">年次推移</div>
                <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                  <YearFmtSwitch />
                  <Select sm value={state.detMetric} onChange={(e) => set({ detMetric: e.target.value })}
                    options={[{ v: 'total', l: '総合スコア' }].concat(colsBmi.map(c => ({ v: c.id, l: c.label })))} />
                  <LegendSwatch kind="line" color="var(--brand-500)" label="本人" />
                  <LegendSwatch kind="dash" color="var(--slate-300)" label="市町村平均" />
                </div>
              </div>
              <div ref={trRef}>
                <svg width="100%" height="196" viewBox={`0 0 ${trW} 196`} style={{ display: 'block', marginTop: 8 }}>
                  {/* §7.5: 補助線なし・目盛り外向き・軸は黒・縦軸は上端に蓋 */}
                  <AxisFrame x0={32} xEnd={trW - 8} yTop={10} yBottom={176}
                    yTicks={tAuto.ticks.map(tk => tk.y)}
                    xTicks={axisLabels.map((_, i) => trX(i))} />
                  {tAuto.ticks.map((tk, i) => (
                    <text key={i} x="24" y={tk.y + 3.5} textAnchor="end" fontSize="10.5" fill="var(--fg-3)" fontFamily="Inter" style={{ fontVariantNumeric: 'tabular-nums' }}>{tk.label}</text>
                  ))}
                  {tAuto.lines[1] && <path d={tAuto.lines[1].path} fill="none" stroke="var(--slate-300)" strokeWidth="1.5" strokeDasharray="5 4" />}
                  <path d={tAuto.lines[0].path} fill="none" stroke="var(--brand-500)" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
                  {/* key は測定キー。測定キーが無いデータでも重複しないよう添字を足す */}
                  {axisLabels.map((lb, i) => (
                    <text key={`${axis[i] ?? 'x'}-${i}`} x={trX(i)} y="192" textAnchor="middle" fontSize={axisFs} fill="var(--fg-3)" fontFamily="Inter">{lb}</text>
                  ))}
                  <ChartDots pts={tAuto.lines[0].pts} dec={mcol.dec} unit={mcol.unit || ''} yearFmt={state.yearFmt} chartW={trW} topFlip={40} />
                </svg>
              </div>
            </Card>
          </div>

          <div className="quad" style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 12 }}>
            {detMult.map(m => (
              <Card key={m.id} style={{ padding: '12px 14px', minWidth: 0 }}>
                <div style={{ fontSize: 11.5, color: 'var(--fg-3)', fontWeight: 500 }}>{m.label}</div>
                <div style={{ display: 'flex', alignItems: 'baseline', gap: 4, marginTop: 3 }}>
                  <span className="t-num" style={{ fontSize: 19, fontWeight: 600 }}>{m.val}</span>
                  <span style={{ fontSize: 10.5, color: 'var(--fg-4)' }}>{m.unit}</span>
                  <span className="t-num" style={{ fontSize: 11, fontWeight: 600, color: m.deltaFg, marginLeft: 'auto' }}>{m.delta}</span>
                </div>
                <svg width="100%" height="34" viewBox="0 0 120 34" preserveAspectRatio="none" style={{ display: 'block', marginTop: 6 }}>
                  {m.spark && <polyline points={m.spark} fill="none" stroke="var(--brand-400)" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />}
                </svg>
              </Card>
            ))}
          </div>

          {/* 利用者の削除。いちばん下に、閉じた状態で置いてある。
              他のボタンの隣には置かない（誤って押されないようにするため）。 */}
          {canEdit && <DeleteUserPanel u={u} />}
        </div>
      </div>
    </div>
  )
}

/* この利用者を削除する。個人ページのいちばん下に、閉じた状態で置く。

   誤操作を防ぐため段階を踏む:
     ① 「この利用者を削除する…」を押して開く
     ② 何が一緒に消えるか（測定の件数・年度・提出への影響）を読む
     ③ 氏名をそのとおりに入力する
     ④ 「削除する」を押す
   消す前に控えが自動で保存される（src/lib/deletion.js）。 */
function DeleteUserPanel({ u }) {
  const { set, showToast } = useStore()
  const { user, profile } = useAuth()
  const byName = (profile && profile.name) || (user && (user.email || user.uid)) || '職員'
  const [open, setOpen] = useState(false)
  const [plan, setPlan] = useState(null)
  const [typed, setTyped] = useState('')
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)

  const openPanel = async () => {
    setOpen(true); setPlan(null)
    try { setPlan(await planUserDeletion(u.id)) }
    catch (e) { showToast(failText('確認に失敗しました', e)) }
  }
  const run = async () => {
    setBusy(true)
    try {
      const r = await deleteUser(u.id, { by: (user && user.uid) || null, byName, reason: reason.trim() || null })
      showToast(`${u.name} さんを削除しました（測定 ${r.measurementCount} 件も一緒に削除）`)
      set({ screen: 'ros', rev: Date.now() })
    } catch (e) { showToast(failText('削除に失敗しました', e)); setBusy(false) }
  }
  const nameOk = typed.replace(/[\s　]/g, '') === String(u.name || '').replace(/[\s　]/g, '')

  return (
    <Card pad style={{ borderColor: 'var(--danger-200, #f3c2c2)' }}>
      {!open ? (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
          <div style={{ fontSize: 12, color: 'var(--fg-3)' }}>
            特定できない方を台帳から消すときに使います。消す前に控えが自動で保存されます。
          </div>
          <button className="btn btn-outline btn-sm" style={{ color: 'var(--danger-700)', borderColor: 'var(--danger-200, #f3c2c2)' }}
            onClick={openPanel}>この利用者を削除する…</button>
        </div>
      ) : (
        <div>
          <div className="t-h4" style={{ color: 'var(--danger-700)' }}>{u.name} さんを台帳から削除します</div>
          {!plan ? (
            <div style={{ fontSize: 12.5, color: 'var(--fg-3)', marginTop: 8 }}>何が消えるかを調べています…</div>
          ) : (
            <>
              <div style={{ fontSize: 12.5, lineHeight: 1.8, marginTop: 8 }}>
                <div>・この方の<b>測定 {plan.measurements.length} 件</b>も一緒に消えます
                  {plan.years.length ? `（${plan.years.map(y => eraOf(y) + '年度').join('・')}）` : ''}</div>
                {plan.techo && <div>・電子手帳の記録も消えます</div>}
                {plan.portalCount > 0 && <div>・電子手帳のログイン {plan.portalCount} 件も消えます</div>}
                {plan.walkinCount > 0 && <div>・当日受付の用紙 {plan.walkinCount} 枚は取り込み待ちに戻ります（用紙は消えません）</div>}
                <div>・台帳・集計・提出データから見えなくなります</div>
              </div>
              {(plan.warnings || []).map((w, i) => (
                <div key={i} style={{ marginTop: 8, borderRadius: 8, padding: '8px 10px', fontSize: 12, lineHeight: 1.6,
                  border: '1px solid var(--warning-200, #f0dcae)', background: 'var(--warning-50)' }}>{w}</div>
              ))}
              <div style={{ marginTop: 10, fontSize: 12 }}>
                間違いなければ、確認のため氏名「<b>{u.name}</b>」を入力してください。
              </div>
              <input className="field" style={{ marginTop: 6, height: 34, fontSize: 13 }} value={typed}
                onChange={(e) => setTyped(e.target.value)} placeholder={u.name} />
              <input className="field" style={{ marginTop: 8, height: 32, fontSize: 12.5 }} value={reason}
                onChange={(e) => setReason(e.target.value)} placeholder="消す理由（任意・記録に残ります）" />
              <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
                <button className="btn btn-outline" onClick={() => { setOpen(false); setTyped('') }} disabled={busy}>やめる</button>
                <button className="btn" style={{ background: 'var(--danger-600, #c0392b)', color: '#fff', opacity: nameOk ? 1 : 0.5 }}
                  onClick={run} disabled={busy || !nameOk}>{busy ? '削除中…' : '削除する'}</button>
              </div>
            </>
          )}
        </div>
      )}
    </Card>
  )
}
