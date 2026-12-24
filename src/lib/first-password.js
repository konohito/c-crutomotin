/* 職員の初めのパスワードから変えるときの決まり（画面の写し・2026-12-24）。
   ★正はサーバー（functions/src/first-password.js の FIRST_PW_MIN）。値が同じかは functions/test/staff-accounts.test.cjs が突き合わせる。
   ★数え方は見た目の1文字（Array.from）。画面で断るのは文字数と確認の一致だけ。最後はサーバーが断る。 */
export const FIRST_PW_MIN = 16
export const pwLength = (pw) => Array.from(String(pw == null ? '' : pw)).length
/* ★2026-12-24 点検 M-1：変更の画面を出してよい印の出どころ（正は functions/src/first-password.js。値は検査で突き合わせる）。
   これ以外（印付けスクリプトの印・出どころの無い印）は、再発行を頼む案内だけを出す */
export const CHANGEABLE_SOURCES = ['issue', 'reissue', 'grant-staff']
