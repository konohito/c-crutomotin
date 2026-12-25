/* 職員の初めのパスワードから変えるときの決まり（画面の写し・2026-12-24）。
   ★正はサーバー（functions/src/first-password.js の FIRST_PW_MIN）。値が同じかは functions/test/staff-accounts.test.cjs が突き合わせる。
   ★数え方は見た目の1文字（Array.from）。画面で断るのは文字数と確認の一致だけ。最後はサーバーが断る。 */
export const FIRST_PW_MIN = 16
export const pwLength = (pw) => Array.from(String(pw == null ? '' : pw)).length
