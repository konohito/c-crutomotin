// キーの判定（src/lib/enterKey.js）の検査。node --test src/lib/enterKey.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isImeKey, plainKey, isCommitEnter } from './enterKey.js'

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..')

test('ふつうの Enter は確定として扱う', () => {
  assert.equal(isCommitEnter({ key: 'Enter', keyCode: 13, nativeEvent: { isComposing: false, keyCode: 13 } }), true)
  assert.equal(isCommitEnter({ key: 'Enter' }), true)
})

test('変換を確定する Enter は確定として扱わない（isComposing）', () => {
  assert.equal(isCommitEnter({ key: 'Enter', keyCode: 229, nativeEvent: { isComposing: true, keyCode: 229 } }), false)
  assert.equal(isCommitEnter({ key: 'Enter', nativeEvent: { isComposing: true } }), false)
  assert.equal(isCommitEnter({ key: 'Enter', isComposing: true }), false)
})

test('Safari の形（isComposing は false・keyCode だけ 229）でも確定として扱わない', () => {
  assert.equal(isCommitEnter({ key: 'Enter', keyCode: 229, nativeEvent: { isComposing: false, keyCode: 229 } }), false)
  assert.equal(isCommitEnter({ key: 'Enter', nativeEvent: { isComposing: false, keyCode: 229 } }), false)
  assert.equal(isCommitEnter({ key: 'Enter', isComposing: false, keyCode: 229 }), false)
})

test('変換を取り消す Esc も拾わない。ふつうの Esc は拾う', () => {
  assert.equal(plainKey({ key: 'Escape', nativeEvent: { isComposing: true } }), null)
  assert.equal(plainKey({ key: 'Escape', nativeEvent: { isComposing: false, keyCode: 27 } }), 'Escape')
})

test('Enter 以外・壊れた値では確定にならない', () => {
  assert.equal(isCommitEnter({ key: 'a' }), false)
  assert.equal(isCommitEnter({ key: 'Process', keyCode: 229 }), false)
  assert.equal(isCommitEnter(null), false)
  assert.equal(isCommitEnter(undefined), false)
  assert.equal(isCommitEnter({}), false)
  assert.equal(isImeKey(null), false)
  assert.equal(plainKey({ key: 13 }), null)
})

// 画面のコードが Enter を直接見ていないこと（見るのは enterKey.js の1か所だけ）
test('画面は Enter を直接判定しない（enterKey.js を通す）', () => {
  const files = []
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name)
      if (statSync(p).isDirectory()) walk(p)
      else if (/\.(jsx?|mjs)$/.test(name) && !/\.test\.mjs$/.test(name) && name !== 'enterKey.js') files.push(p)
    }
  }
  walk(SRC)
  const bad = []
  for (const f of files) {
    readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
      const code = line.replace(/\/\/.*$/, '')
      if (/\.key\s*[!=]==?\s*['"]Enter['"]|['"]Enter['"]\s*[!=]==?\s*\w+\.key|keyCode\s*[!=]==?\s*13|onKeyPress/.test(code)) {
        bad.push(`${f.slice(SRC.length + 1)}:${i + 1}`)
      }
    })
  }
  assert.deepEqual(bad, [])
})
