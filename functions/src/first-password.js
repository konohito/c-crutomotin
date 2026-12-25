'use strict'
/* 職員の初めのパスワードから変えるときの決まり（2026-12-24・docs/data-design.md「職員の初回パスワード変更」）。
   ★文字数の正はここ（FIRST_PW_MIN）。画面の写し src/lib/first-password.js と同じ値であること（検査で突き合わせる）。
   ★数え方は見た目の1文字（Array.from）。絵文字などを2文字に数えない。 */
const FIRST_PW_MIN = 16
const pwLength = (pw) => Array.from(String(pw == null ? '' : pw)).length

/* 印の読み方は1か所。true だけを印として扱う（"true" などの壊れた値は印にしない＝ルールの != true と同じ） */
const isMarked = (staffData) => !!staffData && staffData.mustChangePassword === true

/* ★2026-12-24 発注者の決定：印のある人は、印の出どころに依らず、いまのパスワードから自分で変えられる（点検 M-1 の分岐は外した）。
     ここで分けるのは「再発行の直後に古いログインの券で先に変える」抜け道の封じ方だけ。
     サーバー（発行・再発行）か grant-staff.mjs が初めのパスワードを作り直してログインを切った印（RECREATED_SOURCES）では、
     tokensValidAfterTime より後のログインでなければ断る（時刻が読めなくても断る）。
     印付けスクリプトの印（backfill-…）・出どころの無い印はログインを切らないので、時刻が無くても断らない（あれば比べる）。 */
const RECREATED_SOURCES = ['issue', 'reissue', 'grant-staff']
const isRecreated = (staffData) => !!staffData && RECREATED_SOURCES.includes(staffData.mustChangeSource)

module.exports = { FIRST_PW_MIN, pwLength, isMarked, RECREATED_SOURCES, isRecreated }
