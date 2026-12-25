/* 参加者 ID の採番（新規登録・当日受付の仮登録・CSV 取り込みの新規）。

   以前は「画面が持っている名簿」だけを見て空き番号を決め、そのまま保存していた。
   2 台の端末で同時に新規登録すると、どちらの名簿にも相手がまだ居ないので同じ番号が出て、
   後から保存した方が先の方の文書を上書きしていた（先の方が台帳から消える）。
   名簿に出ていない方（統合で下げた方など）の番号とぶつかる場合も同じだった。

   直し方: 番号を決めるのと文書を作るのを、台帳側の 1 回のトランザクションにまとめる。
     ① 候補の番号の文書を読む → ② もう在れば次の番号へ → ③ 無い番号で新しく作る
   2 台が同じ番号を同時に取ろうとした場合、片方の確定は台帳側で必ず断られ、
   トランザクションが最初からやり直される（そのときは相手の文書が見えるので次の番号へ進む）。

   ★ID の形は変えていない。最初の候補は従来どおり engine.newUserId が決める
     （地区コード×1000＋901 から。地区コードが 2 桁なら 5 桁、900 番台なら 6 桁になる）。既存の文書には一切書かない（在る番号は読むだけで飛ばす）。
   ★採番用の文書（カウンタ）は足していない。users の読み書きだけなのでルールの変更も無い。
   ★ここは firebase を import しない（fs / db を受け取る）。検査で差し替えられるようにするため。 */

export const USER_ID_DIGITS = 5
/* 桁数は最初の候補に合わせる（5 桁が基本）。
   ★本番では、行政区を選ばない登録・はじめての行政区・名簿ファイルからの新規は、
     地区コードが 900 番台になり、従来の採番（engine.newUserId）が 6 桁（例 900901）を返す。
     ここを「5 桁だけ」に絞ると、その登録がすべて「参加者 ID を決められませんでした」で止まる
     （これまでは 6 桁の ID で登録できていた）。形を新しく決めるのではなく、従来の番号をそのまま通す。 */
const MAX_DIGITS = 9
const widthOf = (id) => Math.max(USER_ID_DIGITS, String(id).length)
const validId = (id) => /^\d+$/.test(String(id ?? '')) && String(id).length >= USER_ID_DIGITS && String(id).length <= MAX_DIGITS

// 次の候補。桁があふれたら null（桁を増やしてまで続けない）
export function nextUserId(id) {
  if (!validId(id)) return null
  const w = widthOf(id), n = Number(id)
  if (n >= 10 ** w - 1) return null
  return String(n + 1).padStart(w, '0')
}

/* 空いている番号で利用者の文書を新しく作り、決まった ID を返す。
   deps  : { fs, db }（firebase/firestore のモジュールと接続）
   firstId: 最初の候補（従来の採番が返す番号）
   taken : 画面の名簿でもう使われている番号か（読む回数を減らすためだけ。正は台帳側）
   docOf : (id) => 保存する中身 */
export async function createUserWithFreshId({ fs, db }, { firstId, taken, docOf, maxTries = 300 }) {
  if (!validId(firstId)) {
    throw new Error('参加者 ID を決められませんでした。画面を読み込み直してからもう一度お試しください')
  }
  return fs.runTransaction(db, async (tx) => {
    let id = String(firstId)
    for (let i = 0; i < maxTries && id; i++) {
      if (!(taken && taken(id))) {
        const ref = fs.doc(db, 'users', id)
        const snap = await tx.get(ref)
        // 無い番号だけに書く。在る番号には触らない（merge でも書かない）
        if (!snap.exists()) { tx.set(ref, docOf(id)); return id }
      }
      id = nextUserId(id)
    }
    throw new Error('空いている参加者 ID が見つかりませんでした。管理者にお知らせください')
  })
}

/* ID が決まっている利用者（名簿ファイルに ID が書いてある行）を、新しく作る。
   ★その ID の文書がもう在れば、書かずに失敗にする（e.idTaken = true）。
   以前は merge で上書きしていたため、画面の名簿に出ていない既存の方
   （統合で下げた方・氏名が空の方）の氏名や生年月日を、別の人の内容で書き換えていた。
   「在るか」は台帳側で確かめる（画面の名簿は当てにしない）。採番と同じく 1 回のトランザクション。 */
export async function createUserWithGivenId({ fs, db }, { id, docOf }) {
  const sid = String(id ?? '')
  if (!/^\d+$/.test(sid)) throw new Error('参加者 ID が数字ではありません')
  return fs.runTransaction(db, async (tx) => {
    const ref = fs.doc(db, 'users', sid)
    const snap = await tx.get(ref)
    if (snap.exists()) {
      const e = new Error(`参加者 ID ${sid} はすでに台帳にあります`)
      e.idTaken = true
      throw e
    }
    tx.set(ref, docOf(sid))
    return sid
  })
}
