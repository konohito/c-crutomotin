/* 参加者 ID の採番が、同時に走ってもぶつからないこと。

   【何が起きていたか】
   画面が持っている名簿だけを見て空き番号を決め、そのまま保存していた。
   2 台の端末で同時に新規登録すると同じ番号が出て、後の人が前の人を上書きしていた。

   【ここで縛ること】
   ・2 つ（と 20 個）を同時に走らせても、全員ちがう番号になり、誰も上書きされない
   ・台帳に在る番号（画面の名簿に出ていない方を含む）には 1 文字も書かない
   ・ID の形（5 桁）は変えない。最初の候補は従来どおり
   ・画面のコードが「番号を先に決めて、あとで保存」の形に戻っていない

   ★本番には繋がらない。素の node で動かすので import.meta.env が無く dbEnabled() は false、
     firebase は 1 度も import されない（下で確かめている）。台帳はこのファイルの中の Map。
   実行: node scripts/check-user-id.mjs */
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createUserWithFreshId, createUserWithGivenId, nextUserId } from '../src/lib/userId.js'
import D, { setUsers } from '../src/data/engine.js'
import { dbEnabled } from '../src/lib/db.js'
import { createUserWithNewId } from '../src/lib/realdata.js'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
let pass = 0, fail = 0
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('  FAIL ' + m) } }

/* ---- 差し替えの台帳 -----------------------------------------------------------
   Firestore のトランザクションと同じ約束で動く:
   ・読んだ文書の版を覚えておき、確定のときに版が変わっていたら断ってやり直す
   ・「無かった」と読んだ文書は、確定のときにも無いことが条件（＝先に作られていたら断る）
   ・読む・確定するたびに他の処理へ順番を譲る（同時実行を実際に混ぜる） */
function fakeFirestore(initial = {}) {
  const store = new Map(Object.entries(initial).map(([k, v]) => [k, { data: v, ver: 1 }]))
  const log = { commits: 0, retries: 0, writes: [] }
  const tick = () => new Promise(r => setImmediate(r))
  const fs = {
    doc: (_db, col, id) => ({ path: `${col}/${id}` }),
    async runTransaction(_db, fn) {
      for (let attempt = 0; attempt < 5; attempt++) {
        const reads = new Map(), writes = []
        let wrote = false
        const tx = {
          async get(ref) {
            if (wrote) throw new Error('書いたあとに読んではいけない（Firestore の決まり）')
            await tick()
            const cur = store.get(ref.path)
            reads.set(ref.path, cur ? cur.ver : 0)
            return { exists: () => !!cur, data: () => (cur ? cur.data : undefined) }
          },
          set(ref, data, opts) { wrote = true; writes.push({ ref, data, opts }) },
        }
        const result = await fn(tx)
        await tick()
        let conflict = false
        for (const [path, ver] of reads) { if (((store.get(path) || {}).ver || 0) !== ver) conflict = true }
        if (conflict) { log.retries++; continue }
        for (const w of writes) {
          const cur = store.get(w.ref.path)
          store.set(w.ref.path, { data: w.data, ver: (cur ? cur.ver : 0) + 1 })
          log.writes.push(w.ref.path)
        }
        log.commits++
        return result
      }
      throw new Error('やり直しの回数を使い切りました')
    },
  }
  return { fs, db: {}, store, log }
}
const person = (n) => ({ name: '検査' + n, kana: 'けんさ' + n })

console.log('== 本番に繋がらない ==')
ok(dbEnabled() === false, 'この検査では台帳（Firestore）への接続が無効になっている')
ok(!/from ['"]firebase|import\(['"]firebase/.test(readFileSync(join(root, 'src/lib/userId.js'), 'utf8')),
  'userId.js は firebase を import しない')

console.log('== 2 つ同時に走らせても違う番号になる ==')
{
  const f = fakeFirestore({ 'users/17901': { name: '既存A' } })
  const run = (n) => createUserWithFreshId(f, { firstId: '17902', docOf: () => person(n) })
  const [a, b] = await Promise.all([run(1), run(2)])
  ok(a !== b, `2 人の番号が違う（${a} / ${b}）`)
  ok([a, b].sort().join() === '17902,17903', '空き番号を順に使っている（17902・17903）')
  ok(f.store.get('users/' + a).data.name === '検査1' && f.store.get('users/' + b).data.name === '検査2',
    'どちらの方も自分の内容で残っている（上書きされていない）')
  ok(f.log.retries >= 1, '同じ番号を取り合った片方は、断られてやり直している')
  ok(f.store.get('users/17901').data.name === '既存A', '既存の方は変わっていない')
}

console.log('== 20 個同時でも全員ちがう番号 ==')
{
  const f = fakeFirestore()
  /* 5 回のやり直しで足りなくなるほど同時には実際には起きないが、
     取り合いに負けた人が正しく次へ進むことを見るため、失敗した分は呼び直す */
  const run = async (n) => {
    for (;;) {
      try { return await createUserWithFreshId(f, { firstId: '17901', docOf: () => person(n) }) }
      catch (e) { if (!/やり直しの回数/.test(e.message)) throw e }
    }
  }
  const ids = await Promise.all(Array.from({ length: 20 }, (_, i) => run(i)))
  ok(new Set(ids).size === 20, '20 人とも違う番号')
  ok(ids.every((id, i) => f.store.get('users/' + id).data.name === '検査' + i), '全員が自分の内容で残っている')
  ok(f.log.writes.length === 20 && new Set(f.log.writes).size === 20, '同じ文書に 2 回書いた跡が無い')
  ok(ids.every(id => /^\d{5}$/.test(id)), 'ID は 5 桁のまま')
}

console.log('== 在る番号には書かない ==')
{
  // 画面の名簿に出ていない方（統合で下げた方など）が台帳側にだけ居る場合
  const f = fakeFirestore({ 'users/17901': { name: '名簿に出ていない方', archived: true }, 'users/17902': { name: '既存B' } })
  const id = await createUserWithFreshId(f, { firstId: '17901', taken: () => false, docOf: () => person(9) })
  ok(id === '17903', `在る番号を飛ばして次の空きを使う（${id}）`)
  ok(f.store.get('users/17901').data.name === '名簿に出ていない方' && f.store.get('users/17901').ver === 1, '在った文書は 1 文字も変わっていない')
  ok(f.store.get('users/17902').ver === 1, '2 件目も変わっていない')
  // 画面の名簿で使われている番号は読まずに飛ばす
  const g = fakeFirestore()
  const id2 = await createUserWithFreshId(g, { firstId: '17901', taken: (x) => x === '17901', docOf: () => person(1) })
  ok(id2 === '17902', '画面の名簿にある番号も飛ばす')
  // merge で書いていない（在る文書に混ぜる形ではない）
  const h = fakeFirestore(); let opts = 'x'
  const orig = h.fs.runTransaction
  h.fs.runTransaction = (db, fn) => orig(db, (tx) => fn({ get: tx.get, set: (r, d, o) => { opts = o; tx.set(r, d, o) } }))
  await createUserWithFreshId(h, { firstId: '17901', docOf: () => person(1) })
  ok(opts === undefined, '新しい文書として書いている（merge を付けていない）')
}

console.log('== ID の形 ==')
ok(nextUserId('17901') === '17902', '次の番号は +1')
ok(nextUserId('00999') === '01000', '先頭の 0 を落とさない')
ok(nextUserId('99999') === null, '5 桁を超える番号は作らない')
{
  let msg = ''
  try { await createUserWithFreshId(fakeFirestore(), { firstId: '', docOf: () => ({}) }) } catch (e) { msg = e.message }
  ok(/参加者 ID を決められませんでした/.test(msg), '最初の候補が空なら、書かずに止まる')
  const f = fakeFirestore({ 'users/99999': { name: 'x' } })
  msg = ''
  try { await createUserWithFreshId(f, { firstId: '99999', docOf: () => ({}) }) } catch (e) { msg = e.message }
  ok(/空いている参加者 ID が見つかりません/.test(msg) && f.log.writes.length === 0, '空きが無ければ、書かずに止まる')
}

console.log('== 見本（台帳に繋がない）では従来どおりの番号 ==')
{
  setUsers([{ id: '17901', venueCode: 17 }])
  const expect = D.newUserId(17)
  const u = { name: '検査' }
  const id = await createUserWithNewId(u, 17)
  ok(id === expect && u.id === expect, `従来の採番と同じ番号（${id}）`)
}

console.log('== 画面が「先に番号を決めて、あとで保存」に戻っていない ==')
const strip = (s) => s.replace(/\{\s*\/\*(?:(?!\*\/)[\s\S])*\*\/\s*\}/g, '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
for (const p of ['src/modals/RegisterModal.jsx', 'src/screens/WalkIn.jsx', 'src/store.jsx']) {
  const code = strip(readFileSync(join(root, p), 'utf8'))
  ok(!/newUserId\(/.test(code), `${p}: 画面側で番号を決めていない`)
  ok(/createUserWithNewId\(u, /.test(code), `${p}: 採番つきの保存を使っている`)
}
{
  const code = strip(readFileSync(join(root, 'src/screens/WalkIn.jsx'), 'utf8'))
  const i = code.indexOf('createUserWithNewId(u, code)'), j = code.indexOf('D.users.push(u)')
  ok(i > 0 && j > i, 'WalkIn: 名簿に足すのは保存できてから')
  const rd = strip(readFileSync(join(root, 'src/lib/realdata.js'), 'utf8'))
  ok(/runTransaction/.test(strip(readFileSync(join(root, 'src/lib/userId.js'), 'utf8'))), '採番はトランザクションで行う')
  ok(/createUserWithFreshId\(/.test(rd), 'realdata.js が採番つきの保存を呼んでいる')
}

console.log('== 名簿ファイルに ID が書いてある行: 台帳にもう在る ID には書かない ==')
{
  /* 画面の名簿に出ていない既存の方（統合で下げた方・氏名が空の方）の ID を、別の人の内容で上書きしない */
  const eq = (x, y, m) => ok(JSON.stringify(x) === JSON.stringify(y), `${m}（期待 ${JSON.stringify(y)} / 実際 ${JSON.stringify(x)}）`)
  const h = fakeFirestore({ 'users/21901': { name: '', kana: '', archived: true, mergedInto: '21005' } })
  let err = null
  try { await createUserWithGivenId({ fs: h.fs, db: {} }, { id: '21901', docOf: () => ({ name: '別の方' }) }) } catch (e) { err = e }
  ok(err && err.idTaken === true, '台帳に在る ID への書き込みを断っていない')
  ok(err && /すでに台帳にあります/.test(err.message), '断った理由が日本語で出ない')
  eq(h.store.get('users/21901').data, { name: '', kana: '', archived: true, mergedInto: '21005' }, '在る ID の文書が書き換わった')
  eq(h.log.writes.length, 0, '在る ID に書き込みが出た')
  // 無い ID なら、その ID のまま作る
  const id = await createUserWithGivenId({ fs: h.fs, db: {} }, { id: '21902', docOf: () => ({ name: '' }) })
  eq(id, '21902', '無い ID で作れない')
  ok(h.store.has('users/21902'), '無い ID の文書が作られていない')
  // 2 台が同じ ID の行を同時に取り込んだら、片方だけ通る
  const r = await Promise.allSettled([1, 2].map(() => createUserWithGivenId({ fs: h.fs, db: {} }, { id: '21903', docOf: () => ({ name: '' }) })))
  eq(r.filter(x => x.status === 'fulfilled').length, 1, '同じ ID の行を 2 台で同時に取り込むと両方通る')
  // 数字でない ID は断る
  let bad = null
  try { await createUserWithGivenId({ fs: h.fs, db: {} }, { id: 'ab/..', docOf: () => ({}) }) } catch (e) { bad = e }
  ok(!!bad, '数字でない ID を通している')
  const rd = strip(readFileSync(join(root, 'src/lib/realdata.js'), 'utf8'))
  const body = rd.slice(rd.indexOf('export async function createUserDoc'), rd.indexOf('export async function createUserWithNewId'))
  ok(/createUserWithGivenId\(/.test(body) && !/setDoc\(/.test(body), 'createUserDoc が merge の上書きに戻っている')
  const st = strip(readFileSync(join(root, 'src/store.jsx'), 'utf8'))
  ok(/e\.idTaken/.test(st) && /すでに台帳にある/.test(st), '名簿の取り込みが、書かなかった行の件数と理由を出していない')
}

console.log(`\ncheck-user-id: ${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
