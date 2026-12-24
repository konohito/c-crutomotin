import D from '../data/engine.js'
import { KCL_QUESTIONS } from '../data/kihon.js'
import { useStore, allEvents, allMunis } from '../store.jsx'
import { mdw } from '../lib/helpers.js'
import { wardLabel } from '../lib/db.js'
import { RadioCard, Select, Overline } from '../ui/kit.jsx'
import { Icon } from '../ui/icons.jsx'
import { horizontalOrange } from '../ui/logos'

// 用紙の題に印字する年度。既定は今日の日付から(4月切替)。翌年度分の先刷りなどは側面パネルで変更できる
const sheetEra = (state) => `令和${state.shEra || D.fiscalEraNum()}年度`
// 会場＝行政区。利用者の基本情報 venueName に行政区を持たせているので、そこから選択肢を作る。
const distinct = (arr) => [...new Set(arr.filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ja'))
const SHEET_BOXES = { walk5: [1, 1], walk5max: [1, 1], balR: [2, 1], balL: [2, 1], gripR: [2, 1], gripL: [2, 1], tug: [2, 1], height: [3, 1], weight: [3, 1] }
// 2 回測定する項目は下書きスペース(①②)を設ける
const DRAFT_COLS = ['gripR', 'gripL', 'walk5', 'walk5max', 'tug', 'balR', 'balL']

// 前回値は印字しない(OCR が記入枠の値と誤認して読み取るのを防ぐため、用紙には数字を刷らない)
function sheetRowsFor() {
  return D.SHEET_COLS.map(cid => {
    const col = D.COLS.find(c => c.id === cid)
    const def = SHEET_BOXES[cid]
    const boxes = []
    for (let i = 0; i < def[0]; i++) boxes.push({ d: true })
    boxes.push({ dot: true })
    for (let i = 0; i < def[1]; i++) boxes.push({ d: true })
    return { id: cid, label: col.label, unit: col.unit, boxes, draft: DRAFT_COLS.includes(cid) }
  })
}

const digitsOf = (id) => String(id || '').padStart(5, ' ').slice(-5).split('')
const stripOf = (id) => String(id || '').split('').reduce((acc, ch) => {
  const n = +ch || 0
  ;[8, 4, 2, 1].forEach(b => acc.push((n & b) ? 'var(--slate-900)' : 'transparent'))
  return acc
}, [])

const CELL_LABEL = { padding: '4px 10px', background: 'var(--slate-50)', borderBottom: '1px solid var(--slate-300)', fontSize: 12.5, letterSpacing: '0.06em', color: 'var(--slate-600)' }

{/* 四隅の位置合わせマーカー(端から約 8mm。これ以上外だとプリンタの印字不可領域で欠ける) */}
function Markers() {
  return (<>
    <div data-mk="tl" style={{ position: 'absolute', left: 30, top: 30, width: 17, height: 17, background: 'var(--slate-900)' }} />
    <div data-mk="tr" style={{ position: 'absolute', right: 30, top: 30, width: 17, height: 17, background: 'var(--slate-900)' }} />
    <div data-mk="bl" style={{ position: 'absolute', left: 30, bottom: 30, width: 17, height: 17, background: 'var(--slate-900)' }} />
    <div data-mk="br" style={{ position: 'absolute', right: 30, bottom: 30, width: 17, height: 17, background: 'var(--slate-900)', borderRadius: '50%' }} />
  </>)
}

function SheetPage({ p, walkIn }) {
  const { state } = useStore()
  return (
    <div className="pdf-page" style={{ padding: '44px 52px 40px' }}>
      <Markers />
      {/* 当日受付用の識別マーク: 右下マーカーの左に小さな◆(45°回転の正方形)。
          見た目はさりげないが、スキャン時はこの様式番号(R7-02W)の文字で機械判別する */}
      {walkIn && <div style={{ position: 'absolute', right: 56, bottom: 32, width: 13, height: 13, background: 'var(--slate-900)', transform: 'rotate(45deg)' }} />}

      {/* ヘッダー(右はスタッフ記入欄。利用者が記載しないよう明記) */}
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 16 }}>
        <div style={{ flex: 1 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <img src={horizontalOrange} alt="Cruto" style={{ height: 26, display: 'block' }} />
            <span className="t-display" style={{ fontSize: 13, letterSpacing: '0.05em', color: 'var(--slate-800)' }}>motion</span>
            <div style={{ fontSize: 10.5, border: '1px solid var(--slate-800)', padding: '2px 8px', fontWeight: 600 }}>様式 {walkIn ? 'R7-02W' : 'R7-02'}</div>
            <div style={{ fontSize: 9.5, color: 'var(--slate-500)', lineHeight: 1.5 }}>スキャン読み取り対応様式</div>
          </div>
          <div style={{ fontSize: 26, fontWeight: 700, letterSpacing: '0.04em', marginTop: 7 }}>{sheetEra(state)} 体力測定 記録用紙</div>
          <div style={{ fontSize: 13.5, color: 'var(--slate-600)', marginTop: 2 }}>{p.muniVenue} · 測定日 <span className="t-num">{p.dateLabel}</span></div>
        </div>
        <div style={{ color: 'var(--danger-500)', paddingTop: 2, flexShrink: 0 }}>
          <div style={{ fontSize: 15.5, fontWeight: 900, letterSpacing: '0.04em', textAlign: 'right' }}>【スタッフ記入用】</div>
          <div style={{ marginTop: 9, display: 'flex', flexDirection: 'column', gap: 8, fontSize: 12, fontWeight: 600 }}>
            {[['ペースメーカー', '（ 有 ・ 無 ）'], ['人工骨 等', '（ 有 ・ 無 ）'], ['体組成計', '（ 済 ・ 不可 ）']].map(([lb, opts]) => (
              <div key={lb} style={{ display: 'flex', alignItems: 'flex-end', gap: 4 }}>
                <span style={{ width: 104 }}>・{lb}</span>
                <span style={{ letterSpacing: '0.02em' }}>{opts}</span>
                <span style={{ width: 54, borderBottom: '1px solid var(--danger-500)' }} />
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* 基本情報(ID・氏名は左にまとめる) */}
      <div style={{ display: 'grid', gridTemplateColumns: '1.5fr 1fr', border: '2px solid var(--slate-900)', marginTop: 11 }}>
        <div style={{ borderRight: '1px solid var(--slate-900)' }}>
          <div style={{ display: 'grid', gridTemplateColumns: '96px 1fr', borderBottom: '1px solid var(--slate-300)' }}>
            <div style={{ padding: '6px 10px', background: 'var(--slate-50)', borderRight: '1px solid var(--slate-300)', fontSize: 12.5, letterSpacing: '0.06em', color: 'var(--slate-600)', display: 'flex', alignItems: 'center' }}>参加者 ID</div>
            <div style={{ padding: '6px 10px 5px' }}>
              <div style={{ display: 'flex', gap: 4 }}>
                {p.uidDigits.map((dg, i) => (
                  <div key={i} className="t-num" style={{ width: 28, height: 34, border: '2px solid #000', display: 'grid', placeItems: 'center', fontSize: 19, fontWeight: 700 }}>{dg}</div>
                ))}
              </div>
              <div style={{ display: 'flex', gap: 1, marginTop: 4 }}>
                {p.strip.map((bg, i) => (
                  <div key={i} style={{ width: 7, height: 9, border: '0.5px solid var(--slate-300)', background: bg }} />
                ))}
              </div>
            </div>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '96px 1fr' }}>
            <div style={{ padding: '6px 8px', background: 'var(--slate-50)', borderRight: '1px solid var(--slate-300)', color: 'var(--slate-600)', display: 'flex', flexDirection: 'column', justifyContent: 'center', lineHeight: 1.5, whiteSpace: 'nowrap' }}>
              <span style={{ fontSize: 12.5, letterSpacing: '0.06em' }}>氏名</span>
              <span style={{ fontSize: 10.5 }}>（ふりがな）</span>
            </div>
            <div style={{ padding: '4px 10px 7px' }}>
              <span style={{ fontSize: 12.5, color: 'var(--slate-500)' }}>{p.kana ? '（' + p.kana + '）' : ''}</span><br />
              <span style={{ fontSize: 23, fontWeight: 700 }}>{p.name}</span>
            </div>
          </div>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: '1.15fr 0.55fr 0.5fr 0.9fr', gridTemplateRows: 'auto 1fr' }}>
          <div style={{ ...CELL_LABEL, borderRight: '1px solid var(--slate-300)' }}>生年月日</div>
          <div style={{ ...CELL_LABEL, borderRight: '1px solid var(--slate-300)' }}>年齢</div>
          <div style={{ ...CELL_LABEL, borderRight: '1px solid var(--slate-300)' }}>性別</div>
          <div style={CELL_LABEL}>{wardLabel()}</div>
          <div className="t-num" style={{ padding: '8px 10px', borderRight: '1px solid var(--slate-300)', alignSelf: 'center', fontSize: 17 }}>{p.birth}</div>
          <div className="t-num" style={{ padding: '8px 10px', borderRight: '1px solid var(--slate-300)', alignSelf: 'center', fontSize: 17 }}>{p.age}</div>
          <div style={{ padding: '8px 10px', borderRight: '1px solid var(--slate-300)', alignSelf: 'center', fontSize: 17 }}>{p.sex}</div>
          <div style={{ padding: '8px 10px', alignSelf: 'center', fontSize: p.ward.length > 5 ? 12.5 : 15, lineHeight: 1.3 }}>{p.ward}</div>
        </div>
      </div>

      {/* 記入欄。OCR の読み取り品質を最大化するための列配置:
          ・下書き(①②)は項目名より左 → ラベルの右にある手書き数字を値と誤ペアリングする事故と、
            座標フォールバック(ラベルより右だけを探す)の誤検出の両方を構造的に防ぐ
          ・記入枠は項目名の直後に隣接 → Form Parser のラベル:値ペアリングが効きやすい
          ・訂正欄は右端 → 訂正値は行内の最も右の数字クラスタとして正しく読まれる */}
      <div style={{ marginTop: 11, borderTop: '2px solid var(--slate-900)', paddingTop: 2 }}>
        <div style={{ display: 'grid', gridTemplateColumns: '140px 170px auto 44px 1fr', gap: 10, padding: '4px 0 3px', borderBottom: '1px solid #000', fontSize: 12.5, letterSpacing: '0.06em', color: 'var(--slate-600)', alignItems: 'end' }}>
          <div>下書き（メモ）</div>
          <div>測定項目</div>
          <div>記入枠</div>
          <div>単位</div>
          <div style={{ textAlign: 'right' }}>訂正欄</div>
        </div>
        {p.rows.map(r => (
          <div key={r.id} style={{ display: 'grid', gridTemplateColumns: '140px 170px auto 44px 1fr', gap: 10, padding: '5px 0', borderBottom: '1px solid var(--slate-200)', alignItems: 'center' }}>
            {/* 2 回測定の項目は下書きスペース(①は線の上・②は線の下に書く。線は 1 本だけ) */}
            {r.draft ? (
              <div style={{ display: 'flex', flexDirection: 'column', paddingRight: 10, alignSelf: 'center' }}>
                <div style={{ display: 'flex', alignItems: 'flex-end', borderBottom: '1px solid var(--slate-300)' }}>
                  <span style={{ fontSize: 11, color: 'var(--slate-500)', lineHeight: 1, padding: '0 0 2px 2px' }}>①</span>
                  <span style={{ flex: 1, height: 16 }} />
                </div>
                <div style={{ display: 'flex', alignItems: 'flex-start' }}>
                  <span style={{ fontSize: 11, color: 'var(--slate-500)', lineHeight: 1, padding: '3px 0 0 2px' }}>②</span>
                  <span style={{ flex: 1, height: 16 }} />
                </div>
              </div>
            ) : <div />}
            <div style={{ fontSize: 20, fontWeight: 600, whiteSpace: 'nowrap' }}>{r.label}</div>
            <div style={{ display: 'flex', gap: 6, alignItems: 'flex-end' }}>
              {r.boxes.map((bx, i) => bx.d
                ? (
                  // 枠内は空欄のままにする(ガイド数字を印字すると OCR が読み取ってしまう)。枠線は純黒でコントラスト最大に
                  <div key={i} style={{ width: 38, height: 46, border: '2.5px solid #000', borderRadius: 2, background: '#fff' }} />
                )
                : <div key={i} style={{ fontSize: 24, fontWeight: 900, color: '#000', paddingBottom: 2, width: 12, textAlign: 'center' }}>.</div>
              )}
            </div>
            <div style={{ fontSize: 15, color: 'var(--slate-600)' }}>{r.unit}</div>
            {/* 訂正時の書き直し欄(右端。二重線で消してここに書く) */}
            <div />
          </div>
        ))}
      </div>

      <div style={{ flex: 1 }} />

      {/* スタッフ向け注意事項(注意事項は全て下にまとめる) */}
      <div style={{ marginTop: 10 }}>
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, borderBottom: '2.5px solid var(--brand-500)', paddingBottom: 3 }}>
          <span style={{ fontSize: 13.5, fontWeight: 700, letterSpacing: '0.06em', color: 'var(--danger-500)' }}>スタッフ向け注意事項</span>
          <span style={{ flex: 1 }} />
          <span className="t-num" style={{ fontSize: 10, color: 'var(--slate-500)' }}>{p.pageNo} / {p.total}</span>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: '1.05fr 1fr', gap: 26, marginTop: 9 }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 10 }}>
              <span style={{ fontSize: 13.5, fontWeight: 700 }}>【記入について】</span>
              <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--danger-500)' }}>※必ず<span style={{ textDecoration: 'underline' }}>マッキー</span>を使用</span>
            </div>
            {/* 訂正例: 二重線で消して右の余白に書き直す。数字は皆が真似して書くため太字ゴシックで */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 7 }}>
              <div style={{ position: 'relative', display: 'flex', gap: 3, alignItems: 'flex-end' }}>
                {['2', '4'].map((d, i) => (
                  <div key={i} style={{ width: 25, height: 31, border: '1.5px solid var(--slate-800)', borderRadius: 2, display: 'grid', placeItems: 'center' }}>
                    <span style={{ fontSize: 17, fontWeight: 900, color: 'var(--slate-800)' }}>{d}</span>
                  </div>
                ))}
                <div style={{ fontSize: 13, fontWeight: 900, paddingBottom: 1 }}>.</div>
                <div style={{ width: 25, height: 31, border: '1.5px solid var(--slate-800)', borderRadius: 2, display: 'grid', placeItems: 'center' }}>
                  <span style={{ fontSize: 17, fontWeight: 900, color: 'var(--slate-800)' }}>5</span>
                </div>
                <div style={{ position: 'absolute', left: -4, right: -4, top: '44%', height: 5, borderTop: '1.5px solid var(--slate-800)', borderBottom: '1.5px solid var(--slate-800)' }} />
              </div>
              <span style={{ fontSize: 20, fontWeight: 900, color: 'var(--slate-900)' }}>25.0</span>
            </div>
            <div style={{ fontSize: 11, lineHeight: 1.6, marginTop: 6, color: 'var(--slate-800)' }}>
              ①太枠の中に 1 マス 1 桁ではっきりと記入（枠線に触れない大きさで）。<br />
              ②途中の計測値は左の下書き欄へ。太枠には確定値のみを記入。<br />
              ③訂正時は二重線を引き、右端の訂正欄に書き直す。<br />
              ④未実施の項目は空欄のままに。
            </div>
          </div>
          <div>
            <div style={{ fontSize: 13.5, fontWeight: 700 }}>【体組成計について】</div>
            <div style={{ fontSize: 11, lineHeight: 1.65, color: 'var(--danger-600)', marginTop: 7 }}>
              ペースメーカー・心電計・人工肺などの医療用電子機器を装着していると測定が出来ません。<br />
              また、体内に人工骨や金属プレートが入っている場合は、金属は電気を通しやすいため、実際の体水分量や筋肉量と異なる結果（誤差）が出ることがあります。
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

/* ==== 基本チェックリスト 問診票(様式 R7-03) ====================================
   嘉島町が全員へ郵送するため、個人情報(ID・氏名)は刷らない全員共通の様式。
   ID・氏名は当日受付で印刷済みシール(38.1×21.2mm)を右上の破線枠に貼る運用
   (郵送の宛名合わせ作業を無くし、手書き氏名の旧字体が読めない問題も回避する)。
   ・後期高齢者向けに設問・選択肢は 16pt(≒21.3px)以上。ロゴは載せない(文字を優先)
   ・16pt では A4 片面に 26 問が収まらないため、両面印刷前提の 2 ページ構成(用紙 1 枚)
   ・回答はマークシート式(「はい」「いいえ」を印字した楕円を塗りつぶす)。
     ○囲みは Form Parser が構造化できない。塗りつぶしは四隅マーカー基準の
     位置照合(濃度判定)で読み取れるため、回答欄は全行で同じ x 位置に揃える
   ・BMI 項目(基本チェックリスト No.12)は測定値から自動判定するため載せず連番を振り直す */
const KCL_PRINT_QS = KCL_QUESTIONS.filter(q => !q.derived)
const EXERCISE_QS = [
  '週1回程度の定期的な運動・スポーツをしていますか',
  '自宅や自宅外で、ストレッチや筋トレなどの運動を週1回以上は行なっていますか',
]
// おもて面は 13 問まで(長文設問の折り返しを見込んだ配分)。残りとうら面に運動習慣。
const KCL_PAGE1_COUNT = 13
const circled = (n) => n <= 20 ? String.fromCharCode(0x245F + n) : String.fromCharCode(0x3251 + n - 21)

/* マークシート方式の回答欄。列見出し(はい/いいえ)をセクション上部に隣接して置き、
   各設問行にはその真下に空の楕円だけを並べる(試験のマークシートと同じ構成)。
   列の x 位置を全行・全ページで固定し、読み取りは四隅マーカー基準の濃度判定で行う。 */
const KCL_BUBBLE_W = 54  // 回答列のセル幅(はい/いいえの列見出しと楕円の中心を揃える基準)
const KCL_BUBBLE_GAP = 20
// 楕円本体はマークシート定番の縦長(22×30)。セルの中央に置いて列位置を固定する
function KclBubble({ filled, mark }) {
  return (
    <span style={{ width: KCL_BUBBLE_W, display: 'grid', placeItems: 'center', flexShrink: 0 }}>
      {/* data-kcl は読み取り用の座標表(kcllayout.js)を実測するための目印 */}
      <span data-kcl={mark} style={{ width: 15, height: 21, border: '2px solid #000', borderRadius: 999, background: filled ? '#000' : '#fff', display: 'inline-block' }} />
    </span>
  )
}
// 回答 2 列(はい/いいえ)を同じ x 位置で並べる共通ラッパ
function KclAnsCols({ children }) {
  return <div style={{ display: 'flex', gap: KCL_BUBBLE_GAP, justifyContent: 'flex-end', paddingRight: 6, alignItems: 'center' }}>{children}</div>
}

function KclRow({ no, text, qkey }) {
  return (
    <div style={{ display: 'grid', gridTemplateColumns: '34px 1fr 152px', gap: 8, alignItems: 'center', padding: '4px 0', borderBottom: '1px solid #000' }}>
      <div style={{ fontSize: 20, fontWeight: 700, lineHeight: 1.3 }}>{circled(no)}</div>
      <div style={{ fontSize: 21.5, lineHeight: 1.3 }}>{text}</div>
      <KclAnsCols>
        <KclBubble mark={qkey ? `${qkey}:yes` : undefined} />
        <KclBubble mark={qkey ? `${qkey}:no` : undefined} />
      </KclAnsCols>
    </div>
  )
}

// 悪い例のミニ楕円(線・レ点・中黒・○囲み・はみ出し・うすい)。白黒コピーでも成立するよう黒のみで描く
function BadMark({ kind, label }) {
  return (
    <span style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6 }}>
      <span style={{ position: 'relative', width: 15, height: 21, border: '2px solid #000', borderRadius: 999, display: 'grid', placeItems: 'center', background: kind === 'thin' ? '#bbb' : kind === 'over' ? '#000' : '#fff' }}>
        {kind === 'line' && <span style={{ position: 'absolute', left: -2, right: -2, top: '46%', borderTop: '2px solid #000', transform: 'rotate(-55deg)' }} />}
        {kind === 'check' && <span style={{ fontSize: 12, fontWeight: 900, lineHeight: 1 }}>✓</span>}
        {kind === 'dot' && <span style={{ width: 6, height: 6, borderRadius: '50%', background: '#000' }} />}
        {kind === 'circle' && <span style={{ position: 'absolute', inset: '-5px -5px', border: '2px solid #000', borderRadius: 999 }} />}
        {kind === 'over' && <span style={{ position: 'absolute', inset: '-4px -4px', background: '#000', borderRadius: 999 }} />}
      </span>
      <span style={{ fontSize: 12, fontWeight: 700, lineHeight: 1 }}>{label}</span>
    </span>
  )
}

// 記入例(良い例/悪い例)。おもて・うら両面に載せ、めくった後も書き方が分かるようにする
function KclExample() {
  return (
    <div style={{ border: '1.5px solid #000', marginTop: 8, display: 'grid', gridTemplateColumns: '92px 1fr' }}>
      <div style={{ borderRight: '1.5px solid #000', display: 'grid', placeItems: 'center', fontSize: 16, fontWeight: 700 }}>良い例</div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 14, padding: '5px 12px' }}>
        <span style={{ width: 15, height: 21, background: '#000', borderRadius: 999, flexShrink: 0 }} />
        <span style={{ fontSize: 14.5, fontWeight: 700 }}>わくの中を、すきまなく黒くぬりつぶす</span>
      </div>
      <div style={{ borderTop: '1.5px dashed #000', borderRight: '1.5px solid #000', display: 'grid', placeItems: 'center', fontSize: 16, fontWeight: 700 }}>悪い例</div>
      <div style={{ borderTop: '1.5px dashed #000', display: 'flex', alignItems: 'flex-start', gap: 18, padding: '9px 12px 5px' }}>
        <BadMark kind="line" label="線" />
        <BadMark kind="check" label="レ点" />
        <BadMark kind="dot" label="中黒" />
        <BadMark kind="circle" label="○囲み" />
        <BadMark kind="over" label="はみ出し" />
        <BadMark kind="thin" label="うすい" />
      </div>
    </div>
  )
}

function KclSectionHead({ title }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', padding: '3px 0 4px', borderBottom: '1px solid #000' }}>
      <span style={{ fontSize: 20, fontWeight: 700 }}>{title}</span>
      {/* 回答列の見出し。バブルと同じ幅・間隔で真上に隣接させる。
          data-kclhead は読み取り側の位置検算アンカーを実測するための目印(measure-kcl-layout.mjs) */}
      <KclAnsCols>
        <span data-kclhead="yes" style={{ width: KCL_BUBBLE_W, display: 'inline-flex', justifyContent: 'center', fontSize: 21, fontWeight: 700, lineHeight: 1.1, whiteSpace: 'nowrap' }}>はい</span>
        <span data-kclhead="no" style={{ width: KCL_BUBBLE_W, display: 'inline-flex', justifyContent: 'center', fontSize: 21, fontWeight: 700, lineHeight: 1.1, whiteSpace: 'nowrap' }}>いいえ</span>
      </KclAnsCols>
    </div>
  )
}

// 記入例の行(「はい」と答える場合の塗り方を、実際の回答行と同じ列位置で示す)
function KclExampleRow() {
  return (
    <div style={{ display: 'grid', gridTemplateColumns: '34px 1fr 152px', gap: 8, alignItems: 'center', padding: '5px 0', borderBottom: '1px solid #000' }}>
      <div />
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <span style={{ background: '#000', color: '#fff', fontSize: 13, fontWeight: 700, padding: '2px 9px' }}>記入例</span>
        <span style={{ fontSize: 16, fontWeight: 600 }}>「はい」と答えるとき</span>
      </div>
      <KclAnsCols><KclBubble filled mark="example:yes" /><KclBubble mark="example:no" /></KclAnsCols>
    </div>
  )
}

// 当日受付用の空欄 ID 表(採番後に受付で手書きする)
const BLANK_P = { uidDigits: ['', '', '', '', ''], strip: Array.from({ length: 20 }, () => 'transparent'), name: '', kana: '' }

// 県提出スタイル用: 参加者 ID・氏名を印字(記録用紙と同じ罫線テーブル構成で既存の OCR ペアリングが効く)
function KclIdTable({ p }) {
  return (
    <div style={{ border: '2px solid #000', flexShrink: 0, width: 236 }}>
      <div style={{ display: 'grid', gridTemplateColumns: '72px 1fr', borderBottom: '1px solid #000' }}>
        <div style={{ padding: '5px 8px', borderRight: '1px solid #000', fontSize: 11.5, letterSpacing: '0.04em', display: 'flex', alignItems: 'center' }}>参加者 ID</div>
        <div style={{ padding: '5px 8px 4px' }}>
          <div style={{ display: 'flex', gap: 3 }}>
            {p.uidDigits.map((dg, i) => (
              <div key={i} className="t-num" style={{ width: 24, height: 30, border: '2px solid #000', display: 'grid', placeItems: 'center', fontSize: 16, fontWeight: 700 }}>{dg}</div>
            ))}
          </div>
          <div style={{ display: 'flex', gap: 1, marginTop: 3 }}>
            {p.strip.map((bg, i) => (
              <div key={i} style={{ width: 6, height: 8, border: '0.5px solid #999', background: bg }} />
            ))}
          </div>
        </div>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: '72px 1fr' }}>
        <div style={{ padding: '5px 8px', borderRight: '1px solid #000', fontSize: 11.5, letterSpacing: '0.04em', display: 'flex', alignItems: 'center' }}>氏名</div>
        <div style={{ padding: '3px 8px 5px' }}>
          <span style={{ fontSize: 10.5, color: '#444' }}>{p.kana ? '（' + p.kana + '）' : ''}</span><br />
          <span style={{ fontSize: 17, fontWeight: 700 }}>{p.name}</span>
        </div>
      </div>
    </div>
  )
}

// おもて面: タイトル・ID 欄・記入例・設問 1〜13。
// p を渡すと ID・氏名を印字する県提出スタイル、無しなら全員共通のシール運用スタイル。
function KclPageFront({ p, walkIn }) {
  const { state } = useStore()
  return (
    <div className="pdf-page" style={{ padding: '40px 48px 34px' }}>
      <Markers />
      {/* 当日受付用の識別マーク(記録用紙 R7-02W と共通の◆) */}
      {walkIn && <div style={{ position: 'absolute', right: 56, bottom: 32, width: 13, height: 13, background: 'var(--slate-900)', transform: 'rotate(45deg)' }} />}
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 14 }}>
        <div style={{ flex: 1 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <div style={{ fontSize: 10.5, border: '1px solid #000', padding: '2px 8px', fontWeight: 600 }}>様式 {walkIn ? 'R7-03W' : 'R7-03'}</div>
            <div style={{ fontSize: 9.5, color: '#444', lineHeight: 1.5 }}>スキャン読み取り対応様式</div>
          </div>
          {/* 印字スタイルは右の ID 表が広いぶんタイトルを少し縮めて 1 行に収める */}
          <div style={{ fontSize: (p || walkIn) ? 23 : 26, fontWeight: 700, letterSpacing: '0.02em', marginTop: 8, whiteSpace: 'nowrap' }}>{sheetEra(state)} からだデータ測定会 問診票</div>
        </div>
        {(p || walkIn) ? <KclIdTable p={p || BLANK_P} /> : (
          /* ID・氏名シール貼付欄(シール 38.1×21.2mm + 貼りズレ余白 約2mm。
             回答楕円と誤認しないよう破線・受付スタッフが当日貼る) */
          <div style={{ width: 160, height: 92, border: '2px dashed #000', borderRadius: 4, flexShrink: 0, display: 'grid', placeItems: 'center', textAlign: 'center' }}>
            <div style={{ fontSize: 11.5, color: '#333', lineHeight: 1.6 }}>ID・氏名シール貼付欄<br />（受付で貼ります）</div>
          </div>
        )}
      </div>

      <div style={{ border: '2px solid #000', padding: '7px 12px', marginTop: 9, lineHeight: 1.5 }}>
        <span style={{ fontSize: 21, fontWeight: 700 }}>事前にご記入のうえ、測定<span style={{ textDecoration: 'underline' }}>当日</span>に受付へお渡しください。</span><br />
        <span style={{ fontSize: 16.5, fontWeight: 700, textDecoration: 'underline' }}>あてはまる方（はい・いいえ）を、濃いペンで黒くぬりつぶしてください。</span><br />
        {walkIn
          ? <span style={{ fontSize: 16.5, fontWeight: 600 }}>氏名とふりがなを、右上のわくにご記入ください（ID は受付で書きます）。</span>
          : p
          ? <span style={{ fontSize: 16.5, fontWeight: 600 }}>ID・氏名は印字済みです（ご自身で書く必要はありません）。</span>
          : <span style={{ fontSize: 16.5, fontWeight: 600 }}>ID・氏名を書く必要はありません（受付でシールを貼ります）。</span>}
      </div>

      <KclExample />

      <div style={{ marginTop: 8 }}>
        <KclSectionHead title="【基本チェックリスト】" />
        <KclExampleRow />
        {KCL_PRINT_QS.slice(0, KCL_PAGE1_COUNT).map((q, i) => <KclRow key={q.no} qkey={q.no} no={i + 1} text={q.text} />)}
      </div>

      <div style={{ flex: 1 }} />

      <div style={{ paddingTop: 6, display: 'flex', alignItems: 'baseline', gap: 10 }}>
        <span style={{ flex: 1 }} />
        <span style={{ fontSize: 20, fontWeight: 700 }}>うら面につづきます ➡</span>
        <span style={{ flex: 1 }} />
        <span className="t-num" style={{ fontSize: 10, color: '#555' }}>1 / 2</span>
      </div>
    </div>
  )
}

// うら面: 設問 14〜24・運動習慣・結びの一文
function KclPageBack({ p, walkIn }) {
  return (
    <div className="pdf-page" style={{ padding: '40px 48px 34px' }}>
      <Markers />
      {walkIn && <div style={{ position: 'absolute', right: 56, bottom: 32, width: 13, height: 13, background: 'var(--slate-900)', transform: 'rotate(45deg)' }} />}
      {/* うら面にも ID・氏名を表示(面ごとにスキャンしても誰の用紙か判別できるように) */}
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 14 }}>
        <div style={{ flex: 1 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <div style={{ fontSize: 10.5, border: '1px solid #000', padding: '2px 8px', fontWeight: 600 }}>様式 {walkIn ? 'R7-03W' : 'R7-03'}</div>
            <span style={{ fontSize: 20, fontWeight: 700, letterSpacing: '0.03em' }}>問診票（うら面・つづき）</span>
          </div>
        </div>
        {(p || walkIn) ? <KclIdTable p={p || BLANK_P} /> : (
          <div style={{ width: 160, height: 92, border: '2px dashed #000', borderRadius: 4, flexShrink: 0, display: 'grid', placeItems: 'center', textAlign: 'center' }}>
            <div style={{ fontSize: 11.5, color: '#333', lineHeight: 1.6 }}>ID・氏名シール貼付欄<br />（うら面にも貼ります）</div>
          </div>
        )}
      </div>

      

      <div style={{ marginTop: 8 }}>
        <KclSectionHead title="【基本チェックリスト（つづき）】" />
        {KCL_PRINT_QS.slice(KCL_PAGE1_COUNT).map((q, i) => <KclRow key={q.no} qkey={q.no} no={KCL_PAGE1_COUNT + i + 1} text={q.text} />)}
      </div>

      <div style={{ marginTop: 10 }}>
        <KclSectionHead title="【運動習慣について】" />
        {EXERCISE_QS.map((t, i) => <KclRow key={i} qkey={`ex${i + 1}`} no={i + 1} text={t} />)}
      </div>

      <div style={{ flex: 1 }} />

      <div style={{ textAlign: 'center', fontSize: 21, fontWeight: 700, lineHeight: 1.5 }}>
        ご回答ありがとうございました。<br />当日はこの用紙を<span style={{ textDecoration: 'underline' }}>忘れずにお持ちください</span>。
      </div>
      <div style={{ marginTop: 8, paddingTop: 5, display: 'flex' }}>
        <span style={{ flex: 1 }} />
        <span className="t-num" style={{ fontSize: 10, color: '#555' }}>2 / 2</span>
      </div>
    </div>
  )
}

export default function SheetMaker() {
  const { state, set } = useStore()
  const kind = state.shKind || 'meas'
  // 問診票の ID・氏名: シール運用(全員共通・介護予防健診) / 用紙に印字(1 名 1 枚・県提出用)
  const kclId = state.shKclId || 'seal'
  const perUser = kind === 'meas' || (kind === 'kcl' && kclId === 'print')
  const walkN = state.shWalkN || 5
  const isWalk = kind === 'walkin' || kind === 'walkinKcl'
  const evs = allEvents(state).filter(e => e.kind === 'meas' && e.code && D.fiscalYearOfDate(e.date) >= D.CUR).sort((a, b) => a.date.localeCompare(b.date))
  const defEv = evs.find(e => e.date >= D.TODAY) || evs[0]
  const evKey = state.shEvent || (defEv ? defEv.code + '@' + defEv.date : '')
  const code = +evKey.split('@')[0]
  const ev = evs.find(e => e.code === code && e.date === evKey.split('@')[1])
  // 「市町村から選ぶ」用: 選択中の市町村と、その市町村に属する行政区の選択肢
  const mu = allMunis(state).find(x => x.id === state.shMuni) || D.MUNIS[0]
  const muniUsers = D.users.filter(u => u.muni === mu.id)
  const wardOpts = distinct(muniUsers.map(u => u.venueName))
  const ward = state.shWard || 'all'
  let parts, venue, muni, dateLabel
  if (state.shMode === 'muni') {
    parts = muniUsers.filter(u => ward === 'all' || u.venueName === ward)
    venue = ward === 'all' ? '' : ward; muni = mu.name; dateLabel = ''
  } else {
    parts = ev ? D.users.filter(u => u.venueCode === ev.code) : []
    venue = ev ? ev.venue : ''; muni = ev ? ev.muni : ''; dateLabel = ev ? ev.date : ''
  }
  parts = parts.slice().sort((a, b) => a.kana.localeCompare(b.kana, 'ja'))

  const mk = (u, i, total) => ({
    pageNo: i + 1, total,
    uid: u ? u.id : '', uidDigits: u ? digitsOf(u.id) : ['', '', '', '', ''],
    strip: u ? stripOf(u.id) : Array.from({ length: 20 }, () => 'transparent'),
    name: u ? u.name : '', kana: u ? u.kana : '',
    birth: u ? u.birthDate : '', age: u && u.age != null ? String(u.age) : '', sex: u ? u.sexLabel : '',
    ward: u ? (u.venueName || '') : '',
    muniVenue: (muni || '') + (venue ? ' · ' + venue : ''), dateLabel: dateLabel || '　　　/　　/　　',
    rows: sheetRowsFor(),
  })
  /* ★2026-10-13 現場報告
       「motionの用紙印刷ですが、最大30枚までしか出力できないようです。
         10/16測定が36名予定で、6名が出力できてない状態です。
         他に30以上の場所が3箇所あります。今後他の自治体に持っていく際、
         30以上出力するケースは出てくる可能性もありそうです！」

     これまで `parts.slice(0, Math.max(0, 30 - state.shBlank))` と書いてあり、
     **31人目から黙って切り捨てて**いた（警告も出さない）。
     左の欄には「対象 36 名」と出るのに、下は「30 枚」。
     用紙が足りないことは、刷ってから数えないと分からなかった。

     → 人数の上限を外す。全員ぶん出す。
     ★代わりに「何枚になるか」を下に出している（total）。
       誤って何百枚も刷る事故は、黙って切るのではなく枚数を見せて防ぐ。 */
  /* ★2026-10-13 ユーザー確定「印刷枚数は選択できるようにしておいてください」。
       既定は「全員」。上限は無い。
       枚数を選ぶと、五十音順の先頭からその人数だけ刷る（続きは次回に回せる）。
       ★shLimit = 0 が「全員」。人数より大きい数を選んでも全員で止まる。 */
  const limitN = Number(state.shLimit) || 0
  const withBlanks = limitN > 0 ? parts.slice(0, limitN) : parts
  const total = withBlanks.length + state.shBlank
  const pages = withBlanks.map((u, i) => mk(u, i, total)).concat(Array.from({ length: state.shBlank }, (_, j) => mk(null, withBlanks.length + j, total)))

  return (
    <div className="print-screen panel-screen" style={{ display: 'grid', gridTemplateColumns: '300px 1fr', height: '100%', minHeight: 0 }}>
      {/* 設定パネル */}
      <div className="noprint side-panel" style={{ background: 'var(--bg-surface)', borderRight: '1px solid var(--border-default)', overflowY: 'auto', padding: 20, display: 'flex', flexDirection: 'column', gap: 18 }}>
        <div>
          <Overline style={{ marginBottom: 8 }}>用紙の種類</Overline>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <RadioCard on={kind === 'meas'} label="体力測定 記録用紙" desc="測定値を記入する用紙（様式 R7-02）" onClick={() => set({ shKind: 'meas' })} />
            <RadioCard on={kind === 'kcl'} label="基本チェックリスト 問診票" desc="マークシート式の問診票（様式 R7-03）" onClick={() => set({ shKind: 'kcl' })} />
            <RadioCard on={kind === 'walkin'} label="当日受付用 記録用紙" desc="台帳未登録の当日参加者用（様式 R7-02W）" onClick={() => set({ shKind: 'walkin' })} />
            <RadioCard on={kind === 'walkinKcl'} label="当日受付用 問診票" desc="氏名手書きのマークシート式（様式 R7-03W）" onClick={() => set({ shKind: 'walkinKcl' })} />
          </div>
        </div>
        <div>
          <Overline style={{ marginBottom: 8 }}>用紙の年度</Overline>
          {(() => {
            const now = D.fiscalEraNum()
            const cur = state.shEra || now
            return (
              <Select value={String(cur)} onChange={(e) => set({ shEra: +e.target.value })}
                options={[now - 1, now, now + 1].concat(cur < now - 1 || cur > now + 1 ? [cur] : []).sort((a, b) => a - b)
                  .map(n => ({ v: String(n), l: `令和${n}年度${n === now ? '（今年度）' : ''}` }))} style={{ width: '100%' }} />
            )
          })()}
          <div style={{ fontSize: 11.5, color: 'var(--fg-3)', marginTop: 6, lineHeight: 1.6 }}>
            用紙の題に印字される年度です（4月に自動で切り替わります）。様式番号（R7-02 等）は読み取りの目印のため年度が変わっても固定です。
          </div>
        </div>
        {isWalk && (
          <div>
            <Overline style={{ marginBottom: 8 }}>人数分</Overline>
            <Select value={String(walkN)} onChange={(e) => set({ shWalkN: +e.target.value })}
              options={[{ v: '3', l: '3 名分' }, { v: '5', l: '5 名分' }, { v: '10', l: '10 名分' }, { v: '20', l: '20 名分' }]} style={{ width: '100%' }} />
            <div style={{ fontSize: 12, color: 'var(--fg-2)', lineHeight: 1.7, marginTop: 10 }}>
              台帳に登録の無い当日受付（台帳未登録）の方専用の用紙です。
              ID は空欄のまま、氏名・ふりがな等を受付で手書きします。<br />
              様式番号 <b>{kind === 'walkin' ? 'R7-02W' : 'R7-03W'}</b> と右下の小さな <b>◆</b> が当日受付の識別マークで、
              スキャンすると通常の取り込みではなく<b>「当日受付 取り込み」</b>に自動で振り分けられます。
            </div>
          </div>
        )}
        {kind === 'kcl' && (
          <div>
            <Overline style={{ marginBottom: 8 }}>ID・氏名の表示</Overline>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <RadioCard on={kclId === 'seal'} label="シール運用（全員共通）" desc="右上に貼付欄を印刷。受付でシールを貼る" onClick={() => set({ shKclId: 'seal' })} />
              <RadioCard on={kclId === 'print'} label="用紙に印字（1名1枚）" desc="参加者ごとに ID・氏名を印字（県提出用など）" onClick={() => set({ shKclId: 'print' })} />
            </div>
          </div>
        )}
        {kind === 'kcl' && kclId === 'seal' && (
          <div>
            <Overline style={{ marginBottom: 8 }}>この様式について</Overline>
            <div style={{ fontSize: 12, color: 'var(--fg-2)', lineHeight: 1.7 }}>
              ID・氏名を刷らない<b>全員共通</b>の様式です（嘉島町がそのまま郵送できます）。
              必要部数はプリンタの部数で指定してください。<br />
              2 ページ構成のため<b>両面印刷（長辺とじ）</b>で 1 枚に収まります。<br />
              ID・氏名は当日受付で、右上の破線枠にシール（38.1 × 21.2mm）を貼ります。
            </div>
          </div>
        )}
        {perUser && (
        <div>
          <Overline style={{ marginBottom: 8 }}>作成対象</Overline>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <RadioCard on={state.shMode === 'event'} label="測定会から選ぶ" desc="会場の参加者全員分を作成" onClick={() => set({ shMode: 'event' })} />
            <RadioCard on={state.shMode === 'muni'} label="市町村から選ぶ" desc="市町村の登録者全員分を作成" onClick={() => set({ shMode: 'muni' })} />
          </div>
        </div>
        )}
        {perUser && state.shMode === 'event' && (
          <div>
            <Overline style={{ marginBottom: 8 }}>測定会</Overline>
            <Select value={evKey} onChange={(e) => set({ shEvent: e.target.value })}
              options={evs.map(e => ({ v: e.code + '@' + e.date, l: mdw(e.date) + ' ' + e.muni + ' ' + e.venue }))} style={{ width: '100%' }} />
            <div style={{ fontSize: 12, color: 'var(--fg-3)', marginTop: 8 }}>会場の参加者 <span className="t-num" style={{ fontWeight: 600, color: 'var(--fg-1)' }}>{parts.length}</span> 名（五十音順）</div>
          </div>
        )}
        {perUser && state.shMode === 'muni' && (
          <div>
            <Overline style={{ marginBottom: 8 }}>市町村</Overline>
            <Select value={state.shMuni} onChange={(e) => set({ shMuni: e.target.value, shWard: 'all' })} options={D.MUNIS.map(m => ({ v: m.id, l: m.name }))} style={{ width: '100%' }} />
            <div style={{ fontSize: 12, color: 'var(--fg-3)', marginTop: 8 }}>登録者 <span className="t-num" style={{ fontWeight: 600, color: 'var(--fg-1)' }}>{muniUsers.length}</span> 名</div>
          </div>
        )}
        {perUser && state.shMode === 'muni' && wardOpts.length > 0 && (
          <div>
            <Overline style={{ marginBottom: 8 }}>{wardLabel()}</Overline>
            <Select value={ward} onChange={(e) => set({ shWard: e.target.value })}
              options={[{ v: 'all', l: 'すべての' + wardLabel() }].concat(wardOpts.map(w => ({ v: w, l: w })))} style={{ width: '100%' }} />
            <div style={{ fontSize: 12, color: 'var(--fg-3)', marginTop: 8 }}>{ward === 'all' ? '全' + wardLabel() : ward} · 対象 <span className="t-num" style={{ fontWeight: 600, color: 'var(--fg-1)' }}>{parts.length}</span> 名（五十音順）</div>
          </div>
        )}
        {perUser && (
        <div>
          {/* ★2026-10-13 ユーザー確定「印刷枚数は選択できるようにしておいてください」。
                既定は全員。30枚で切り捨てていたのをやめた代わりに、
                刷る人数を自分で決められるようにする。 */}
          <Overline style={{ marginBottom: 8 }}>刷る人数</Overline>
          <Select value={String(state.shLimit || 0)} onChange={(e) => set({ shLimit: +e.target.value })}
            options={[{ v: '0', l: '全員（' + parts.length + ' 名）' }]
              .concat([10, 20, 30, 40, 50, 60, 80, 100]
                .filter(n => n < parts.length)
                .map(n => ({ v: String(n), l: '先頭から ' + n + ' 名' })))}
            style={{ width: '100%' }} />
          <div style={{ fontSize: 11.5, color: 'var(--fg-3)', marginTop: 8, lineHeight: 1.6 }}>
            五十音順の先頭から刷ります。{limitN > 0 && parts.length > limitN
              ? <b>残り {parts.length - limitN} 名は刷られません</b>
              : '全員ぶん刷ります'}
          </div>
        </div>
        )}
        {perUser && (
        <div>
          <Overline style={{ marginBottom: 8 }}>予備の空欄用紙</Overline>
          <Select value={String(state.shBlank)} onChange={(e) => set({ shBlank: +e.target.value })}
            options={[{ v: '0', l: '追加しない' }, { v: '3', l: '3 枚追加' }, { v: '5', l: '5 枚追加' }, { v: '10', l: '10 枚追加' }]} style={{ width: '100%' }} />
          <div style={{ fontSize: 11.5, color: 'var(--fg-3)', marginTop: 8, lineHeight: 1.6 }}>当日の新規参加の方用に、氏名・ID が空欄の用紙を末尾に追加します</div>
        </div>
        )}
        <div style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ fontSize: 12.5, color: 'var(--fg-2)' }}>
            {isWalk
              ? <><span className="t-num" style={{ fontSize: 16, fontWeight: 700, color: 'var(--fg-1)' }}>{walkN}</span> 名分 · {kind === 'walkin' ? '記録用紙' : '問診票（両面で 1 枚）'} · 当日受付用</>
              : kind === 'kcl'
              ? (kclId === 'print'
                ? <><span className="t-num" style={{ fontSize: 16, fontWeight: 700, color: 'var(--fg-1)' }}>{total}</span> 名 · A4 縦 · <b>両面で 1 名 1 枚</b></>
                : <>2 ページ · A4 縦 · <b>両面で 1 枚</b> · 全員共通</>)
              : <><span className="t-num" style={{ fontSize: 16, fontWeight: 700, color: 'var(--fg-1)' }}>{total}</span> 枚 · A4 縦 · 1 名 1 枚</>}
          </div>
          <button className="btn btn-primary btn-lg" onClick={() => window.print()}>
            <Icon name="printer" size={17} strokeWidth={1.8} />
            印刷する
          </button>
          <div style={{ fontSize: 11.5, color: 'var(--fg-3)', lineHeight: 1.6 }}>
            {isWalk
              ? '氏名はできるだけ丁寧に、ふりがなも必ず記入してもらってください（読み取り後の登録で使います）。'
              : kind === 'kcl'
              ? (kclId === 'print'
                ? '両面印刷（長辺とじ）で 1 名 1 枚になります。ID・氏名は台帳から印字されるため、スキャン時にそのまま読み取れます。'
                : '受付で貼るシールには「参加者ID 12345」「氏名 ○○」のようにラベル語も一緒に印字すると、スキャン時にそのまま読み取れます。')
              : '四隅の黒マーカーと 1 マス 1 桁の記入枠が、スキャン時の位置合わせと数字認識の基準になります。'}
          </div>
        </div>
      </div>

      {/* プレビュー。問診票はシール運用なら全員共通の 2 ページ固定(部数はプリンタ側で指定)、
          印字スタイルなら 1 名につき おもて+うら の 2 ページ */}
      <div className="pdf-stage">
        <div className="pdf-pages">
          {kind === 'walkin'
            ? Array.from({ length: walkN }, (_, i) => <SheetPage key={i} p={mk(null, i, walkN)} walkIn />)
            : kind === 'walkinKcl'
            ? Array.from({ length: walkN }, (_, i) => i).flatMap(i =>
              [<KclPageFront key={'kf' + i} walkIn />, <KclPageBack key={'kb' + i} walkIn />])
            : kind === 'kcl'
            ? (kclId === 'print'
              ? pages.flatMap((p, i) => [<KclPageFront key={'f' + i} p={p} />, <KclPageBack key={'b' + i} p={p} />])
              : <><KclPageFront /><KclPageBack /></>)
            : pages.map((p, i) => <SheetPage key={i} p={p} />)}
        </div>
      </div>
    </div>
  )
}
