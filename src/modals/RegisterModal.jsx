import { useRef, useState } from 'react'
import D from '../data/engine.js'
import { useStore } from '../store.jsx'
import { createUserWithNewId } from '../lib/realdata.js'
import { wardLabel } from '../lib/db.js'
import { wardIdCode } from '../lib/helpers.js'
import { findExisting } from '../lib/merge.js'
import { CARE_OPTS } from './EditModals.jsx'
import { Modal, ModalHead, Select } from '../ui/kit.jsx'
import { failText } from '../lib/errmsg.js'

const distinct = (arr) => [...new Set(arr.filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ja'))

function Field({ label, hint, children }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <div className="form-label">{label} {hint && <span className="opt-hint">{hint}</span>}</div>
      {children}
    </div>
  )
}

export default function RegisterModal() {
  const { state, set, showToast } = useStore()
  const close = () => set({ regOpen: false })
  /* 二度押しの守り。参加者 ID は保存のたびに新しい番号が決まるので、保存の途中でもう一度押されると
     同じ方が別々の番号で 2 人登録されてしまう（以前は同じ番号に 2 回書くだけだった）。
     画面の描き直しを待たずに効くよう、ref で止める。 */
  const saving = useRef(false)
  const [busy, setBusy] = useState(false)

  // 実データでは市町村マスタが 1 件（嘉島町）に置き換わるため、初期値が見つからなくても先頭にフォールバック
  const mu = D.MUNIS.find(x => x.id === state.regMuni) || D.MUNIS[0]
  const wards = distinct(D.users.filter(u => u.muni === mu.id).map(u => u.venueName))

  /* 二重登録の防止。地区・市町村をまたいで台帳全体を照合する。
     参加者 ID は地区コードから採番されるため、同じ方でも地区が違うと別 ID になり、
     測定の履歴が 2 本に分断されてしまう。登録前にここで気づけるようにする。 */
  const dupHits = findExisting({ name: state.regName, kana: state.regKana, birthDate: state.regBirth, sex: state.regSex })

  const save = async () => {
    if (!state.regName.trim() || !state.regKana.trim()) { set({ regError: '氏名（漢字・かな）を入力してください' }); return }
    if (dupHits.length && !window.confirm(
      `すでに台帳に「${dupHits[0].user.name}」さん（ID ${dupHits[0].user.id} · ${dupHits[0].user.muniName} ${dupHits[0].user.venueName || '—'}）がいます。\n`
      + `（${dupHits[0].reasons.join(' · ')}）\n\n`
      + `同じ方なら新規登録せず、その方の個人ページから測定を追加してください。\n`
      + `それでも別人として新規登録しますか？`)) return
    const ward = (state.regWard || '').trim()
    // 採番コード: その行政区の既存 ID の付番規則 → 会場マスタ → 既定(900) の順で決める
    const matched = ward ? (mu.venues || []).find(v => v[1] === ward) : null
    const code = wardIdCode(ward) ?? (matched ? matched[0] : (mu.venues && mu.venues[0] ? mu.venues[0][0] : 900))
    const venueName = ward || (mu.venues && mu.venues[0] ? mu.venues[0][1] : '')
    // 生年月日・性別が空なら空のまま登録する（1950 年・女で埋めない）
    const birth = D.birthYearOf(state.regBirth)
    const u = {
      id: '', name: state.regName.trim(), kana: state.regKana.trim(),
      sex: state.regSex, sexLabel: D.sexLabelOf(state.regSex), birth,
      birthDate: state.regBirth.trim(), age: birth ? D.CUR - birth : null,
      muni: mu.id, muniName: mu.name, region: mu.region,
      venueCode: code, venueName, phone: state.regPhone.trim(),
      careLevel: state.regCare || '',
      joined: D.CUR, isNew: true, theta: 0, meas: {}, inbody: {}, kcl: {},
    }
    /* 先に台帳（Firestore）へ保存し、成功したときだけ画面の一覧に足す。
       以前は保存の失敗を伝えるトーストを、直後の「登録しました」が上書きしていたため、
       保存できていないのに登録できたように見え、再読み込みで消えていた。 */
    /* 参加者 ID は保存と同時に決まる（2 台で同時に登録しても同じ番号にならない）。 */
    if (saving.current) return
    saving.current = true; setBusy(true)
    try {
      await createUserWithNewId(u, code)
    } catch (e) {
      set({ regError: failText('保存できませんでした', e) })
      showToast('保存できませんでした。登録は完了していません')
      return
    } finally { saving.current = false; setBusy(false) }
    D.users.push(u)
    set(s => ({
      regOpen: false, regName: '', regKana: '', regBirth: '', regSex: '', regPhone: '', regWard: '', regCare: '',
      screen: 'ros', rosMuni: 'all', rosRegion: 'all', rosWard: 'all', rosStatus: 'new', rosSort: 'id', rosPage: 0,
      rev: s.rev + 1,
    }))
    showToast(`利用者を登録しました（ID ${u.id}）`)
  }

  const sexBtn = (on) => ({
    flex: 1, height: 40, borderRadius: 8,
    border: `1px solid ${on ? 'var(--brand-500)' : 'var(--border-default)'}`,
    background: on ? 'var(--brand-50)' : 'var(--bg-surface)',
    color: on ? 'var(--brand-700)' : 'var(--fg-2)',
    fontSize: 13.5, fontWeight: 600, cursor: 'pointer',
    transition: 'all var(--dur-fast)',
  })

  return (
    <Modal onClose={close} width="min(520px, 94vw)">
      <ModalHead title="利用者の新規登録" sub={`参加者 ID は${wardLabel()}に応じて自動で決まります`} onClose={close} />
      <div style={{ padding: '20px 22px', display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div className="form-duo" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14 }}>
          <Field label="氏名（漢字）">
            <input className="field" value={state.regName} onChange={(e) => set({ regName: e.target.value })} placeholder="例: 山田花子" />
          </Field>
          <Field label="氏名（かな）">
            <input className="field" value={state.regKana} onChange={(e) => set({ regKana: e.target.value })} placeholder="例: ヤマダ ハナコ" />
          </Field>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14 }}>
          <Field label="生年月日">
            <input className="field t-num" value={state.regBirth} onChange={(e) => set({ regBirth: e.target.value })} placeholder="例: 1948/5/12" />
          </Field>
          <Field label="性別">
            <div style={{ display: 'flex', gap: 6 }}>
              <button style={sexBtn(state.regSex !== 'F' && state.regSex !== 'M')} onClick={() => set({ regSex: '' })}>未選択</button>
              <button style={sexBtn(state.regSex === 'F')} onClick={() => set({ regSex: 'F' })}>女</button>
              <button style={sexBtn(state.regSex === 'M')} onClick={() => set({ regSex: 'M' })}>男</button>
            </div>
          </Field>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14 }}>
          <Field label="市町村">
            <Select value={mu.id} onChange={(e) => set({ regMuni: e.target.value, regWard: '' })} options={D.MUNIS.map(m => ({ v: m.id, l: m.name }))} style={{ height: 40, fontSize: 13.5 }} />
          </Field>
          <Field label={wardLabel()} hint="（任意）">
            <input className="field" list="reg-ward-list" value={state.regWard} onChange={(e) => set({ regWard: e.target.value })} placeholder="例: 上島" />
            <datalist id="reg-ward-list">{wards.map(w => <option key={w} value={w} />)}</datalist>
          </Field>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14 }}>
          <Field label="介護度" hint="（任意）">
            <Select value={state.regCare} onChange={(e) => set({ regCare: e.target.value })} options={CARE_OPTS} style={{ height: 40, fontSize: 13.5 }} />
          </Field>
          <Field label="電話番号" hint="（任意）">
            <input className="field t-num" value={state.regPhone} onChange={(e) => set({ regPhone: e.target.value })} placeholder="例: 096-237-0000" />
          </Field>
        </div>
        {dupHits.length > 0 && (
          <div style={{ fontSize: 12, color: 'var(--danger-700)', background: 'var(--danger-50)', borderRadius: 8, padding: '8px 12px', lineHeight: 1.8 }}>
            <b>同じ方がすでに台帳にいるかもしれません</b>（別の{wardLabel()}も含めて検索しています）<br />
            {dupHits.slice(0, 3).map(h => (
              <span key={h.user.id}>
                {h.user.name}（ID {h.user.id} · {h.user.muniName} {h.user.venueName || '—'} · 測定 {(h.user.series || []).length} 件）— {h.reasons.join(' · ')}<br />
              </span>
            ))}
            同じ方なら新規登録せず、その方の個人ページから測定を追加してください
          </div>
        )}
        {state.regError && (
          <div style={{ fontSize: 12, color: 'var(--danger-700)', background: 'var(--danger-50)', borderRadius: 8, padding: '8px 12px' }}>{state.regError}</div>
        )}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, paddingTop: 4 }}>
          <button className="btn btn-outline" onClick={close}>キャンセル</button>
          <button className="btn btn-primary" onClick={save} disabled={busy}>{busy ? '登録中…' : '登録する'}</button>
        </div>
      </div>
    </Modal>
  )
}
