/* ============================================================================
 * weak-passwords.js — 配ってしまったパスワードの deny-list（サーバ側）
 * ----------------------------------------------------------------------------
 * ★2026-11-03 ユーザー依頼
 *   「（以前みんなに配っていたパスワード）がパスワードの人はパスワード変更を求められるようにして欲しい」
 *
 * c-Cockpit `functions/weak-passwords.js`・c-Circuit `functions/weak-passwords.js` と**同じ値**を並べてある（片方だけ足さない）。
 * c-Circuit 側（`c-circuit/functions/weak-passwords.js` / `web/full/boot.mjs`）も同じ。
 * 値そのものは置かず SHA-256 の16進で持つ。
 * ==========================================================================*/
"use strict";
const crypto = require("crypto");

const WEAK_PW_SHA256 = new Set([
  "f59716a10e2de2e737d7cb3bd75de7c6ae4ecdfac6c2f0de62d5ab6d1a65347e", // 全アプリ共通で配っていた旧・初期パスワード（2026-07-31 の運用）
]);

function isWeakPassword(pw) {
  if (!pw) return false;
  return WEAK_PW_SHA256.has(crypto.createHash("sha256").update(String(pw), "utf8").digest("hex"));
}

module.exports = { isWeakPassword, WEAK_PW_SHA256 };
