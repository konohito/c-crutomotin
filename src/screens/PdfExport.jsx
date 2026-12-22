import React from 'react'
import D from '../data/engine.js'
import { useStore } from '../store.jsx'
import { deltaOf, eraOf, fmtD, colsPlus, linePts, pathOf, dotsOf, muniBmiAvg, frailtyOf, FRAIL_LEVELS, commentFor, seriesOf, radarFns } from '../lib/helpers.js'
import { kclScore, kclLevel, KCL_LEVELS, KCL_DOMAIN_BY_ID, KCL_SHORT } from '../data/kihon.js'
import { wardLabel } from '../lib/db.js'
import { districtOf } from '../lib/merge.js'
import { compactDate } from '../lib/realdata.js'   // 測定日の書き方の揺れを吸収（2026-09-23）
import { ctypeRows, CTYPE_ITEMS } from '../lib/ctype.js'
import { RadioCard, CheckRow, Select, Overline } from '../ui/kit.jsx'
import { Icon } from '../ui/icons.jsx'
import { markOnly } from '../ui/logos'

const distinctSort = (arr) => [...new Set(arr.filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ja'))

// PDF 専用のレーダー（ラベルを大きく描くため広めの viewBox を使う）
function pdfRadarGeo() {
  const cx = 160, cy = 122, RR = 88
  const ang = (i) => (-90 + i * 72) * Math.PI / 180
  const pt = (i, r) => (cx + r * Math.cos(ang(i))).toFixed(1) + ',' + (cy + r * Math.sin(ang(i))).toFixed(1)
  const rings = [1, 2, 3, 4, 5].map(s => [0, 1, 2, 3, 4].map(i => pt(i, (RR * s) / 5)).join(' '))
  const labels = ['歩行速度', 'バランス', '筋力', '複合動作', '体格']
  const axesGeo = labels.map((label, i) => {
    const x2 = cx + RR * Math.cos(ang(i)), y2 = cy + RR * Math.sin(ang(i))
    const lx = cx + (RR + 27) * Math.cos(ang(i)), ly = cy + (RR + 27) * Math.sin(ang(i)) + 6
    return { x2: x2.toFixed(1), y2: y2.toFixed(1), lx: lx.toFixed(1), ly: ly.toFixed(1), label }
  })
  // 測っていない軸には頂点を打たない（helpers.js の radarFns 1 か所）
  return { rings, axesGeo, ...radarFns(pt, RR) }
}
const PG = pdfRadarGeo()

function buildPage(state, u, y, i, mPick) {
  /* mPick: 「この測定で出す」と外から指定するとき（測定日での一括出力）。
     指定が無ければ従来どおり年度の代表（その年度の最新1件）を使う。
     ★これが無いと、同じ年度に2回測った方（C型の前後）は年度代表に負けて出ない。 */
  const m = mPick || u.meas[y]
  /* 「前回」は 1 つ前の"測定"（前年度ではない）。短期集中予防（C型）は同じ年度に
     開始時・終了時の 2 回測るため、前年度と比べると介入前後の比較にならない。
     個人詳細（Detail）は測定日ごと方式に直したが、この結果票だけ年度のままだった。 */
  const sr = seriesOf(u)
  const idx = sr.findIndex(r => (m.key && r.key === m.key) || (!m.key && r.year === y))
  const prev = idx > 0 ? sr[idx - 1] : null
  const muniAgg = D.agg(x => x.muni === u.muni, y)
  const avgHead = u.muniName + '平均'
  const all = colsPlus()
  const colsBmi = PDF_ORDER.map(id => all.find(c => c.id === id)).filter(Boolean)
  const rows = colsBmi.map(c => {
    const d = deltaOf(m.values[c.id], prev ? prev.values[c.id] : null, c.dec, c.better)
    const avg = c.id === 'bmi' ? muniBmiAvg(u.muni, y) : muniAgg.cols[c.id]
    return { id: c.id, label: c.label, unit: c.unit, cur: fmtD(m.values[c.id], c.dec), prev: prev ? fmtD(prev.values[c.id], c.dec) : '—', delta: d.txt, deltaFg: d.fg, avg: avg === null || avg === undefined ? '—' : fmtD(avg, c.dec) }
  })
  const pd = deltaOf(m.total, prev ? prev.total : null, 0, 'high')
  const pts = linePts(D.YEARS.map(yy => ({ year: yy, v: u.meas[yy] && yy <= y ? u.meas[yy].total : null })), D.YEARS, 56, 630, 100, 0, 14, 78)
  const mpts = linePts(D.YEARS.map(yy => ({ year: yy, v: yy <= y ? (D.agg(x => x.muni === u.muni, yy).total || null) : null })), D.YEARS, 56, 630, 100, 0, 14, 78)
  const frail = frailtyOf(u, y)
  const kcl = kclScore(u, y)
  const inbody = u.inbody && u.inbody[y] ? u.inbody[y] : null
  const ibPrevY = u.inbody ? Object.keys(u.inbody).map(Number).filter(v => v < y).sort((a, b) => b - a)[0] : null
  const inbodyPrev = ibPrevY ? u.inbody[ibPrevY] : null
  return {
    era: eraOf(y), uid: u.id, date: m.date, issued: D.TODAY,
    name: u.name, kana: u.kana, birth: u.birthDate, age: u.birth ? y - u.birth : null, sex: u.sexLabel, sexKey: u.sex, care: u.careLevel || '—',
    // 結果票の市町村・行政区は「その測定を行った当時の地区」（統合前と同じ地区で出る）
    muniVenue: (() => { const a = districtOf(u, m); return a.muniName + ' · ' + a.ward })(), avgHead, rows,
    total: m.total, prevDelta: pd.txt, prevDeltaFg: pd.fg,
    /* 総合スコアが出ないときの理由（性別・生年月日が入っていない）と、測っていない軸。
       測っていない軸は「未測定」と書き、0 点の位置には描かない。 */
    scoreNote: m.total == null ? (D.scoreBlock(u) || '測定値がありません') : '',
    missCur: PG.missing(m.axes), vertsCur: PG.verts(m.axes),
    polyCur: PG.poly(m.axes), polyPrev: prev ? PG.poly(prev.axes) : '', polyAvg: muniAgg.count ? PG.poly(muniAgg.axes) : '',
    trendPath: pathOf(pts), muniPath: pathOf(mpts),
    trendDots: dotsOf(pts).map(d => ({ x: d.x, y: d.y, ly: d.y < 30 ? d.y + 19 : d.y - 9, v: d.v, year: eraOf(d.year) })),
    pageNo: i + 1,
    commentText: commentFor(u, m, prev),
    frail, kcl, inbody, inbodyPrev,
  }
}

// 結果票の掲載順と表示ラベル
const PDF_ORDER = ['height', 'weight', 'bmi', 'gripR', 'gripL', 'walk5', 'walk5max', 'tug', 'balR', 'balL']
const PDF_LABELS = { walk5: '５ｍ通常歩行', walk5max: '５ｍ最大歩行', balR: '片足立ち 右', balL: '片足立ち 左', gripR: '握力 右', gripL: '握力 左', tug: 'TUG', height: '身長', weight: '体重', bmi: 'BMI' }

const CELL_LABEL = { padding: '4px 10px', background: 'var(--slate-50)', borderBottom: '1px solid var(--slate-200)', fontSize: 12, letterSpacing: '0.06em', color: 'var(--slate-600)' }

function PdfPage({ p, state, count }) {
  const fl = p.frail ? FRAIL_LEVELS[p.frail.level] : null
  const smiCut = p.sexKey === 'M' ? 7.0 : 5.7
  /* 結果票に刷るのは SMI（骨格筋指数）だけ。骨格筋量・体脂肪率・点数は出さない。
     SMI が入っていない方は欄ごと出さない（空欄の枠を刷らないため）。 */
  const hasSmi = !!(p.inbody && p.inbody.smi != null)
  const ibRows = hasSmi ? [
    ['SMI（骨格筋指数）', p.inbody.smi, 'kg/m²', p.inbodyPrev?.smi ?? null],
  ] : []
  return (
    <div className="pdf-page" style={{ padding: '24px 44px', lineHeight: 1.35 }}>
      <div className="retro-corner tl" /><div className="retro-corner tr" /><div className="retro-corner bl" /><div className="retro-corner br" />

      {/* ヘッダー */}
      <div style={{ borderTop: '4px solid var(--brand-500)', paddingTop: 3 }}>
        <div style={{ borderTop: '1px solid var(--slate-900)', paddingTop: 9, display: 'flex', alignItems: 'center', gap: 14 }}>
          <img src={markOnly} alt="" style={{ width: 42, height: 42, objectFit: 'contain' }} />
          <div style={{ flex: 1 }}>
            <div style={{ fontSize: 12, fontWeight: 600, letterSpacing: '0.1em', color: 'var(--brand-600)' }}>介護予防事業 · 体力測定</div>
            <div style={{ fontSize: 28, fontWeight: 700, letterSpacing: '0.02em' }}>{p.era}年度 個人結果票</div>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'auto auto', border: '1px solid var(--slate-300)', fontSize: 12 }}>
            <div style={{ ...CELL_LABEL }}>参加者 ID</div>
            <div className="t-num" style={{ padding: '4px 10px', borderBottom: '1px solid var(--slate-200)', fontWeight: 600 }}>
              {p.uid}
              {/* ◆ = 事業対象者の共通認識マーク(スタッフ・包括向け。用紙上では説明しない) */}
              {p.kcl && p.kcl.target && <span style={{ color: 'var(--brand-600)', fontSize: 10, marginLeft: 6, verticalAlign: '1px' }}>◆</span>}
            </div>
            <div style={{ ...CELL_LABEL }}>測定日</div>
            <div className="t-num" style={{ padding: '4px 10px', borderBottom: '1px solid var(--slate-200)' }}>{p.date}</div>
            <div style={{ ...CELL_LABEL, borderBottom: 'none' }}>市町村・{wardLabel()}</div>
            <div style={{ padding: '4px 10px', fontSize: 11.5 }}>{p.muniVenue}</div>
          </div>
        </div>
      </div>

      {/* 基本情報 — 本人が読む行は大きく */}
      <div style={{ display: 'grid', gridTemplateColumns: '1.9fr 0.72fr 1.0fr 0.56fr 0.5fr', border: '1px solid var(--slate-300)', marginTop: 9 }}>
        <div style={{ ...CELL_LABEL, borderRight: '1px solid var(--slate-200)' }}>氏名</div>
        <div style={{ ...CELL_LABEL, borderRight: '1px solid var(--slate-200)' }}>介護度</div>
        <div style={{ ...CELL_LABEL, borderRight: '1px solid var(--slate-200)' }}>生年月日</div>
        <div style={{ ...CELL_LABEL, borderRight: '1px solid var(--slate-200)' }}>年齢</div>
        <div style={CELL_LABEL}>性別</div>
        <div style={{ padding: '5px 12px 7px', borderRight: '1px solid var(--slate-200)' }}>
          <span style={{ fontSize: 25, fontWeight: 700 }}>{p.name}</span>
          <span style={{ fontSize: 13, color: 'var(--slate-500)', marginLeft: 10 }}>{p.kana}</span>
        </div>
        <div style={{ padding: '7px 12px', borderRight: '1px solid var(--slate-200)', alignSelf: 'center', fontSize: 17, fontWeight: 700, whiteSpace: 'nowrap' }}>{p.care}</div>
        <div className="t-num" style={{ padding: '7px 12px', borderRight: '1px solid var(--slate-200)', alignSelf: 'center', fontSize: 17 }}>{p.birth}</div>
        <div className="t-num" style={{ padding: '7px 12px', borderRight: '1px solid var(--slate-200)', alignSelf: 'center', fontSize: 17 }}>{p.age != null ? p.age + ' 歳' : '—'}</div>
        <div style={{ padding: '7px 12px', alignSelf: 'center', fontSize: 17 }}>{p.sex}</div>
      </div>

      {/* 測定結果 + 総合スコア / レーダー */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 268px', gap: 12, marginTop: 9, alignItems: 'start' }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, borderBottom: '2px solid var(--slate-900)', paddingBottom: 4 }}>
            <span style={{ fontSize: 16, fontWeight: 700 }}>測定結果</span>
            <span style={{ fontSize: 12, color: 'var(--slate-500)' }}>実測値</span>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: state.incAvg ? '1.35fr 0.72fr 0.62fr 0.68fr 0.68fr' : '1.5fr 0.8fr 0.7fr 0.75fr', borderBottom: '1px solid var(--slate-200)', padding: '4px 0 3px', color: 'var(--slate-600)', fontSize: 12.5, fontWeight: 600 }}>
            <div>項目</div>
            <div style={{ textAlign: 'right' }}>今回</div>
            <div style={{ textAlign: 'right' }}>前回</div>
            <div style={{ textAlign: 'right' }}>前回比</div>
            {state.incAvg && <div style={{ textAlign: 'right' }}>{p.avgHead}</div>}
          </div>
          {p.rows.map(r => (
            <div key={r.id} style={{ display: 'grid', gridTemplateColumns: state.incAvg ? '1.35fr 0.72fr 0.62fr 0.68fr 0.68fr' : '1.5fr 0.8fr 0.7fr 0.75fr', borderBottom: '1px solid var(--slate-100)', padding: '3px 0', alignItems: 'baseline' }}>
              <div style={{ fontSize: 19, fontWeight: 500, whiteSpace: 'nowrap' }}>{PDF_LABELS[r.id] || r.label} <span style={{ fontSize: 12, color: 'var(--slate-400)' }}>{r.unit}</span></div>
              <div className="t-num" style={{ textAlign: 'right', fontWeight: 700, fontSize: 20 }}>{r.cur}</div>
              <div className="t-num" style={{ textAlign: 'right', color: 'var(--slate-500)', fontSize: 16 }}>{r.prev}</div>
              <div className="t-num" style={{ textAlign: 'right', fontWeight: 700, fontSize: 16.5, color: r.deltaFg }}>{r.delta}</div>
              {state.incAvg && <div className="t-num" style={{ textAlign: 'right', color: 'var(--slate-500)', fontSize: 15 }}>{r.avg}</div>}
            </div>
          ))}
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {/* 総合スコア(本人が最初に見る数字なので大きく) */}
          <div style={{ border: '1px solid var(--slate-300)', padding: '8px 16px 10px', display: 'flex', gap: 16, alignItems: 'flex-start' }}>
            <div style={{ flex: 1 }}>
              <div style={{ fontSize: 13.5, letterSpacing: '0.08em', color: 'var(--slate-600)' }}>総合スコア</div>
              <div style={{ display: 'flex', alignItems: 'baseline', gap: 6 }}>
                <span className="t-display" style={{ fontSize: 56, lineHeight: 1.05, color: 'var(--brand-600)' }}>{p.total != null ? p.total : '—'}</span>
                <span style={{ fontSize: 15, color: 'var(--slate-500)' }}>/100</span>
              </div>
              {p.scoreNote && <div style={{ fontSize: 12, color: 'var(--slate-600)' }}>{p.scoreNote}</div>}
            </div>
            {state.incPrev && (
              <div>
                <div style={{ fontSize: 12.5, letterSpacing: '0.06em', color: 'var(--slate-600)' }}>前回比</div>
                <div className="t-num" style={{ fontSize: 31, fontWeight: 700, color: p.prevDeltaFg, marginTop: 9 }}>{p.prevDelta}</div>
              </div>
            )}
          </div>
          {state.incRadar && (
            <div style={{ border: '1px solid var(--slate-200)', padding: '8px 8px 5px' }}>
              <div style={{ fontSize: 13, letterSpacing: '0.08em', color: 'var(--slate-600)', textAlign: 'center' }}>5領域評価（5点満点）</div>
              <svg width="100%" viewBox="0 0 320 252" style={{ display: 'block' }}>
                {/* §7.5: 同心の格子は 1点刻みの最小限だけ薄く、外周と軸ははっきりした黒 */}
                {PG.rings.map((rg, i) => (
                  <polygon key={i} points={rg} fill="none"
                    stroke={i === PG.rings.length - 1 ? 'var(--slate-900)' : 'var(--slate-100)'}
                    strokeWidth={i === PG.rings.length - 1 ? 1.5 : 1} />
                ))}
                {PG.axesGeo.map((ax, i) => (
                  <g key={i}>
                    <line x1="160" y1="122" x2={ax.x2} y2={ax.y2} stroke="var(--slate-900)" strokeWidth="0.8" />
                    <text x={ax.lx} y={ax.ly} textAnchor="middle" fontSize="17" fontWeight="600" fill="var(--slate-700)">{ax.label}</text>
                    {p.missCur.includes(i) && <text x={ax.lx} y={+ax.ly + 14} textAnchor="middle" fontSize="12" fill="var(--slate-500)">未測定</text>}
                  </g>
                ))}
                {p.polyAvg && <polygon points={p.polyAvg} fill="none" stroke="var(--info-500)" strokeWidth="1.3" strokeDasharray="3 3" />}
                {p.polyPrev && <polygon points={p.polyPrev} fill="none" stroke="var(--pink-500)" strokeWidth="1.4" strokeDasharray="5 3" />}
                {p.polyCur && <polygon points={p.polyCur} fill="rgba(242,106,31,0.14)" stroke="var(--brand-500)" strokeWidth="2.5" strokeLinejoin="round" />}
                {p.missCur.length > 0 && p.vertsCur.map(v => <circle key={v.i} cx={v.x} cy={v.y} r="3.5" fill="var(--brand-500)" />)}
              </svg>
              <div style={{ display: 'flex', gap: 10, justifyContent: 'center', flexWrap: 'wrap', marginTop: 2 }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12, color: 'var(--slate-600)' }}><span style={{ width: 13, height: 3, background: 'var(--brand-500)' }} />今回</span>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12, color: 'var(--slate-600)' }}><span style={{ width: 13, height: 0, borderTop: '2px dashed var(--pink-500)' }} />前回</span>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12, color: 'var(--slate-600)' }}><span style={{ width: 13, height: 0, borderTop: '2px dotted var(--info-500)' }} />{p.avgHead}</span>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* フレイル簡易評価 / 基本チェックリスト（問診） */}
      {((state.incFrail && p.frail) || state.incKcl) && (
        <div style={{ display: 'grid', gridTemplateColumns: (state.incFrail && p.frail) && state.incKcl ? '1fr 1fr' : '1fr', gap: 10, marginTop: 8 }}>
          {state.incFrail && p.frail && (
            <div style={{ border: '1px solid var(--slate-300)', padding: '5px 14px 6px', minWidth: 0 }}>
              <div style={{ fontSize: 12.5, letterSpacing: '0.04em', color: 'var(--slate-600)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>フレイル簡易評価（測定値による簡易判定）</div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 3, minWidth: 0 }}>
                <span style={{ fontSize: 15, fontWeight: 700, padding: '1px 12px 2px', borderRadius: 999, background: fl.bg, color: fl.fg, whiteSpace: 'nowrap', flexShrink: 0 }}>{fl.label}</span>
                <span className="t-num" style={{ fontSize: 24, fontWeight: 700, lineHeight: 1.15, flexShrink: 0 }}>
                  {p.frail.n}<span style={{ fontSize: 14, fontWeight: 600, color: 'var(--slate-500)' }}> /5 該当</span>
                </span>
              </div>
              {/* 該当項目が多くても収まるよう独立した行にする */}
              <div style={{ fontSize: 12.5, color: 'var(--slate-600)', marginTop: 2 }}>該当項目: {p.frail.n > 0 ? p.frail.hitShorts.join('・') : 'なし'}</div>
            </div>
          )}
          {state.incKcl && p.kcl && (() => {
            // 本人向けには「事業対象者 該当」とは出さず、水準表示に留める。
            // 該当者は ◆ マーク(参加者 ID 横と同じ)でスタッフ・包括が判別する
            const lv = KCL_LEVELS[kclLevel(p.kcl.total)]
            const areas = p.kcl.reasons.map(r => r.id === 'overall' ? '生活機能全般' : (KCL_DOMAIN_BY_ID[r.id] ? KCL_DOMAIN_BY_ID[r.id].label : r.label))
            return (
              <div style={{ border: '1px solid var(--slate-300)', padding: '5px 14px 6px', minWidth: 0 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12.5, letterSpacing: '0.04em', color: 'var(--slate-600)' }}>
                  <span>基本チェックリスト（問診）</span>
                  {p.kcl.target && <span style={{ color: 'var(--brand-600)', fontSize: 10 }}>◆</span>}
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 3, minWidth: 0 }}>
                  <span style={{ fontSize: 15, fontWeight: 700, padding: '1px 12px 2px', borderRadius: 999, background: lv.bg, color: lv.fg, whiteSpace: 'nowrap', flexShrink: 0 }}>{lv.label}</span>
                  <span className="t-num" style={{ fontSize: 24, fontWeight: 700, lineHeight: 1.15, color: lv.fg, flexShrink: 0 }}>
                    {p.kcl.total}<span style={{ fontSize: 14, fontWeight: 600, color: 'var(--slate-500)' }}> / 25 点</span>
                  </span>
                </div>
                {/* 領域が多くても収まるよう独立した行にする */}
                <div style={{ fontSize: 12.5, color: 'var(--slate-600)', marginTop: 2, lineHeight: 1.3 }}>
                  {areas.length ? '気になる領域: ' + areas.join('・') : (p.kcl.target === null ? '未回答があります（' + p.kcl.unanswered.length + ' 問）' : '大きな低下はみられません')}
                </div>
                {/* 該当した項目（どの設問が該当したか）*/}
                <div style={{ fontSize: 10.5, color: 'var(--slate-600)', marginTop: 1, lineHeight: 1.32 }}>
                  該当項目: {p.kcl.hitQuestions.length
                    ? p.kcl.hitQuestions.slice(0, 8).map(q => KCL_SHORT[q.no] || ('No.' + q.no)).join('・')
                      + (p.kcl.hitQuestions.length > 8 ? ` ほか ${p.kcl.hitQuestions.length - 8} 項目` : '')
                    : 'なし'}
                </div>
              </div>
            )
          })()}
          {/* 問診票が未取り込みのときも枠を出し、「載っていない」と誤解されないようにする */}
          {state.incKcl && !p.kcl && (
            <div style={{ border: '1px solid var(--slate-300)', padding: '5px 14px 6px', minWidth: 0 }}>
              <div style={{ fontSize: 12.5, letterSpacing: '0.04em', color: 'var(--slate-600)' }}>基本チェックリスト（問診）</div>
              <div style={{ fontSize: 12.5, color: 'var(--slate-500)', marginTop: 6, lineHeight: 1.6 }}>
                この年度の問診票はまだ取り込まれていません。<br />回答を取り込むと、点数と該当項目がここに表示されます。
              </div>
            </div>
          )}
        </div>
      )}

      {/* 骨格筋指数（SMI）*/}
      {state.incInbody && hasSmi && (
        <div style={{ marginTop: 8 }}>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, borderBottom: '2px solid var(--slate-900)', paddingBottom: 3 }}>
            <span style={{ fontSize: 16, fontWeight: 700 }}>骨格筋指数（SMI）</span>
            <span style={{ fontSize: 12, color: 'var(--slate-500)' }}>SMI 男性 7.0 / 女性 5.7 kg/m² 未満は筋肉量低下（サルコペニア）の指標です</span>
          </div>
          <div style={{ display: 'flex', gap: 12, marginTop: 8, maxWidth: 260 }}>
            {ibRows.map(([label, v, unit, pv]) => {
              const low = label.startsWith('SMI') && v !== null && v < smiCut
              const d = deltaOf(v, pv ?? null, 1, 'high')
              return (
                <div key={label} style={{ flex: 1, border: `1px solid ${low ? 'var(--danger-500)' : 'var(--slate-200)'}`, padding: '5px 12px 6px', background: low ? 'var(--danger-50)' : 'transparent' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 6 }}>
                    <span style={{ fontSize: 12, color: 'var(--slate-600)', whiteSpace: 'nowrap' }}>{label}</span>
                    <span style={{ fontSize: 10.5, color: 'var(--danger-600)', whiteSpace: 'nowrap' }}>前回比</span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'baseline', gap: 4 }}>
                    <span className="t-num" style={{ fontSize: 23, fontWeight: 700, color: low ? 'var(--danger-700)' : 'var(--slate-900)' }}>{v === null ? '—' : fmtD(v, 1)}</span>
                    <span style={{ fontSize: 12, color: 'var(--slate-500)' }}>{unit}</span>
                    <span className="t-num" style={{ fontSize: 14, fontWeight: 700, color: d.fg, marginLeft: 'auto' }}>{d.txt}</span>
                  </div>
                  {low && <div style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--danger-700)' }}>基準値未満</div>}
                </div>
              )
            })}
          </div>
        </div>
      )}

      {/* 推移グラフ */}
      {state.incTrend && (
        <div style={{ marginTop: 8 }}>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, borderBottom: '2px solid var(--slate-900)', paddingBottom: 3 }}>
            <span style={{ fontSize: 16, fontWeight: 700 }}>総合スコアの推移</span>
            <span style={{ fontSize: 12, color: 'var(--slate-500)' }}>実線 = 本人 / 破線 = {p.avgHead}</span>
          </div>
          {/* 等倍スケールで描画する(preserveAspectRatio: none だと文字と線が横に引き伸ばされるため) */}
          <svg width="100%" viewBox="0 0 660 100" style={{ display: 'block', marginTop: 4 }}>
            {/* §7.5: 補助線なし・目盛り外向き・軸は黒・縦軸は上端に蓋（0点の線＝横軸） */}
            <g shapeRendering="crispEdges">
              <line x1="30" y1="8" x2="30" y2="78" stroke="var(--slate-900)" strokeWidth="1.5" />
              <line x1="30" y1="78" x2="650" y2="78" stroke="var(--slate-900)" strokeWidth="1.5" />
              {[14, 30, 46, 62].map((yy) => <line key={yy} x1="25" y1={yy} x2="30" y2={yy} stroke="var(--slate-900)" strokeWidth="1.25" />)}
              {p.trendDots.map((d, i) => <line key={'xt' + i} x1={d.x} y1="78" x2={d.x} y2="83" stroke="var(--slate-900)" strokeWidth="1.25" />)}
              <line x1="27.5" y1="8" x2="32.5" y2="8" stroke="var(--slate-900)" strokeWidth="1.5" />
            </g>
            {[['100', 14], ['75', 30], ['50', 46], ['25', 62]].map(([lb, yy]) => (
              <text key={lb} x="22" y={+yy + 4} textAnchor="end" fontSize="11" fill="var(--slate-500)" fontFamily="Inter" style={{ fontVariantNumeric: 'tabular-nums' }}>{lb}</text>
            ))}
            {/* 平均は青色(レーダーの市町村平均と揃える) */}
            <path d={p.muniPath} fill="none" stroke="var(--info-500)" strokeWidth="1.5" strokeDasharray="5 4" />
            <path d={p.trendPath} fill="none" stroke="var(--brand-500)" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
            {p.trendDots.map((d, i) => (
              <g key={i}>
                <circle cx={d.x} cy={d.y} r="3.5" fill="#fff" stroke="var(--brand-500)" strokeWidth="2" />
                <text x={d.x} y={d.ly} textAnchor="middle" fontSize="12" fontWeight="700" fill="var(--slate-700)" fontFamily="Inter">{d.v}</text>
                <text x={d.x} y="95" textAnchor="middle" fontSize="11" fill="var(--slate-500)">{d.year}</text>
              </g>
            ))}
          </svg>
        </div>
      )}

      <div style={{ flex: 1 }} />

      {/* コメント */}
      {state.incComment && (
        <div style={{ border: '1px solid var(--slate-300)', marginTop: 12 }}>
          <div style={{ ...CELL_LABEL, letterSpacing: '0.08em' }}>総合コメント</div>
          <div style={{ padding: '2px 14px 5px', position: 'relative', minHeight: 74, maxHeight: 74, overflow: 'hidden' }}>
            {[34, 63].map(t => <div key={t} style={{ position: 'absolute', left: 14, right: 14, top: t, borderBottom: '1px dotted var(--slate-300)' }} />)}
            {/* 罫線 2 行分に収める（3 行目に溢れると A4 からはみ出すため） */}
            <div className="t-hand" style={{ position: 'relative', fontSize: 18, lineHeight: '30px', color: 'var(--slate-800)', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{p.commentText}</div>
          </div>
        </div>
      )}

      {/* フッター */}
      <div style={{ marginTop: 12, borderTop: '1px solid var(--slate-900)', paddingTop: 3 }}>
        <div style={{ borderTop: '3px solid var(--brand-500)', paddingTop: 7, display: 'flex', alignItems: 'center', gap: 10 }}>
          <span className="t-display" style={{ fontSize: 12, letterSpacing: '0.05em', color: 'var(--slate-700)' }}>Cruto motion</span>
          <span style={{ fontSize: 10, color: 'var(--slate-500)' }}>介護予防・体力測定管理システム — Community Station</span>
          <span style={{ flex: 1 }} />
          <span className="t-num" style={{ fontSize: 11, color: 'var(--slate-500)' }}>発行 {p.issued} · {p.pageNo} / {count}</span>
        </div>
      </div>
    </div>
  )
}

/* 短期集中予防サービス（C型）の経過報告。市への提出・共有用。
   1 人 1 行で「開始時 → 終了時」と、その差を並べる。C型 は介入前後の比較が目的なので、
   個人結果票（1 人 1 ページ）ではなく、対象者を横断して見られる表にする。 */
function CtypeReport() {
  const rows = ctypeRows(D.users)
  const done = rows.filter(r => r.endRec)
  const fmt1 = (v) => (v === null || v === undefined ? '—' : Number(v).toFixed(1))
  const sign = (v, dec = 1) => (v === null || v === undefined ? '—' : (v >= 0 ? '+' : '') + Number(v).toFixed(dec))
  const TH = { padding: '4px 5px', fontSize: 9.5, fontWeight: 700, background: 'var(--slate-100)', border: '0.5px solid var(--slate-300)', whiteSpace: 'nowrap' }
  const TD = { padding: '4px 5px', fontSize: 9.5, border: '0.5px solid var(--slate-300)', whiteSpace: 'nowrap' }
  const vColor = (v) => (v === '改善' ? 'var(--success-600, #047857)' : v === '低下' ? 'var(--danger-700, #b91c1c)' : 'var(--fg-2)')
  return (
    <div className="pdf-page" style={{ padding: '20px 26px', lineHeight: 1.3 }}>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 12, borderBottom: '2px solid var(--brand-500)', paddingBottom: 6 }}>
        <div style={{ fontSize: 16, fontWeight: 700 }}>短期集中予防サービス（通所型サービスC）経過報告</div>
        <div style={{ fontSize: 10, color: 'var(--fg-3)' }}>開始時 → 終了時の変化</div>
        <span style={{ flex: 1 }} />
        <div className="t-num" style={{ fontSize: 10, color: 'var(--fg-3)' }}>作成日 {D.TODAY}</div>
      </div>
      <div style={{ display: 'flex', gap: 18, margin: '8px 0 10px', fontSize: 10.5 }}>
        <span>対象者 <b className="t-num">{rows.length}</b> 名</span>
        <span>終了時まで測定済み <b className="t-num">{done.length}</b> 名</span>
        <span>改善 <b className="t-num">{done.filter(r => r.verdict === '改善').length}</b> 名</span>
        <span>維持 <b className="t-num">{done.filter(r => r.verdict === '維持').length}</b> 名</span>
        <span>低下 <b className="t-num">{done.filter(r => r.verdict === '低下').length}</b> 名</span>
      </div>
      <table style={{ borderCollapse: 'collapse', width: '100%' }}>
        <thead>
          <tr>
            <th style={TH}>年度</th><th style={TH}>ID</th><th style={TH}>氏名</th><th style={TH}>団体</th>
            <th style={TH}>開始日</th><th style={TH}>終了日</th><th style={TH}>期間</th>
            <th style={TH}>良く<br />なった</th><th style={TH}>悪く<br />なった</th><th style={TH}>判定</th>
            {CTYPE_ITEMS.map(it => <th key={it.id} style={TH}>{it.label}<br />開始→終了（差）</th>)}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={r.user.id + '-' + r.year} style={{ background: i % 2 ? 'var(--slate-50, #fafafa)' : '#fff' }}>
              <td style={TD} className="t-num">{eraOf(r.year)}</td>
              <td style={TD} className="t-num">{r.user.id}</td>
              <td style={{ ...TD, fontWeight: 600 }}>{r.user.name}</td>
              <td style={TD}>{r.user.venueName}</td>
              <td style={TD} className="t-num">{r.startDate || '—'}</td>
              <td style={TD} className="t-num">{r.endDate || '—'}</td>
              <td style={TD} className="t-num">{r.days === null ? '—' : r.days + '日'}</td>
              <td style={TD} className="t-num">{r.endRec ? `${r.improved} / ${r.measured}` : '—'}</td>
              <td style={TD} className="t-num">{r.endRec ? `${r.worsened} / ${r.measured}` : '—'}</td>
              <td style={{ ...TD, fontWeight: 700, color: vColor(r.verdict) }}>{r.verdict}</td>
              {r.items.map(it => (
                <td key={it.id} style={TD} className="t-num">
                  {fmt1(it.start)}→{fmt1(it.end)}（{sign(it.diff)}）
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <div style={{ fontSize: 9, color: 'var(--fg-3)', marginTop: 8, lineHeight: 1.6 }}>
        ・「開始時」は短期集中予防サービスの最初の測定、「終了時」は最後の測定です。1 回しか測っていない方は終了時が空欄になります。<br />
        ・開眼片脚立位・握力は左右のうち良い方の値です。通常5m歩行・最大5m歩行・TUG は秒数が小さいほど良好、開眼片脚立位・握力は大きいほど良好です。<br />
        ・判定は<b>項目ごとの比較</b>です（良くなった項目数と悪くなった項目数の多い方。同数なら維持）。
        　身長・体重は短期集中予防では測らないため、総合スコアでの前後比較は行いません。<br />
        ・基本チェックリストは開始時のみ実施します（終了時が無いのは正常です）。<br />
        ・同じ方が自治体依頼（サロン）の測定も受けている場合、その測定はこの表には入りません。
      </div>
    </div>
  )
}

export default function PdfExport() {
  const { state, set } = useStore()
  const y = state.pdfYear
  // 選択中の利用者に選択年度の測定がない場合は、その年度の測定済み先頭者に自動フォールバック
  const chosen = state.pdfUser ? D.users.find(x => x.id === state.pdfUser && x.meas[y]) : null
  const pdfUser = (chosen || D.users.find(u => u.meas[y]) || {}).id
  // 実データでは市町村マスタが置き換わるので、初期値が見つからなければ先頭にフォールバック
  const pdfMuniId = (D.MUNIS.find(m => m.id === state.pdfMuni) || D.MUNIS[0] || { id: state.pdfMuni }).id
  // 選択肢・絞り込みは「その年度の測定当時の地区」で見る（統合していない方は現在の地区と同じ）
  const areaAt = (u) => districtOf(u, u.meas[y] || null)
  const pdfWardOpts = distinctSort(D.users.filter(u => areaAt(u).muni === pdfMuniId).map(u => areaAt(u).ward))
  const pdfWard = state.pdfWard || 'all'
  /* ── 測定日での一括出力（2026-09-23 ユーザー依頼「測定日を入れたらその測定日に
        評価した人たちの結果が一括で印刷結果として出てくるように」）────────────────
     ・年度ではなく「その日に測った測定そのもの」を出す。だから同じ年度に2回測った方
       （C型の開始時・終了時）も、その日のぶんが正しく出る。
     ・日付の書き方の揺れ（2026/09/7 と 2026/09/07）は compactDate で吸収する。
     ・選べる日付は「実際に測定がある日」だけを新しい順で出す（打ち間違いを防ぐ）。 */
  const measDates = React.useMemo(() => {
    const m = new Map()
    D.users.forEach(u => (u.series || []).forEach(r => {
      if (!r.date) return
      const k = compactDate(r.date)
      if (!k) return
      const e = m.get(k) || { date: r.date, n: 0 }
      e.n += 1; m.set(k, e)
    }))
    return [...m.entries()].sort((a, b) => (a[0] < b[0] ? 1 : -1)).map(([k, v]) => ({ key: k, date: v.date, n: v.n }))
  }, [])
  const pdfDateKey = compactDate(state.pdfDate || '')
  /* その日の測定を「利用者＋その日の測定」の組で集める。1人が同じ日に2件あることは
     docID の作りから起こらない（利用者ID_測定日）が、念のため最初の1件を使う。 */
  const dateHits = React.useMemo(() => {
    if (!pdfDateKey) return []
    const out = []
    D.users.forEach(u => {
      const r = (u.series || []).find(x => x.date && compactDate(x.date) === pdfDateKey)
      if (r) out.push({ u, m: r })
    })
    return out.sort((a, b) => String(a.u.id).localeCompare(String(b.u.id)))
  }, [pdfDateKey])
  /* ★2026-10-08 現場報告「同日に2グループ測定した時の、PDF出力→印刷がダブって出てくる」。
       測定日で出すモードには団体の絞り込みが1つも無く、その日に測った全団体が1束で
       出ていた（市町村モードには元から絞り込みがある）。1日1団体の運用では気づけなかった。
     ★団体は「その測定日のときの団体」で引く（districtOf）。
       結果票のヘッダに刷る団体名も同じ関数で出しているので、絞り込みと刷られる名前が必ず揃う。
     ★絞り込みは **dateHits の段階でかける**。
       scope と picks を別々に絞ると添字がずれ、別人の測定値が刷られる。 */
  const dateWard = state.pdfDateWard || 'all'
  const dateWardOpts = React.useMemo(() => {
    const m = new Map()
    dateHits.forEach(h => { const w = districtOf(h.u, h.m).ward || ''; m.set(w, (m.get(w) || 0) + 1) })
    return [...m.entries()].sort((a, b) => String(a[0]).localeCompare(String(b[0]), 'ja'))
  }, [dateHits])
  const dateHitsShown = React.useMemo(() => (
    dateWard === 'all' ? dateHits : dateHits.filter(h => districtOf(h.u, h.m).ward === dateWard)
  ), [dateHits, dateWard])

  let scope, picks = null
  if (state.pdfMode === 'single') { const u = D.users.find(x => x.id === pdfUser && x.meas[y]); scope = u ? [u] : [] }
  else if (state.pdfMode === 'muni') scope = D.users.filter(u => areaAt(u).muni === pdfMuniId && (pdfWard === 'all' || areaAt(u).ward === pdfWard) && u.meas[y])
  else if (state.pdfMode === 'date') { scope = dateHitsShown.map(h => h.u); picks = dateHitsShown.map(h => h.m) }
  else scope = D.users.filter(u => u.meas[y])
  /* ★上限を30名から150名へ（2026-09-23）。実データで1日90名の測定会があり、
     26日ぶんが30名を超えていた＝31名以降が黙って印刷されていなかった。
     上限に当たったときは下の帯で件数を明示する（黙って切らない）。 */
  const PAGE_CAP = 150
  const overCap = Math.max(0, scope.length - PAGE_CAP)
  const pages = scope.slice(0, PAGE_CAP).map((u, i) => buildPage(state, u, y, i, picks ? picks[i] : null))
  const q = state.pdfQ.trim().toLowerCase()
  const cands = D.users.filter(u => u.meas[y] && (!q || u.name.toLowerCase().includes(q) || u.kana.toLowerCase().includes(q) || u.id.includes(q))).slice(0, 7)
  const opt = (v, l) => ({ v, l })
  const ctypeCount = ctypeRows(D.users).length
  const modes = [
    { id: 'single', label: '1 名を選んで出力', desc: '個人結果票 1 ページ' },
    { id: 'muni', label: '市町村ごとに一括出力', desc: '対象者全員分をまとめて' },
    { id: 'all', label: '全員を一括出力', desc: '年度の測定済 全員分' },
    { id: 'date', label: '測定日で一括出力', desc: 'その日に測った方をまとめて' },
    { id: 'ctype', label: 'C型 経過報告（前後比較）', desc: '短期集中予防の対象者を一覧で' },
  ]
  const incs = [
    ['incRadar', 'レーダーチャート'], ['incTrend', '時系列の推移グラフ'], ['incPrev', '前回との比較'], ['incAvg', '市町村平均の列'],
    ['incFrail', 'フレイル簡易評価'], ['incKcl', '基本チェックリスト（問診）'], ['incInbody', '骨格筋指数（SMI）'], ['incComment', '総合コメント欄'],
  ]

  return (
    <div className="print-screen panel-screen" style={{ display: 'grid', gridTemplateColumns: '300px 1fr', height: '100%', minHeight: 0 }}>
      {/* 設定パネル */}
      <div className="noprint side-panel" style={{ background: 'var(--bg-surface)', borderRight: '1px solid var(--border-default)', overflowY: 'auto', padding: 20, display: 'flex', flexDirection: 'column', gap: 18 }}>
        <div>
          <Overline style={{ marginBottom: 8 }}>出力対象</Overline>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {modes.map(mo => (
              <RadioCard key={mo.id} on={state.pdfMode === mo.id} label={mo.label} desc={mo.desc} onClick={() => set({ pdfMode: mo.id })} />
            ))}
          </div>
        </div>
        {state.pdfMode === 'single' && (
          <div>
            <Overline style={{ marginBottom: 8 }}>利用者を選択</Overline>
            <input className="field" style={{ height: 38, fontSize: 13 }} placeholder="氏名・ID で絞り込み…" value={state.pdfQ} onChange={(e) => set({ pdfQ: e.target.value })} />
            <div style={{ display: 'flex', flexDirection: 'column', gap: 2, marginTop: 8 }}>
              {cands.map(u => (
                <div key={u.id} onClick={() => set({ pdfUser: u.id })}
                  style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '7px 10px', borderRadius: 8, background: u.id === pdfUser ? 'var(--brand-50)' : 'transparent', cursor: 'pointer' }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 13, fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{u.name}</div>
                    <div className="t-num" style={{ fontSize: 10.5, color: 'var(--fg-3)' }}>{u.id} · {u.muniName}{u.inbody && u.inbody[y] && u.inbody[y].smi != null ? ' · SMI あり' : ''}</div>
                  </div>
                  {u.id === pdfUser && <Icon name="check" size={15} strokeWidth={2.2} style={{ color: 'var(--brand-600)' }} />}
                </div>
              ))}
            </div>
          </div>
        )}
        {state.pdfMode === 'muni' && (
          <div>
            <Overline style={{ marginBottom: 8 }}>市町村</Overline>
            <Select value={pdfMuniId} onChange={(e) => set({ pdfMuni: e.target.value, pdfWard: 'all' })} options={D.MUNIS.map(m => opt(m.id, m.name))} style={{ width: '100%' }} />
            {pdfWardOpts.length > 0 && (
              <>
                <Overline style={{ margin: '12px 0 8px' }}>{wardLabel()}</Overline>
                <Select value={pdfWard} onChange={(e) => set({ pdfWard: e.target.value })}
                  options={[opt('all', 'すべての' + wardLabel())].concat(pdfWardOpts.map(w => opt(w, w)))} style={{ width: '100%' }} />
              </>
            )}
            <div style={{ fontSize: 12, color: 'var(--fg-3)', marginTop: 8, lineHeight: 1.6 }}>
              {eraOf(y)}年度 測定済 <span className="t-num" style={{ fontWeight: 600, color: 'var(--fg-1)' }}>{scope.length}</span> 名が対象です（プレビューは先頭 150 名）
            </div>
          </div>
        )}
        {state.pdfMode === 'date' && (
          <div>
            <Overline style={{ marginBottom: 8 }}>測定日</Overline>
            <Select value={compactDate(state.pdfDate || '') || ''} onChange={(e) => set({ pdfDate: e.target.value })}
              options={[opt('', '測定日を選んでください')].concat(measDates.map(d => opt(d.key, d.date + '（' + d.n + ' 名）')))}
              style={{ width: '100%' }} />
            {/* ★2026-10-08 団体を選べるようにした。その日に2つ以上の団体を測ったときだけ出す
                （1団体しか測らなかった日は今までと同じ見え方のまま）。 */}
            {dateWardOpts.length > 1 && (
              <div style={{ marginTop: 12 }}>
                <Overline style={{ marginBottom: 8 }}>団体</Overline>
                <Select value={dateWard} onChange={(e) => set({ pdfDateWard: e.target.value })}
                  options={[opt('all', 'この日の全員（' + dateHits.length + ' 名）')]
                    .concat(dateWardOpts.map(([w, n]) => opt(w, (w || '（団体なし）') + '（' + n + ' 名）')))}
                  style={{ width: '100%' }} />
              </div>
            )}
            <div style={{ fontSize: 12, color: 'var(--fg-3)', marginTop: 8, lineHeight: 1.7 }}>
              {!pdfDateKey ? '測定のあった日だけを新しい順に並べています。'
                : scope.length === 0 ? 'この日の測定は見つかりませんでした。'
                : <>この日に測定した <span className="t-num" style={{ fontWeight: 600, color: 'var(--fg-1)' }}>{scope.length}</span> 名が対象です。
                  <br/>その日に測った結果をそのまま出します（同じ年度に2回測った方も、この日のぶんが出ます）。
                  {dateWardOpts.length > 1 && (dateWard === 'all'
                    ? <><br/>この日は {dateWardOpts.length} つの団体が測定しています。上の「団体」で分けて出せます。</>
                    : <><br/>「{dateWard}」のぶんだけを出します。</>)}</>}
            </div>
          </div>
        )}
        {overCap > 0 && (
          <div style={{ fontSize: 12, lineHeight: 1.7, padding: '10px 12px', borderRadius: 8,
            background: 'var(--warning-50, #FCF3E3)', border: '1px solid var(--warning-300, #E0CB99)', color: 'var(--warning-800, #7A5A12)' }}>
            対象が <span className="t-num" style={{ fontWeight: 700 }}>{scope.length}</span> 名あり、
            <span className="t-num" style={{ fontWeight: 700 }}>{overCap}</span> 名は印刷されません。
            <br/>市町村・測定日・団体で分けて出してください。
          </div>
        )}
        {state.pdfMode === 'all' && (
          <div style={{ fontSize: 12, color: 'var(--fg-3)', lineHeight: 1.7 }}>
            {eraOf(y)}年度 測定済の全 <span className="t-num" style={{ fontWeight: 600, color: 'var(--fg-1)' }}>{scope.length}</span> 名が対象です（プレビューは先頭 150 名。実運用では市町村ごとの分割出力を推奨します）
          </div>
        )}
        <div>
          <Overline style={{ marginBottom: 8 }}>年度</Overline>
          <Select value={state.pdfYear} onChange={(e) => set({ pdfYear: Number(e.target.value) })}
            options={D.YEARS.slice().reverse().map(yy => opt(yy, eraOf(yy) + '年度（' + yy + '）'))} style={{ width: '100%' }} />
        </div>
        <div>
          <Overline style={{ marginBottom: 8 }}>掲載内容</Overline>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            {incs.map(([k, label]) => (
              <CheckRow key={k} on={state[k]} label={label} onClick={() => set({ [k]: !state[k] })} />
            ))}
          </div>
          <div style={{ fontSize: 11, color: 'var(--fg-3)', marginTop: 8, lineHeight: 1.6 }}>SMI（骨格筋指数）はデータが入っている方のページにのみ掲載されます。本文の文字は印刷時 16pt 以上です。</div>
        </div>
        <div style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ fontSize: 12.5, color: 'var(--fg-2)' }}>
            {state.pdfMode === 'ctype'
              ? <><span className="t-num" style={{ fontSize: 16, fontWeight: 700, color: 'var(--fg-1)' }}>{ctypeCount}</span> 件（C型 対象者）· A4 縦</>
              : <><span className="t-num" style={{ fontSize: 16, fontWeight: 700, color: 'var(--fg-1)' }}>{pages.length}</span> 名 · <span className="t-num">{pages.length}</span> ページ · A4 縦</>}
          </div>
          <button className="btn btn-primary btn-lg" onClick={() => window.print()}>
            <Icon name="download" size={17} strokeWidth={1.8} />
            PDF に出力
          </button>
          <div style={{ fontSize: 11.5, color: 'var(--fg-3)', lineHeight: 1.6 }}>印刷ダイアログで「PDF に保存」を選択してください。1 名 1 ページで出力されます。</div>
        </div>
      </div>

      {/* プレビュー */}
      <div className="pdf-stage">
        <div className="pdf-pages">
          {state.pdfMode === 'ctype'
            ? <CtypeReport />
            : pages.map(p => <PdfPage key={p.uid} p={p} state={state} count={pages.length} />)}
        </div>
      </div>
    </div>
  )
}
