/* Firestore / Storage の継ぎ目（フェーズ2：非同期 OCR 取り込みパイプライン）。
   VITE_FIREBASE_CONFIG(JSON) が設定されていれば実 Firebase を使い、無ければ dbEnabled()=false で
   従来のシードデモを使う（GitHub Pages のデモは無変更）。firebase SDK は動的 import で読み込むため、
   未設定時はバンドル本体に含まれない。 */
import D from '../data/engine.js'
import { scoreToStore, sameValues } from '../data/score.js'
import { hold } from './idle.js'

let CONFIG = null
try { CONFIG = import.meta.env.VITE_FIREBASE_CONFIG ? JSON.parse(import.meta.env.VITE_FIREBASE_CONFIG) : null } catch { CONFIG = null }
export const dbEnabled = () => !!CONFIG
export const firebaseConfig = () => CONFIG

// 会場＝行政区。実データ(本番)では「行政区」、公開デモ(シードの会場名)では「会場」と表示する。
export const wardLabel = () => (CONFIG ? '行政区' : '会場')

const SHEET_COLS = ['height', 'weight', 'gripR', 'gripL', 'walk5', 'walk5max', 'tug', 'balR', 'balL']

// firebase アプリを 1 回だけ初期化して使い回す（Firestore/Storage と Auth で共有する）
let _app, _sdk
export async function firebaseApp() {
  if (_app) return _app
  const { initializeApp, getApps } = await import('firebase/app')
  _app = getApps().length ? getApps()[0] : initializeApp(CONFIG)
  return _app
}
// Firestore を 1 回だけ用意（VITE_FIRESTORE_EMULATOR があればエミュレータに接続）。
// realdata.js と共有し、接続の二重呼び出しを避ける。
let _fs, _fsdb
export async function getFs() {
  if (_fsdb) return { fs: _fs, db: _fsdb }
  const app = await firebaseApp()
  _fs = await import('firebase/firestore')
  _fsdb = _fs.getFirestore(app)
  const emu = import.meta.env.VITE_FIRESTORE_EMULATOR
  if (emu) { const [h, p] = emu.split(':'); try { _fs.connectFirestoreEmulator(_fsdb, h, +p || 8080) } catch { /* 接続済みは無視 */ } }
  return { fs: _fs, db: _fsdb }
}
async function sdk() {
  if (_sdk) return _sdk
  const [{ fs, db }, app, storage] = await Promise.all([getFs(), firebaseApp(), import('firebase/storage')])
  _sdk = { firestore: fs, storage, db, bucket: storage.getStorage(app) }
  const semu = import.meta.env.VITE_STORAGE_EMULATOR
  if (semu) { const [h, p] = semu.split(':'); try { storage.connectStorageEmulator(_sdk.bucket, h, +p || 9199) } catch { /* 接続済みは無視 */ } }
  return _sdk
}

// 記録用紙画像を Storage へアップロード → バックエンドの onSheetImageUpload が発火する
export async function uploadSheetImage(file, { batchId, no }) {
  const release = hold('saving') // 保存の途中は自動ログアウトで切らない（src/lib/idle.js）
  try {
  if (!dbEnabled()) throw new Error('見本では使えません')
  const { storage, bucket } = await sdk()
  const path = `sheets/${batchId}/${no != null ? no + '-' : ''}${Date.now()}-${file.name || 'sheet.jpg'}`
  const r = storage.ref(bucket, path)
  await storage.uploadBytes(r, file, { contentType: file.type || 'image/jpeg' })
  return path
  } finally { release() }
}

// 送信した枚数をバッチに記録する（読み取り件数と突き合わせて取りこぼしを検知するため）。
// バックエンドの読み取りが失敗・タイムアウトすると recognition が作られないので、
// 「送った枚数」を先に残しておくことで、消えた 1 枚に気づけるようにする。
export async function bumpBatchUpload(batchId, n = 1) {
  const release = hold('saving') // 保存の途中は自動ログアウトで切らない（src/lib/idle.js）
  try {
  if (!dbEnabled() || !batchId) return
  const { firestore, db } = await sdk()
  // updatedAt も入れる。バッチ一覧は updatedAt の降順で購読しており、
  // この項目が無い文書はクエリ結果に現れない(＝読み取りが失敗したバッチが
  // 一覧にすら出ず、取りこぼしに気づけなくなる)。
  await firestore.setDoc(firestore.doc(db, 'batches', batchId), {
    uploadCount: firestore.increment(n),
    updatedAt: firestore.serverTimestamp(),
  }, { merge: true })
  } finally { release() }
}

// 記録用紙画像の表示用 URL を取得する（確認モーダルで原本と読み取り値を見比べるため）
export async function sheetImageUrl(storagePath) {
  if (!dbEnabled() || !storagePath) return null
  const { storage, bucket } = await sdk()
  return storage.getDownloadURL(storage.ref(bucket, storagePath))
}

// 取り込みバッチ一覧（新しい順）をリアルタイム購読する。unsubscribe 関数を返す。
/* ★購読（onSnapshot）には必ず失敗の受け口を渡す。
   渡さないと、途中で読めなくなっても何も起きず、画面は「0 件」や古い一覧のまま止まる
   （読み込みの失敗と、本当に空なのとが見分けられない）。 */
export async function watchBatches(cb, onErr) {
  if (!dbEnabled()) return () => {}
  const { firestore, db } = await sdk()
  const q = firestore.query(
    firestore.collection(db, 'batches'),
    firestore.orderBy('updatedAt', 'desc'),
    firestore.limit(30),
  )
  return firestore.onSnapshot(q, (snap) => {
    cb(snap.docs.map(d => ({ id: d.id, ...d.data() })))
  }, (e) => { console.error('watchBatches failed:', e && e.code); if (onErr) onErr(e) })
}

// 未処理の読み取り件数を全バッチ横断でリアルタイム購読する（ナビのバッジ用）。
// 確認待ち(recognized)と読み取り失敗(error)の両方を数える（どちらも職員の対応が必要なため）。
export async function watchPendingCount(cb) {
  if (!dbEnabled()) return () => {}
  const { firestore, db } = await sdk()
  const q = firestore.query(
    firestore.collectionGroup(db, 'recognitions'),
    firestore.where('status', 'in', ['recognized', 'error']),
  )
  /* 読み取りに失敗したときに 0 を返してはいけない（確認待ちの用紙が無いように見え、
     取りこぼしに気づけなくなる）。失敗は失敗として呼び出し側へ渡し、バッジは前の値のままにする。 */
  return firestore.onSnapshot(q, (snap) => cb(snap.size, null), (e) => {
    console.warn('watchPendingCount failed:', e && e.message)
    cb(null, '読み取りに失敗しました')
  })
}

// 読み取りを却下する（誤アップロード・関係ない画像など）。監査のため文書は残し status のみ変更。
export async function rejectRecognition({ batchId, recognitionId }) {
  const release = hold('saving') // 保存の途中は自動ログアウトで切らない（src/lib/idle.js）
  try {
  if (!dbEnabled()) throw new Error('見本では使えません')
  const { firestore, db } = await sdk()
  await firestore.updateDoc(firestore.doc(db, 'batches', batchId, 'recognitions', recognitionId), {
    status: 'rejected', reviewedAt: firestore.serverTimestamp(),
  })
  } finally { release() }
}

// 読み取りキュー(recognitions)をリアルタイム購読する。unsubscribe 関数を返す。
export async function watchRecognitions(batchId, cb, onErr) {
  if (!dbEnabled()) return () => {}
  const { firestore, db } = await sdk()
  const q = firestore.query(
    firestore.collection(db, 'batches', batchId, 'recognitions'),
    firestore.orderBy('no', 'asc'),
  )
  return firestore.onSnapshot(q, (snap) => {
    cb(snap.docs.map(d => ({ id: d.id, ...d.data() })))
  }, (e) => { console.error('watchRecognitions failed:', e && e.code); if (onErr) onErr(e) })
}

// 処理済み(本登録/却下)の原本画像を Storage から削除する(ストレージ費用対策。失敗しても業務継続)
export async function deleteSheetImage(storagePath) {
  const release = hold('saving') // 保存の途中は自動ログアウトで切らない（src/lib/idle.js）
  try {
  if (!dbEnabled() || !storagePath) return
  const { storage, bucket } = await sdk()
  await storage.deleteObject(storage.ref(bucket, storagePath))
  } finally { release() }
}

// バッチの全件処理済みマーク(取り込み画面のプルダウンから除くため)
export async function markBatchDone(batchId) {
  const release = hold('saving') // 保存の途中は自動ログアウトで切らない（src/lib/idle.js）
  try {
  if (!dbEnabled() || !batchId) return
  const { firestore, db } = await sdk()
  await firestore.updateDoc(firestore.doc(db, 'batches', batchId), { finishedAt: firestore.serverTimestamp() })
  } finally { release() }
}

// バッチを一括点検し、処理し終えたものに finishedAt を付ける(プルダウンの掃除)。
// 「処理済み」= 送信した枚数がすべて読み取られ、かつ全件が
//   本登録/却下/当日受付への振り分け(walkIn) のいずれか。
// エラー行や未読み取りが残るバッチは対応漏れが見えるよう残す。
// 逆に、完了マーク後に遅れて読み取りが届いたバッチは再び開く(取りこぼし対策)。
export async function sweepFinishedBatches(batchList) {
  const release = hold('saving') // 保存の途中は自動ログアウトで切らない（src/lib/idle.js）
  try {
  if (!dbEnabled()) return
  const { firestore, db } = await sdk()
  for (const b of (batchList || [])) {
    try {
      const snap = await firestore.getDocs(firestore.collection(db, 'batches', b.id, 'recognitions'))
      const docs = snap.docs.map(d => d.data())
      const done = batchAllDone(b, docs)
      if (done && !b.finishedAt) await markBatchDone(b.id)
      else if (!done && b.finishedAt) {
        await firestore.updateDoc(firestore.doc(db, 'batches', b.id), { finishedAt: null })
      }
    } catch (e) { console.warn('sweepFinishedBatches: 1 件飛ばしました', e && e.code) }
  }
  } finally { release() }
}

// バッチが処理し終えているか。送信枚数(uploadCount)に読み取りが追いついていることも条件にする。
export function batchAllDone(batch, recs) {
  const list = recs || []
  if (!list.length) return false
  const expected = (batch && batch.uploadCount) || 0
  if (list.length < expected) return false   // まだ読み取られていない用紙がある
  return list.every(r => r.walkIn || r.status === 'committed' || r.status === 'rejected')
}

// 当日受付 取り込みキュー(walkins)をリアルタイム購読する。unsubscribe 関数を返す。
export async function watchWalkins(cb, onErr) {
  if (!dbEnabled()) return () => {}
  const { firestore, db } = await sdk()
  const q = firestore.query(
    firestore.collection(db, 'walkins'),
    firestore.orderBy('recognizedAt', 'desc'),
    firestore.limit(200),
  )
  return firestore.onSnapshot(q, (snap) => {
    cb(snap.docs.map(d => ({ id: d.id, ...d.data() })))
  }, (e) => { console.error('watchWalkins failed:', e && e.code); if (onErr) onErr(e) })
}

// 当日受付エントリのステータス更新(pending → committed → registered)
export async function updateWalkin(walkinId, patch) {
  const release = hold('saving') // 保存の途中は自動ログアウトで切らない（src/lib/idle.js）
  try {
  if (!dbEnabled()) return
  const { firestore, db } = await sdk()
  await firestore.updateDoc(firestore.doc(db, 'walkins', walkinId), patch)
  } finally { release() }
}

// 当日受付エントリを削除(誤スキャン・重複の整理用。画像の削除は呼び出し側で)
export async function deleteWalkin(walkinId) {
  const release = hold('saving') // 保存の途中は自動ログアウトで切らない（src/lib/idle.js）
  try {
  if (!dbEnabled()) return
  const { firestore, db } = await sdk()
  await firestore.deleteDoc(firestore.doc(db, 'walkins', walkinId))
  } finally { release() }
}

// 利用者の walkIn フラグを外す(正式登録 = 台帳に出す)
export async function clearWalkInFlag(userId) {
  const release = hold('saving') // 保存の途中は自動ログアウトで切らない（src/lib/idle.js）
  try {
  if (!dbEnabled()) return
  const { firestore, db } = await sdk()
  await firestore.setDoc(firestore.doc(db, 'users', userId), { walkIn: false }, { merge: true })
  } finally { release() }
}

/* 評価日は必ず 0 詰めの YYYY/MM/DD に揃えて保存する。
   「2026/09/7」のように 0 詰めされていない日付が混ざると、同じ日なのに別の日として
   数えられる（請求の突き合わせ・団体ごとの人数が狂う）。読み取りは従来どおり
   どちらの書き方も受け付けるが、保存はここを通して 1 つの書き方に統一する。 */
export function normDate(v) {
  const m = String(v ?? '').match(/(\d{4})\D+(\d{1,2})\D+(\d{1,2})/)
  return m ? `${m[1]}/${m[2].padStart(2, '0')}/${m[3].padStart(2, '0')}` : null
}
// 測定の文書 ID。評価日があれば評価日キー、無ければ年度キー
export const measKeyOf = (id, date, year) => {
  const d = normDate(date)
  return d ? `${id}_${d.replace(/\D/g, '')}` : `${id}_${year}`
}

/* カレンダーの予定（測定会・体操教室・会議）。
   以前は画面の中だけに持っていたため「予定を登録しました」と出ても再読み込みで消えていた。
   削除の導線は無い（監査性のため archived で下げる方針に揃える）。 */
export async function loadEvents() {
  if (!dbEnabled()) return []
  const { fs, db } = await getFs()
  const snap = await fs.getDocs(fs.collection(db, 'events'))
  return snap.docs.map(d => ({ id: d.id, ...d.data() })).filter(e => !e.archived)
}
export async function createEvent(ev) {
  const release = hold('saving') // 保存の途中は自動ログアウトで切らない（src/lib/idle.js）
  try {
  if (!dbEnabled()) return { ...ev, id: 'local-' + Date.now() }
  const { fs, db } = await getFs()
  const doc = {
    date: ev.date || '', kind: ev.kind || 'meas', title: ev.title || '',
    venue: ev.venue || '', muni: ev.muni || '', region: ev.region || '',
    time: ev.time || '', staff: Array.isArray(ev.staff) ? ev.staff : [],
    archived: false, createdAt: fs.serverTimestamp(),
  }
  const ref = await fs.addDoc(fs.collection(db, 'events'), doc)
  return { ...ev, id: ref.id }
  } finally { release() }
}

/* 測定者の古いID（st01〜st10）と氏名の対応表。
   ★氏名はコードに置かない（GitHub に個人情報を載せない）。ここから読む。
     形: config/legacyExaminers = { map: { st01: { name, staffUid } , ... } }
   未登録なら空を返す（画面は「以前の担当者」と出す）。 */
export async function loadLegacyExaminers() {
  if (!dbEnabled()) return {}
  try {
    const { fs, db } = await getFs()
    const snap = await fs.getDoc(fs.doc(db, 'config', 'legacyExaminers'))
    const m = snap.exists() ? (snap.data() || {}).map : null
    return m && typeof m === 'object' ? m : {}
  } catch (e) { console.warn('loadLegacyExaminers failed:', e && e.code); return {} }
}

/* 卒業証書などに刷る発行者（法人名・事業所名・肩書・氏名）。
   画面に直接書かず config/certificate から読む（事業所が増えても直せるように）。 */
export const CERT_DEFAULT = { corpName: '', officeName: '', issuers: [] }
/* 発行者は複数登録できる（所長が出す回と、担当者が出す回があるため）。
   以前の 1 人分だけの形（issuerTitle / issuerName）で保存されていたものは、
   読み込むときに 1 人目として扱う。 */
export function certIssuers(cfg) {
  const list = Array.isArray(cfg && cfg.issuers) ? cfg.issuers.filter(x => x && (x.name || x.title)) : []
  if (list.length) return list
  if (cfg && (cfg.issuerName || cfg.issuerTitle)) return [{ title: cfg.issuerTitle || '', name: cfg.issuerName || '' }]
  return []
}
export async function loadCertConfig() {
  if (!dbEnabled()) return { ...CERT_DEFAULT }
  const { fs, db } = await getFs()
  const snap = await fs.getDoc(fs.doc(db, 'config', 'certificate'))
  const raw = snap.exists() ? snap.data() : {}
  return { ...CERT_DEFAULT, ...raw, issuers: certIssuers(raw) }
}
export async function saveCertConfig(patch) {
  const release = hold('saving') // 保存の途中は自動ログアウトで切らない（src/lib/idle.js）
  try {
  if (!dbEnabled()) return
  const { fs, db } = await getFs()
  await fs.setDoc(fs.doc(db, 'config', 'certificate'), patch, { merge: true })
  } finally { release() }
}

// 記録用紙の値 → measurement ドキュメント（engine.commitSheet と同じ算出。純粋）
export function buildMeasurementDoc(user, finalValues, meta = {}) {
  const v = {}
  SHEET_COLS.forEach(cid => {
    const x = finalValues[cid]
    v[cid] = (x === null || x === undefined || x === '') ? null : Math.round(parseFloat(x) * 10) / 10
  })
  if (v.balR === null && v.balL !== null) v.balR = v.balL
  if (v.balL === null && v.balR !== null) v.balL = v.balR
  if (v.gripR === null && v.gripL !== null) v.gripR = v.gripL
  if (v.gripL === null && v.gripR !== null) v.gripL = v.gripR
  v.bmi = (v.height && v.weight) ? Math.round((v.weight / Math.pow(v.height / 100, 2)) * 10) / 10 : null
  // 採点は score.js の 1 か所。測っていない軸は null、採点できない人（性別なし）は total も null
  const sc = D.scoreOf(user, v)
  const ax = sc.axes, total = sc.total
  return {
    userId: user.id, year: meta.year || D.CUR, venueCode: user.venueCode,
    date: normDate(meta.date) || D.TODAY, values: v, axes: ax, total,
    source: 'ocr', batchId: meta.batchId || '', recognitionId: meta.recognitionId || '',
  }
}

// 問診票の本登録: measurement ドキュメントに kclAnswers をマージ保存(おもて/うら 2 枚で合流)し、
// recognition を committed に更新する。測定値は上書きしない。
export async function commitKclRecognition({ batchId, recognitionId, user, answers, year, date }) {
  const release = hold('saving') // 保存の途中は自動ログアウトで切らない（src/lib/idle.js）
  try {
  if (!dbEnabled()) throw new Error('見本では使えません')
  const { firestore, db } = await sdk()
  const y = year || D.CUR
  const clean = {}
  Object.entries(answers || {}).forEach(([k, v]) => { if (v === 'yes' || v === 'no') clean[k] = v })
  // 問診票も測定と同じ評価日キーの文書に入れる（年度キーだと測定と別の文書に分かれてしまう）
  const kid = measKeyOf(user.id, date || D.TODAY, y)
  const batch = firestore.writeBatch(db)
  batch.set(firestore.doc(db, 'measurements', kid), { userId: user.id, year: y, date: date || D.TODAY, kclAnswers: clean }, { merge: true })
  if (batchId && recognitionId) {
    batch.update(firestore.doc(db, 'batches', batchId, 'recognitions', recognitionId), {
      status: 'committed', matchedUserId: user.id, reviewedAt: firestore.serverTimestamp(),
    })
  }
  await batch.commit()
  } finally { release() }
}

// 本登録: measurement を書き込み、recognition を committed に更新する
export async function commitRecognition({ batchId, recognitionId, user, finalValues, meta }) {
  const release = hold('saving') // 保存の途中は自動ログアウトで切らない（src/lib/idle.js）
  try {
  if (!dbEnabled()) throw new Error('見本では使えません')
  const { firestore, db } = await sdk()
  const measurement = buildMeasurementDoc(user, finalValues, { ...meta, batchId, recognitionId })
  /* 文書 ID は評価日キー。年度キーで書いていたため、直後に呼ばれる saveMeasurement が
     評価日キーでもう 1 通作り、同じ測定が 2 件に増えていた（1 回の測定が 2 回分に数えられ、
     提出・請求・前後比較がすべてずれる）。両方を同じキーに揃えて 1 通にする。 */
  const mid = measKeyOf(user.id, measurement.date, measurement.year)
  /* 同じ人・同じ日の記録がもう在るとき（同じ用紙の登録し直し・固定した過去の記録）:
     ・測定値が変わっていなければ、測定値にも点にも触らない（過去の点を付け直さない）
     ・変わっていれば、いまの決まりの点を書き、「固定した」の印を外す
     ・性別が無い人は採点できないので、保存してあった点を null で上書きしない
     決まりは score.js の scoreToStore / sameValues（個別の保存・名簿の取り込みと同じ）。 */
  const exSnap = await firestore.getDoc(firestore.doc(db, 'measurements', mid))
  const ex = exSnap.exists() ? exSnap.data() : null
  if (ex) {
    const sc = scoreToStore(ex, user, measurement.values)
    if (typeof ex.total === 'number' && sameValues(ex.values, measurement.values)) {
      delete measurement.values; delete measurement.axes; delete measurement.total
    } else if (!sc) {
      delete measurement.axes; delete measurement.total
    } else if (ex.scoreFrozenBy) {
      measurement.scoreFrozenAt = firestore.deleteField(); measurement.scoreFrozenBy = firestore.deleteField()
    }
  }
  const batch = firestore.writeBatch(db)
  /* ★2026-10-02 現場報告「問診票の内容が反映されていない」の原因はここ。
     問診票(commitKclRecognition)と測定記録用紙(ここ)は **同じ文書**に入る
     （どちらも measKeyOf = `{利用者ID}_{評価日}`。同じ測定会で同じ方なら必ず同じキー）。
     ところが問診票は { merge: true } で書くのに、ここは merge 無しの set だった。
     そのため「問診票を先に登録 → 同じ方の測定記録用紙を登録」の順になると、
     **測定の保存が問診回答(kclAnswers)を丸ごと消していた**。
     どちらを先に取り込むかは受付キューの並び次第なので、消える人と残る人が混ざる
     （「自分が登録したのは出てます」という現場の見え方と一致する）。

     merge: true にして問題ないことの確認:
       buildMeasurementDoc は SHEET_COLS を全部まわして values に**必ず全列**を入れる
       （無い値は null）。axes・total・date 等も毎回すべて書く
       （★2026-12-22: 測定値が変わっていない登録し直しでは values・axes・total を書かない。上を参照）。
       つまり測定側の項目は毎回すべて上書きされ、古い値が残ることはない。
       merge にして守られるのは kclAnswers のような**別機能の項目だけ**。 */
  batch.set(firestore.doc(db, 'measurements', mid),
    { ...measurement, committedAt: firestore.serverTimestamp() }, { merge: true })
  batch.update(firestore.doc(db, 'batches', batchId, 'recognitions', recognitionId), {
    status: 'committed', matchedUserId: user.id, reviewedAt: firestore.serverTimestamp(),
  })
  await batch.commit()
  return mid
  } finally { release() }
}

/* 過去データ(正規化 JSON)のブラウザ取り込み。
   functions/scripts/etl-*.py が出力する normalized*.json を、職員ログインのまま
   そのまま投入する(ターミナル・gcloud 不要)。書き込み内容は scripts/seed-firestore.mjs と同一:
   - users/{id}            … 名簿(merge。既存の方は上書きせず補完)
   - measurements/{id}_{年} … 年度ごとの測定値 + 基本チェックリスト回答(kclAnswers)
   onProgress(処理済み人数) で進捗を返す。 */
export async function importNormalized(data, onProgress) {
  const release = hold('saving') // 保存の途中は自動ログアウトで切らない（src/lib/idle.js）
  try {
  if (!dbEnabled()) throw new Error('見本では使えません')
  const { fs, db } = await getFs()
  const MEAS_FIELDS = ['walk5', 'walk5max', 'balR', 'balL', 'gripR', 'gripL', 'tug', 'height', 'weight', 'bmi']
  let batch = fs.writeBatch(db), n = 0, users = 0, meas = 0
  const flush = async () => { await batch.commit(); batch = fs.writeBatch(db); n = 0 }
  for (const u of data) {
    if (!u || !u.id || !u.name) continue
    batch.set(fs.doc(db, 'users', String(u.id)), {
      id: String(u.id), name: u.name || '', kana: u.kana || '', sex: u.sex || null,
      birthDate: u.birthDate || '', birth: u.birth || null,
      muni: u.muni || '', muniName: u.muniName || '', region: u.region || '',
      ward: u.ward || '', careLevel: u.careLevel || '', phone: u.phone || '',
      flags: u.flags || [],
      ...(u.extId ? { extId: String(u.extId) } : {}),   // 取り込み元台帳での ID
    }, { merge: true })
    users++; if (++n >= 400) await flush()

    const yearsAll = new Set([...Object.keys(u.meas || {}), ...Object.keys(u.kcl || {})])
    /* 点も一緒に保存する（保存した点が正）。ただし、もう点がある記録で測定値が変わっていなければ
       触らない（過去の点・固定した点を、取り込み直しのついでに付け直さない）。そのために先に読む。 */
    const before = {}
    await Promise.all([...yearsAll].filter(y => (u.meas || {})[y]).map(async (y) => {
      const snap = await fs.getDoc(fs.doc(db, 'measurements', `${u.id}_${y}`))
      before[y] = snap.exists() ? snap.data() : null
    }))
    for (const year of yearsAll) {
      const m = (u.meas || {})[year] || {}
      const doc = {
        userId: String(u.id), year: Number(year), date: m.date || null,
        inbodySmi: (u.inbody && u.inbody[year] && u.inbody[year].smi != null) ? u.inbody[year].smi : null,
        review: !!m.review, source: m.source || '',
      }
      if ((u.meas || {})[year]) {
        const values = {}
        for (const k of MEAS_FIELDS) values[k] = (m[k] === undefined ? null : m[k])
        doc.values = values
        const ex = before[year]
        const sc = scoreToStore(ex, { sex: u.sex }, values)
        // 測定値が変わっていなければ、測定値も書かない（保存してある値の形を変えない）
        if (ex && typeof ex.total === 'number' && sameValues(ex.values, values)) delete doc.values
        if (sc) {
          doc.axes = sc.axes; doc.total = sc.total
          // 測定値が変わって点を付け直したら、「固定した」の印は外す（もう固定した点ではない）
          if (before[year] && before[year].scoreFrozenBy) { doc.scoreFrozenAt = fs.deleteField(); doc.scoreFrozenBy = fs.deleteField() }
        }
      } else {
        doc.inbodyOnly = true   // 体力測定なし(KCL のみ)の年はスコア・参加年に数えない
      }
      if (u.kcl && u.kcl[year]) doc.kclAnswers = u.kcl[year]
      batch.set(fs.doc(db, 'measurements', `${u.id}_${year}`), doc, { merge: true })
      meas++; if (++n >= 400) await flush()
    }
    if (onProgress) onProgress(users)
  }
  if (n > 0) await batch.commit()
  return { users, meas }
  } finally { release() }
}
