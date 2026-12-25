import { useEffect, useState } from 'react'
import { useStore } from '../store.jsx'
import { useAuth } from '../ui/AuthGate.jsx'
import { listStaff, revokeStaff, updateStaffName } from '../lib/staffAdmin.js'
import { issueStaffAccount, reissueStaffPassword } from '../lib/staffAccounts.js'
import { Card, ConfirmModal, Help, Modal, ModalHead } from '../ui/kit.jsx'
import { Icon } from '../ui/icons.jsx'
import { errText, failText } from '../lib/errmsg.js'
import { plainKey } from '../lib/enterKey.js'

export default function Staff() {
  const { showToast } = useStore()
  const { user, refreshProfile } = useAuth()
  const [staff, setStaff] = useState(null)
  const [form, setForm] = useState({ email: '', name: '' })
  /* ★2026-12-24 サーバーが作った初めのパスワード。この画面の state にだけ持ち、閉じたら消す（1回だけ表示） */
  const [issued, setIssued] = useState(null)
  const [reTarget, setReTarget] = useState(null)
  const [reBusy, setReBusy] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [edit, setEdit] = useState({ uid: null, name: '' })
  const [revTarget, setRevTarget] = useState(null)
  const [revBusy, setRevBusy] = useState(false)

  const [listErr, setListErr] = useState('')
  // 読み込みに失敗したときに「0 名」と見せない（承認済みの職員を二重に作ってしまうため）
  const reload = () => listStaff()
    .then(list => { setStaff(list); setListErr('') })
    .catch(e => { setStaff([]); console.error('listStaff failed:', e && e.code); setListErr(errText(e)) })
  useEffect(() => { reload() }, [])

  const saveName = async () => {
    const { uid, name } = edit
    try {
      await updateStaffName(uid, name.trim())
      if (user && user.uid === uid) refreshProfile()
      showToast('氏名を保存しました')
      setEdit({ uid: null, name: '' })
      await reload()
    } catch (e) { showToast(failText('保存に失敗しました', e)) }
  }

  const add = async (e) => {
    e.preventDefault()
    if (!form.email || busy) return
    setBusy(true); setErr('')
    try {
      /* ★2026-10-08 既にアカウントがある人は「承認し直した」と伝える。
         「追加しました」と出すと、新しく作られたのか戻したのか分からない。
       ★2026-12-24 初めのパスワードはサーバーが作る。解除済みの方も作り直す（いまのパスワードは預からない）。 */
      const r = await issueStaffAccount(form)
      setIssued({ who: (r && (r.name || r.email)) || form.email, password: r && r.password, reused: !!(r && r.reused) })
      showToast(r && r.reused ? '既にあるアカウントを承認しました' : '職員を追加しました')
      setForm({ email: '', name: '' })
      await reload()
    } catch (ex) { setErr(failText('追加できませんでした', ex)) }
    setBusy(false)
  }

  const doReissue = async () => {
    if (!reTarget || reBusy) return
    setReBusy(true)
    try {
      const r = await reissueStaffPassword(reTarget.uid)
      setIssued({ who: reTarget.name || reTarget.email, password: r && r.password, reused: true })
      showToast('パスワードを再発行しました')
      setReTarget(null)
      await reload()
    } catch (e) { showToast(failText('再発行できませんでした', e)) }
    setReBusy(false)
  }

  const doRevoke = async () => {
    if (!revTarget || revBusy) return
    setRevBusy(true)
    try {
      await revokeStaff(revTarget.uid)
      showToast('権限を解除しました')
      setRevTarget(null)
      await reload()
    } catch (e) { showToast(failText('解除に失敗しました', e)) }
    setRevBusy(false)
  }

  return (
    <div className="screen" style={{ display: 'grid', gridTemplateColumns: '340px 1fr', gap: 16, alignItems: 'start' }}>
      {/* 追加フォーム */}
      <Card pad>
        <div className="t-h4">職員を追加</div>
        <div style={{ fontSize: 12, color: 'var(--fg-3)', marginTop: 4, lineHeight: 1.6 }}>
          メールアドレスで職員アカウントを作成し、同時に閲覧を承認します。初めのパスワードはこちらで作り、1回だけ表示します。全職員が同じ権限です。
        </div>
        <form onSubmit={add} style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 14 }}>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <span style={{ fontSize: 12, color: 'var(--fg-2)', fontWeight: 600 }}>メールアドレス</span>
            <input className="field" type="email" value={form.email} onChange={(e) => setForm(s => ({ ...s, email: e.target.value }))} placeholder="staff@example.jp" />
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <span style={{ fontSize: 12, color: 'var(--fg-2)', fontWeight: 600 }}>氏名（任意）</span>
            <input className="field" value={form.name} onChange={(e) => setForm(s => ({ ...s, name: e.target.value }))} placeholder="山田 太郎" />
          </label>
          {err && <div style={{ fontSize: 12.5, color: 'var(--danger-700)', background: 'var(--danger-50)', border: '1px solid var(--danger-500)', borderRadius: 'var(--radius-md)', padding: '8px 12px' }}>{err}</div>}
          <button className="btn btn-primary" type="submit" disabled={busy || !form.email}>{busy ? '追加中…' : '職員を追加'}</button>
        </form>
      </Card>

      {/* 一覧 */}
      <Card pad>
        <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between' }}>
          <div className="t-h4">承認済みの職員</div>
          <div className="t-num" style={{ fontSize: 12, color: 'var(--fg-3)' }}>{staff ? staff.length : '—'} 名</div>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', marginTop: 10 }}>
          {staff === null && <div style={{ fontSize: 12.5, color: 'var(--fg-3)', padding: '10px 0' }}>読み込み中…</div>}
          {listErr && (
            <div style={{ fontSize: 12.5, color: 'var(--danger-700)', background: 'var(--danger-50)', borderRadius: 8, padding: '8px 12px', margin: '10px 0', lineHeight: 1.7 }}>
              職員の一覧を読み込めませんでした（0 名ではありません）。{listErr}
              <button className="btn btn-sm" style={{ marginLeft: 8 }} onClick={reload}>やり直す</button>
            </div>
          )}
          {staff && staff.length === 0 && !listErr && <div style={{ fontSize: 12.5, color: 'var(--fg-3)', padding: '10px 0' }}>まだ承認済みの職員がいません。</div>}
          {staff && staff.map(s => {
            const isMe = user && user.uid === s.uid
            const editing = edit.uid === s.uid
            return (
              <div key={s.uid} style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: 10, padding: '10px 0', borderBottom: '1px solid var(--border-subtle)', alignItems: 'center' }}>
                <div style={{ minWidth: 0 }}>
                  {editing ? (
                    <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                      <input className="field" style={{ height: 32, fontSize: 13 }} value={edit.name} autoFocus maxLength={60} placeholder="氏名（例: 山田 太郎）"
                        onChange={(e) => setEdit(v => ({ ...v, name: e.target.value }))}
                        onKeyDown={(e) => { const k = plainKey(e); if (k === 'Enter') saveName(); if (k === 'Escape') setEdit({ uid: null, name: '' }) }} />
                      <button className="btn btn-primary btn-sm" onClick={saveName}>保存</button>
                      <button className="btn btn-ghost btn-sm" onClick={() => setEdit({ uid: null, name: '' })}>取消</button>
                    </div>
                  ) : (
                    <div style={{ fontSize: 13, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{s.name || '（氏名未設定）'}</span>
                      {isMe && <span style={{ fontSize: 10.5, color: 'var(--brand-700)', background: 'var(--brand-50)', borderRadius: 999, padding: '1px 7px', flexShrink: 0 }}>自分</span>}
                      {s.mustChangePassword === true && <span style={{ fontSize: 10.5, color: 'var(--warn-700)', background: 'var(--warn-50)', borderRadius: 999, padding: '1px 7px', flexShrink: 0 }}>まだパスワードを変えていません</span>}
                      <button className="btn btn-ghost btn-sm" title="氏名を編集" onClick={() => setEdit({ uid: s.uid, name: s.name || '' })} style={{ flexShrink: 0, fontSize: 11.5, padding: '2px 8px' }}>編集</button>
                    </div>
                  )}
                  <div style={{ fontSize: 11.5, color: 'var(--fg-3)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{s.email}</div>
                </div>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button className="btn btn-outline btn-sm" onClick={() => setReTarget(s)} disabled={isMe} title={isMe ? '自分のパスワードは右上の鍵から変えてください' : 'パスワードを再発行'}>
                    パスワードを再発行
                  </button>
                  <button className="btn btn-outline btn-sm" onClick={() => setRevTarget(s)} disabled={isMe} title={isMe ? '自分自身は解除できません' : '権限を解除'}>
                    <Icon name="logout" size={14} /> 解除
                  </button>
                </div>
              </div>
            )
          })}
        </div>
        <Help style={{ marginTop: 12 }} label="「解除」すると、ログインはできてもデータが見られなくなります。">
          アカウントそのものは残ります。もう一度使っていただくときは、上の「職員を追加」に<b>同じメールアドレス</b>を入れてください。初めのパスワードを作り直して表示します（その方は次のログインで新しいパスワードに変えます）。
        </Help>
      </Card>

      {reTarget && (
        <ConfirmModal icon="staff"
          title="パスワードの再発行"
          body={`${reTarget.name || reTarget.email} さんのパスワードを作り直します。いまのパスワードは使えなくなり、次のログインで新しいパスワードに変えていただきます。`}
          confirmLabel="再発行する" busy={reBusy}
          onConfirm={doReissue} onClose={() => { if (!reBusy) setReTarget(null) }} />
      )}

      {issued && (
        <Modal onClose={() => setIssued(null)} width={420}>
          <ModalHead icon="staff" iconBg="var(--brand-50)" iconFg="var(--brand-600)" title="初めのパスワード" sub={`${issued.who} さん`} onClose={() => setIssued(null)} />
          <div style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div className="t-num" style={{ fontSize: 22, letterSpacing: 2, textAlign: 'center', padding: '12px 0', border: '1px solid var(--border-subtle)', borderRadius: 8, userSelect: 'all' }}>{issued.password}</div>
            <div style={{ fontSize: 12.5, color: 'var(--fg-2)', lineHeight: 1.7 }}>
              この画面を閉じると、二度と表示されません。ご本人にお伝えください。最初のログインで16文字以上の新しいパスワードに変えていただきます。
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button className="btn btn-outline" onClick={() => { try { navigator.clipboard && navigator.clipboard.writeText(issued.password) } catch { /* 写せなくても表示は残る */ } }}>写す</button>
              <button className="btn btn-primary" onClick={() => setIssued(null)}>閉じる</button>
            </div>
          </div>
        </Modal>
      )}

      {revTarget && (
        <ConfirmModal danger icon="logout"
          title="閲覧権限の解除"
          body={`${revTarget.name || revTarget.email} さんの閲覧権限を解除します。アカウントは残りますが、ログインしてもデータは見られなくなります。`}
          confirmLabel="解除する" busy={revBusy}
          onConfirm={doRevoke} onClose={() => { if (!revBusy) setRevTarget(null) }} />
      )}
    </div>
  )
}
