import { useRef, useState } from 'react'
import D from '../data/engine.js'
import { useStore, readCsvFile } from '../store.jsx'
import { importNormalized, dbEnabled } from '../lib/db.js'
import { Card, Select, Help } from '../ui/kit.jsx'
import { Icon } from '../ui/icons.jsx'
import { failText } from '../lib/errmsg.js'
import { withHold } from '../lib/idle.js'

const CSV_COLS = ['参加者ID', '氏名', 'かな（ふりがな）', '生年月日', '性別', '電話番号', '５ｍ通常歩行', '開眼片足立ち 右', '開眼片足立ち 左', '握力 右', '握力 左', 'TUG', '身長', '体重', 'SMI *', '骨格筋量 *', '体脂肪率 *', 'InBody点数 *']

function Rule({ n, children }) {
  return (
    <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
      <div className="t-num" style={{ width: 22, height: 22, borderRadius: '50%', background: 'var(--brand-50)', color: 'var(--brand-700)', display: 'grid', placeItems: 'center', fontSize: 11, fontWeight: 700, flexShrink: 0 }}>{n}</div>
      <div style={{ fontSize: 12.5, lineHeight: 1.6 }}>{children}</div>
    </div>
  )
}

export default function CsvImport() {
  const { state, set, showToast } = useStore()
  const fileRef = useRef(null)

  /* 過去データ(正規化 JSON)のブラウザ取り込み。
     etl スクリプト(functions/scripts/etl-*.py)の出力をそのままドラッグすると、
     内容の確認カードを出してから users / measurements へ投入する。
     ターミナルや gcloud を使わずに過去年度のデータを取り込むための経路。 */
  const [jsonImp, setJsonImp] = useState(null)   // { name, data, years: {年度: 人数} }
  const [jsonBusy, setJsonBusy] = useState(0)    // 0=確認待ち / >0=処理済み人数 / -1=完了

  const onJson = async (file) => {
    if (!dbEnabled()) { showToast('見本では過去データの取り込みは使えません'); return }
    let data
    try { data = JSON.parse(await file.text()) } catch { showToast('ファイルを読み込めませんでした。ファイルが壊れていないか確認してください'); return }
    if (!Array.isArray(data) || !data.some(u => u && u.id && u.name)) {
      showToast('過去データ取り込み用のファイルではないようです。ファイルを確認してください'); return
    }
    const years = {}
    for (const u of data) {
      for (const y of new Set([...Object.keys(u.meas || {}), ...Object.keys(u.kcl || {})])) years[y] = (years[y] || 0) + 1
    }
    setJsonImp({ name: file.name, data, years })
    setJsonBusy(0)
  }
  const runJson = withHold('import', async () => {
    setJsonBusy(1)
    try {
      const res = await importNormalized(jsonImp.data, (u) => setJsonBusy(u))
      setJsonBusy(-1)
      showToast(`取り込み完了: ${res.users} 名 / 測定 ${res.meas} 件。台帳を読み込み直します`)
      setTimeout(() => window.location.reload(), 1500)
    } catch (e) {
      setJsonBusy(0)
      showToast(failText('取り込みに失敗しました', e))
    }
  })

  const onFile = (file) => {
    if (!file) return
    if (/\.json$/i.test(file.name || '')) { onJson(file); return }
    readCsvFile({ file, state, set, showToast })
  }

  return (
    <div className="screen" style={{ maxWidth: 860 }}>
      <div
        onClick={() => fileRef.current?.click()}
        onDragOver={(e) => { e.preventDefault(); if (!state.csvDrag) set({ csvDrag: true }) }}
        onDragLeave={() => set({ csvDrag: false })}
        onDrop={(e) => { e.preventDefault(); set({ csvDrag: false }); onFile(e.dataTransfer.files && e.dataTransfer.files[0]) }}
        style={{
          background: state.csvDrag ? 'var(--brand-50)' : 'var(--bg-surface)',
          border: `2px dashed ${state.csvDrag ? 'var(--brand-500)' : 'var(--border-strong)'}`,
          borderRadius: 12, padding: '42px 24px 36px',
          display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10,
          cursor: 'pointer', textAlign: 'center',
          transition: 'background var(--dur-fast), border-color var(--dur-fast)',
        }}
      >
        <div style={{ width: 52, height: 52, borderRadius: 12, background: 'var(--brand-50)', color: 'var(--brand-600)', display: 'grid', placeItems: 'center' }}>
          <Icon name="file" size={26} />
        </div>
        <div style={{ fontSize: 15.5, fontWeight: 700, marginTop: 4 }}>名簿・記録・体組成計の CSV / 過去データのファイルをここにドラッグ＆ドロップ</div>
        <div style={{ fontSize: 12.5, color: 'var(--fg-3)' }}>Excel や体組成計から書き出した CSV と、過去データのファイルに対応 · 形式は自動で見分けます</div>
        <button className="btn btn-primary" style={{ marginTop: 8 }}>
          <Icon name="upload" size={15} strokeWidth={1.8} />
          ファイルを選択…
        </button>
        <input type="file" accept=".csv,text/csv,.json,application/json" ref={fileRef} onChange={(e) => { onFile(e.target.files && e.target.files[0]); e.target.value = '' }} style={{ display: 'none' }} />
      </div>

      {/* 正規化 JSON の取り込み確認(件数を見せてから投入する) */}
      {jsonImp && (
        <Card pad>
          <div className="t-h4">過去データの取り込み</div>
          <div style={{ fontSize: 12.5, color: 'var(--fg-2)', marginTop: 8, lineHeight: 1.8 }}>
            <span className="t-num">{jsonImp.name}</span> · <b>{jsonImp.data.filter(u => u && u.id && u.name).length} 名</b>
            {Object.keys(jsonImp.years).length > 0 && (
              <>　·　年度別: {Object.entries(jsonImp.years).sort((a, b) => a[0].localeCompare(b[0])).map(([y, c]) => `${y}年 ${c}名`).join(' / ')}</>
            )}
            <br />既存の台帳は消えません（同じ ID の方は情報を補完・更新します）。
          </div>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginTop: 14 }}>
            {jsonBusy === 0 && (
              <>
                <button className="btn btn-primary" onClick={runJson}>この内容で取り込む</button>
                <button className="btn btn-outline" onClick={() => setJsonImp(null)}>やめる</button>
              </>
            )}
            {jsonBusy > 0 && <div style={{ fontSize: 13, color: 'var(--fg-2)' }}>取り込み中… <span className="t-num">{jsonBusy}</span> 名</div>}
            {jsonBusy === -1 && <div style={{ fontSize: 13, color: 'var(--success-700)', fontWeight: 700 }}>完了しました。台帳を読み込み直します…</div>}
          </div>
        </Card>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.5fr', gap: 16, alignItems: 'start' }}>
        <Card pad>
          <div className="t-h4">新規の方の登録先</div>
          <Help style={{ marginTop: 6, lineHeight: 1.6 }} label="台帳に見つからない方を登録する市町村です">
            参加者 ID がある場合は、ID に入っている会場の番号が優先されます。
          </Help>
          <Select
            value={state.csvMuni}
            onChange={(e) => set({ csvMuni: e.target.value })}
            options={D.MUNIS.map(m => ({ v: m.id, l: m.name }))}
            style={{ height: 40, width: '100%', marginTop: 10, fontSize: 13.5 }}
          />
        </Card>
        <Card pad>
          {/* 常に出すのは題と、上書きの注意の 1 行（これは畳まない）。5 つのルールは（?）を押したときに出す */}
          <Help title="取り込みのルールを見る"
            label={<span><span className="t-h4" style={{ display: 'block' }}>取り込みのルール</span>台帳に同じ方がいれば、その方の情報を更新します</span>}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10, margin: '4px 0', color: 'var(--fg-1)' }}>
            <Rule n={1}><b>参加者 ID → 氏名</b> の順で台帳から同じ方を探し、既存の方は情報を更新します</Rule>
            <Rule n={2}>見つからない方は<b>新規登録</b>されます（ID は自動で決まります）</Rule>
            <Rule n={3}>測定値の列があれば<b>今年度の結果</b>として登録し、チャートに反映します</Rule>
            <Rule n={4}>骨格筋量・SMI などの列がある場合は <b>体組成計のデータ</b>として台帳に紐づけます（画面と出力に出るのは <b>SMI（骨格筋指数）</b>のみです）</Rule>
            <Rule n={5}>InBody（LookinBody）から書き出した<b>英語の見出しのファイルもそのまま</b>取り込めます（Name / ID / SMI などの列を自動で読みます）</Rule>
          </div>
          </Help>
        </Card>
      </div>

      <Card pad>
        <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between' }}>
          <div className="t-h4">読み取れる列（1 行目の見出し）</div>
          <div style={{ fontSize: 11.5, color: 'var(--fg-3)' }}>順不同 · 一部だけでも OK · <b>*</b> = 体組成計の書き出しとして取り込み（画面に出るのは SMI のみ）</div>
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 12 }}>
          {CSV_COLS.map(cc => <span key={cc} className="chip" style={{ height: 26, padding: '0 11px' }}>{cc}</span>)}
        </div>
      </Card>
    </div>
  )
}
