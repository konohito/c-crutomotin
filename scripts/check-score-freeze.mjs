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
import { legacyScoreOf, scoreOf, resolveScore, scoreToStore, sameValues, keepBmi, formValuesOf, formTextOf, AXIS_IDS } from '../src/data/score.js'
import { isInbodyOnlyRecord } from '../src/lib/realdata.js'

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
  /* 保存値の形が揃っていない記録（数値が文字・小数 3 桁・BMI が計算値と違う／BMI だけある） */
  'u1_2019': { userId: 'u1', year: 2019, values: { walk5: '3.2', walk5max: 2.612, balR: 30, gripR: '24', tug: 7.1, height: 150, weight: 50, bmi: 22.9 } },
  'u2_2019': { userId: 'u2', year: 2019, values: { bmi: 23.4 } },
}
/* 新しい版が配信のあとに作る記録（測定値も点も無い・印も無い）。BEFORE より後に作られる */
const BEFORE = '2026-06-01T00:00:00Z'
const LATE = {
  'u1_late_kcl': { userId: 'u1', year: 2026, date: '2026/07/01', kclAnswers: { q1: 'yes' } },                 // 問診票の本登録（commitKclRecognition の形）
  'u1_late_ib': { userId: 'u1', year: 2026, date: '2026/07/02', inbody: { smi: 6.0, testDate: '2026/07/02' } }, // 体組成の保存（saveInbody の形）
  'u2_late_m': { userId: 'u2', year: 2026, date: '2026/07/03', values: PART },                                 // 固定のあとに古い版で保存された測定
}
function fakeFirestore(project) {
  let clock = 0
  const tick = () => new Date(Date.UTC(2026, 0, 1, 0, 0, ++clock)).toISOString()
  const cols = { users: {}, measurements: {} }
  const put = (col, id, data, createTime) => { const t = tick(); cols[col][id] = { fields: Object.fromEntries(Object.entries(data).map(([k, v]) => [k, encode(v)])), updateTime: t, createTime: createTime || (cols[col][id] && cols[col][id].createTime) || t } }
  for (const [id, d] of Object.entries(USERS)) put('users', id, d)
  for (const [id, d] of Object.entries(MEAS)) put('measurements', id, d)
  for (const [id, d] of Object.entries(LATE)) put('measurements', id, d, '2026-07-01T00:00:00Z')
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
        updateTime: d.updateTime, createTime: d.createTime,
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
ok(users.length === 4 && meas.length === Object.keys(MEAS).length + Object.keys(LATE).length, 'ページ送りをまたいで全件読む')
ok(fake.calls.userMasks.every(m => eq(m, ['sex'])), '利用者は性別だけを読む（氏名を読まない）')
ok(users.every(u => !('name' in u.data)), '読んだ利用者に氏名が入っていない')
const { targets, report } = planFreeze(users, meas, { before: BEFORE })
ok(fake.calls.patch === 0 && fake.dump() === before, '下見は 1 件も書かない')
ok(eq(targets.map(t => t.id).sort(), ['u1_2019', 'u1_2024', 'u1_2025', 'u2_2019', 'u2_2023', 'u2_2025']), '対象は「点の保存が無い・採点の対象」だけ: ' + targets.map(t => t.id))
ok(report.voided === 1 && report.unassigned === 1 && report.inbodyOnly === 1 && report.noOwner === 1, '除いた件数')
ok(report.scored === 13 && report.hasScore === 2 && report.failedOnMain === 2, '採点の対象・すでに点がある・採点に失敗していた、の件数')
ok(report.storedStale === 1, '点はあるが古い記録は、触らずに件数だけ出す')
ok(report.wouldChange === 4 && report.wouldChangeOwners === 2, '固定しなかった場合に表示が変わる件数: ' + report.wouldChange)
/* 配信のあとに流したときの守り */
ok(report.createdAfter === 3 && !targets.some(t => t.id in LATE), '--before より後に作られた記録（問診だけ・体組成だけ・あとから保存した測定）は対象にしない')
{
  const loose = planFreeze(users, meas)   // 日時を絞らない（＝いま）と…
  const kclOnly = loose.targets.find(t => t.id === 'u1_late_kcl')
  ok(!!kclOnly && kclOnly.total === 52, '（前提）絞らなければ、新しい版が作った問診だけの記録に 52 点を書いてしまう＝だから --before が要る')
  ok(!isInbodyOnlyRecord(LATE['u1_late_kcl']) && !isInbodyOnlyRecord(LATE['u1_late_ib']), '（前提）問診だけ・体組成だけの記録には「体力測定なし」の印が付かないので、印の判定では外れない')
  ok(isInbodyOnlyRecord({ inbodyOnly: true, kclAnswers: { q1: 'yes' } }) && isInbodyOnlyRecord({ inbodyOnly: true, values: { height: 150, weight: 50 } }), '印が付いた測定値なしの記録は、日時に関係なく外れる')
  const noTime = planFreeze(users, meas.map(d => ({ ...d, createTime: undefined })), { before: BEFORE })
  ok(noTime.targets.length === 0, '作成日時が読めない文書には書かない')
}
/* 保存値の形 */
ok(eq(report.shape, { strNum: 1, dec3: 1, bmiDiff: 1, bmiOnly: 1 }), '保存値の形の件数: ' + JSON.stringify(report.shape))
ok(report.noopChanged === 0, '何も直さず保存しても「変わった」と判定される固定対象は 0 件')
ok(report.nothingMeasured === 1, '何も測っていない記録の件数')
ok(Object.values(report.dist).reduce((a, b) => a + b, 0) === 6, '点の分布の合計＝対象の件数')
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
const ALL = [...Object.keys(MEAS), ...Object.keys(LATE)]
const snapshot = Object.fromEntries(ALL.map(id => [id, fake.doc(id)]))
const log = []
const r1 = await applyFreeze(store, targets, { nowIso: '2026-12-22T00:00:00.000Z', onProgress: (id, s) => log.push([id, s]) })
ok(r1.done === 6 && r1.failed === 0 && fake.calls.patch === 6, '6 件を 1 件ずつ書く')
ok(log.length === 6 && log.every(([, s]) => s === 'ok'), '1 件ごとに済んだ印が残る')
ok(fake.calls.masks.every(m => eq([...m].sort(), [...FREEZE_FIELDS].sort())), '書く項目は updateMask で 4 項目に固定')
for (const id of ALL) {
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
ok(v.frozen === 6 && v.mismatch === 0, '固定した 6 件は、画面の点が変える前と同じ')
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
const again = planFreeze(users, meas2, { before: BEFORE })
ok(again.targets.length === 0 && again.report.frozenBefore === 6 && again.report.hasScore === 8, '2 回目は対象 0 件（固定済みは「すでに点がある」に数える）')
const r2 = await applyFreeze(store, again.targets, { nowIso: '2027-01-01T00:00:00.000Z' })
ok(r2.done === 0 && fake.calls.patch === 6 && fake.dump() === afterFirst, '2 回目は 1 件も書かない')

/* ---- 5. 読んだあとに誰かが直した文書には書かない ---- */
{
  const f = fakeFirestore(ALLOWED_PROJECT)
  const st = restStore({ project: ALLOWED_PROJECT, token: 't'.repeat(50), fetchFn: f.fetchFn })
  const us = await st.list('users', ['sex']), ms = await st.list('measurements')
  const p = planFreeze(us, ms, { before: BEFORE })
  f.put('measurements', 'u1_2025', { ...MEAS['u1_2025'], values: FULL })        // 読んだあとに職員が直した
  delete f.cols.measurements['u2_2025']                                         // 読んだあとに消えた
  const lg = []
  const r = await applyFreeze(st, p.targets, { nowIso: 'x', onProgress: (id, s) => lg.push([id, s]) })
  ok(r.done === 4 && r.failed === 2, '直された文書・消えた文書には書かず、残りは続ける')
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
ok(rv.plan.length === 5 && rv.skip.notOurs === 1 && rv.skip.gone === 1, '戻す対象は、固定したままの 5 件だけ（直された 1 件・無い 1 件は触らない）')
const patchBefore = fake.calls.patch
const r3 = await applyRevert(store, rv.plan)
ok(r3.done === 5 && r3.failed === 0 && fake.calls.patch === patchBefore + 5, '5 件を戻す')
for (const id of ['u1_2024', 'u1_2025', 'u2_2023', 'u1_2019', 'u2_2019']) ok(eq(fake.doc(id), snapshot[id]), `戻すと書く前と完全に同じ: ${id}`)
ok(typeof fake.doc('u2_2025').total === 'number' && fake.doc('u2_2025').values.tug === 9.9, '固定のあとで直された記録は、戻すときに触らない')
for (const id of ALL) if (!targets.some(t => t.id === id)) ok(eq(fake.doc(id), snapshot[id]), `戻しても対象でない文書は変わらない: ${id}`)
ok(fake.calls.other === 0, '決めた入口のほかは 1 回も呼ばない')

/* ---- 7. 書く条件（--write と --project cruto-motion の両方） ---- */
const W = ['--write', '--project', 'cruto-motion']
ok(parseArgs([]).write === false && !parseArgs([]).error, '何も付けなければ下見')
ok(parseArgs(['--write']).write === false, '--write だけでは書かない')
ok(parseArgs(['--project', 'cruto-motion']).write === false, '--project だけでは書かない')
ok(parseArgs(['--write', '--project', 'cruto-hr-prod', '--before', '2026-01-01T00:00:00Z']).write === false, 'ほかのプロジェクトでは書かない')
ok(parseArgs(W).write === false && /--before/.test(parseArgs(W).error), '固定は --before が無ければ書かない')
ok(parseArgs([...W, '--before', '2026-01-01T00:00:00Z']).write === true, '--write・--project・--before がそろえば書く')
ok(!!parseArgs([...W, '--before', 'きのう']).error && !!parseArgs([...W, '--before', '2999-01-01T00:00:00Z']).error, '読めない日時・先の日時は止める')
ok(parseArgs(['--revert', '/x', '--project', 'cruto-motion']).write === false && parseArgs(['--revert', '/x']).revert === '/x', '戻すのも --write が無ければ下見')
ok(parseArgs(['--revert', '/x', ...W]).write === true, '戻すときは --before は要らない')
for (const bad of [['--revert=/x', ...W], ['--revert', ...W], ['--wirte', '--project', 'cruto-motion'], [...W, '--yes'], ['/x', ...W], ['--project'], ['--before']]) {
  const r = parseArgs(bad)
  ok(!!r.error && r.write === false, `知らない引数・値の無い引数は止める: ${bad.join(' ')}`)
}
/* 実物を起動する。ここで試すのは「認証を取りに行く前に止まる」道だけ（gcloud も通信も呼ばれない） */
const tool = join(here, 'freeze-past-scores.mjs')
const run = (args) => spawnSync(process.execPath, [tool, ...args], { encoding: 'utf8', env: { ...process.env, PATH: '/nonexistent' } })
{ const r = run(['--write', '--project', 'cruto-hr-prod']); ok(r.status === 2 && r.stdout.startsWith('プロジェクト: cruto-hr-prod') && /止めます/.test(r.stdout), 'ほかのプロジェクトは、最初にプロジェクトを表示して止まる') }
{ const r = run(['--write']); ok(r.status === 2 && /両方が要ります/.test(r.stdout), '--write だけなら何も書かずに止まる') }
{ const r = run(['--revert']); ok(r.status === 2, '--revert に場所が無ければ止まる') }
{ const r = run(['--revert=/tmp/x', ...W]); ok(r.status === 2 && /知らない引数/.test(r.stdout) && !/書き込みます/.test(r.stdout), '--revert=場所 の形は、固定に進まず何もせずに止まる') }
{ const r = run(W); ok(r.status === 2 && /--before/.test(r.stdout), '--before が無い固定は止まる') }
{ let threw = false; try { await store.update('u1_2024', { set: {}, remove: [] }) } catch { threw = true } ok(threw, '項目の指定が空の書き込みは送らない') }
{ let threw = false; try { await store.update('u1_2024', { set: { values: {} }, remove: [] }) } catch { threw = true } ok(threw, '決めた 4 項目のほかは書けない') }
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
ok(/scoreToStore\(ex, \{ sex: u\.sex \}, values\)/.test(dbs) && /doc\.axes = sc\.axes; doc\.total = sc\.total/.test(dbs), '名簿の一括取り込みも点を保存する')
ok(/const sc = D\.scoreOf\(user, v\)/.test(dbs) && /values: v, axes: ax, total,/.test(dbs), '読み取りの本登録は点を保存する')

/* ---- 9. 「測定値が変わったか」の比べ方（緩めすぎない） ---- */
const B = { walk5: 3.2, walk5max: 2.6, balR: 30, balL: 22, gripR: 24, gripL: 22, tug: 7.1, height: 150, weight: 50, bmi: 22.2 }
ok(sameValues(B, { ...B }), '同じ値は同じ')
ok(sameValues({ ...B, walk5: '3.2', gripR: '24' }, B) && sameValues(B, { ...B, tug: '7.10' }), '文字の数値と数値は同じ')
ok(sameValues({ walk5: 3.2 }, { walk5: 3.2, tug: null, balR: undefined, gripR: '' }), '空・null・未設定は同じ')
ok(sameValues({ balR: 30 }, { balR: 30, balL: 30 }), '左右の片方だけの値は補って比べる')
ok(sameValues({ ...B, bmi: 22.9 }, { ...B, bmi: 22.2 }) && sameValues({ ...B, bmi: 22.9 }, { ...B, bmi: undefined }), 'BMI は身長・体重があれば計算値どうしで比べる')
ok(sameValues({ bmi: 23.4, gripR: 20 }, { gripR: 20 }) && eq(keepBmi({ bmi: 23.4 }, { gripR: 20 }).bmi, 23.4), 'BMI だけある記録は BMI を保ったまま比べる')
ok(!keepBmi(B, { gripR: 20 }).bmi, '身長・体重を消したときは、古い BMI を引き継がない')
for (const k of ['walk5', 'walk5max', 'balR', 'balL', 'gripR', 'gripL', 'tug', 'height', 'weight']) {
  ok(!sameValues(B, { ...B, [k]: B[k] + 0.01 }), `0.01 でも直したら「変わった」: ${k}`)
  ok(!sameValues(B, { ...B, [k]: null }) || k === 'balL' || k === 'gripL' || k === 'balR' || k === 'gripR', `消したら「変わった」: ${k}`)
  ok(!sameValues({ ...B, [k]: null, ...(k === 'balR' ? { balL: null } : k === 'balL' ? { balR: null } : k === 'gripR' ? { gripL: null } : k === 'gripL' ? { gripR: null } : {}) }, B), `足したら「変わった」: ${k}`)
}
ok(!sameValues({ bmi: 23.4 }, { bmi: 23.5 }) && !sameValues({ bmi: 23.4, gripR: 20 }, { gripR: 21 }), 'BMI だけの記録も、直したら「変わった」')
ok(!sameValues({ walk5: 3.456 }, { walk5: 3.46 }), '丸めて比べない（3.456 と 3.46 は違う）')
ok(!sameValues({ walk5: 0 }, { walk5: null }) && !sameValues({ gripR: 0, gripL: 0 }, {}), '0 は空ではない')
/* 編集画面: 開いて何も直さず保存 → 同じ。1 欄だけ直す → その欄だけ変わる */
const KEYS = ['walk5', 'walk5max', 'balR', 'balL', 'gripR', 'gripL', 'tug', 'height', 'weight']
const formOf = (v) => Object.fromEntries(KEYS.map(k => [k, formTextOf(v[k])]))
for (const [name, v] of Object.entries({ ふつう: B, 文字と小数3桁: MEAS['u1_2019'].values, BMIだけ: { bmi: 23.4 }, 空: {}, BMIが計算と違う: { ...B, bmi: 25.1 }, 一部: PART })) {
  const out = formValuesOf(v, formOf(v), KEYS)
  ok(sameValues(v, out), `開いて何も直さず保存しても「変わった」にならない: ${name}`)
  for (const sex of ['M', 'F']) ok(eq(legacyScoreOf(sex, keepBmi(v, out)).axes, legacyScoreOf(sex, v).axes), `何も直さない保存で、変える前の式の点が動かない: ${name} ${sex}`)
}
{
  const v = MEAS['u1_2019'].values
  const out = formValuesOf(v, { ...formOf(v), tug: '7.25' }, KEYS)
  ok(out.tug === 7.25 && out.walk5max === 2.612 && out.bmi === 22.9 && !sameValues(v, out), '1 欄だけ直すと、その欄だけ変わる（さわっていない欄は丸めない・BMI も保つ）')
  const out2 = formValuesOf(v, { ...formOf(v), weight: '52' }, KEYS)
  ok(out2.bmi === 23.1 && !sameValues(v, out2), '体重を直したら BMI を計算し直す')
  const out3 = formValuesOf(v, { ...formOf(v), tug: '' }, KEYS)
  ok(out3.tug === null && !sameValues(v, out3), '欄を消したら空になる')
  ok(formValuesOf({}, { ...formOf({}), walk5: '3.456' }, KEYS).walk5 === 3.46, '入力した値は従来どおり 2 桁に丸める')
}
/* 読み取りの本登録・個別の保存の作り */
ok(/const ex = exSnap\.exists\(\) \? exSnap\.data\(\) : null/.test(dbs) && /sameValues\(ex\.values, measurement\.values\)\) \{\s*delete measurement\.values; delete measurement\.axes; delete measurement\.total/.test(dbs), '同じ用紙の登録し直しで値が同じなら、測定値にも点にも触らない')
ok(/else if \(ex\.scoreFrozenBy\) \{\s*measurement\.scoreFrozenAt = firestore\.deleteField\(\); measurement\.scoreFrozenBy = firestore\.deleteField\(\)/.test(dbs), '登録し直しで値が変わったら、固定の印を外す')
ok(/const same = !!target && sameValues\(target\.values, values\)/.test(rd) && /\.\.\.\(same \? \{\} : \{ values: s\.values \}\)/.test(rd), '個別の保存: 比べ方は score.js の 1 か所・変わっていなければ測定値を書かない')
ok(/formValuesOf\(opened\.values, f,/.test(strip('src/modals/EditModals.jsx')), '編集画面は formValuesOf を使う')

console.log(`check-score-freeze: ${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
