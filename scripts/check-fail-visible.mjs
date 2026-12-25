/* 失敗が画面に正しく出ること（2026-12-22 の横断点検で直した所の固定）。

   ここで縛ること
   ・英語のエラー文をそのまま画面に出さない（errmsg.js を通す）
   ・保存に失敗したのに成功に見える書き方に戻っていない
   ・読み込みの失敗を「0 件」「空」と見せない
   ・アプリ全体の受け皿（この画面を表示できませんでした／読み込み直す）がある
   ・画面の文言に作りの言葉（Firestore・OCR・マスタ 等）と絵文字を出さない

   ★本番には繋がらない。errmsg.js を動かす以外は、ソースを文字として読むだけ。
   実行: node scripts/check-fail-visible.mjs */
import { readFileSync, readdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { errText, failText, GENERIC_ERR } from '../src/lib/errmsg.js'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
let pass = 0, fail = 0
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('  FAIL ' + m) } }
const read = (p) => readFileSync(join(root, p), 'utf8')
/* コメントを外した本文で判定する（経緯の説明に当たる誤判定を避ける）。行数は保つ */
const strip = (s) => s
  .replace(/\{\s*\/\*(?:(?!\*\/)[\s\S])*\*\/\s*\}/g, (m) => '\n'.repeat(m.split('\n').length - 1))
  .replace(/\/\*[\s\S]*?\*\//g, (m) => '\n'.repeat(m.split('\n').length - 1))
  .replace(/^\s*\/\/.*$/gm, '')
  .replace(/\s\/\/ .*$/gm, '')
const ja = /[぀-ヿ一-鿿]/
const files = (dir) => readdirSync(join(root, dir)).filter(f => /\.jsx?$/.test(f) && !/test/.test(f)).map(f => dir + '/' + f)
const UI = [...files('src/screens'), ...files('src/modals'), ...files('src/ui'), 'src/App.jsx', 'src/store.jsx', 'src/main.jsx']
const LIB = files('src/lib')

console.log('== 英語のエラーを日本語にする ==')
{
  const fb = (code, message) => Object.assign(new Error(message), { code })
  const samples = [
    fb('permission-denied', 'Missing or insufficient permissions.'),
    fb('unavailable', 'Failed to get document because the client is offline.'),
    fb('storage/unauthorized', 'Firebase Storage: User does not have permission to access'),
    fb('auth/network-request-failed', 'Firebase: Error (auth/network-request-failed).'),
    new TypeError('Failed to fetch'),
    new Error("Cannot read properties of undefined (reading 'x')"),
    fb('weird/unknown', 'Something exploded'),
    'plain english string', null, undefined, {},
  ]
  for (const e of samples) {
    const t = errText(e)
    ok(ja.test(t) && !/[A-Za-z]{4,}/.test(t), `英語が残らない: ${JSON.stringify(e && e.message || e)} → ${t}`)
  }
  ok(/権限/.test(errText(fb('permission-denied', 'x'))), '権限が無いときは権限の話をする')
  ok(/通信|電波/.test(errText(fb('unavailable', 'x'))), '通信できないときは通信の話をする')
  ok(/重なりました/.test(errText(fb('aborted', 'x'))), '他の端末と重なったときはそう伝える')
  ok(errText(new Error('体重 591kg はあり得ない値です')) === '体重 591kg はあり得ない値です', 'アプリが日本語で書いた理由はそのまま出す')
  ok(errText(new Error('Firebase 未設定です')) === GENERIC_ERR, '作りの言葉が混じった文は出さない')
  ok(failText('保存に失敗しました', fb('unavailable', 'x')).startsWith('保存に失敗しました。'), 'failText は見出しのあとに理由を続ける')
}

console.log('== 画面に e.message をそのまま出していない ==')
for (const p of UI) {
  const lines = strip(read(p)).split('\n')
  lines.forEach((l, i) => {
    // 捕まえたエラー（e / err / ex / e2 / error）の原文だけを見る。点検結果の説明文（x.message 等）は別物
    if (!/\b(e|err|ex|e2|error)\b(\s*&&\s*\w+)?\.message\b/.test(l) || /console\.(error|warn|log)/.test(l)) return
    // 受け皿の「くわしく」（折りたたみの中）だけは原文を出す
    if (p === 'src/ui/errorboundary.jsx') return
    ok(false, `${p}:${i + 1} エラーの原文を画面に出している: ${l.trim().slice(0, 90)}`)
  })
}
ok(true, '走査しました')
for (const p of LIB) {
  if (p === 'src/lib/errmsg.js') continue
  strip(read(p)).split('\n').forEach((l, i) => {
    if (/\|\|\s*\(?e(rr)? && e(rr)?\.message\)?|\(e(rr)? && e(rr)?\.message\) \|\| String/.test(l) && !/console\./.test(l)) {
      ok(false, `${p}:${i + 1} エラーの原文を呼び出し側へ返している: ${l.trim().slice(0, 90)}`)
    }
  })
}

console.log('== 失敗したのに成功に見える書き方に戻っていない ==')
{
  const rd = strip(read('src/lib/realdata.js'))
  const body = (name) => { const i = rd.indexOf('export async function ' + name); return rd.slice(i, rd.indexOf('\nexport ', i + 10)) }
  const before = (src, a, b, m) => { const i = src.indexOf(a), j = src.indexOf(b); ok(i > 0 && j > 0 && i < j, m) }
  before(body('saveUserFields'), 'fs.setDoc(', 'Object.assign(u, patch)', '基本情報: 台帳に保存してから画面の名簿を直す')
  before(body('saveMeasurement'), "fs.doc(db, 'measurements', newKey)", 'rec.values = s.values', '測定: 台帳に保存してから画面の名簿に入れる')
  before(body('saveKclAnswers'), 'fs.updateDoc(ref', 'u.kcl[year] =', '問診: 台帳に保存してから画面の名簿を直す')

  const mob = strip(read('src/screens/Mobile.jsx'))
  ok(!/const failed = items\.filter/.test(mob), '用紙の送信: 失敗の数を古い一覧から数えていない')
  ok(/failed\+\+/.test(mob), '用紙の送信: 失敗をその場で数えている')

  const tb = strip(read('src/ui/techobook.jsx'))
  ok(/setSaveErr\(failText/.test(tb) && /setAddErr\(failText/.test(tb), '手帳: 保存・記録の失敗を画面に出す')
  ok(!/try \{[^}]*\} finally \{ setSaving\(false\) \}/.test(tb), '手帳: 失敗を捨てる try/finally に戻っていない')

  const wk = strip(read('src/screens/WalkIn.jsx'))
  before(wk, 'await clearWalkInFlag(e.userId)', 'u.walkIn = false', '当日受付の正式登録: 保存してから画面を直す')
  /* 仮登録: 途中で失敗したら、作った利用者を覚えておき、やり直しで別の番号をもう 1 つ作らない */
  ok(/let u = made\.current\[e\.id\] \|\| null/.test(wk) && /made\.current\[e\.id\] = u/.test(wk), '当日受付の仮登録: 作った利用者を覚えていない（やり直すと 2 人できる）')
  before(wk, 'made.current[e.id] = u', 'step.saved = true', '当日受付の仮登録: 覚えるのは測定・問診の保存より前')
  ok((wk.match(/delete made\.current\[e\.id\]/g) || []).length === 2, '当日受付の仮登録: 終わったら覚えを消す（問診・測定の 2 か所）')
  ok(/step\.saved\)\s*showToast\(failText\(`ID \$\{step\.id\} の利用者と/.test(wk), '当日受付の仮登録: 測定まで保存できたのに「失敗しました」とだけ出す')
  ok(/else if \(step\.id\) showToast\(failText\(`ID \$\{step\.id\} で利用者は登録できましたが/.test(wk), '当日受付の仮登録: 利用者だけできたことを出していない')

  const kit = strip(read('src/ui/kit.jsx'))
  ok(/isFailMsg/.test(kit) && /name="warn"/.test(kit), '失敗の知らせに緑のチェックを付けない')
}

console.log('== 読み込みの失敗を「空」と見せない ==')
{
  const db = strip(read('src/lib/db.js'))
  const snaps = db.split('firestore.onSnapshot(').slice(1).map(x => x.slice(0, x.indexOf('\n}\n')))
  ok(snaps.length >= 4, `購読が ${snaps.length} か所ある`)
  snaps.forEach((b, i) => ok(/\(e\) =>/.test(b), `購読 ${i + 1}: 失敗の受け口を渡している`))
  for (const p of ['src/screens/Portal.jsx', 'src/screens/TechoList.jsx']) {
    const s = strip(read(p))
    ok(!/catch\(\(\) => \{ if \(alive\) setTecho\(\{ goal: ''/.test(s), `${p}: 読めなかった手帳を空の手帳として出していない`)
    ok(/setLoadErr\(true\)/.test(s) && /手帳を読み込めませんでした/.test(s), `${p}: 読めなかったことを出す`)
  }
  const cert = strip(read('src/screens/Certificate.jsx'))
  ok(/setCfgErr\(true\)/.test(cert) && /disabled=\{saving \|\| !dbEnabled\(\) \|\| cfgErr \|\| !cfgReady\}/.test(cert), '卒業証書: 設定を読めなかったら保存させない')
  ok(/setLoadErr\(errText/.test(strip(read('src/screens/WalkIn.jsx'))), '当日受付: 一覧を読めなかったことを出す')
  ok(/setLogErr\(true\)/.test(strip(read('src/screens/Merge.jsx'))), '統合の記録: 読めなかったことを出す')
  ok(/eventsErr: true/.test(strip(read('src/App.jsx'))) && /state\.eventsErr/.test(strip(read('src/screens/Calendar.jsx'))), 'カレンダー: 予定を読めなかったことを出す')
  const del = strip(read('src/lib/deletion.js'))
  const i = del.indexOf("fs.collection(db, 'techo', userId, 'logs')")
  ok(i > 0 && !/try \{\s*$/.test(del.slice(i - 120, i).split('\n').slice(-3, -1).join('\n')), '削除: 手帳の記録を読めなければ止まる（空として進まない）')
}

console.log('== アプリ全体の受け皿 ==')
{
  const eb = read('src/ui/errorboundary.jsx'), main = strip(read('src/main.jsx'))
  ok(/export class AppErrorBoundary/.test(eb) && /getDerivedStateFromError/.test(eb), '受け皿がある')
  ok(/この画面を表示できませんでした/.test(eb) && />読み込み直す</.test(eb), '文言が「この画面を表示できませんでした」「読み込み直す」')
  ok(/<AppErrorBoundary>\s*<App \/>\s*<\/AppErrorBoundary>/.test(main), 'アプリの一番外側に置いてある')
  ok(/<details/.test(eb), '英語の原文は折りたたみの中だけ')
}

console.log('== ログインの前後に出る画面は、ログイン画面と同じ枠 ==')
{
  const ag = strip(read('src/ui/AuthGate.jsx')), eb = strip(read('src/ui/errorboundary.jsx')), css = read('src/styles/login.css')
  const fn = (src, name) => { const i = src.indexOf('function ' + name + '('); const j = src.indexOf('\nfunction ', i + 1); return i < 0 ? '' : src.slice(i, j < 0 ? undefined : j) }
  for (const name of ['AuthSplash', 'LoadFailed', 'NoAccess']) {
    const body = fn(ag, name)
    ok(/className="mlg"/.test(body) && /className="mlg-giant"/.test(body) && /mlg-body/.test(body), `${name}: ログイン画面と同じ枠（mlg）に載っている`)
    ok(!/style=\{\{/.test(body) && !/<img/.test(body) && !/className="card"/.test(body), `${name}: 旧い意匠（ロゴ・カード・直書きの style）が残っていない`)
  }
  const lf = fn(ag, 'LoadFailed')
  ok(/台帳を読み込めませんでした/.test(lf) && /このまま入力すると保存できません/.test(lf), 'LoadFailed: 文言は変えていない')
  ok(/onClick=\{onRetry\}>やり直す</.test(lf) && /onClick=\{\(\) => signOutUser\(\)\}>ログアウト</.test(lf), 'LoadFailed: やり直す・ログアウトの処理は変えていない')
  ok(/\{message && /.test(lf), 'LoadFailed: 読めなかった理由を出す')
  ok(/if \(!res\.loaded\) return <LoadFailed message=\{res\.error\} onRetry=\{\(\) => setTries\(n => n \+ 1\)\} \/>/.test(ag), '読めなかったら業務画面を出さず LoadFailed を出す')
  const fb = fn(eb, 'Fallback')
  ok(/if \(full\) return \(\s*<div className="mlg">/.test(fb), 'アプリ全体の受け皿: 同じ枠（mlg）')
  ok(/window\.location\.reload\(\)\}>読み込み直す</.test(fb), 'アプリ全体の受け皿: 読み込み直すの処理は変えていない')
  for (const c of ['.mlg-note', '.mlg-btn.mlg-btn-sub', '.mlg-more', '.mlg-p b']) ok(css.includes(c + ' ') || css.includes(c + ',') || css.includes(c + '\n'), `login.css に ${c} がある`)
  ok(!/@keyframes|animation:/.test(css), 'login.css に動きを足していない')
  ok(!/horizontalOrange/.test(ag), 'AuthGate: 会社ロゴを読み込んでいない')
}

console.log('== パスワードが分からないときの案内は 2 か所とも同じ言い方（手帳の利用者） ==')
{
  /* ★2026-12-24 職員のパスワードが分からないときは、職員管理の「パスワードを再発行」で作り直せるようになった
     （発注者確定）。職員の側（staffAdmin.js・Staff.jsx）はその案内に変わったので、ここは手帳の利用者の2か所だけを見る。
     職員の側は「再発行」の案内があることと、行き止まりの言い方が無いことを見る。 */
  for (const f of ['src/lib/staffAdmin.js', 'src/screens/Staff.jsx']) {
    const s = strip(read(f))
    ok(!/管理者が設定し直します/.test(s), `${f}: 「管理者が設定し直します」（アプリに手段が無く行き止まり）が残っていない`)
  }
  ok(/パスワードを再発行/.test(strip(read('src/screens/Staff.jsx'))), 'src/screens/Staff.jsx: パスワードが分からない職員のための「パスワードを再発行」がある')
  for (const f of ['src/lib/techo.js', 'src/screens/TechoList.jsx']) {
    const s = strip(read(f))
    ok(/このアプリを用意した担当者にお知らせください/.test(s), `${f}: 頼る先が書いてある`)
    ok(!/管理者が設定し直します/.test(s), `${f}: 「管理者が設定し直します」（アプリに手段が無く行き止まり）が残っていない`)
  }
  ok(/台帳に同じ方がいれば、その方の情報を更新します/.test(strip(read('src/screens/CsvImport.jsx')).split('<Help title="取り込みのルールを見る"')[1].split('>\n')[0] + ''), '利用者情報取り込み: 上書きの注意は畳まず常に出す')
}

console.log('== 画面の文言に作りの言葉・絵文字を出さない ==')
{
  /* ★2026-12-23 第2弾で足した語: 照合・信頼度・しきい値・同期・BOM・ファイルメーカー・ダミー・本番フロー・台形補正 */
  const jargon = /マスタ|OCR|Firestore|Firebase|Cloud Storage|Cloud Vision|Document AI|Gemini|キュー|バックエンド|エンドポイント|\(optional\)|デモ環境|公開デモ|アーカイブ|エントリ|照合|信頼度|しきい値|同期|BOM|ファイルメーカー|ダミー|本番フロー|台形補正/
  const emoji = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2705}\u{274C}\u{2B50}\u{2B55}]/u
  /* 印刷する用紙（SheetMaker・手帳作成・結果票）は紙の体裁なので対象外 */
  const SKIP = new Set(['src/screens/SheetMaker.jsx', 'src/screens/Techo.jsx'])
  /* lib と data の知らせ（Error の文・確認待ちの理由）も画面に出るので同じ目で見る */
  for (const p of [...UI, ...LIB, 'src/data/engine.js']) {
    if (SKIP.has(p)) continue
    strip(read(p)).split('\n').forEach((l, i) => {
      // 画面に出る文字（日本語を含む文字列・JSX の地の文）だけを見る
      const texts = [...l.matchAll(/'([^']*)'|`([^`]*)`|"([^"]*)"|>([^<>{}]+)</g)].map(m => m[1] || m[2] || m[3] || m[4] || '').filter(t => ja.test(t))
      for (const t of texts) {
        if (/console\./.test(l)) continue
        if (/\.download\s*=/.test(l)) continue // ダウンロードのファイル名は外に出るものなので変えない（画面の文ではない）
        const m = t.match(jargon)
        if (m) ok(false, `${p}:${i + 1} 作りの言葉「${m[0]}」: ${t.slice(0, 60)}`)
        if (emoji.test(t)) ok(false, `${p}:${i + 1} 絵文字: ${t.slice(0, 60)}`)
      }
    })
  }
  ok(true, '走査しました')
}

console.log(`\ncheck-fail-visible: ${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
