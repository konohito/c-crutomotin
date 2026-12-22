/* ログイン画面の絵（飾り）。ストップウォッチの文字盤に、体力測定の結果の五角形を重ねたもの。
   - 画像ファイルも外部の読み込みも使わない。座標は下の式で 1 回だけ作る
   - 五角形の形は見本用の決まった形で、実際の測定値ではない（数字や名前は出さない）
   - 読み上げには出さない（aria-hidden）。動きは login.css が「動きを減らす」設定で止める */
const CX = 300
const CY = 350
const r1 = (n) => Math.round(n * 10) / 10
const pol = (deg, r) => {
  const a = (deg * Math.PI) / 180
  return [r1(CX + r * Math.sin(a)), r1(CY - r * Math.cos(a))]
}
// 目盛り n 本を 1 本の線にまとめる（要素の数を増やさない）
const ticks = (n, from, to) => {
  let d = ''
  for (let i = 0; i < n; i++) {
    const a = pol((360 * i) / n, from)
    const b = pol((360 * i) / n, to)
    d += `M${a[0]} ${a[1]}L${b[0]} ${b[1]}`
  }
  return d
}
const penta = (r, scale) =>
  [0, 1, 2, 3, 4].map((i) => pol(i * 72, r * (scale ? scale[i] : 1)).join(',')).join(' ')

const SHAPE = [0.92, 0.7, 0.86, 0.6, 0.78]
const TICK_FINE = ticks(300, 229, 236)
const TICK_SEC = ticks(60, 223, 236)
const TICK_FIVE = ticks(12, 213, 236)
const SPOKES = [0, 1, 2, 3, 4].map((i) => { const p = pol(i * 72, 120); return `M${CX} ${CY}L${p[0]} ${p[1]}` }).join('')
const NUMS = Array.from({ length: 12 }, (_, k) => { const p = pol((k + 1) * 30, 194); return { x: p[0], y: p[1] + 6, t: (k + 1) * 5 } })
const DOTS = [0, 1, 2, 3, 4].map((i) => pol(i * 72, 120 * SHAPE[i]))
const TRAIL = Array.from({ length: 16 }, (_, i) => { const p = pol(196 + i * 10, 158); return { x: p[0], y: p[1], r: r1(1.2 + i * 0.27), o: r1(0.12 + i * 0.058) } })

export default function LoginArt() {
  return (
    <svg viewBox="0 0 600 700" preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false">
      {/* 竜頭と左右のボタン */}
      <rect x="288" y="88" width="24" height="18" rx="3" className="mlg-a-l2" strokeWidth="1.4" />
      <rect x="-10" y="-266" width="20" height="14" rx="2.5" className="mlg-a-l2" strokeWidth="1.4" transform="translate(300 350) rotate(34)" />
      <rect x="-10" y="-266" width="20" height="14" rx="2.5" className="mlg-a-l2" strokeWidth="1.4" transform="translate(300 350) rotate(-34)" />
      {/* 文字盤 */}
      <circle cx={CX} cy={CY} r="243" className="mlg-a-l2" strokeWidth="1.5" />
      <path d={TICK_FINE} className="mlg-a-l2" strokeWidth=".8" opacity=".3" />
      <path d={TICK_SEC} className="mlg-a-l2" strokeWidth="1.1" opacity=".8" />
      <path d={TICK_FIVE} className="mlg-a-l1" strokeWidth="3" />
      {NUMS.map((n) => <text key={n.t} x={n.x} y={n.y} textAnchor="middle" className="mlg-a-num">{n.t}</text>)}
      {/* 五角形 */}
      <polygon points={penta(44)} className="mlg-a-l2" opacity=".28" />
      <polygon points={penta(82)} className="mlg-a-l2" opacity=".28" />
      <polygon points={penta(120)} className="mlg-a-l2" opacity=".55" />
      <path d={SPOKES} className="mlg-a-l2" opacity=".28" />
      <polygon points={penta(120, SHAPE)} className="mlg-a-f1" opacity=".16" />
      <polygon points={penta(120, SHAPE)} className="mlg-a-l1" strokeWidth="1.8" strokeLinejoin="round" />
      {DOTS.map((p, i) => <circle key={i} cx={p[0]} cy={p[1]} r="3.4" className="mlg-a-f1" />)}
      {/* 動きの軌跡 */}
      {TRAIL.map((t, i) => <circle key={i} cx={t.x} cy={t.y} r={t.r} className="mlg-a-f1" opacity={t.o} />)}
      {/* 針 */}
      <g className="mlg-a-hand">
        <line x1="300" y1="386" x2="300" y2="142" className="mlg-a-l1" strokeWidth="1.5" strokeLinecap="round" />
        <circle cx="300" cy="386" r="5" className="mlg-a-l1" strokeWidth="1.5" />
      </g>
      <circle cx={CX} cy={CY} r="5.5" className="mlg-a-f2" />
    </svg>
  )
}
