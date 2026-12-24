#!/usr/bin/env node
/* 出したあとに、職員の発行・再発行・初回の変更（と文字読み取り）の関数が「画面から呼べる」かを確かめる（2026-12-24 点検 M-2）。
   ★読むだけ（ログインなしで POST し、断られ方を見るだけ。関数は何もせずに断る）。何も書かない。
   使い方: node functions/scripts/check-callables.mjs --project cruto-motion
   終わりの数: 0 = 全部呼べる／1 = 呼べないものがある（入口で 403）／2 = 引数が違う／3 = 分からないものがある
   呼べないときの直し方（発注者の合図が要る・本番の設定の変更）:
     gcloud run services add-iam-policy-binding <関数名を小文字にしたもの> --region asia-northeast1 \
       --member=allUsers --role=roles/run.invoker --project cruto-motion
   （関数の中で必ずログインと staff を確かめるので、だれでも「呼べる」だけで、だれでも「使える」わけではない） */
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const { classifyProbe, PROBE_FUNCTIONS, probeUrl, probeBody } = require('../src/callable-probe.js')

const argv = process.argv.slice(2)
const i = argv.indexOf('--project')
const project = i >= 0 ? argv[i + 1] : ''
if (argv.length !== 2 || !project || !/^[a-z][a-z0-9-]{4,}$/.test(project)) {
  console.error('使い方: node functions/scripts/check-callables.mjs --project cruto-motion'); process.exit(2)
}
let blocked = 0, unknown = 0
for (const name of PROBE_FUNCTIONS) {
  let st = 0, ct = '', body = ''
  try {
    const r = await fetch(probeUrl(project, name), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(probeBody(name)) })
    st = r.status; ct = r.headers.get('content-type') || ''; body = await r.text()
  } catch (e) { st = -1 }
  const v = classifyProbe(st, ct, body)
  const say = { reachable: '呼べる（関数まで届いて、ログインが無いので断られた）', blocked: '呼べない（入口で 403。呼び出しの権限が無い）', missing: '関数が無い（404）', unknown: `分からない（${st}）` }[v]
  console.log(`${name}: ${say}`)
  if (v === 'blocked') blocked++
  else if (v !== 'reachable') unknown++
}
process.exit(blocked ? 1 : unknown ? 3 : 0)
