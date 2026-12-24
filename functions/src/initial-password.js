/* ============================================================================
 * initial-password.js — 初期パスワードの生成（1人ずつランダム）。c-Cockpit・c-Circuit と同一の生成器（Motion は 2026-12-24 に写した）
 * ----------------------------------------------------------------------------
 * ★2026-09-20 ユーザー確定「1人ずつランダムにする」
 *
 * 【これまでの何が問題だったか】
 *   `const INITIAL_PASSWORD = "<全アプリ共通の固定文字列>";` を、
 *   アカウント発行時とパスワード再発行時の両方で使っていた。さらにこの文字列は
 *   `Settings.jsx`（＝Hosting で配信される素の JSX。`public:"."` なのでログイン前でも
 *   誰でも取得できる）にも4箇所そのまま書かれていた。つまり
 *   **「発行されたばかりのアカウントのパスワードが、世界中の誰にでも既知」**だった。
 *
 * 【方針】
 *   ・発行・再発行のたびに、暗号論的に安全な乱数（crypto.randomBytes）で新しい文字列を作る
 *   ・管理者の画面に1回だけ表示し、サーバのログには**絶対に残さない**
 *   ・`allowedUsers/{email}.mustChangePassword = true` を必ず立て、
 *     `data-platform/firebase-init.js` の強制変更オーバーレイで初回に変更させる
 *     （判定は固定文字列との比較ではなく、このフラグを見る形に統一した）
 *
 * 【文字種】
 *   電話・口頭で伝えることを前提に、**読み違えやすい文字を全部外す**:
 *     0 と O / 1 と l と I / 2 と Z / 5 と S / 8 と B
 *   残ったのは小文字20種＋数字5種の**計25種**（ALPHABET の実体を数えた値。
 *   以前ここに「29種・29^12」と書いていたが誤りだった）。大文字は混ぜない
 *   （「大文字のケー」等の伝達コストが高く、伝達ミスの温床になるため）。
 *   長さ12文字を 4文字×3ブロック（`abcd-efgh-jkmn`）で区切る。
 *   25^12 ≒ 2^56 なので、総当たりに対しては十分（かつ初回ログインで必ず変更される）。
 * ==========================================================================*/
"use strict";
const crypto = require("crypto");

// 読み違えやすい文字（0 O 1 l I i 2 z 5 s 8 b o）を除いた集合
const ALPHABET = "acdefghjkmnpqrtuvwxy34679";
const GROUP = 4;
const GROUPS = 3;

/* 均等分布の乱数インデックス（剰余バイアスを避ける）。
   256 を ALPHABET.length で割り切れる範囲に収まらないバイトは捨てて引き直す。 */
function pickIndex(len) {
  const limit = Math.floor(256 / len) * len;
  for (;;) {
    const b = crypto.randomBytes(1)[0];
    if (b < limit) return b % len;
  }
}

/* 初期パスワードを1本作る。例: "cdfg-hjkm-npqr" */
function generateInitialPassword() {
  const out = [];
  for (let g = 0; g < GROUPS; g++) {
    let block = "";
    for (let i = 0; i < GROUP; i++) block += ALPHABET[pickIndex(ALPHABET.length)];
    out.push(block);
  }
  return out.join("-");
}

module.exports = { generateInitialPassword, ALPHABET, GROUP, GROUPS };
