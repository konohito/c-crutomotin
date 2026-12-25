/* 一度解除した職員を、もう一度承認できる（2026-10-08 新設・2026-12-24 作り替え）

   ★2026-10-08 の現場報告（一度解除した職員 1 名を追加できない）
     「解除」は staff 文書を消すだけで Firebase のアカウントは残る。「追加」がアカウント作成から始めるので、
     既にアカウントがあると止まり、承認に戻す道が無かった。当時は「その方のいまのパスワードで本人確認して承認する」で直した。

   ★2026-12-24 発注者確定（B1）「解除済みの方をもう一度承認するときは、初めのパスワードを作り直して印を立てる」
     追加はサーバー（functions/src/staff-accounts.js の issueStaffAccount）が行う。既にアカウントがあれば
     初めのパスワードを作り直して1回だけ表示し、次のログインで16文字以上に変えてもらう。
     画面がほかの人のパスワードを預かる作り（副アプリでのサインイン）はやめた。

   ★ここで守ること
     1) 画面が職員のアカウントを作らない・ほかの人のパスワードでサインインしない（副アプリを使わない）
     2) 追加・再発行はサーバーを呼ぶ
     3) 既にあるアカウントは「承認し直した」と伝える（新しく作ったのか戻したのか分かる）
     4) 初めのパスワードは画面の state にだけ持ち、閉じたら消す（知らせ・console・localStorage に出さない）
     5) 解除済みの方の説明が「いまのパスワードを入れてください」のままになっていない
*/
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const DIR = path.dirname(fileURLToPath(import.meta.url))
const noc = (s) => s.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/[^\n]*/g, '$1').replace(/\{\/\*[\s\S]*?\*\/\}/g, ' ')
const SRC = noc(readFileSync(path.join(DIR, 'staffAdmin.js'), 'utf8'))
const ACC = noc(readFileSync(path.join(DIR, 'staffAccounts.js'), 'utf8'))
const UI = noc(readFileSync(path.join(DIR, '..', 'screens', 'Staff.jsx'), 'utf8'))
const SERVER = readFileSync(path.join(DIR, '..', '..', 'functions', 'src', 'staff-accounts.js'), 'utf8')

test('画面が職員のアカウントを作らない・ほかの人のパスワードでサインインしない', () => {
  for (const [name, s] of [['staffAdmin.js', SRC], ['staffAccounts.js', ACC], ['Staff.jsx', UI]]) {
    assert.ok(!/createUserWithEmailAndPassword/.test(s), `${name} に画面からのアカウント作成が残っている`)
    assert.ok(!/initializeApp\(cfg, 'staff-admin-'/.test(s), `${name} に副アプリが残っている`)
  }
  assert.ok(!/export async function addStaff/.test(SRC), '画面で追加する addStaff が残っている')
})

test('追加・再発行はサーバーを呼ぶ', () => {
  assert.ok(/call\('issueStaffAccount'/.test(ACC) && /call\('reissueStaffPassword'/.test(ACC), 'サーバーの口を呼んでいない')
  assert.ok(/await issueStaffAccount\(form\)/.test(UI), '「職員を追加」がサーバーを呼んでいない')
  assert.ok(/await reissueStaffPassword\(reTarget\.uid\)/.test(UI), '「パスワードを再発行」がサーバーを呼んでいない')
})

test('解除済みの方は、初めのパスワードを作り直して印を立てる（サーバー）', () => {
  assert.ok(/await deps\.auth\.updateUser\(uid, \{ password \}\)/.test(SERVER) && /reused = true/.test(SERVER), '作り直していない')
  assert.ok(/issuedMark\(deps, caller, reused \? 'reissue' : 'issue'\)/.test(SERVER), '印を立てていない')
})

test('画面が「追加」と「承認し直し」を言い分ける', () => {
  assert.ok(/r && r\.reused \? '既にあるアカウントを承認しました' : '職員を追加しました'/.test(UI),
    '新しく作ったのか戻したのか分からない')
})

test('初めのパスワードは画面の state にだけ持つ', () => {
  assert.ok(/setIssued\(\{ who:[^}]*password: r && r\.password/.test(UI), '1回だけ表示する置き場が無い')
  assert.ok(/onClose=\{\(\) => setIssued\(null\)\}/.test(UI), '閉じても消えない')
  assert.ok(!/showToast\([^)]*password/.test(UI) && !/console\.[a-z]+\([^)]*password/.test(UI) && !/localStorage/.test(UI), 'パスワードを知らせ・console・localStorage に出している')
})

test('解除済みの方の説明が新しい作りに合っている', () => {
  assert.ok(!/その方のいまのパスワード/.test(UI), '「いまのパスワードを入れてください」のまま')
  assert.ok(/初めのパスワードを作り直して表示します/.test(UI), '作り直すことが書かれていない')
})
