/* 失敗の理由を、画面に出せる日本語にする。

   以前は e.message をそのまま画面に出していたため、
   「Missing or insufficient permissions.」「Failed to get document because the client is offline.」
   のような英語が現場の画面に出ていた（読めないうえ、何をすればよいかが分からない）。

   決まり:
   ・アプリ自身が日本語で投げた理由（あり得ない値の説明など）は、そのまま出す
   ・それ以外（Firebase やブラウザの英語）は、原因ごとの日本語に置き換える
   ・分からないものは「通信を確認してやり直してください」にまとめる（英語は出さない）
   ・元の英語は console に残す（調べるときに要る） */

const BY_CODE = {
  'permission-denied': 'この操作をする権限がありません。ログインし直しても変わらないときは管理者にお知らせください',
  unauthenticated: 'ログインが切れています。ログインし直してからもう一度お試しください',
  unavailable: '通信できませんでした。電波の良い場所でもう一度お試しください',
  'deadline-exceeded': '時間がかかりすぎて中断されました。もう一度お試しください',
  'resource-exhausted': '混み合っています。少し待ってからもう一度お試しください',
  aborted: '他の端末の操作と重なりました。もう一度お試しください',
  'already-exists': '他の端末の操作と重なりました。もう一度お試しください',
  'failed-precondition': '他の端末の操作と重なりました。画面を読み込み直してからもう一度お試しください',
  'not-found': '対象が見つかりませんでした。画面を読み込み直してください',
  cancelled: '途中で中断されました。もう一度お試しください',
  'storage/unauthorized': 'この操作をする権限がありません。管理者にお知らせください',
  'storage/object-not-found': '用紙の画像が見つかりませんでした（すでに削除されています）',
  'storage/retry-limit-exceeded': '通信できませんでした。電波の良い場所でもう一度お試しください',
  'storage/canceled': '途中で中断されました。もう一度お試しください',
  'storage/quota-exceeded': '保存できる容量を超えています。管理者にお知らせください',
  'auth/network-request-failed': '通信できませんでした。電波の良い場所でもう一度お試しください',
  'auth/too-many-requests': '試した回数が多すぎます。しばらく待ってからもう一度お試しください',
  'auth/requires-recent-login': '安全のため、ログインし直してからもう一度お試しください',
  'auth/wrong-password': 'パスワードが違います',
  'auth/invalid-credential': 'メールアドレスまたはパスワードが違います',
  'auth/weak-password': 'パスワードが短すぎます。もっと長いものにしてください',
  'auth/email-already-in-use': 'このメールアドレスはすでに使われています',
  'auth/invalid-email': 'メールアドレスの形が正しくありません',
}
export const GENERIC_ERR = 'うまくいきませんでした。通信を確認してもう一度お試しください'

const hasJa = (s) => /[぀-ヿ一-鿿]/.test(s)

export function errText(e, fallback = GENERIC_ERR) {
  if (e == null) return fallback
  const msg = typeof e === 'string' ? e : String((e && e.message) || '')
  // アプリが日本語で書いた理由はそのまま（Firebase の英語が後ろに付いたものは除く）
  if (msg && hasJa(msg) && !/firebase|firestore/i.test(msg)) return msg
  const code = String((e && e.code) || '').replace(/^(firestore|functions)\//, '')
  if (BY_CODE[code]) return BY_CODE[code]
  if (/offline|network|failed to fetch|load failed|timeout/i.test(msg)) return BY_CODE.unavailable
  if (/permission|insufficient/i.test(msg)) return BY_CODE['permission-denied']
  return fallback
}

/* うまくいかなかった知らせか（知らせの印と、出しておく長さを決める）。
   ★判定はここ 1 か所。以前は印（kit.jsx）と長さ（store.jsx）で別々の決まりを持っていて、
     「入れてください」の知らせは注意の印なのに 2.8 秒で消えていた。
   ★文言で見分けているので、成功の知らせに「〜していません」「〜してください」と書くと失敗に見える。
     成功の知らせには書かない（scripts/check-blank-safe.mjs が全部の知らせを見ている）。 */
export const isFailMsg = (msg) => /失敗|ません|ください|残っています|ないようです/.test(String(msg || ''))

/* 「〜に失敗しました」のあとに理由を続ける。例: failText('保存できませんでした', e) */
export function failText(head, e) {
  return head + '。' + errText(e)
}
