// キーを押したときの判定（全画面で共通・ここ1か所）。
//
// 日本語の変換を確定する Enter は「入力の確定・追加」として扱わない。
//   - 変換中は isComposing が true。
//   - Safari は変換を確定する Enter を「変換が終わったあと」に届けるので isComposing が false になる。
//     そのときも keyCode は 229 のままなので、両方を見る。
// React の合成イベント（nativeEvent を持つ）でも、素の KeyboardEvent でも同じ答えを返す。

/** 日本語の変換中（変換を確定する Enter・取り消す Esc を含む）のキーか。 */
export function isImeKey(e) {
  if (!e) return false
  const n = e.nativeEvent
  return e.isComposing === true || e.keyCode === 229
    || (!!n && (n.isComposing === true || n.keyCode === 229))
}

/** 押されたキーの名前。変換中のキーは null（＝何もしない）。 */
export function plainKey(e) {
  if (!e || isImeKey(e)) return null
  return typeof e.key === 'string' ? e.key : null
}

/** 入力を確定する Enter か（変換を確定する Enter は false）。 */
export function isCommitEnter(e) {
  return plainKey(e) === 'Enter'
}
