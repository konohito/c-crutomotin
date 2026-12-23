import D from '../data/engine.js'
import { useStore } from '../store.jsx'
import { deltaOf, eraOf, fmtD, colsPlus, itemAvg, autoLines, betterNote, frailtyOf, FRAIL_ITEMS, FRAIL_LEVELS } from '../lib/helpers.js'
import { kclScore, KCL_DOMAINS, KCL_CRITERIA_NOTE } from '../data/kihon.js'
import { wardLabel, dbEnabled } from '../lib/db.js'
import { useChartWidth, ChartDots, YearFmtSwitch, yearLabel, AxisFrame } from '../ui/chart.jsx'
import { Card, Select, Segmented, Help } from '../ui/kit.jsx'

/* 「いつから」の選択肢。年度を決め打ちすると毎年ずれるので、年度一覧から作る。
   全期間・直近4年度・直近3年度・直近2年度。 */
function periodOpts() {
  const ys = D.YEARS
  const last = ys[ys.length - 1]
  const mk = (from) => ({ v: String(from), l: from === ys[0] ? `全期間（${eraOf(from)}〜${eraOf(last)}）` : `${eraOf(from)}〜${eraOf(last)}年度` })
  const cand = [ys[0], last - 3, last - 2, last - 1].filter((y, i, a) => y >= ys[0] && y < last && a.indexOf(y) === i)
  return cand.map(mk)
}
const distinctSort = (arr) => [...new Set(arr.filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ja'))

export default function Analytics() {
  const { state, set } = useStore()
  const y = state.anaYear
  const wardOk = (u) => state.anaWard === 'all' || u.venueName === state.anaWard
  const inRegion = (u) => state.anaRegion === 'all' || u.region === state.anaRegion
  const inScope = (u) => inRegion(u) && wardOk(u)
  const scopeAgg = D.agg(inScope, y)
  const munis = D.MUNIS.filter(m => state.anaRegion === 'all' || m.region === state.anaRegion)
  // 圏域スコープ内の行政区（会場）一覧。フィルタと「行政区別」集計に使う。
  const wardChoices = distinctSort(D.users.filter(inRegion).map(u => u.venueName))
  const groupWards = state.anaWard === 'all' ? wardChoices : [state.anaWard]
  const groups = state.anaUnit === 'region'
    ? D.REGIONS.filter(r => state.anaRegion === 'all' || r === state.anaRegion).map(r => ({ name: r, sub: '', filter: (u) => u.region === r && wardOk(u) }))
    : state.anaUnit === 'ward'
      ? groupWards.map(w => ({ name: w, sub: '', filter: (u) => u.venueName === w }))
      : munis.map(m => ({ name: m.name, sub: m.region, filter: (u) => u.muni === m.id && wardOk(u) }))

  // 地域比較は独自スコアではなく「実測値の平均」で行う（県報告にそのまま使える標準的な数字）
  const cbmAll = colsPlus()
  const anaCol = cbmAll.find(c => c.id === state.anaItem) || cbmAll[0]
  const barsRaw = groups.map(g => {
    const a = D.agg(g.filter, y)
    const p = D.agg(g.filter, y - 1)
    const cur = a.cols[anaCol.id]
    const prev = p.cols ? p.cols[anaCol.id] : null
    return { g, count: a.count, cur, d: deltaOf(cur, prev, anaCol.dec, anaCol.better) }
  }).sort((x, z) => {
    if (x.cur == null) return 1
    if (z.cur == null) return -1
    return anaCol.better === 'low' ? x.cur - z.cur : z.cur - x.cur
  })
  const barsMax = Math.max(0.001, ...barsRaw.map(b => b.cur || 0))

  const colors = ['var(--brand-500)', 'var(--info-500)', 'var(--success-500)']
  const cbm = cbmAll
  const exCol = cbm.find(c => c.id === state.exItem) || cbm[3]
  const exYears = D.YEARS.filter(yy => yy >= state.exFrom)
  const exRegions = state.anaRegion === 'all' ? D.REGIONS : [state.anaRegion]
  const sexOk = (u) => state.exSex === 'all' || u.sex === state.exSex
  const ageOk = (u) => state.exAge === 'all' || (state.exAge === 'u75' ? u.age < 75 : state.exAge === 'a75' ? (u.age >= 75 && u.age < 85) : u.age >= 85)
  let cohortN = 0
  const seriesList = exRegions.map((r) => {
    let pool = D.users.filter(u => u.region === r && wardOk(u) && sexOk(u) && ageOk(u))
    if (state.exCohort === 'cohort') {
      pool = pool.filter(u => exYears.every(yy => u.meas[yy] && u.meas[yy].values[exCol.id] !== null && u.meas[yy].values[exCol.id] !== undefined))
      cohortN += pool.length
    }
    const n = state.exCohort === 'cohort' ? pool.length : pool.filter(u => u.meas[D.CUR]).length
    return { pts: exYears.map(yy => ({ year: yy, v: itemAvg(pool, yy, exCol.id) })), color: colors[D.REGIONS.indexOf(r)] || colors[0], label: dbEnabled() ? '全体' : r, n }
  })
  const [exRef, exW] = useChartWidth(880)
  const exAuto = autoLines(seriesList, exYears, 46, exW - 62, 18, 190)
  const exXs = (i) => Math.round(46 + (exYears.length > 1 ? (i * (exW - 62 - 46)) / (exYears.length - 1) : 0))

  // ---- フレイル簡易評価の集計（報告用） ----
  const frailCount = (pool) => {
    const c = { frail: 0, pre: 0, ok: 0, total: 0 }
    pool.forEach(u => {
      const f = frailtyOf(u, y)
      if (f) { c[f.level]++; c.total++ }
    })
    return c
  }
  const frailScope = frailCount(D.users.filter(u => inScope(u) && u.meas[y]))
  const frailGroups = groups.map(g => ({ name: g.name, c: frailCount(D.users.filter(u => g.filter(u) && u.meas[y])) }))
  const pctOf = (n, total) => (total ? Math.round((n / total) * 100) : 0)

  // ---- 基本チェックリスト 事業対象者の集計（報告用） ----
  const kclCount = (pool) => {
    const c = { target: 0, undecided: 0, total: 0, sum: 0, domains: {} }
    KCL_DOMAINS.forEach(d => { c.domains[d.id] = 0 })
    pool.forEach(u => {
      const s = kclScore(u, y)
      if (!s) return
      c.total++; c.sum += s.total
      // 未回答があって決められない人は、該当にも非該当にも数えない
      if (s.target === true) c.target++
      else if (s.target === null) c.undecided++
      KCL_DOMAINS.forEach(d => { if (s.domainCounts[d.id] > 0) c.domains[d.id]++ })
    })
    return c
  }
  const kclScopeC = kclCount(D.users.filter(u => inScope(u) && u.meas[y]))
  const kclGroups = groups.map(g => ({ name: g.name, c: kclCount(D.users.filter(u => g.filter(u) && u.meas[y])) }))
  const kclAvg = kclScopeC.total ? (kclScopeC.sum / kclScopeC.total).toFixed(1) : '—'

  const opt = (v, l) => ({ v, l })
  const unitLabel = state.anaUnit === 'region' ? '圏域' : state.anaUnit === 'ward' ? wardLabel() : '市町村'

  const cohortNote = state.exCohort === 'cohort'
    ? eraOf(state.exFrom) + '〜' + eraOf(D.CUR) + '年度のすべての年度に「' + exCol.label + '」の記録がある ' + cohortN + ' 名だけで平均した推移です。同じ方々の変化を純粋に追跡できます。ただし継続して参加できている比較的元気な方に偏りやすい点にご注意ください。' + (state.exAge !== 'all' ? '（年代は' + eraOf(D.CUR) + '年度時点の年齢で区分）' : '')
    : '各年度に測定したすべての方の平均です。年度ごとに参加メンバーが入れ替わる（新規参加・欠席・転出など）ため、集団の構成変化の影響を含みます。同じ方々だけの純粋な変化を見たい場合は「同一集団」に切り替えてください。' + (state.exAge !== 'all' ? '（年代は' + eraOf(D.CUR) + '年度時点の年齢で区分）' : '')

  // 線末尾の値ラベルは系列が収束すると重なるため、最低 13px 間隔になるよう上下にずらす
  const endLabels = exAuto.lines
    .map((ln, i) => (ln.pts.length ? { i, y: ln.pts[ln.pts.length - 1].y + 4 } : null))
    .filter(Boolean).sort((a, b) => a.y - b.y)
  for (let k = 1; k < endLabels.length; k++) if (endLabels[k].y - endLabels[k - 1].y < 13) endLabels[k].y = endLabels[k - 1].y + 13
  const endLabelY = {}; endLabels.forEach(e => { endLabelY[e.i] = e.y })

  return (
    <div className="screen">
      {/* フィルタバー */}
      <Card style={{ padding: '12px 16px', display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <Segmented value={state.anaUnit} onChange={(v) => set({ anaUnit: v })}
          options={(dbEnabled() ? [{ v: 'muni', l: '市町村別' }] : [{ v: 'region', l: '圏域別' }, { v: 'muni', l: '市町村別' }]).concat(wardChoices.length ? [{ v: 'ward', l: wardLabel() + '別' }] : [])} />
        <Select value={state.anaYear} onChange={(e) => set({ anaYear: Number(e.target.value) })}
          options={D.YEARS.slice().reverse().map(yy => opt(yy, eraOf(yy) + '年度（' + yy + '）'))} />
        {!dbEnabled() && (
          <Select value={state.anaRegion} onChange={(e) => set({ anaRegion: e.target.value, anaWard: 'all' })}
            options={[opt('all', '全圏域')].concat(D.REGIONS.map(r => opt(r, r)))} />
        )}
        {wardChoices.length > 0 && (
          <Select value={state.anaWard} onChange={(e) => set({ anaWard: e.target.value })}
            options={[opt('all', 'すべての' + wardLabel())].concat(wardChoices.map(w => opt(w, w)))} />
        )}
        <div style={{ flex: 1 }} />
        <div style={{ fontSize: 12.5, color: 'var(--fg-3)' }}>
          対象 <span className="t-num" style={{ fontWeight: 600, color: 'var(--fg-1)' }}>{scopeAgg.count}</span> 名（{eraOf(y)}年度 測定済）
        </div>
      </Card>

      {/* 年次推移チャート */}
      <Card pad>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <div className="t-h4" style={{ flex: 1, minWidth: 170 }}>運動機能の年次推移（{dbEnabled() ? '全体' : '区域別'}）</div>
          <YearFmtSwitch />
          <Select sm value={state.exItem} onChange={(e) => set({ exItem: e.target.value })} options={cbm.map(c => ({ v: c.id, l: c.label }))} />
          <Select sm value={state.exSex} onChange={(e) => set({ exSex: e.target.value })} options={[opt('all', '男女計'), opt('F', '女性のみ'), opt('M', '男性のみ')]} />
          <Select sm value={state.exAge} onChange={(e) => set({ exAge: e.target.value })} options={[opt('all', '全年代'), opt('u75', '〜74歳'), opt('a75', '75〜84歳'), opt('a85', '85歳〜')]} />
          <Select sm value={String(state.exFrom)} onChange={(e) => set({ exFrom: +e.target.value })}
            options={periodOpts()} />
          <Segmented sm value={state.exCohort} onChange={(v) => set({ exCohort: v })} options={[{ v: 'all', l: '全参加者' }, { v: 'cohort', l: '同一集団' }]} />
        </div>
        <div style={{ display: 'flex', gap: 14, marginTop: 12, flexWrap: 'wrap', alignItems: 'center' }}>
          {seriesList.map(sr => (
            <span key={sr.label} className="t-num" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11.5, color: 'var(--fg-2)' }}>
              <span style={{ width: 14, height: 3, borderRadius: 2, background: sr.color }} />
              {sr.label}（{sr.n}名）
            </span>
          ))}
          <span style={{ flex: 1 }} />
          <span style={{ fontSize: 11, color: 'var(--fg-3)' }}>{betterNote(exCol) ? '※ ' + exCol.label + ' は' + betterNote(exCol) + 'です' : ''}</span>
        </div>
        <div ref={exRef}>
          <svg width="100%" height="228" viewBox={`0 0 ${exW} 228`} style={{ display: 'block', marginTop: 6 }}>
            {/* §7.5: 補助線なし・目盛り外向き・軸は黒・縦軸は上端に蓋 */}
            <AxisFrame x0={48} xEnd={exW - 56} yTop={10} yBottom={198}
              yTicks={exAuto.ticks.map(tk => tk.y)}
              xTicks={exYears.map((_, i) => exXs(i))} />
            {exAuto.ticks.map((tk, i) => (
              <text key={i} x="40" y={tk.y + 3.5} textAnchor="end" fontSize="10.5" fill="var(--fg-3)" fontFamily="Inter" style={{ fontVariantNumeric: 'tabular-nums' }}>{tk.label}</text>
            ))}
            {exAuto.lines.map((ln, i) => (
              <g key={i}>
                <path d={ln.path} fill="none" stroke={ln.color} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
                {exAuto.lines.length > 1 && ln.pts.length > 0 && (
                  <text x={ln.pts[ln.pts.length - 1].x + 7} y={endLabelY[i]} fontSize="11" fontWeight="700" fill={ln.color} fontFamily="Inter">
                    {fmtD(Math.round(ln.pts[ln.pts.length - 1].v * 10) / 10, exCol.dec)}
                  </text>
                )}
              </g>
            ))}
            {exYears.map((yy, i) => (
              <text key={yy} x={exXs(i)} y="220" textAnchor="middle" fontSize="10.5" fill="var(--slate-500)" fontFamily="Inter">{yearLabel(yy, state.yearFmt)}</text>
            ))}
            {/* プロットとホバーは線の上に重ねる。系列が複数のときは常時ラベルを省き、ホバーで表示 */}
            {exAuto.lines.map((ln, i) => (
              <ChartDots key={'d' + i} pts={ln.pts} color={ln.color} dec={exCol.dec} unit={exCol.unit}
                yearFmt={state.yearFmt} chartW={exW} showLabels={exAuto.lines.length === 1} />
            ))}
          </svg>
        </div>
        <Help style={{ marginTop: 10, color: 'var(--fg-2)' }}
          label={state.exCohort === 'cohort' ? `同一集団で比較中（${cohortN} 名）` : '全参加者で比較中'}>
          {cohortNote}
        </Help>
      </Card>

      {/* 地域比較（実測値の平均） */}
      <Card pad>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <div className="t-h4" style={{ flex: 1, minWidth: 160 }}>{unitLabel}別の平均値（{eraOf(y)}年度）</div>
          <Select sm value={state.anaItem} onChange={(e) => set({ anaItem: e.target.value })} options={cbmAll.map(c => ({ v: c.id, l: c.label }))} />
          <div style={{ fontSize: 12, color: 'var(--fg-3)' }}>前年差</div>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 14 }}>
          {barsRaw.map((b, i) => (
            <div key={b.g.name} style={{ display: 'grid', gridTemplateColumns: '104px 1fr 64px 56px', gap: 10, alignItems: 'center' }}>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 13, fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={b.g.name}>{b.g.name}</div>
                <div className="t-num" style={{ fontSize: 10.5, color: 'var(--fg-4)' }}>{(b.g.sub ? b.g.sub + ' · ' : '') + b.count + '名'}</div>
              </div>
              <div style={{ height: 18, borderRadius: 4, background: 'var(--slate-50)', overflow: 'hidden' }}>
                <div style={{ height: '100%', borderRadius: 4, background: i === 0 ? 'var(--brand-500)' : 'var(--brand-300)', width: Math.max(4, Math.round(((b.cur || 0) / barsMax) * 100)) + '%', transition: 'width var(--dur-slow) var(--ease-emphasized)' }} />
              </div>
              <div className="t-num" style={{ fontSize: 14, fontWeight: 600, textAlign: 'right' }}>{b.cur == null ? '—' : fmtD(b.cur, anaCol.dec)}<span style={{ fontSize: 10, color: 'var(--fg-4)', fontWeight: 400, marginLeft: 2 }}>{anaCol.unit}</span></div>
              <div className="t-num" style={{ fontSize: 11.5, fontWeight: 600, textAlign: 'right', color: b.d.fg }}>{b.d.txt}</div>
            </div>
          ))}
        </div>
        <div style={{ fontSize: 11, color: 'var(--fg-3)', marginTop: 12 }}>
          各{unitLabel}で{eraOf(y)}年度に測定した方の実測値の平均{betterNote(anaCol) ? ' · ' + betterNote(anaCol) : ''}。並びは成績の良い順。
        </div>
      </Card>

      {/* フレイル簡易評価（報告用） */}
      <Card pad>
        <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
          <div className="t-h4">フレイル簡易評価 — {eraOf(y)}年度（報告用集計）</div>
          <div style={{ fontSize: 12, color: 'var(--fg-3)' }}>5 項目中 3 項目以上該当でフレイル相当（J-CHS 基準を参考にした測定値判定）</div>
        </div>

        <div className="stats-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 12, marginTop: 14 }}>
          {[['frail', 'フレイル相当'], ['pre', 'プレフレイル相当'], ['ok', '良好']].map(([k, label]) => (
            <div key={k} style={{ borderRadius: 10, padding: '14px 16px', background: FRAIL_LEVELS[k].bg }}>
              <div style={{ fontSize: 12, fontWeight: 600, color: FRAIL_LEVELS[k].fg }}>{label}</div>
              <div style={{ display: 'flex', alignItems: 'baseline', gap: 5, marginTop: 4 }}>
                <span className="t-num" style={{ fontSize: 28, fontWeight: 700, color: FRAIL_LEVELS[k].fg }}>{frailScope[k]}</span>
                <span style={{ fontSize: 12, color: FRAIL_LEVELS[k].fg }}>名</span>
                <span className="t-num" style={{ fontSize: 13, fontWeight: 600, color: FRAIL_LEVELS[k].fg, marginLeft: 'auto' }}>{pctOf(frailScope[k], frailScope.total)}%</span>
              </div>
            </div>
          ))}
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 16 }}>
          {frailGroups.map(g => (
            <div key={g.name} style={{ display: 'grid', gridTemplateColumns: '86px 1fr 168px', gap: 12, alignItems: 'center' }}>
              <div style={{ fontSize: 13, fontWeight: 500 }}>{g.name}</div>
              <div style={{ display: 'flex', height: 16, borderRadius: 4, overflow: 'hidden', background: 'var(--slate-50)' }}>
                {['frail', 'pre', 'ok'].map(k => (
                  g.c.total > 0 && g.c[k] > 0
                    ? <div key={k} style={{ width: (g.c[k] / g.c.total) * 100 + '%', background: FRAIL_LEVELS[k].bar, opacity: k === 'ok' ? 0.55 : 0.9 }} />
                    : null
                ))}
              </div>
              <div className="t-num" style={{ fontSize: 12, color: 'var(--fg-2)', textAlign: 'right' }}>
                フレイル <b style={{ color: 'var(--danger-700)' }}>{g.c.frail}</b> · プレ <b style={{ color: 'var(--warning-700)' }}>{g.c.pre}</b> / {g.c.total} 名
              </div>
            </div>
          ))}
        </div>

        <Help style={{ marginTop: 14, color: 'var(--fg-2)' }} label="3 項目以上該当 = フレイル相当、1〜2 項目 = プレフレイル相当（測定値のみによる簡易判定）">
          <b>判定基準（5 項目）</b>: {FRAIL_ITEMS.map(it => it.label + '（' + it.desc + '）').join(' / ')}。<br />
          問診（疲労感・活動量）を含む正式なフレイル診断ではありません。個人結果票にも本人向けに掲載されます。
        </Help>
      </Card>

      {/* 基本チェックリスト 事業対象者（報告用） */}
      <Card pad>
        <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
          <div className="t-h4">基本チェックリスト 事業対象者 — {eraOf(y)}年度（報告用集計）</div>
          <div style={{ fontSize: 12, color: 'var(--fg-3)' }}>25 項目の合計 平均 <span className="t-num" style={{ fontWeight: 600, color: 'var(--fg-1)' }}>{kclAvg}</span> 点</div>
        </div>

        <div className="stats-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 12, marginTop: 14 }}>
          <div style={{ borderRadius: 10, padding: '14px 16px', background: 'var(--danger-50)' }}>
            <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--danger-700)' }}>事業対象者 該当</div>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 5, marginTop: 4 }}>
              <span className="t-num" style={{ fontSize: 28, fontWeight: 700, color: 'var(--danger-700)' }}>{kclScopeC.target}</span>
              <span style={{ fontSize: 12, color: 'var(--danger-700)' }}>名</span>
              <span className="t-num" style={{ fontSize: 13, fontWeight: 600, color: 'var(--danger-700)', marginLeft: 'auto' }}>{pctOf(kclScopeC.target, kclScopeC.total)}%</span>
            </div>
          </div>
          <div style={{ borderRadius: 10, padding: '14px 16px', background: 'var(--success-50)' }}>
            <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--success-700)' }}>非該当</div>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 5, marginTop: 4 }}>
              <span className="t-num" style={{ fontSize: 28, fontWeight: 700, color: 'var(--success-700)' }}>{kclScopeC.total - kclScopeC.target - kclScopeC.undecided}</span>
              <span style={{ fontSize: 12, color: 'var(--success-700)' }}>名</span>
              <span className="t-num" style={{ fontSize: 13, fontWeight: 600, color: 'var(--success-700)', marginLeft: 'auto' }}>{pctOf(kclScopeC.total - kclScopeC.target - kclScopeC.undecided, kclScopeC.total)}%</span>
            </div>
          </div>
          <div style={{ borderRadius: 10, padding: '14px 16px', background: 'var(--slate-50)' }}>
            <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--fg-2)' }}>問診 回答者</div>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 5, marginTop: 4 }}>
              <span className="t-num" style={{ fontSize: 28, fontWeight: 700, color: 'var(--fg-1)' }}>{kclScopeC.total}</span>
              <span style={{ fontSize: 12, color: 'var(--fg-3)' }}>名</span>
              {kclScopeC.undecided > 0 && (
                <span style={{ fontSize: 12, color: 'var(--warning-700)', marginLeft: 'auto' }}>未回答などで判定できない <b className="t-num">{kclScopeC.undecided}</b> 名</span>
              )}
            </div>
          </div>
        </div>

        {/* 圏域/市町村別 事業対象者率 */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 16 }}>
          {kclGroups.map(g => (
            <div key={g.name} style={{ display: 'grid', gridTemplateColumns: '86px 1fr 132px', gap: 12, alignItems: 'center' }}>
              <div style={{ fontSize: 13, fontWeight: 500 }}>{g.name}</div>
              <div style={{ height: 16, borderRadius: 4, background: 'var(--slate-50)', overflow: 'hidden' }}>
                <div style={{ height: '100%', background: 'var(--danger-500)', opacity: 0.85, width: pctOf(g.c.target, g.c.total) + '%' }} />
              </div>
              <div className="t-num" style={{ fontSize: 12, color: 'var(--fg-2)', textAlign: 'right' }}>
                該当 <b style={{ color: 'var(--danger-700)' }}>{g.c.target}</b> / {g.c.total} 名（{pctOf(g.c.target, g.c.total)}%）
              </div>
            </div>
          ))}
        </div>

        {/* 領域別 該当者数 */}
        <div className="t-overline" style={{ marginTop: 16, marginBottom: 8 }}>領域別の該当者数（1 項目以上該当）</div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          {KCL_DOMAINS.map(d => (
            <div key={d.id} style={{ flex: '1 1 120px', minWidth: 110, border: '1px solid var(--border-subtle)', borderRadius: 8, padding: '8px 12px' }}>
              <div style={{ fontSize: 12, color: 'var(--fg-3)' }}>{d.label}</div>
              <div style={{ display: 'flex', alignItems: 'baseline', gap: 4 }}>
                <span className="t-num" style={{ fontSize: 18, fontWeight: 700 }}>{kclScopeC.domains[d.id]}</span>
                <span style={{ fontSize: 11, color: 'var(--fg-4)' }}>名</span>
                <span className="t-num" style={{ fontSize: 11.5, color: 'var(--fg-3)', marginLeft: 'auto' }}>{pctOf(kclScopeC.domains[d.id], kclScopeC.total)}%</span>
              </div>
            </div>
          ))}
        </div>

        <div style={{ marginTop: 14, padding: '10px 14px', borderRadius: 8, background: 'var(--slate-25)', border: '1px solid var(--border-subtle)', fontSize: 12, color: 'var(--fg-2)', lineHeight: 1.7 }}>
          基本チェックリスト（25 項目）の合計点をもとに集計しています。{KCL_CRITERIA_NOTE}{!dbEnabled() && ' ※ 見本の回答による集計です。'}
        </div>
      </Card>
    </div>
  )
}
