'use strict'
/* 職員の初めのパスワードから変えるときの決まり（2026-12-24・docs/data-design.md「職員の初回パスワード変更」）。
   ★文字数の正はここ（FIRST_PW_MIN）。画面の写し src/lib/first-password.js と同じ値であること（検査で突き合わせる）。
   ★数え方は見た目の1文字（Array.from）。絵文字などを2文字に数えない。 */
const FIRST_PW_MIN = 16
const pwLength = (pw) => Array.from(String(pw == null ? '' : pw)).length

/* 印の読み方は1か所。true だけを印として扱う（"true" などの壊れた値は印にしない＝ルールの != true と同じ） */
const isMarked = (staffData) => !!staffData && staffData.mustChangePassword === true

/* ★2026-12-24 点検 M-1：「いまのパスワードを知っている」だけで変更を通してよいのは、印を付けたときに
     サーバー（発行・再発行）か grant-staff.mjs が初めのパスワードを作り直した人だけ。
     印付けスクリプト（backfill-…）の印は、以前配ったパスワードのままの人に付く＝そのパスワードを知る別の人が先に変えられるので、
     再発行してもらうまで変更を通さない。印の出どころが分からないもの（欄が無い・知らない値）も通さない（閉じる側）。
     画面の写し src/lib/first-password.js の CHANGEABLE_SOURCES と同じであること（検査で突き合わせる）。 */
const CHANGEABLE_SOURCES = ['issue', 'reissue', 'grant-staff']
const canChangeFromSource = (staffData) => !!staffData && CHANGEABLE_SOURCES.includes(staffData.mustChangeSource)

module.exports = { FIRST_PW_MIN, pwLength, isMarked, CHANGEABLE_SOURCES, canChangeFromSource }
