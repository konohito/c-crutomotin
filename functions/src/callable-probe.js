'use strict'
/* 出したあとに、関数が「画面から呼べる」かをログインなしで確かめる（2026-12-24 点検 M-2・読むだけ。何も書かない）。
   ★配信の道具（firebase-tools）は、呼び出しの権限（Cloud Run の allUsers に run.invoker）を「初めて作るとき」にだけ付ける。
     付け損ねると、直して出し直しても付け直さない＝ずっと Google の入口で 403 になり、関数の中まで届かない。
     firebase-functions 6.6 の onCall には呼べる人を指定する口が効かない（callable の宣言に invoker が載らない）ので、コードでは直せない。
   見分け方（ログインなしで POST する）
     ・関数まで届いた … 関数が自分の言葉で断る（callable は 401 と JSON の error.status = UNAUTHENTICATED／recognizeSheet は 401 と JSON の ok:false）
     ・入口で止まった … 403 と HTML（「Forbidden」「Your client does not have permission」）＝呼び出しの権限が無い
     ・それ以外         … 分からない（関数が無い 404 など）。止めて調べる */
function classifyProbe(status, contentType, body) {
  const ct = String(contentType || '').toLowerCase()
  const text = String(body == null ? '' : body)
  let json = null
  if (ct.includes('application/json')) { try { json = JSON.parse(text) } catch { json = null } }
  if (status === 401 && json && ((json.error && json.error.status === 'UNAUTHENTICATED') || json.ok === false)) return 'reachable'
  if (status === 403 && !json && /forbidden|does not have permission/i.test(text)) return 'blocked'
  if (status === 404) return 'missing'
  return 'unknown'
}
const PROBE_FUNCTIONS = ['issueStaffAccount', 'reissueStaffPassword', 'changeFirstPassword', 'recognizeSheet']
const probeUrl = (project, name, region = 'asia-northeast1') => `https://${region}-${project}.cloudfunctions.net/${name}`
const probeBody = (name) => (name === 'recognizeSheet' ? {} : { data: {} })

module.exports = { classifyProbe, PROBE_FUNCTIONS, probeUrl, probeBody }
