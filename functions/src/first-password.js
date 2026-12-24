'use strict'
/* 職員の初めのパスワードから変えるときの決まり（2026-12-24・docs/data-design.md「職員の初回パスワード変更」）。
   ★文字数の正はここ（FIRST_PW_MIN）。画面の写し src/lib/first-password.js と同じ値であること（検査で突き合わせる）。
   ★数え方は見た目の1文字（Array.from）。絵文字などを2文字に数えない。 */
const FIRST_PW_MIN = 16
const pwLength = (pw) => Array.from(String(pw == null ? '' : pw)).length

/* 印の読み方は1か所。true だけを印として扱う（"true" などの壊れた値は印にしない＝ルールの != true と同じ） */
const isMarked = (staffData) => !!staffData && staffData.mustChangePassword === true

module.exports = { FIRST_PW_MIN, pwLength, isMarked }
