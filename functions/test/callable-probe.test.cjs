'use strict'
/* 2026-12-24 点検 M-2：出したあとの「呼べるか」の見分け方（functions/src/callable-probe.js） */
const fs = require('fs')
const path = require('path')
const { classifyProbe, PROBE_FUNCTIONS } = require('../src/callable-probe')
let pass = 0, fail = 0
const check = (m, c) => { if (c) pass++; else { fail++; console.log('NG ' + m) } }
const J = 'application/json; charset=utf-8'
check('callable が自分で断った（401・UNAUTHENTICATED）は呼べる', classifyProbe(401, J, JSON.stringify({ error: { message: 'x', status: 'UNAUTHENTICATED' } })) === 'reachable')
check('recognizeSheet が自分で断った（401・ok:false）は呼べる', classifyProbe(401, J, JSON.stringify({ ok: false, error: 'ログインが必要です' })) === 'reachable')
check('入口の 403（HTML）は呼べない', classifyProbe(403, 'text/html; charset=UTF-8', '<html><title>403 Forbidden</title>Your client does not have permission') === 'blocked')
check('関数の 403（JSON）は「呼べない」にしない', classifyProbe(403, J, JSON.stringify({ ok: false, error: '閲覧権限がありません' })) === 'unknown')
check('404 は関数が無い', classifyProbe(404, 'text/html', 'Not Found') === 'missing')
check('200 や通信の失敗は分からない', classifyProbe(200, J, '{}') === 'unknown' && classifyProbe(-1, '', '') === 'unknown')
check('401 でも JSON でなければ呼べるとしない', classifyProbe(401, 'text/html', 'UNAUTHENTICATED') === 'unknown')
const IDX = fs.readFileSync(path.join(__dirname, '..', 'index.js'), 'utf8')
for (const n of PROBE_FUNCTIONS) check(`index.js が ${n} を export している（確かめる名前と出す名前が同じ）`, new RegExp(`exports\\.${n}\\s*=`).test(IDX))
const callables = [...IDX.matchAll(/exports\.(\w+)\s*=\s*wrapCall\(/g)].map((m) => m[1])
check('wrapCall で出す関数は全部確かめる', callables.length === 3 && callables.every((n) => PROBE_FUNCTIONS.includes(n)))
console.log(`callable-probe: ${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
