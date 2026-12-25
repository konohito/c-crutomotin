/* check-score-parity.mjs が使う作り物のデータ（利用者は「検査 一」のような作り物だけ。実在の方は 1 人も居ない）。

   ★このデータを変えると、check-score-parity.mjs に書いてある指紋（2026-12-22 に main の出力から取った値）と
     合わなくなる。変えるときは main（採点を変える前の版）で同じデータを出力して、指紋を取り直すこと。 */

export const FULL = { walk5: 4.2, walk5max: 3.1, balR: 30, balL: 12, gripR: 22, gripL: 20, tug: 7.5, height: 150, weight: 48, bmi: 21.3 }

/* そろった人（性別・生年月日・測定・問診が全部ある）の ID。この人たちの行は 1 バイトも変わってはいけない */
export const FULL_IDS = ['90001', '90002', '90003']

export const MUNIS = [
  { id: 'm1', name: 'ま市', region: 'あ圏域', tel: '', venues: [[900, 'い地区'], [901, 'ろ地区']] },
  { id: 'm2', name: 'み町', region: 'い圏域', tel: '', venues: [[902, 'い地区']] },
]

export function makeDocs(KCL_QUESTIONS) {
  const ans = (fn) => Object.fromEntries(KCL_QUESTIONS.filter(q => q.pointOn !== 'bmi').map(q => [q.no, fn(q)]).filter(([, v]) => v))
  const noHit = (q) => (q.pointOn === 'yes' ? 'no' : 'yes')
  const meas = (id, date, values, extra = {}) => ({ _id: id + '_' + date.replace(/\//g, ''), userId: id, year: 2025, date, values, ...extra })
  return [
    // --- そろった人 ---
    [{ id: '90001', name: '検査 一', kana: 'ケンサ イチ', sex: 'F', birth: 1948, birthDate: '1948/01/01', ward: 'い地区', muni: 'm1', muniName: 'ま市', region: 'あ圏域', phone: '000-0000', note: '備考, "引用" と\n改行', careLevel: '要支援1' },
      [meas('90001', '2025/10/01', FULL, { kclAnswers: ans(noHit), examiner: '担当A', comment: '所見, あり' })]],
    [{ id: '90002', name: '検査 二', kana: 'けんさ に', sex: 'M', birth: 1940, birthDate: '1940/02/29', ward: 'ろ地区', muni: 'm1', muniName: 'ま市', region: 'あ圏域' },
      [meas('90002', '2025/06/01', FULL, { program: 'cType', kclAnswers: ans(q => q.pointOn), goal: '目標', trainingType: '集団', selfTraining: '有', assistive: '杖', assistiveOther: 'x', freeNote: '自由' }),
        meas('90002', '2025/09/01', { ...FULL, walk5: 3.5, tug: 6 }, { program: 'cType', comment: '終了' }),
        meas('90002', '2025/11/01', { ...FULL, gripR: 30 }, {})]],
    [{ id: '90003', name: '検査 三', kana: 'ケンサ サン', sex: 'F', birth: 1935, birthDate: '1935/12/31', ward: 'い地区', muni: 'm2', muniName: 'み町', region: 'い圏域', careLevel: '自立' },
      [meas('90003', '2026/03/31', { ...FULL, height: 140, weight: 35, bmi: 17.9 }, { kclAnswers: ans(q => (q.no % 2 ? 'yes' : 'no')) })]],
    // --- 一部が空の人 ---
    // 性別・生年月日なし。問診は No.1〜5 と No.16 が未回答
    [{ id: '90011', name: '検査 四', kana: '', ward: 'い地区', muni: 'm1', muniName: 'ま市', region: 'あ圏域' },
      [meas('90011', '2025/10/01', FULL, { kclAnswers: ans(q => (q.no <= 5 || q.no === 16 ? null : noHit(q))) })]],
    // 生年月日が「—」。TUG を測っていない。問診なし
    [{ id: '90012', name: '検査 五', kana: 'ケンサ ゴ', sex: 'F', birthDate: '—', ward: 'ろ地区', muni: 'm1', muniName: 'ま市', region: 'あ圏域' },
      [meas('90012', '2025/10/01', { ...FULL, tug: null })]],
    // 身長・体重なし（BMI なし）。問診は全部回答
    [{ id: '90013', name: '検査 六', kana: 'ケンサ ロク', sex: 'M', birth: 1950, birthDate: '', ward: 'ろ地区', muni: 'm2', muniName: 'み町', region: 'い圏域' },
      [meas('90013', '2025/10/01', { walk5: 4.2, balR: 30, gripL: 20, tug: 7.5 }, { kclAnswers: ans(noHit) })]],
    // 問診が全部未回答
    [{ id: '90014', name: '検査 七', kana: 'ケンサ ナナ', sex: 'F', birth: 1944, birthDate: '1944/4/1', ward: 'い地区', muni: 'm1', muniName: 'ま市', region: 'あ圏域' },
      [meas('90014', '2025/10/01', FULL, { kclAnswers: {} })]],
    // 測定なし・問診だけ
    [{ id: '90015', name: '検査 八', kana: 'ケンサ ハチ', sex: 'F', birth: 1944, birthDate: '1944/4/1', ward: 'い地区', muni: 'm1', muniName: 'ま市', region: 'あ圏域' },
      [{ _id: '90015_2025', userId: '90015', year: 2025, date: null, inbodyOnly: true, kclAnswers: ans(q => q.pointOn) }]],
  ]
}

/* 行政提出用データで、値が変わってよい列（2026-12-22 の決まり）。これ以外の列は 1 つも変わってはいけない */
export const GOV_MAY_CHANGE = ['性別', '生年月日', '基本チェックリスト1-20',
  '日常生活関連動作', '運動器機能', '低栄養状態', '口腔機能', '閉じこもり', '認知症', 'うつ',
  ...Array.from({ length: 25 }, (_, i) => '基本チェックリスト' + (i + 1))]

/* 画面の「ダウンロード」と同じ組み立て（BOM・改行・引用符）。CsvExport.jsx の download と同じ式 */
export const csvEsc = (v) => { const s = String(v ?? ''); return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s }
export const csvBytes = (header, rows) => '﻿' + [header, ...rows].map(r => r.map(csvEsc).join(',')).join('\r\n') + '\r\n'
