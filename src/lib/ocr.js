/* OCR クライアント抽象。
   VITE_OCR_ENDPOINT が設定されていれば実バックエンド(Firebase Functions + Document AI)を呼ぶ。
   未設定なら ocrEnabled()=false となり、デモは従来どおり engine のモックを使う(GitHub Pages 用)。 */
import D from '../data/engine.js'
import { currentIdToken } from './auth.js'

export const OCR_ENDPOINT = import.meta.env.VITE_OCR_ENDPOINT || ''
export const OCR_API_KEY = import.meta.env.VITE_OCR_API_KEY || ''
export const ocrEnabled = () => !!OCR_ENDPOINT

const SHEET_COLS = ['height', 'weight', 'gripR', 'gripL', 'walk5', 'walk5max', 'tug', 'balR', 'balL']

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(String(r.result).replace(/^data:[^;]+;base64,/, ''))
    r.onerror = () => reject(new Error('画像の読み込みに失敗しました'))
    r.readAsDataURL(file)
  })
}

const stripSpace = (s) => String(s || '').replace(/[\s　]/g, '')
// かな正規化(ひらがな→カタカナに寄せて比較)
const kanaKey = (s) => stripSpace(s).replace(/[ぁ-ゖ]/g, c => String.fromCharCode(c.charCodeAt(0) + 0x60))

// OCR 結果(ocrName / ocrId / ocrKana)から台帳の利用者を照合する
export function matchUser(rec) {
  const id = String(rec.ocrId || '').replace(/[^\d]/g, '')
  if (id) { const u = D.users.find(x => x.id === id); if (u) return u }
  const name = stripSpace(rec.ocrName)
  if (name) { const u = D.users.find(x => stripSpace(x.name) === name); if (u) return u }
  const kana = kanaKey(rec.ocrKana)
  if (kana) { const u = D.users.find(x => kanaKey(x.kana) === kana); if (u) return u }
  return null
}

// 1 枚の記録用紙画像を認識 → engine の sheet と同じ形のオブジェクトを返す
export async function recognizeSheet(file, opts = {}) {
  if (!ocrEnabled()) throw new Error('読み取りの準備ができていません。管理者にお知らせください')
  const imageBase64 = await fileToBase64(file)
  /* ★2026-10-22 読み取りの入口を職員限定にしたので、ログイン情報を必ず送る。
       送らないと 401 で断られる（以前は誰でも呼べた）。 */
  const token = await currentIdToken()
  if (!token) throw new Error('ログインが必要です。いったんログインし直してください')
  const res = await fetch(OCR_ENDPOINT, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer ' + token,
      ...(OCR_API_KEY ? { 'X-Api-Key': OCR_API_KEY } : {}),
    },
    body: JSON.stringify({ imageBase64, mimeType: file.type || 'image/jpeg' }),
  })
  let payload
  try { payload = await res.json() } catch { payload = {} }
  if (!res.ok || !payload.ok) {
    // サーバーの英語の文言は画面に出さない（console に残す）
    console.error('recognizeSheet failed:', res.status, payload && payload.error)
    throw new Error(res.status === 401 || res.status === 403
      ? '読み取りの権限がありません。ログインし直してからもう一度お試しください'
      : '用紙を読み取れませんでした。もう一度お試しください')
  }

  const rec = payload.sheet || {}
  const u = matchUser(rec)
  const fields = {}
  SHEET_COLS.forEach(cid => {
    const f = (rec.fields && rec.fields[cid]) || { value: null, raw: '', conf: 0 }
    fields[cid] = { value: f.value ?? null, raw: f.raw || '', conf: f.conf || 0 }
  })
  return {
    no: opts.no || 1,
    userId: u ? u.id : String(rec.ocrId || ''),
    ocrName: rec.ocrName || (u ? u.name : ''),
    ocrKana: rec.ocrKana || (u ? u.kana : ''),
    nameConf: u ? Math.max(rec.nameConf || 0, 90) : (rec.nameConf || 0),
    matched: !!u,
    matchedUser: u || null,
    fields,
    flags: [],
  }
}
