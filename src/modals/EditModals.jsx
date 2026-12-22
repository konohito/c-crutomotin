import { useState } from 'react'
import D from '../data/engine.js'
import { useStore } from '../store.jsx'
import { saveUserFields, saveMeasurement, saveKclAnswers, normDate } from '../lib/realdata.js'
import { checkValues } from '../lib/validate.js'
import { planMeasurementDeletion, deleteMeasurement } from '../lib/deletion.js'
import { dbEnabled } from '../lib/db.js'
import { useAuth } from '../ui/AuthGate.jsx'
import { eraOf, jpDate } from '../lib/helpers.js'
import { Modal, ModalHead, Select } from '../ui/kit.jsx'
import { kclSideList } from '../ui/kclanswers.jsx'
import { failText } from '../lib/errmsg.js'

export const CARE_OPTS = [
  { v: '', l: '（自立・未設定）' }, { v: '要支援1', l: '要支援1' }, { v: '要支援2', l: '要支援2' },
  { v: '要介護1', l: '要介護1' }, { v: '要介護2', l: '要介護2' }, { v: '要介護3', l: '要介護3' },
]

function Field({ label, children, hint }) {
  return (
    <label style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
      <span style={{ fontSize: 12, color: 'var(--fg-2)', fontWeight: 600 }}>{label}</span>
      {children}
      {hint && <span style={{ fontSize: 10.5, color: 'var(--fg-4)' }}>{hint}</span>}
    </label>
  )
}

// ---- 基本情報の編集 ----
export function EditUserModal() {
  const { state, set, showToast } = useStore()
  const u = D.users.find(x => x.id === state.editUser)
  const [f, setF] = useState(() => ({
    name: u?.name || '', kana: u?.kana || '', sex: u?.sex || '',
    birthDate: u?.birthDate || '', muniName: u?.muniName || '',
    venueName: u?.venueName || '', careLevel: u?.careLevel || '', phone: u?.phone || '',
  }))
  const [busy, setBusy] = useState(false)
  // 地区（市町村・行政区）を変えたときの扱い。fix=入力の誤りを直す / moved=引っ越し・所属変更
  const [dChange, setDChange] = useState('fix')
  if (!u) return null
  const upd = (k) => (e) => setF(s => ({ ...s, [k]: e.target.value }))
  const munis = [...new Set(D.users.map(x => x.muniName).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ja'))
  const wards = [...new Set(D.users.map(x => x.venueName).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ja'))
  const districtChanged = f.muniName !== (u.muniName || '') || f.venueName !== (u.venueName || '')
  const close = () => set({ editUser: null })
  const save = async () => {
    setBusy(true)
    try {
      await saveUserFields(u.id, f, districtChanged ? dChange : 'fix')
      showToast('基本情報を保存しました')
      set({ editUser: null, rev: state.rev + 1 })
    } catch (e) { showToast(failText('保存に失敗しました', e)) ; setBusy(false) }
  }
  return (
    <Modal onClose={close} width={460}>
      <ModalHead icon="ros" iconBg="var(--brand-50)" iconFg="var(--brand-600)" title="基本情報を編集" sub={`ID ${u.id}`} onClose={close} />
      <div className="modal-body" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, padding: 20 }}>
        <Field label="氏名"><input className="field" value={f.name} onChange={upd('name')} /></Field>
        <Field label="ふりがな"><input className="field" value={f.kana} onChange={upd('kana')} /></Field>
        <Field label="性別">
          <Select value={f.sex} onChange={upd('sex')} options={[{ v: '', l: '未選択' }, { v: 'F', l: '女' }, { v: 'M', l: '男' }]} style={{ width: '100%' }} />
        </Field>
        <Field label="生年月日" hint="例: 1947/07/30"><input className="field t-num" value={f.birthDate} onChange={upd('birthDate')} placeholder="YYYY/MM/DD" /></Field>
        <Field label="市町村" hint="新しい市町村名も入力できます">
          <input className="field" list="muni-list" value={f.muniName} onChange={upd('muniName')} placeholder="例: 嘉島町" />
          <datalist id="muni-list">{munis.map(m => <option key={m} value={m} />)}</datalist>
        </Field>
        <Field label="行政区" hint="新しい地区名も入力できます">
          <input className="field" list="ward-list" value={f.venueName} onChange={upd('venueName')} placeholder="例: 上島" />
          <datalist id="ward-list">{wards.map(w => <option key={w} value={w} />)}</datalist>
        </Field>
        <Field label="介護度">
          <Select value={f.careLevel} onChange={upd('careLevel')} options={CARE_OPTS} style={{ width: '100%' }} />
        </Field>
        <Field label="電話番号"><input className="field t-num" value={f.phone} onChange={upd('phone')} /></Field>
        {/* 地区を変えたときだけ確認する。誤りの訂正と引っ越しでは、過去の測定の扱いが変わるため
            （引っ越しなら過去の測定は前の地区のまま提出する必要がある） */}
        {districtChanged && (
          <div style={{ gridColumn: '1 / -1', border: '1px solid var(--border-default)', borderRadius: 8, padding: '10px 12px', background: 'var(--bg-subtle)' }}>
            <div style={{ fontSize: 12, fontWeight: 700, marginBottom: 6 }}>市町村・行政区を変更します。どちらですか？</div>
            {[['fix', '入力の誤りを直す', 'これまでの測定も、新しい市町村・行政区で提出します'],
              ['moved', '引っ越し・所属の変更', 'これまでの測定は、前の市町村・行政区のまま提出します（履歴として残します）']].map(([v, l, d]) => (
              <label key={v} style={{ display: 'flex', gap: 8, alignItems: 'flex-start', padding: '4px 0', cursor: 'pointer' }}>
                <input type="radio" name="dchange" checked={dChange === v} onChange={() => setDChange(v)} style={{ marginTop: 3 }} />
                <span style={{ fontSize: 12.5 }}><b>{l}</b><br /><span style={{ color: 'var(--fg-3)', fontSize: 11.5 }}>{d}</span></span>
              </label>
            ))}
          </div>
        )}
      </div>
      <div className="modal-foot" style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, padding: '0 20px 20px' }}>
        <button className="btn btn-outline" onClick={close} disabled={busy}>キャンセル</button>
        <button className="btn btn-primary" onClick={save} disabled={busy || !f.name}>{busy ? '保存中…' : '保存'}</button>
      </div>
    </Modal>
  )
}

// ---- 測定値の編集（1 年度分） ----
const MEAS_FIELDS = [
  ['walk5', '５ｍ通常歩行', '秒'], ['walk5max', '５ｍ最大歩行', '秒'],
  ['balR', '開眼片足立ち 右', '秒'], ['balL', '開眼片足立ち 左', '秒'],
  ['gripR', '握力 右', 'kg'], ['gripL', '握力 左', 'kg'],
  ['tug', 'TUG', '秒'], ['height', '身長', 'cm'], ['weight', '体重', 'kg'],
]
export function EditMeasModal() {
  const { state, set, showToast } = useStore()
  const { user, profile } = useAuth()
  const byName = (profile && profile.name) || (user && (user.email || user.uid)) || '職員'
  const em = state.editMeas
  const u = em && D.users.find(x => x.id === em.id)
  // isNew = 過去の測定を新しく足すとき。既存の測定は一切さわらない
  const isNew = !!(em && em.isNew)
  const [f, setF] = useState(() => {
    // 同じ年度に複数回ある場合は key でその 1 回を指す（無ければ年度の代表＝最新）
    const m = isNew ? {} : ((u && ((em.key && (u.series || []).find(r => r.key === em.key)) || u.meas[em.year])) || {})
    const v = m.values || {}
    const o = { date: m.date || '' }
    MEAS_FIELDS.forEach(([k]) => { o[k] = (v[k] == null ? '' : String(v[k])) }); return o
  })
  const [busy, setBusy] = useState(false)
  const [force, setForce] = useState(false)
  // 評価日を変えたときの扱い。'add'=別の日の測定として足す（既定） / 'move'=この測定の日付を直す
  const [mode, setMode] = useState('add')
  // 測定の削除。開かないと押せない形にして、保存ボタンの誤操作と切り離す
  const [delOpen, setDelOpen] = useState(false)
  const [delReason, setDelReason] = useState('')
  if (!u) return null
  const upd = (k) => (e) => setF(s => ({ ...s, [k]: e.target.value }))
  const close = () => set({ editMeas: null })
  // 入力中の値を測定値の形にする（点検の表示と保存で同じものを使う）
  const valuesOf = () => {
    const values = {}
    MEAS_FIELDS.forEach(([k]) => { const x = f[k].trim(); values[k] = x === '' ? null : Math.round(parseFloat(x) * 100) / 100 })
    if (values.height && values.weight) values.bmi = Math.round((values.weight / Math.pow(values.height / 100, 2)) * 10) / 10
    return values
  }
  const issues = checkValues(valuesOf())
  const hasError = issues.some(x => x.level === 'error')

  /* 年度は評価日から自動で決まる（4月はじまり）。
     以前は年度を別に選べたため、「評価日は今日・年度は昨年」という食い違った記録が作れてしまい、
     本日の測定が昨年へ引っ越して消える事故が起きた。入口を 1 つにして構造的に防ぐ。 */
  const dateNorm = normDate(f.date)
  const newY = dateNorm ? D.fiscalYearOfDate(dateNorm) : (isNew ? null : em.year)
  // 既存の測定で評価日を変えたとき。そのままだと「その測定自体の引っ越し」になる
  const orig = isNew ? null : ((em.key && (u.series || []).find(r => r.key === em.key)) || u.meas[em.year] || null)
  const dateChanged = !isNew && orig && orig.date && dateNorm && orig.date !== dateNorm
  /* 日付を変えたときは「別の日の測定として足す」を既定にする。
     現場が本当にやりたいのは「昨年の分も入れたい」であって、本日の記録を消すことではない。
     警告を読まなくても正しい方に進むよう、既定を安全側（追加）にしてある。 */
  const asNew = isNew || (dateChanged && mode === 'add')
  // 追加になるときは、同じ評価日の測定が既にないかを見る（上書き事故を防ぐ）
  const dupe = asNew && dateNorm ? (u.series || []).find(r => r.date === dateNorm && r.key !== (em && em.key)) : null
  const canSave = !!dateNorm && !dupe && (!hasError || force)

  const save = async () => {
    if (!dateNorm) { showToast('評価日を入れてください（例: 2025/09/02）'); return }
    if (dupe) { showToast(`${dateNorm} の測定はすでにあります。別の日付にしてください`); return }
    if (dateChanged && mode === 'move') {
      const ok = window.confirm(
        `この測定を ${orig.date} から ${dateNorm} へ移します。\n`
        + `${orig.date} の記録は残りません。\n\n`
        + `移動してよろしいですか？`)
      if (!ok) return
    }
    setBusy(true)
    try {
      await saveMeasurement(u.id, newY, valuesOf(), dateNorm, asNew ? undefined : em.key, { force, create: asNew })
      showToast(asNew ? `${dateNorm} の測定を追加しました（${eraOf(newY)}年度）` : `${eraOf(newY)}年度の測定値を保存しました`)
      set({ editMeas: null, rev: state.rev + 1 })
    } catch (e) { showToast(failText('保存に失敗しました', e)); setBusy(false) }
  }

  // 何が消えるか（提出済みの年度に入っていないかを含む）
  const delPlan = (!isNew && orig) ? planMeasurementDeletion(u.id, orig.key) : { warnings: [] }
  const doDelete = async () => {
    setBusy(true)
    try {
      await deleteMeasurement(u.id, orig.key, { by: (user && user.uid) || null, byName, reason: delReason.trim() || null })
      showToast(`${orig.date || orig.year + '年度'} の測定を削除しました`)
      set({ editMeas: null, rev: state.rev + 1 })
    } catch (e) { showToast(failText('削除に失敗しました', e)); setBusy(false) }
  }

  return (
    <Modal onClose={close} width={440}>
      <ModalHead icon="sheet" iconBg="var(--brand-50)" iconFg="var(--brand-600)"
        title={isNew ? '測定を追加' : `測定値を編集（${eraOf(em.year)}年度）`}
        sub={`${u.name} · ID ${u.id}`} onClose={close} />
      <div className="modal-body" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, padding: 20 }}>
        <Field label="評価日" hint="例: 2025/09/02">
          <input className="field t-num" value={f.date} onChange={upd('date')} placeholder="YYYY/MM/DD" autoFocus={isNew} />
        </Field>
        {/* 年度は評価日から自動で決まる（4 月はじまり）。選べるようにすると食い違いが起きるため表示だけにする。
            年度だけを見せると「2026年2月なのに令和7年度」が誤りに見えるので、
            元になった評価日と、その年度の期間を必ず並べて出す。 */}
        <Field label="年度（評価日から自動）"
          hint={newY ? `${eraOf(newY)}年度＝${newY}年4月〜${newY + 1}年3月。年度を変えたいときは評価日を直してください` : undefined}>
          <div className="field" style={{ display: 'flex', alignItems: 'center', background: 'var(--bg-subtle)', color: newY ? 'var(--fg-1)' : 'var(--fg-4)' }}>
            {dateNorm ? `${jpDate(dateNorm)} → ${eraOf(newY)}年度` : '評価日を入れてください'}
          </div>
        </Field>
        {MEAS_FIELDS.map(([k, label, unit]) => (
          <Field key={k} label={`${label}（${unit}）`}>
            <input className="field t-num" inputMode="decimal" value={f[k]} onChange={upd(k)} placeholder="—" />
          </Field>
        ))}
      </div>
      {issues.length > 0 && (
        <div style={{ margin: '0 20px 4px', borderRadius: 8, padding: '10px 12px', lineHeight: 1.6,
          border: '1px solid ' + (hasError ? 'var(--danger-200, #f3c2c2)' : 'var(--warn-200, #f0dcae)'),
          background: hasError ? 'var(--danger-50, #fdf2f2)' : 'var(--warn-50, #fdf8ea)' }}>
          <div style={{ fontSize: 12, fontWeight: 700, marginBottom: 4 }}>
            {hasError ? '入力をお確かめください（このままでは保存できません）' : '念のためご確認ください'}
          </div>
          {issues.map((x, i) => (
            <div key={i} style={{ fontSize: 12, color: x.level === 'error' ? 'var(--danger-700, #9b2c2c)' : 'var(--fg-2)' }}>・{x.message}</div>
          ))}
          {hasError && (
            <label style={{ display: 'flex', gap: 6, alignItems: 'center', marginTop: 8, fontSize: 12, cursor: 'pointer' }}>
              <input type="checkbox" checked={force} onChange={(e) => setForce(e.target.checked)} />
              用紙のとおりで間違いないので、この値のまま保存する
            </label>
          )}
        </div>
      )}
      {dupe && (
        <div style={{ margin: '0 20px 4px', borderRadius: 8, padding: '10px 12px', fontSize: 12, lineHeight: 1.6,
          border: '1px solid var(--danger-200, #f3c2c2)', background: 'var(--danger-50, #fdf2f2)', color: 'var(--danger-700, #9b2c2c)' }}>
          {dateNorm} の測定はすでに登録されています。別の日付にしてください（同じ日に 2 件は作れません）。
        </div>
      )}
      {/* 日付を変えたら、何をしたいのかをその場で選んでもらう。
          警告文を読まずに進めても「追加」（＝今ある記録が消えない側）になるようにしてある。 */}
      {dateChanged && (
        <div style={{ margin: '0 20px 4px', borderRadius: 8, padding: '10px 12px', lineHeight: 1.6,
          border: '1px solid var(--brand-200, #cfe0f5)', background: 'var(--brand-50)' }}>
          <div style={{ fontSize: 12.5, fontWeight: 700, marginBottom: 6 }}>評価日を {orig.date} から {dateNorm} に変えました。どちらですか？</div>
          {[
            ['add', `${dateNorm} の測定として追加する`, `${orig.date} の測定はそのまま残ります（いつもはこちら）`],
            ['move', 'この測定の日付を直す', `${orig.date} の記録は残りません（日付の打ち間違いを直すとき）`],
          ].map(([v, l, d]) => (
            <label key={v} style={{ display: 'flex', gap: 8, alignItems: 'flex-start', padding: '4px 0', cursor: 'pointer' }}>
              <input type="radio" name="datemode" checked={mode === v} onChange={() => setMode(v)} style={{ marginTop: 3 }} />
              <span style={{ fontSize: 12.5 }}><b>{l}</b><br /><span style={{ color: 'var(--fg-3)', fontSize: 11.5 }}>{d}</span></span>
            </label>
          ))}
        </div>
      )}
      <div style={{ fontSize: 11, color: 'var(--fg-3)', padding: '0 20px', lineHeight: 1.6 }}>
        年度は評価日から自動で決まります（4 月はじまり）。BMI は身長・体重から自動計算されます。空欄は「未測定」として保存します。
        {asNew && ' 追加した測定は、いまある測定とは別の記録として残ります。'}
      </div>
      {/* 削除は「取り消し」ではなく消す操作なので、保存ボタンから離し、開かないと押せない形にしてある。
          消す前に必ず何が消えるかを出し、控えを取ってから消す（src/lib/deletion.js）。 */}
      {!isNew && orig && dbEnabled() && (
        <div style={{ margin: '4px 20px 0', borderTop: '1px solid var(--border-subtle)', paddingTop: 10 }}>
          {!delOpen ? (
            <button className="btn btn-ghost btn-sm" style={{ height: 24, padding: '0 6px', fontSize: 11.5, color: 'var(--danger-700)' }}
              onClick={() => setDelOpen(true)}>この測定を削除する…</button>
          ) : (
            <div style={{ borderRadius: 8, padding: '10px 12px', lineHeight: 1.6,
              border: '1px solid var(--danger-200, #f3c2c2)', background: 'var(--danger-50, #fdf2f2)' }}>
              <div style={{ fontSize: 12.5, fontWeight: 700, marginBottom: 4 }}>
                {orig.date || `${orig.year}年度`} の測定を削除します
              </div>
              <div style={{ fontSize: 12 }}>この 1 件だけを消します。{u.name} さんは台帳に残ります。</div>
              {(delPlan.warnings || []).map((w, i) => (
                <div key={i} style={{ fontSize: 12, color: 'var(--danger-700)', marginTop: 4 }}>・{w}</div>
              ))}
              <input className="field" style={{ marginTop: 8, height: 32, fontSize: 12.5 }} value={delReason}
                onChange={(e) => setDelReason(e.target.value)} placeholder="消す理由（任意・記録に残ります）" />
              <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
                <button className="btn btn-outline btn-sm" onClick={() => setDelOpen(false)} disabled={busy}>やめる</button>
                <button className="btn btn-sm" style={{ background: 'var(--danger-600, #c0392b)', color: '#fff' }}
                  onClick={doDelete} disabled={busy}>{busy ? '削除中…' : '削除する'}</button>
              </div>
            </div>
          )}
        </div>
      )}
      <div className="modal-foot" style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, padding: '16px 20px 20px' }}>
        <button className="btn btn-outline" onClick={close} disabled={busy}>キャンセル</button>
        <button className="btn btn-primary" onClick={save} disabled={busy || !canSave}>{busy ? '保存中…' : (asNew ? '追加' : '保存')}</button>
      </div>
    </Modal>
  )
}

// ---- 基本チェックリスト回答の編集（1 年度分） ----
// 読み取りミスのまま本登録した「はい/いいえ」を、個人ページから後追いで訂正するためのモーダル。
export function EditKclModal() {
  const { state, set, showToast } = useStore()
  const ek = state.editKcl
  const u = ek && D.users.find(x => x.id === ek.id)
  const years = u ? Object.keys(u.kcl || {}).map(Number).sort((a, b) => b - a) : []
  const initFor = (uu, yy) => {
    const raw = (((uu || {}).kcl || {})[yy] || {}).raw || {}
    const o = {}
    kclSideList().forEach(q => { const v = raw[q.no]; o[q.no] = (v === 'yes' || v === 'no') ? v : null })
    return o
  }
  const dateFor = (uu, yy) => ((((uu || {}).kcl || {})[yy] || {}).date) || ''
  const [y, setY] = useState(() => (ek && ek.year) || years[0] || D.CUR)
  const [ans, setAns] = useState(() => initFor(u, (ek && ek.year) || years[0] || D.CUR))
  const [dt, setDt] = useState(() => dateFor(u, (ek && ek.year) || years[0] || D.CUR))
  const [busy, setBusy] = useState(false)
  if (!u) return null
  const changeYear = (e) => { const ny = +e.target.value; setY(ny); setAns(initFor(u, ny)); setDt(dateFor(u, ny)) }
  const close = () => set({ editKcl: null })
  const save = async () => {
    setBusy(true)
    try {
      await saveKclAnswers(u.id, y, ans, dt)
      showToast(`${eraOf(y)}年度の問診回答を保存しました`)
      set({ editKcl: null, rev: state.rev + 1 })
    } catch (e2) { showToast(failText('保存に失敗しました', e2)); setBusy(false) }
  }
  return (
    <Modal onClose={close} width={560}>
      <ModalHead icon="sheet" iconBg="var(--brand-50)" iconFg="var(--brand-600)" title="基本チェックリスト回答を編集" sub={`${u.name} · ID ${u.id}`} onClose={close} />
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '12px 20px 0', flexWrap: 'wrap' }}>
        <span style={{ fontSize: 12, color: 'var(--fg-2)', fontWeight: 600 }}>年度</span>
        <Select value={String(y)} onChange={changeYear}
          options={[...new Set(D.YEARS.concat(years).concat([y]))].sort((a, b) => b - a).map(yy => ({ v: String(yy), l: eraOf(yy) + '年度' }))} />
        <span style={{ fontSize: 12, color: 'var(--fg-2)', fontWeight: 600, marginLeft: 4 }}>評価日</span>
        <input className="field t-num" style={{ width: 120, height: 32, fontSize: 12.5 }} value={dt}
          onChange={(e) => setDt(e.target.value)} placeholder="YYYY/MM/DD" />
        <span style={{ fontSize: 11, color: 'var(--fg-4)' }}>番号は用紙の印刷どおり（おもて①〜⑬・うら⑭〜㉔・運動習慣）</span>
      </div>
      <div className="modal-body" style={{ padding: '12px 20px 4px', maxHeight: '58vh', overflowY: 'auto' }}>
        {kclSideList().map(({ no, paper, text }) => {
          const v = ans[no] ?? null
          const seg = (val, lb) => (
            <button key={lb} onClick={() => setAns(prev => ({ ...prev, [no]: val }))}
              style={{ height: 26, padding: '0 10px', fontSize: 12, fontWeight: 600, borderRadius: 6, cursor: 'pointer',
                border: `1px solid ${v === val ? 'var(--brand-500)' : 'var(--border-default)'}`,
                background: v === val ? 'var(--brand-50)' : 'var(--bg-surface)',
                color: v === val ? 'var(--brand-700)' : 'var(--fg-2)' }}>{lb}</button>
          )
          return (
            <div key={no} style={{ display: 'grid', gridTemplateColumns: '34px 1fr auto', gap: 8, alignItems: 'center', padding: '5px 0', borderBottom: '1px solid var(--border-subtle)' }}>
              <span className="t-num" title={no.startsWith('ex') ? '' : `公式 No.${no}`} style={{ fontSize: 12.5, fontWeight: 700 }}>{paper}</span>
              <span style={{ fontSize: 12.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={text}>{text}</span>
              <span style={{ display: 'flex', gap: 4 }}>{seg('yes', 'はい')}{seg('no', 'いいえ')}{seg(null, '未回答')}</span>
            </div>
          )
        })}
        <div style={{ fontSize: 11, color: 'var(--fg-4)', padding: '8px 0 4px', lineHeight: 1.6 }}>
          公式 No.12「BMIが18.5未満ですか」は本人が回答する設問ではないため一覧になく、身長・体重の測定値から自動で採点されます。
        </div>
      </div>
      <div className="modal-foot" style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, padding: '12px 20px 20px' }}>
        <button className="btn btn-outline" onClick={close} disabled={busy}>キャンセル</button>
        <button className="btn btn-primary" onClick={save} disabled={busy}>{busy ? '保存中…' : '保存'}</button>
      </div>
    </Modal>
  )
}
