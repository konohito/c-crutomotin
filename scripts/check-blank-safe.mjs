/* 空欄・二度押し・同時登録・知らせの出し方を、壊しに行く側から固定する（2026-12-22）。
 *
 *   A) 保存まわり: 性別・生年月日が空の人の測定を保存しても落ちない／入れたら点が出る／消したら点が消える
 *   B) 参加者 ID の採番: 100 人同時・6 桁の番号（行政区を選ばない登録）・番号が尽きる・途中で失敗
 *   C) 知らせ: 成功の知らせを失敗と見せない／失敗の知らせを成功と見せない（全部の知らせを見る）
 *   D) 新規登録の二度押し・読み込み途中の保存
 *
 * 実行: node scripts/check-blank-safe.mjs
 * ★本番には繋がらない。素の node で動かすので import.meta.env が無く dbEnabled() は false
 *   （下で確かめている）。保存する関数は画面の名簿（メモリ）だけを書き換える。台帳はこのファイルの中の Map。
 *   利用者は「検査 一」のような作り物だけ。 */
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import D, { setUsers } from '../src/data/engine.js'
import { dbEnabled } from '../src/lib/db.js'
import { toEngineUser, saveMeasurement, saveUserFields, saveKclAnswers } from '../src/lib/realdata.js'
import { createUserWithFreshId, nextUserId } from '../src/lib/userId.js'
import { isFailMsg, failText, errText } from '../src/lib/errmsg.js'
import { kclScore } from '../src/data/kihon.js'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
let pass = 0, fail = 0
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('  FAIL ' + m) } }
const show = (x) => JSON.stringify(x, (k, v) => (typeof v === 'number' && !Number.isFinite(v) ? '#' + v : v === undefined ? '#undefined' : v))
const eq = (a, b, m) => ok(show(a) === show(b), `${m}（期待 ${show(b)} / 実際 ${show(a)}）`)
const read = (p) => readFileSync(join(root, p), 'utf8')

console.log('== 本番に繋がらない ==')
ok(dbEnabled() === false, 'この検査では台帳への接続が無効になっている')
if (dbEnabled()) { console.log('台帳への接続が有効です。中止します'); process.exit(1) }

const FULL = { walk5: 4.2, walk5max: 3.1, balR: 30, balL: 12, gripR: 22, gripL: 20, tug: 7.5, height: 150, weight: 48 }
const fresh = (user, meas = []) => { const u = toEngineUser({ id: '90001', name: '検査 一', kana: 'けんさ いち', muniName: 'ま市', ward: 'い地区', ...user }, meas); setUsers([u]); return D.users[0] }

console.log('== A. 性別・生年月日が空の人: 保存は止めない・採点はしない・入れたら点が出る ==')
{
  const u = fresh({})
  const s = await saveMeasurement(u.id, 2025, FULL, '2025/10/01', undefined, { create: true })
  eq(s.total, null, '性別・生年月日が空の人の保存で点が付いた')
  eq(u.series.length, 1, '採点できない人の測定が保存されていない')
  eq(u.meas[2025].values.walk5, 4.2, '採点できない人の測定値が消えた')
  eq([u.meas[2025].total, u.meas[2025].axes.walk], [null, null], '画面の名簿に点が入った')
  // 性別を入れたら、その場で点が出る（採点に生年月日は使わない。空でも点は消さない）
  await saveUserFields(u.id, { sex: 'F' })
  eq([u.sex, u.sexLabel, u.meas[2025].total], ['F', '女', 84], '性別だけ入れたとき')
  // 生年月日を入れたら年齢が出る。点は変わらない
  await saveUserFields(u.id, { birthDate: '1948/5/12' })
  eq([u.birth, u.age, u.meas[2025].total], [1948, D.CUR - 1948, 84], '生年月日を入れたとき')
  // 和暦でも読める
  await saveUserFields(u.id, { birthDate: '昭和23年5月12日' })
  eq([u.birth, u.meas[2025].total], [1948, 84], '和暦の生年月日')
  // 生年月日を消したら、生まれた年・年齢は消える（1950 年などで埋めない）。点は残る
  await saveUserFields(u.id, { birthDate: '' })
  eq([u.birth, u.age, u.meas[2025].total], [null, null, 84], '生年月日を消したとき')
  // 読めない生年月日（年が分からない）
  await saveUserFields(u.id, { birthDate: '5月12日' })
  eq([u.birth, u.age, u.meas[2025].total], [null, null, 84], '年が読めない生年月日')
  await saveUserFields(u.id, { birthDate: '1948/5/12' })
  // 性別を「未選択」に戻したら点が消える。値は残る
  await saveUserFields(u.id, { sex: '' })
  eq([u.sex, u.sexLabel, u.meas[2025].total, u.meas[2025].values.tug], ['', '', null, 7.5], '性別を未選択に戻したとき')
  await saveUserFields(u.id, { sex: 'M' })
  ok(u.meas[2025].total !== null && u.sexLabel === '男', '性別を男にしたとき')
}
{
  /* 生年月日に触らない保存では、生まれた年を動かさない（以前の「1950 年」が入っている人も、そのまま） */
  const u = fresh({ sex: 'F', birth: 1950, birthDate: '' }, [{ _id: '90001_20251001', year: 2025, date: '2025/10/01', values: FULL }])
  const before = u.meas[2025].total
  await saveUserFields(u.id, { phone: '000-0000' })
  eq([u.birth, u.meas[2025].total], [1950, before], '電話番号だけ直したのに、生まれた年か点が変わった')
  await saveUserFields(u.id, { name: '検査 一', kana: 'けんさ いち', sex: 'F', birthDate: '', muniName: 'ま市', venueName: 'い地区', careLevel: '', phone: '' })
  eq([u.birth, u.meas[2025].total], [1950, before], '基本情報の画面を何も変えずに保存したら、生まれた年か点が変わった')
}
{
  /* 一部だけ測った保存 → 測っていない軸は点なし。あとで足したら点が付く（古い点が残らない） */
  const u = fresh({ sex: 'F', birth: 1948, birthDate: '1948/01/01' })
  await saveMeasurement(u.id, 2025, { walk5: 4.2, gripR: 0 }, '2025/10/01', undefined, { create: true })
  const r = u.meas[2025]
  eq([r.axes.walk, r.axes.balance, r.axes.grip, r.axes.mobility, r.axes.body, r.total], [4, null, 1, null, null, 50], '歩行と握力 0 だけ測った人')
  await saveMeasurement(u.id, 2025, { ...r.values, tug: 7.5 }, '2025/10/01', r.key)
  eq([u.meas[2025].axes.mobility, u.meas[2025].total, u.series.length], [4, 60, 1], 'あとから TUG を足したとき')
  // 値を消したら、その軸は未測定に戻る
  await saveMeasurement(u.id, 2025, { ...u.meas[2025].values, walk5: null }, '2025/10/01', u.meas[2025].key)
  eq([u.meas[2025].axes.walk, u.meas[2025].total], [null, 50], '歩行を消したとき')
  // 全部消しても落ちない・総合点は無し
  await saveMeasurement(u.id, 2025, {}, '2025/10/01', u.meas[2025].key)
  eq([u.meas[2025].total, u.series.length], [null, 1], '値を全部消したとき')
  // 性別を直したとき、保存し直した記録に古い点が残らない
  await saveMeasurement(u.id, 2025, { ...FULL, gripR: 30, gripL: 28 }, '2025/10/01', u.meas[2025].key)
  const asF = u.meas[2025].total
  await saveUserFields(u.id, { sex: 'M' })
  ok(u.meas[2025].total !== asF, '性別を直したのに、直す前の点が出続ける')
  await saveUserFields(u.id, { sex: 'F' })
  eq(u.meas[2025].total, asF, '性別を元に戻したのに点が戻らない')
}
{
  /* 当時の式の点が保存してある過去の記録（TUG を測っていない・複合動作 5 点・総合 88 点）。
     ・開いただけ・基本情報を直しただけでは点は変わらない
     ・測定を保存し直したあとは、その記録の点は「保存し直した時の点」で決まり、
       性別を直して戻しても、保存し直す前の点と行ったり来たりしない */
  const stored = { axes: { walk: 4, balance: 4, grip: 4, mobility: 5, body: 5 }, total: 88 }
  const u = fresh({ sex: 'F', birth: 1948, birthDate: '1948/01/01' }, [{ _id: '90001_20241001', year: 2024, date: '2024/10/01', values: { ...FULL, tug: null }, ...stored }])
  eq([u.meas[2024].total, u.meas[2024].axes.mobility], [88, 5], '保存してある過去の点がそのまま出ていない')
  await saveUserFields(u.id, { phone: '000-0000', name: '検査 一' })
  eq(u.meas[2024].total, 88, '電話番号・氏名を直しただけで、過去の点が変わった')
  await saveKclAnswers(u.id, 2024, { 1: 'yes' }, undefined)
  eq(u.meas[2024].total, 88, '問診を保存しただけで、過去の点が変わった')
  await saveUserFields(u.id, { sex: 'M' }); await saveUserFields(u.id, { sex: 'F' })
  eq(u.meas[2024].total, 88, '性別を直して元に戻したら、過去の点が変わった')
  await saveMeasurement(u.id, 2024, { ...u.meas[2024].values }, '2024/10/01', u.meas[2024].key)
  const after = u.meas[2024].total
  await saveUserFields(u.id, { sex: 'M' }); await saveUserFields(u.id, { sex: 'F' })
  eq(u.meas[2024].total, after, '測定を保存し直したあと、性別を直して戻すと点が保存し直す前に戻る')
  eq(u.series.length, 1, '保存し直しで記録が増えた')
}
{
  /* ★測定値が 1 つも変わっていない保存（評価日だけ直した等）では、保存してある点に触らない。
     当時の式の点（未測定の TUG に 5 点）を持つ過去の記録が、日付の訂正のついでに付け直されない */
  const stored = { axes: { walk: 4, balance: 4, grip: 4, mobility: 5, body: 5 }, total: 88 }
  const u = fresh({ sex: 'F', birth: 1948, birthDate: '1948/01/01' }, [{ _id: '90001_20241001', year: 2024, date: '2024/10/01', values: { ...FULL, tug: null }, ...stored }])
  await saveMeasurement(u.id, 2024, { ...u.meas[2024].values }, '2024/10/02', u.meas[2024].key)
  eq([u.meas[2024].date, u.meas[2024].total, u.meas[2024].axes.mobility], ['2024/10/02', 88, 5], '評価日だけ直したら、過去の点が付け直された')
  eq(u.meas[2024].stored, stored, '評価日だけ直したら、保存してある点が書き換わった')
  // 測定値を直したときは、いまの決まりで付け直す（未測定の TUG は点なし）
  await saveMeasurement(u.id, 2024, { ...u.meas[2024].values, gripR: 30, gripL: 30 }, '2024/10/02', u.meas[2024].key)
  eq([u.meas[2024].axes.mobility, u.meas[2024].axes.grip, u.meas[2024].stored.total], [null, 5, u.meas[2024].total], '測定値を直したのに、点が付け直されていない')
  /* ★性別が入っていない人: 保存してあった点を null で上書きしない */
  const v = fresh({}, [{ _id: '90001_20241001', year: 2024, date: '2024/10/01', values: { ...FULL }, axes: { walk: 4, balance: 4, grip: 4, mobility: 4, body: 5 }, total: 84 }])
  await saveMeasurement(v.id, 2024, { ...v.meas[2024].values, gripR: 30 }, '2024/10/01', v.meas[2024].key)
  eq(v.meas[2024].stored, { axes: { walk: 4, balance: 4, grip: 4, mobility: 4, body: 5 }, total: 84 }, '性別が無い人の保存で、保存してあった点を消した')
  eq(v.meas[2024].values.gripR, 30, '性別が無い人の測定値が保存されていない')
  const rd = read("src/lib/realdata.js")
  ok(/if\s*\(writeScore\)\s*\{\s*doc\.axes\s*=\s*s\.axes;\s*doc\.total\s*=\s*s\.total/.test(rd), '台帳へ点を書く条件（writeScore）が外れている')
  ok(/const writeScore\s*=\s*!!u\s*&&\s*!!normSex\(u\.sex\)\s*&&\s*!same\b/.test(rd) && /const same = !!target && sameValues\(target\.values, values\)/.test(rd), '点を書き換える条件（性別あり・測定値が変わった）が変わった')
}
{
  /* 問診: 未回答に戻した設問が 0 点として残らない */
  const u = fresh({ sex: 'F', birth: 1948, birthDate: '1948/01/01' }, [{ _id: '90001_20251001', year: 2025, date: '2025/10/01', values: FULL }])
  await saveKclAnswers(u.id, 2025, { 1: 'yes', 2: 'no', 3: '', 4: null, 5: 'はい' }, '2025/10/01')
  const kc = kclScore(u, 2025)
  eq([kc.points[1], kc.points[2], kc.points[3], kc.points[4], kc.points[5], kc.points[6]], [0, 1, null, null, null, null], 'はい／いいえ 以外は未回答')
  await saveKclAnswers(u.id, 2025, {}, '2025/10/01')
  eq(kclScore(u, 2025).unanswered.length, 24, '全部を未回答に戻したとき（BMI から決まる No.12 以外）')
  eq(kclScore(u, 2025).target, null, '全部未回答の判定')
}

console.log('== B. 参加者 ID の採番 ==')
/* 差し替えの台帳（Firestore のトランザクションと同じ約束: 読んだ文書が確定までに変わっていたら断ってやり直す） */
function fakeFirestore(initial = {}, { failGetAt = 0, retries = 5 } = {}) {
  const store = new Map(Object.entries(initial).map(([k, v]) => [k, { data: v, ver: 1 }]))
  const log = { commits: 0, retries: 0, writes: [], gets: 0 }
  const tick = () => new Promise(r => setImmediate(r))
  const fs = {
    doc: (_db, col, id) => ({ path: `${col}/${id}` }),
    async runTransaction(_db, fn) {
      for (let attempt = 0; attempt < retries; attempt++) {
        const reads = new Map(), writes = []
        const tx = {
          async get(ref) {
            await tick(); log.gets++
            if (failGetAt && log.gets >= failGetAt) throw Object.assign(new Error('Failed to get document because the client is offline.'), { code: 'unavailable' })
            const cur = store.get(ref.path)
            reads.set(ref.path, cur ? cur.ver : 0)
            return { exists: () => !!cur, data: () => (cur ? cur.data : undefined) }
          },
          set(ref, data, opts) { writes.push({ ref, data, opts }) },
        }
        const result = await fn(tx)
        await tick()
        let conflict = false
        for (const [path, ver] of reads) if (((store.get(path) || {}).ver || 0) !== ver) conflict = true
        if (conflict) { log.retries++; continue }
        for (const w of writes) { const cur = store.get(w.ref.path); store.set(w.ref.path, { data: w.data, ver: (cur ? cur.ver : 0) + 1 }); log.writes.push(w.ref.path) }
        log.commits++
        return result
      }
      throw Object.assign(new Error('Transaction failed: too many attempts'), { code: 'aborted' })
    },
  }
  return { fs, db: {}, store, log }
}
const person = (n) => ({ name: '検査' + n, kana: 'けんさ' + n })
{
  /* 100 人同時。取り合いに負けてやり直しを使い切った人は「失敗」で返る（画面は名簿に足さない）。
     成功した人どうしは必ず違う番号で、誰も上書きされない。失敗した人はもう一度押せば入る */
  const f = fakeFirestore({ 'users/17901': { name: '既存' } })
  const results = await Promise.allSettled(Array.from({ length: 100 }, (_, i) => createUserWithFreshId(f, { firstId: '17901', docOf: () => person(i) })))
  const done = results.map((r, i) => ({ r, i })).filter(x => x.r.status === 'fulfilled')
  const lost = results.filter(r => r.status === 'rejected')
  ok(done.length >= 1, '100 人同時で 1 人も登録できない')
  eq(new Set(done.map(x => x.r.value)).size, done.length, '成功した人の番号に重なりがある')
  ok(done.every(x => f.store.get('users/' + x.r.value).data.name === '検査' + x.i), '成功した人が、自分の内容で残っていない（上書きされた）')
  eq(f.log.writes.length, done.length, '成功した人数と、書いた文書の数が合わない（幽霊の文書がある）')
  eq(new Set(f.log.writes).size, f.log.writes.length, '同じ文書に 2 回書いた跡がある')
  eq([f.store.get('users/17901').data.name, f.store.get('users/17901').ver], ['既存', 1], '既存の文書に書いた')
  ok(lost.every(r => isFailMsg(failText('保存できませんでした', r.reason)) && !/[A-Za-z]{4,}/.test(errText(r.reason))), '取り合いに負けた人への知らせが、日本語の失敗の知らせになっていない')
  // 負けた人が押し直せば、全員が違う番号で入る
  let rest = results.map((r, i) => ({ r, i })).filter(x => x.r.status === 'rejected').map(x => x.i)
  for (let round = 0; round < 60 && rest.length; round++) {
    const again = await Promise.allSettled(rest.map(i => createUserWithFreshId(f, { firstId: '17901', docOf: () => person(i) })))
    rest = rest.filter((_, k) => again[k].status === 'rejected')
  }
  eq(rest.length, 0, '押し直しても登録できない人が残った')
  eq([f.store.size, f.log.writes.length, new Set(f.log.writes).size], [101, 100, 100], '最終的に 100 人が別々の番号で入っていない')
  ok([...f.store.keys()].every(k => /^users\/\d{5}$/.test(k)), 'ID が 5 桁でなくなった')
}
{
  /* ★本番では行政区のコードが 900 番台。行政区を選ばない登録・はじめての行政区・名簿ファイルからの新規は、
     従来の採番が 6 桁（900901）を返す。これまで登録できていたので、止めない */
  setUsers([])
  const first = D.newUserId(900)
  eq(first, '900901', '（前提）行政区コード 900 の最初の候補')
  const f = fakeFirestore({ 'users/900901': { name: '既存' } })
  const [a, b] = await Promise.all([1, 2].map(n => createUserWithFreshId(f, { firstId: first, docOf: () => person(n) })))
  eq([a, b].sort(), ['900902', '900903'], '6 桁の番号で登録できない・番号の形が変わった')
  eq(f.store.get('users/900901').ver, 1, '6 桁の既存の文書に書いた')
  eq([nextUserId('900901'), nextUserId('999999'), nextUserId('99999'), nextUserId('00999'), nextUserId('17999')], ['900902', null, null, '01000', '18000'], '次の番号')
  // 形が違う候補では、書かずに止まる
  for (const bad of ['', null, undefined, '1790', 'abc', '17 901', '17901a', '-7901', '1'.repeat(10), '１７９０１']) {
    const g = fakeFirestore(); let msg = ''
    try { await createUserWithFreshId(g, { firstId: bad, docOf: () => person(0) }) } catch (e) { msg = e.message }
    ok(/参加者 ID を決められませんでした/.test(msg) && g.log.writes.length === 0 && g.log.gets === 0, `最初の候補が ${JSON.stringify(bad)} のとき、読まず書かずに止まる`)
    eq(nextUserId(bad), null, `次の番号（${JSON.stringify(bad)}）`)
  }
}
{
  // 番号が尽きる（上限まで埋まっている）→ 書かずに止まる。桁を増やしてまで続けない
  const f = fakeFirestore({ 'users/99998': { name: 'a' }, 'users/99999': { name: 'b' } })
  let msg = ''
  try { await createUserWithFreshId(f, { firstId: '99998', docOf: () => person(0) }) } catch (e) { msg = e.message }
  ok(/空いている参加者 ID が見つかりません/.test(msg) && f.log.writes.length === 0 && f.store.size === 2, '番号が尽きたとき、書かずに止まる')
  ok(isFailMsg(failText('保存できませんでした', new Error(msg))), '番号が尽きたときの知らせが失敗の知らせになっていない')
  // 画面の名簿に在る番号は、読まずに飛ばす（台帳で消えていても使わない）
  const g = fakeFirestore()
  eq(await createUserWithFreshId(g, { firstId: '17901', taken: (id) => ['17901', '17902', '17903'].includes(id), docOf: () => person(0) }), '17904', '画面の名簿にある番号を飛ばす')
  eq(g.log.gets, 1, '画面の名簿にある番号まで読んでいる')
  // 探す回数の上限: 300 個続けて埋まっていたら、書かずに止まる
  const many = {}; for (let i = 0; i < 300; i++) many['users/' + (17000 + i)] = { name: 'x' }
  const h = fakeFirestore(many); msg = ''
  try { await createUserWithFreshId(h, { firstId: '17000', docOf: () => person(0) }) } catch (e) { msg = e.message }
  ok(/空いている参加者 ID が見つかりません/.test(msg) && h.log.writes.length === 0, '探す回数の上限に達したとき、書かずに止まる')
  eq(await createUserWithFreshId(fakeFirestore(many), { firstId: '17001', docOf: () => person(0) }), '17300', '299 個続けて埋まっていても、その次を使う')
}
{
  // 途中で読めなくなった（通信断）→ 失敗で返る・1 件も書かない
  const f = fakeFirestore({ 'users/17901': { name: '既存' }, 'users/17902': { name: '既存' } }, { failGetAt: 2 })
  let err = null
  try { await createUserWithFreshId(f, { firstId: '17901', docOf: () => person(0) }) } catch (e) { err = e }
  ok(err && f.log.writes.length === 0 && f.store.size === 2, '途中で読めなくなったのに書いている')
  ok(isFailMsg(failText('保存できませんでした', err)) && /通信|電波/.test(errText(err)) && !/[A-Za-z]{4,}/.test(errText(err)), '通信断の知らせが日本語の失敗の知らせになっていない')
  // 中身を作る所で落ちても、書かない
  const g = fakeFirestore(); err = null
  try { await createUserWithFreshId(g, { firstId: '17901', docOf: () => { throw new Error('中身を作れません') } }) } catch (e) { err = e }
  ok(err && g.log.writes.length === 0, '中身を作れなかったのに書いている')
}
{
  /* 画面: 保存できてから名簿に足す（失敗した人が画面にだけ残らない）・二度押しで 2 人作らない */
  const reg = read('src/modals/RegisterModal.jsx')
  const i = reg.indexOf('await createUserWithNewId(u, code)'), j = reg.indexOf('D.users.push(u)')
  ok(i > 0 && j > i, '新規登録: 名簿に足すのは保存できてから')
  ok(/const saving = useRef\(false\)/.test(reg) && /if \(saving\.current\) return\s*\n\s*saving\.current = true/.test(reg) && /finally \{ saving\.current = false/.test(reg), '新規登録: 二度押しを止めていない（同じ方が別々の番号で 2 人登録される）')
  ok(reg.indexOf('if (saving.current) return') < i, '新規登録: 二度押しの守りが保存より後ろにある')
  ok(/onClick=\{save\} disabled=\{busy\}/.test(reg), '新規登録: 保存の途中でボタンを押せる')
  const wk = read('src/screens/WalkIn.jsx')
  ok(wk.indexOf('await createUserWithNewId(u, code)') < wk.indexOf('D.users.push(u)', wk.indexOf('await createUserWithNewId(u, code)')), '当日受付: 名簿に足すのは保存できてから')
  ok(/disabled=\{busy === e\.id\} onClick=\{\(\) => commitEntry\(e\)\}/.test(wk), '当日受付: 仮登録の途中でボタンを押せる')
  /* 卒業証書の発行者: 読み終わるまで（やり直しの途中を含む）保存させない */
  const cert = read('src/screens/Certificate.jsx')
  ok(/const \[cfgReady, setCfgReady\] = useState\(!dbEnabled\(\)\)/.test(cert) && /setCfgErr\(false\); setCfgReady\(false\)/.test(cert) && /setCfg\(c\); setCfgReady\(true\)/.test(cert), '卒業証書: 読み込みの途中かどうかを持っていない')
  ok(/disabled=\{saving \|\| !dbEnabled\(\) \|\| cfgErr \|\| !cfgReady\}/.test(cert), '卒業証書: 読み込みの途中に保存できる（空で上書きする）')
  /* 手帳: 読み終わるまで入力欄を出さない */
  ok(/if \(!techo\) return <div[^>]*>手帳を読み込んでいます…<\/div>/.test(read('src/ui/techobook.jsx')), '手帳: 読み込みの途中に入力欄が出る')
}

console.log('== C. 知らせ: 成功を失敗と見せない・失敗を成功と見せない ==')
{
  const walk = (dir) => readdirSync(join(root, dir)).flatMap(f => { const p = dir + '/' + f; return statSync(join(root, p)).isDirectory() ? walk(p) : [p] })
  const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, (m) => '\n'.repeat(m.split('\n').length - 1)).replace(/^\s*\/\/.*$/gm, '')
  /* showToast( … ) の中身を、かっこの対応で切り出す */
  const calls = []
  for (const p of walk('src').filter(p => /\.jsx?$/.test(p) && !/\.test\./.test(p))) {
    const s = strip(read(p))
    let at = 0
    for (;;) {
      const i = s.indexOf('showToast(', at); if (i < 0) break
      at = i + 10
      if (/[A-Za-z_.]/.test(s[i - 1] || '') && s.slice(i - 3, i) !== '&& ') continue
      let depth = 1, k = at, q = ''
      for (; k < s.length && depth > 0; k++) {
        const c = s[k]
        if (q) { if (c === '\\') k++; else if (c === q) q = ''; continue }
        if (c === "'" || c === '"' || c === '`') q = c
        else if (c === '(') depth++
        else if (c === ')') depth--
      }
      calls.push({ p, line: s.slice(0, i).split('\n').length, arg: s.slice(at, k - 1) })
    }
  }
  ok(calls.length >= 70, `知らせを出している所が少ない（${calls.length}）。切り出し方が壊れていないか確認`)
  /* 成功の知らせは、下の一覧に名指しで載せる（載っていない知らせは「うまくいかなかった知らせ・入力の誘導」として
     注意の印で長く出るはず、と見なす）。文言で見分ける作りなので、新しい知らせを足したらここで必ず目で確かめる。
     ${…} と足し合わせの変数は 0 に置き換えて比べる */
  const SUCCESS = new Set([
    '基本情報を保存しました', '0 の測定を追加しました（0年度）', '0年度の測定値を保存しました', '0 の測定を削除しました', '0年度の問診回答を保存しました',
    '予定を登録しました', 'パスワードを変更しました', 'パスワードを再発行しました', '利用者を登録しました（ID 0）', '用紙 No.0 を修正しました',
    '0 団体・のべ 0 名分の CSV を出力しました', '発行者の情報を保存しました', '0 名分の CSV を出力しました（0年度 · 0）',
    '取り込み完了: 0 名 / 測定 0 件。台帳を読み込み直します', '気づきを登録しました', '0 さんを削除しました（測定 0 件も一緒に削除）',
    '0 名を調べました', '0 さんを本登録しました', '0 さんの問診回答を本登録しました', '読み取りを却下しました',
    '0 件を本登録しました', '0 件を却下しました',
    '0 さん（ID 0）に統合しました。測定 0 件を付け替え、ID 0 は台帳に出ないようにしました（記録は消さずに残してあります）',
    '0 名の地区を「0」にまとめました', '元に戻しました。画面を再読み込みすると台帳に反映されます',
    '氏名を保存しました', '権限を解除しました', '手帳を保存しました',
    '0 さん（ID 0）として問診回答を取り込みました', '0 さん（ID 0）として測定値を取り込みました',
    '仮登録して問診回答を取り込みました（ID 0）', '仮登録して測定値を取り込みました（ID 0）。結果用紙が出力できます',
    '利用者台帳に登録しました', '一覧から削除しました', '「0」を取り込んでいます…',
    ' 件を本登録しました', '送信が完了しました', '0 名を削除しました', '既にあるアカウントを承認しました', '職員を追加しました',
    '「0」から体組成計のデータ 0 名分を台帳に保存しました', '「0」から 0 名を台帳に保存しました（新規 0 / 測定結果 0 件）',
  ])
  const seen = new Set()
  let dyn = 0
  const lit = (src) => [...src.matchAll(/'((?:\\.|[^'\\])*)'|"((?:\\.|[^"\\])*)"|`((?:\\.|[^`\\])*)`/g)].map(m => m[1] ?? m[2] ?? m[3] ?? '')
  const norm = (t) => t.replace(/\$\{[^{}]*\}/g, '0')
  for (const c of calls) {
    const where = `${c.p}:${c.line}`
    if (/^\s*failText\(/.test(c.arg)) {
      // failText('〜に失敗しました', e): どんな理由が続いても失敗の知らせに見える
      const head = lit(c.arg)[0]
      for (const e of [new Error('x'), Object.assign(new Error('x'), { code: 'permission-denied' }), new Error('体重 591kg はあり得ない値です'), null])
        ok(isFailMsg(failText(head, e)), `${where} 失敗の知らせが成功の印で出る: ${failText(head, e)}`)
      ok(isFailMsg(head), `${where} 失敗の見出しだけでは失敗に見えない: ${head}`)
      continue
    }
    /* 文の候補を作る。
       ・${a ? 'x' : 'y'} のように文の中で言葉が分かれる所は、両方の言葉で 1 文ずつ
       ・cond ? `文A` : `文B` は、それぞれを 1 文として
       ・'…' + x + '…'（+ (cond ? '※…' : '') を含む）は、但し書きの無い文と、有る文 */
    let arg = c.arg, variants = [arg]
    const inner = arg.match(/\$\{[^{}]*\?\s*'([^']*)'\s*:\s*'([^']*)'\s*\}/)
    if (inner) variants = [arg.replace(inner[0], inner[1]), arg.replace(inner[0], inner[2])]
    const msgs = []
    for (const v of variants) {
      const tail = v.match(/\+\s*\([^()]*\?\s*([\s\S]*?)\s*:\s*''\s*\)/g) || []
      const baseSrc = tail.reduce((acc, t) => acc.replace(t, ''), v)
      const parts = lit(baseSrc).map(norm)
      if (!parts.length) continue
      const top = /^[^'"`]*\?\s*[`'"]/.test(baseSrc) && parts.length === 2   // cond ? 文A : 文B
      if (top) msgs.push(...parts); else msgs.push(parts.join('0'))
      if (tail.length) msgs.push(parts.join('0') + tail.map(t => lit(t).map(norm).join('0')).join(''))
    }
    if (!msgs.length) { dyn++; continue }   // 文言が変数
    for (const msg of msgs) {
      seen.add(msg)
      if (SUCCESS.has(msg)) ok(!isFailMsg(msg), `${where} 成功の知らせが失敗の印で出る: ${msg}`)
      else ok(isFailMsg(msg), `${where} うまくいかなかった知らせ（または入力の誘導）が成功の印で出る。成功の知らせなら、この検査の一覧に足す: ${msg}`)
    }
  }
  for (const m of SUCCESS) ok(seen.has(m), `成功の知らせの一覧にあるのに、画面のどこにも無い（文言が変わった？）: ${m}`)
  eq(dyn, 0, '文言が変数だけの知らせがある。失敗か成功かをこの検査で見られないので、文言を直接書くか failText を使う')
  /* 一部だけ失敗した取り込み: 失敗が 0 件なら成功、1 件でもあれば失敗の知らせ */
  const csv = (ng) => '「x.csv」から 3 名を台帳に保存しました（新規 1 / 測定結果 2 件）' + (ng ? '　※ ' + ng + ' 件は保存できませんでした（利用者 1 / 測定 0）。内容と通信を確認してやり直してください' : '')
  ok(!isFailMsg(csv(0)) && isFailMsg(csv(1)), '名簿の取り込み: 一部失敗の知らせの出し分け')
  const store = strip(read('src/store.jsx'))
  ok(store.includes("（新規 ' + added + ' / 測定結果 ' + measN + ' 件）'") && store.includes("件は保存できませんでした（利用者 "), '（前提）名簿の取り込みの知らせの文が変わった。上の見本を合わせること')
  /* 印（kit.jsx）と長さ（store.jsx）が同じ判定を使う */
  ok(/const bad = isFailMsg\(msg\)/.test(store) && !/const bad = \/[^/]+\/\.test/.test(store), '知らせを出しておく長さが、印と別の決まりで決まっている')
  const kit = strip(read('src/ui/kit.jsx'))
  ok(/import \{ isFailMsg \} from '\.\.\/lib\/errmsg\.js'/.test(kit) && !/isFailMsg = \(msg\)/.test(kit), '知らせの判定が 2 か所にある')
  /* 利用者の氏名が判定を左右しない（氏名に「ません」などが入ることは無いが、ID・件数で揺れないこと） */
  ok(!isFailMsg('検査 一 さん（ID 90001）に統合しました。測定 3 件を付け替え、ID 90002 は台帳に出ないようにしました（記録は消さずに残してあります）'), '統合の成功の知らせが失敗の印で出る')
  ok(isFailMsg('数値として読めない入力があります。数字で入れ直してください'), '数字でない入力の知らせが成功の印で出る')
  for (const m of [null, undefined, '', 0]) ok(isFailMsg(m) === false, `空の知らせ（${JSON.stringify(m)}）で落ちる・失敗に見える`)
}

console.log(`\ncheck-blank-safe: ${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
