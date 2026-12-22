/* 過去の点を固定する道具（scripts/freeze-past-scores.mjs）の検査（★2026-12-22）
 *
 * 本番には繋がない。Firestore の REST を、メモリの中の作り物の台帳に差し替えて確かめる。
 * 利用者・測定はすべて作り物（氏名は持たない）。
 *
 * 確かめること
 *   ・下見は 1 件も書かない
 *   ・--write 相当は、決めた 4 項目だけを書く（ほかの項目は 1 文字も変わらない）
 *   ・もう一度流しても何も変わらない
 *   ・戻すと、書く前と完全に同じになる
 *   ・固定したあとは、新しい版の画面の点が、変える前の版の点と同じ
 *   ・固定した記録の測定値を実際に変えたら、新しい決まりの点が保存される
 *   ・--write と --project cruto-motion がそろわなければ書かない */
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import {
  planFreeze, applyFreeze, planRevert, applyRevert, verifyFrozen, restStore, encode, plain, parseArgs,
  FROZEN_BY, FREEZE_FIELDS, ALLOWED_PROJECT,
} from './freeze-past-scores.mjs'
import { legacyScoreOf, scoreOf, resolveScore, scoreToStore, AXIS_IDS } from '../src/data/score.js'

const here = dirname(fileURLToPath(import.meta.url))
let pass = 0, fail = 0
const ok = (c, name) => { if (c) pass++; else { fail++; console.log('  FAIL ' + name) } }
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b)

/* ---- 作り物の台帳（REST の形で持つ） ---- */
const FULL = { walk5: 3.2, walk5max: 2.6, balR: 30, balL: 22, gripR: 24, gripL: 22, tug: 7.1, height: 150, weight: 50 }
const PART = { walk5: 4.8, gripR: 18, height: 152, weight: 47 }            // 一部だけ測った（新旧で点が違う）
const EMPTY = { walk5: null, walk5max: null, balR: null, balL: null, gripR: null, gripL: null, tug: null, height: null, weight: null }
const USERS = { u1: { sex: 'F', name: 'x' }, u2: { sex: 'M', name: 'x' }, u3: { sex: '女', name: 'x' }, u4: { name: 'x' } }
const kept = legacyScoreOf('F', FULL)
const MEAS = {
  'u1_2024': { userId: 'u1', year: 2024, date: '2024/05/01', values: FULL, source: 'csv', review: false, kclAnswers: { q1: 1, q2: 0 } },
  'u1_2025': { userId: 'u1', year: 2025, date: '2025/05/01', values: PART, source: 'csv', inbody: { smi: 6.1 } },
  'u2_2025': { userId: 'u2', year: 2025, values: PART, memo: ['a', 'b'] },
  'u2_2023': { userId: 'u2', year: 2023, values: EMPTY, kclAnswers: { q1: 1 } },                 // 何も測っていない（印なし）
  'u1_2023': { userId: 'u1', year: 2023, values: FULL, axes: kept.axes, total: kept.total, source: 'ocr' },   // もう点がある
  'u1_2022': { userId: 'u1', year: 2022, values: PART, axes: { walk: 1, balance: 1, grip: 1, mobility: 1, body: 1 }, total: 20 }, // 点はあるが古い
  'u1_v': { userId: 'u1', year: 2021, values: FULL, voided: true },
  'x_un': { userId: 'u1', year: 2021, values: FULL, unassigned: true },
  'u1_ib': { userId: 'u1', year: 2020, values: { height: 150, weight: 50 }, inbodyOnly: true },
  'u9_2025': { userId: 'u9', year: 2025, values: FULL },                                          // 持ち主が台帳に居ない
  'u3_2025': { userId: 'u3', year: 2025, values: FULL },                                          // 性別が M/F でない（変える前は 0 点）
  'u4_2025': { userId: 'u4', year: 2025, values: FULL },                                          // 性別なし
}
function fakeFirestore(project) {
  let clock = 0
  const tick = () => new Date(Date.UTC(2026, 0, 1, 0, 0, ++clock)).toISOString()
  const cols = { users: {}, measurements: {} }
  const put = (col, id, data) => { cols[col][id] = { fields: Object.fromEntries(Object.entries(data).map(([k, v]) => [k, encode(v)])), updateTime: tick() } }
  for (const [id, d] of Object.entries(USERS)) put('users', id, d)
  for (const [id, d] of Object.entries(MEAS)) put('measurements', id, d)
  const calls = { get: 0, patch: 0, other: 0, masks: [], userMasks: [] }
  const base = `https://firestore.googleapis.com/v1/projects/${project}/databases/(default)/documents/`
  const res = (status, body) => ({ ok: status < 300, status, json: async () => body, text: async () => JSON.stringify(body) })
  const fetchFn = async (url, opt = {}) => {
    if (!url.startsWith(base)) { calls.other++; return res(404, {}) }
    const u = new URL(url)
    const path = decodeURIComponent(u.pathname.split('/documents/')[1]).split('/')
    const method = opt.method || 'GET'
    if (method === 'GET' && path.length === 1) {
      calls.get++
      const mask = u.searchParams.getAll('mask.fieldPaths')
      if (path[0] === 'users') calls.userMasks.push(mask)
      const docs = Object.entries(cols[path[0]] || {}).map(([id, d]) => ({
        name: `projects/${project}/databases/(default)/documents/${path[0]}/${id}`,
        fields: mask.length ? Object.fromEntries(Object.entries(d.fields).filter(([k]) => mask.includes(k))) : structuredClone(d.fields),
        updateTime: d.updateTime,
      }))
      /* ページ送りも通す（2 件ずつ） */
      const start = Number(u.searchParams.get('pageToken') || 0)
      const page = docs.slice(start, start + 5)
      return res(200, { documents: page, ...(start + 5 < docs.length ? { nextPageToken: String(start + 5) } : {}) })
    }
    if (method === 'PATCH' && path[0] === 'measurements' && path.length === 2) {
      calls.patch++
      const d = cols.measurements[path[1]]
      const mask = u.searchParams.getAll('updateMask.fieldPaths')
      calls.masks.push(mask)
      const want = u.searchParams.get('currentDocument.updateTime')
      if (!d) return res(404, { error: 'NOT_FOUND' })
      if (want && want !== d.updateTime) return res(409, { error: 'FAILED_PRECONDITION' })
      if (!mask.length) return res(400, { error: 'updateMask が無い書き込みは丸ごと置き換えになる' })
      const body = JSON.parse(opt.body).fields || {}
      for (const k of mask) { if (k in body) d.fields[k] = body[k]; else delete d.fields[k] }
      d.updateTime = tick()
      return res(200, {})
    }
    calls.other++
    return res(400, {})
  }
  const dump = () => JSON.stringify(Object.fromEntries(Object.entries(cols.measurements).map(([id, d]) => [id, d.fields])))
  const doc = (id) => Object.fromEntries(Object.entries(cols.measurements[id].fields).map(([k, v]) => [k, plain(v)]))
  return { fetchFn, calls, dump, doc, cols, put }
}

/* ---- 1. 下見は何も書かない ---- */
const fake = fakeFirestore(ALLOWED_PROJECT)
const store = restStore({ project: ALLOWED_PROJECT, token: 't'.repeat(50), fetchFn: fake.fetchFn })
const before = fake.dump()
const users = await store.list('users', ['sex'])
const meas = await store.list('measurements')
ok(users.length === 4 && meas.length === Object.keys(MEAS).length, 'ページ送りをまたいで全件読む')
ok(fake.calls.userMasks.every(m => eq(m, ['sex'])), '利用者は性別だけを読む（氏名を読まない）')
ok(users.every(u => !('name' in u.data)), '読んだ利用者に氏名が入っていない')
const { targets, report } = planFreeze(users, meas)
ok(fake.calls.patch === 0 && fake.dump() === before, '下見は 1 件も書かない')
ok(eq(targets.map(t => t.id).sort(), ['u1_2024', 'u1_2025', 'u2_2023', 'u2_2025']), '対象は「点の保存が無い・採点の対象」だけ: ' + targets.map(t => t.id))
ok(report.voided === 1 && report.unassigned === 1 && report.inbodyOnly === 1 && report.noOwner === 1, '除いた件数')
ok(report.scored === 8 && report.hasScore === 2 && report.failedOnMain === 2, '採点の対象・すでに点がある・採点に失敗していた、の件数')
ok(report.storedStale === 1, '点はあるが古い記録は、触らずに件数だけ出す')
ok(report.wouldChange === 3 && report.wouldChangeOwners === 2, '固定しなかった場合に表示が変わる件数（一部だけ測った 2 件＋何も測っていない 1 件）')
ok(report.nothingMeasured === 1, '何も測っていない記録の件数')
ok(Object.values(report.dist).reduce((a, b) => a + b, 0) === 4, '点の分布の合計＝対象の件数')
const tEmpty = targets.find(t => t.id === 'u2_2023')
ok(tEmpty.total === 52 && eq(tEmpty.axes, { walk: 5, balance: 1, grip: 1, mobility: 5, body: 1 }), '何も測っていない記録には、変える前の画面どおり 52 点を書く')
for (const t of targets) {
  const sex = USERS[MEAS[t.id].userId].sex
  const old = legacyScoreOf(sex, MEAS[t.id].values)
  ok(t.total === old.total && eq(t.axes, old.axes), `書く値は変える前の式の点: ${t.id}`)
  ok(eq(Object.keys(t.axes), AXIS_IDS) && AXIS_IDS.every(k => Number.isInteger(t.axes[k]) && t.axes[k] >= 1 && t.axes[k] <= 5), `axes の形は本登録が保存していたのと同じ: ${t.id}`)
}
const lines = []; (await import('./freeze-past-scores.mjs')).printReport(report, (l) => lines.push(l))
ok(!/u\d_20|x_un/.test(lines.join('\n')), '下見の出力に文書 ID（参加者 ID を含む）を出さない')

/* ---- 2. 固定する: 決めた 4 項目だけを書く ---- */
const snapshot = Object.fromEntries(Object.keys(MEAS).map(id => [id, fake.doc(id)]))
const log = []
const r1 = await applyFreeze(store, targets, { nowIso: '2026-12-22T00:00:00.000Z', onProgress: (id, s) => log.push([id, s]) })
ok(r1.done === 4 && r1.failed === 0 && fake.calls.patch === 4, '4 件を 1 件ずつ書く')
ok(log.length === 4 && log.every(([, s]) => s === 'ok'), '1 件ごとに済んだ印が残る')
ok(fake.calls.masks.every(m => eq([...m].sort(), [...FREEZE_FIELDS].sort())), '書く項目は updateMask で 4 項目に固定')
for (const id of Object.keys(MEAS)) {
  const a = snapshot[id], b = fake.doc(id)
  const isTarget = targets.some(t => t.id === id)
  if (!isTarget) { ok(eq(a, b), `対象でない文書は 1 文字も変わらない: ${id}`); continue }
  const rest = Object.fromEntries(Object.entries(b).filter(([k]) => !FREEZE_FIELDS.includes(k)))
  ok(eq(a, rest), `対象の文書も、足した 4 項目のほかは変わらない: ${id}`)
  ok(b.scoreFrozenBy === FROZEN_BY && b.scoreFrozenAt === '2026-12-22T00:00:00.000Z' && typeof b.total === 'number', `固定の印が付く: ${id}`)
}
ok(eq(fake.doc('u1_2024').kclAnswers, { q1: 1, q2: 0 }) && eq(fake.doc('u2_2025').memo, ['a', 'b']) && eq(fake.doc('u1_2025').inbody, { smi: 6.1 }), '問診・体組成・ほかの項目が残る')

/* ---- 3. 固定後は、新しい版でも変える前と同じ点が出る ---- */
const meas2 = await store.list('measurements')
const v = verifyFrozen(users, meas2)
ok(v.frozen === 4 && v.mismatch === 0, '固定した 4 件は、画面の点が変える前と同じ')
for (const t of targets) {
  const m = fake.doc(t.id), sex = USERS[m.userId].sex
  const shown = resolveScore({ sex }, m.values, { axes: m.axes, total: m.total })
  const old = legacyScoreOf(sex, m.values)
  ok(shown.kept === true && shown.total === old.total && eq(shown.axes, old.axes), `固定した点をそのまま出す: ${t.id}`)
}
{ const m = fake.doc('u1_2025'); const now = scoreOf({ sex: 'F' }, m.values); ok(!eq(now.axes, m.axes), '（前提）固定していなければ、この記録は軸の点が変わっていた') }
{ const m = fake.doc('u2_2025'); const now = scoreOf({ sex: 'M' }, m.values); ok(now.total !== m.total, '（前提）固定していなければ、この記録は総合点が変わっていた') }

/* ---- 4. もう一度流しても変わらない ---- */
const afterFirst = fake.dump()
const again = planFreeze(users, meas2)
ok(again.targets.length === 0 && again.report.frozenBefore === 4 && again.report.hasScore === 6, '2 回目は対象 0 件（固定済みは「すでに点がある」に数える）')
const r2 = await applyFreeze(store, again.targets, { nowIso: '2027-01-01T00:00:00.000Z' })
ok(r2.done === 0 && fake.calls.patch === 4 && fake.dump() === afterFirst, '2 回目は 1 件も書かない')

/* ---- 5. 読んだあとに誰かが直した文書には書かない ---- */
{
  const f = fakeFirestore(ALLOWED_PROJECT)
  const st = restStore({ project: ALLOWED_PROJECT, token: 't'.repeat(50), fetchFn: f.fetchFn })
  const us = await st.list('users', ['sex']), ms = await st.list('measurements')
  const p = planFreeze(us, ms)
  f.put('measurements', 'u1_2025', { ...MEAS['u1_2025'], values: FULL })        // 読んだあとに職員が直した
  delete f.cols.measurements['u2_2025']                                         // 読んだあとに消えた
  const lg = []
  const r = await applyFreeze(st, p.targets, { nowIso: 'x', onProgress: (id, s) => lg.push([id, s]) })
  ok(r.done === 2 && r.failed === 2, '直された文書・消えた文書には書かず、残りは続ける')
  ok(!('total' in f.doc('u1_2025')) && !('u2_2025' in f.cols.measurements), '直された文書に古い点を書かない・消えた文書を作り直さない')
  ok(lg.filter(([, s]) => s.startsWith('ng')).length === 2, '書けなかった文書が進み具合に残る')
}

/* ---- 6. 戻す ---- */
const backups = targets.map(t => ({ id: t.id, data: Object.fromEntries(Object.entries(t.raw.fields).map(([k, x]) => [k, plain(x)])) }))
ok(targets.every(t => t.raw && t.raw.name.endsWith('/' + t.id) && !('total' in t.raw.fields)), '控えは書き換え前の文書そのもの')
/* 固定のあとで、1 件は職員が測定値を直した（＝アプリが新しい決まりの点を書き、固定の印を外した） */
{
  const m = fake.doc('u2_2025'); const nv = { ...m.values, tug: 9.9 }
  const sc = scoreToStore(m, { sex: 'M' }, nv)
  ok(sc && eq(sc, (({ axes, total }) => ({ axes, total }))(scoreOf({ sex: 'M' }, nv))), '固定した記録の測定値を実際に変えたら、新しい決まりの点を保存する')
  ok(scoreToStore(m, { sex: 'M' }, m.values) === null, '測定値が変わっていない保存では、固定した点に触らない')
  ok(scoreToStore(null, { sex: 'M' }, PART) !== null && scoreToStore(null, { sex: '' }, PART) === null, '新しい測定は点を保存する（性別が無い人は書かない）')
  const { scoreFrozenAt, scoreFrozenBy, ...restDoc } = m
  fake.put('measurements', 'u2_2025', { ...restDoc, values: nv, ...sc })
}
const cur = new Map((await store.list('measurements')).map(d => [d.id, d]))
const rv = planRevert([...backups, { id: 'gone_1', data: {} }], cur)
ok(rv.plan.length === 3 && rv.skip.notOurs === 1 && rv.skip.gone === 1, '戻す対象は、固定したままの 3 件だけ（直された 1 件・無い 1 件は触らない）')
const patchBefore = fake.calls.patch
const r3 = await applyRevert(store, rv.plan)
ok(r3.done === 3 && r3.failed === 0 && fake.calls.patch === patchBefore + 3, '3 件を戻す')
for (const id of ['u1_2024', 'u1_2025', 'u2_2023']) ok(eq(fake.doc(id), snapshot[id]), `戻すと書く前と完全に同じ: ${id}`)
ok(typeof fake.doc('u2_2025').total === 'number' && fake.doc('u2_2025').values.tug === 9.9, '固定のあとで直された記録は、戻すときに触らない')
for (const id of Object.keys(MEAS)) if (!targets.some(t => t.id === id)) ok(eq(fake.doc(id), snapshot[id]), `戻しても対象でない文書は変わらない: ${id}`)
ok(fake.calls.other === 0, '決めた入口のほかは 1 回も呼ばない')

/* ---- 7. 書く条件（--write と --project cruto-motion の両方） ---- */
ok(parseArgs([]).write === false, '何も付けなければ書かない')
ok(parseArgs(['--write']).write === false, '--write だけでは書かない')
ok(parseArgs(['--project', 'cruto-motion']).write === false, '--project だけでは書かない')
ok(parseArgs(['--write', '--project', 'cruto-hr-prod']).write === false, 'ほかのプロジェクトでは書かない')
ok(parseArgs(['--write', '--project', 'cruto-motion']).write === true, '両方そろえば書く')
ok(parseArgs(['--revert', '/x', '--project', 'cruto-motion']).write === false && parseArgs(['--revert', '/x']).revert === '/x', '戻すのも --write が無ければ下見')
/* 実物を起動する。ここで試すのは「認証を取りに行く前に止まる」道だけ（gcloud も通信も呼ばれない） */
const tool = join(here, 'freeze-past-scores.mjs')
const run = (args) => spawnSync(process.execPath, [tool, ...args], { encoding: 'utf8', env: { ...process.env, PATH: '/nonexistent' } })
{ const r = run(['--write', '--project', 'cruto-hr-prod']); ok(r.status === 2 && r.stdout.startsWith('プロジェクト: cruto-hr-prod') && /止めます/.test(r.stdout), 'ほかのプロジェクトは、最初にプロジェクトを表示して止まる') }
{ const r = run(['--write']); ok(r.status === 2 && /両方が要ります/.test(r.stdout), '--write だけなら何も書かずに止まる') }
{ const r = run(['--revert']); ok(r.status === 2, '--revert に場所が無ければ止まる') }
{ const r = run([]); ok(r.status === 1 && /ADC が取れません/.test(r.stdout) && r.stdout.includes('下見です'), '認証が取れなければ止まる（下見と表示してから）') }

/* ---- 8. 道具とアプリの作り（書き方を固定する） ---- */
const src = readFileSync(tool, 'utf8')
const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
ok(/updateMask\.fieldPaths/.test(code) && !/method:\s*'(POST|PUT|DELETE)'/.test(code), '書き込みは updateMask 付きの PATCH だけ（丸ごと書き・削除が無い）')
ok(/cruto-data-archive/.test(code) && /mode:\s*0o600/.test(code) && !/writeFileSync\(\s*join\(here/.test(code), '控えはリポジトリの外・権限 600')
ok(code.indexOf('writeFileSync(before') > 0 && code.indexOf('writeFileSync(before') < code.indexOf('await applyFreeze(store'), '控えを取ってから書く')
ok(/list\('users', \['sex'\]\)/.test(code), '利用者は性別だけを読む')
ok(!/console\.log\([^)]*\bt\.id\b/.test(code), '文書 ID を画面に出さない')
const strip = (f) => readFileSync(join(here, '..', f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
const rd = strip('src/lib/realdata.js'), dbs = strip('src/lib/db.js')
ok(/target\.frozenBy\)\s*\{\s*doc\.scoreFrozenAt = fs\.deleteField\(\); doc\.scoreFrozenBy = fs\.deleteField\(\)/.test(rd), '測定値を直して点を付け直したら、固定の印を外す（個別の保存）')
ok(/scoreToStore\(before\[year\]/.test(dbs) && /doc\.axes = sc\.axes; doc\.total = sc\.total/.test(dbs), '名簿の一括取り込みも点を保存する')
ok(/const sc = D\.scoreOf\(user, v\)/.test(dbs) && /values: v, axes: ax, total,/.test(dbs), '読み取りの本登録は点を保存する')

console.log(`check-score-freeze: ${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
