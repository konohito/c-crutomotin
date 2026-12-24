'use strict'
/* 2026-12-24 点検 M-5：手帳の本人に見せる項目の写し（functions/src/portal-profile.js） */
const fs = require('fs')
const path = require('path')
const { PORTAL_FIELDS, portalProfileOf, sameProfile } = require('../src/portal-profile')
let pass = 0, fail = 0
const check = (m, c) => { if (c) pass++; else { fail++; console.log('NG ' + m) } }
const STAFF_ONLY = ['memos', 'note', 'phone', 'careLevel', 'flags', 'tel', 'address']
const u = { name: '架空 利用者', sex: 'F', birth: 1950, measKeys: ['u1_20261224'], portal: { loginId: 'u1' },
  memos: [{ text: '職員のメモ' }], note: '職員の備考', phone: '000', careLevel: '要支援1', flags: ['x'] }
const p = portalProfileOf(u)
check('本人に見せる項目を写す', p.name === u.name && p.sex === 'F' && p.birth === 1950 && p.measKeys.length === 1 && p.portal.loginId === 'u1')
for (const k of STAFF_ONLY) check(`職員だけの項目 ${k} を写さない`, !(k in p) && !PORTAL_FIELDS.includes(k))
check('手帳を発行していない人は写さない（写しを消す）', portalProfileOf({ name: 'x' }) === null)
check('台帳から消した人は写しを消す', portalProfileOf(null) === null)
check('無い項目は書かない（undefined を置かない）', !('kana' in p))
check('同じなら同じ', sameProfile(portalProfileOf(u), portalProfileOf({ ...u, memos: [] })))
check('項目の並びだけ違うものは同じ（入れ子も）', sameProfile({ a: 1, portal: { x: 1, y: 2 } }, { portal: { y: 2, x: 1 }, a: 1 }))
check('中身が違えば違う', !sameProfile({ a: 1 }, { a: 2 }) && !sameProfile({ a: [1, 2] }, { a: [2, 1] }))
check('写すときは知らせの中身ではなく、いまの台帳を読み直す（順番が前後しても古い中身で上書きしない）',
  /db\.doc\('users\/' \+ event\.params\.userId\)\.get\(\)/.test(require('fs').readFileSync(require('path').join(__dirname, '..', 'index.js'), 'utf8'))
  && !/event\.data\.after/.test(require('fs').readFileSync(require('path').join(__dirname, '..', 'index.js'), 'utf8').split('exports.syncPortalProfile')[1]))
/* 手帳の画面（toEngineUser）が読む台帳の項目のうち、写しに無いものは職員だけの項目であること＝本人の画面の表示が変わらない */
const RD = fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'lib', 'realdata.js'), 'utf8')
const body = RD.slice(RD.indexOf('export function toEngineUser'), RD.indexOf('\n}\n', RD.indexOf('export function toEngineUser')))
const used = [...new Set([...body.matchAll(/\bu\.([a-zA-Z_]+)/g)].map((m) => m[1]))]
const missing = used.filter((k) => !PORTAL_FIELDS.includes(k) && k !== 'id')
check(`toEngineUser が読む項目で写さないのは職員だけの項目（${missing.join(',')}）`, missing.every((k) => ['note', 'phone', 'careLevel', 'flags', 'memos', 'extId'].includes(k)))
const RULES = fs.readFileSync(path.join(__dirname, '..', '..', 'firestore.rules'), 'utf8')
const usersBlock = RULES.slice(RULES.indexOf('match /users/{userId}'), RULES.indexOf('match /config/{docId}'))
check('決まり：台帳は職員だけが読める（本人の口を外した）', /allow read: if isStaff\(\);/.test(usersBlock) && !/isPortalOwner/.test(usersBlock.replace(/\/\*[\s\S]*?\*\//g, '')))
check('決まり：写しは職員と本人が読め、だれも書けない', /match \/portalProfiles\/\{userId\} \{\s*allow read: if isStaff\(\) \|\| isPortalOwner\(userId\);\s*allow write: if false;/.test(RULES))
const TECHO = fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'lib', 'techo.js'), 'utf8')
const lp = TECHO.slice(TECHO.indexOf('export async function loadPortalData'))
check('手帳の画面は写しを読む（台帳を読まない）', /'portalProfiles', userId/.test(lp) && !/fs\.doc\(db, 'users'/.test(lp))
const IDX = fs.readFileSync(path.join(__dirname, '..', 'index.js'), 'utf8')
check('写しの関数を export している（しないと出ない）', /exports\.syncPortalProfile\s*=\s*onDocumentWritten\(/.test(IDX))
console.log(`portal-profile: ${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
