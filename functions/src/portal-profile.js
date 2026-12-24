'use strict'
/* 手帳の本人に見せる利用者の項目（2026-12-24 点検 M-5・docs/data-design.md「手帳の本人に見せる項目」§17）。
   ★台帳 users/{id} には職員だけの項目（気づきメモ memos・備考 note・電話 phone・介護度 careLevel・印 flags など）がある。
     ルールは文書ごとにしか読みを分けられないので、本人に見せる項目だけを portalProfiles/{id} に写し、本人はそちらだけを読む。
   ★写すのはサーバー（Functions の syncPortalProfile）だけ。画面からはだれも書けない（ルールで全拒否）。
   ★写すのは、手帳のアカウントを発行した人（users の portal がある人）だけ。発行していない人・台帳から消した人の写しは消す。
   ★項目を足すときは、本人に見せてよいかを決めてから PORTAL_FIELDS に足す（ここ1か所）。 */
const PORTAL_FIELDS = ['name', 'kana', 'sex', 'birth', 'birthDate', 'age', 'muni', 'muniName', 'ward', 'region', 'venueCode', 'venueName', 'walkIn', 'measKeys', 'portal', 'districtHistory', 'archived', 'mergedInto']

/* 台帳の中身 → 写しの中身（null は「写しを消す」） */
function portalProfileOf(userData) {
  if (!userData || !userData.portal) return null
  const out = {}
  for (const k of PORTAL_FIELDS) if (userData[k] !== undefined) out[k] = userData[k]
  return out
}
/* 項目の並び（入れ子も）に依らずに比べる。Firestore から読んだ中身の並びは、写すときの並びと同じとは限らない */
const canon = (v) => Array.isArray(v) ? v.map(canon)
  : v && typeof v === 'object' && !(typeof v.toMillis === 'function')
    ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])]))
    : v && typeof v.toMillis === 'function' ? { _ts: v.toMillis() } : v
const sameProfile = (a, b) => JSON.stringify(canon(a)) === JSON.stringify(canon(b))

module.exports = { PORTAL_FIELDS, portalProfileOf, sameProfile }
