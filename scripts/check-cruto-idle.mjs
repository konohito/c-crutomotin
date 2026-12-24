// check-cruto-idle.mjs — 各リポジトリに置いた cruto-idle.js が正本と1バイトも違わないことを確かめる。
// 正しい値は横に置いた cruto-idle.sha256 の1か所だけ（このファイルには値を書かない）。
// 使い方: node check-cruto-idle.mjs [cruto-idle.js の場所] [cruto-idle.sha256 の場所]
//   既定はこのファイルと同じフォルダ。違えば終了コード1で落ちる。
// 部品を直すときは、正本（C-HR の app/cruto-idle.js）を直して .sha256 を作り直し、全リポジトリへ同じ2ファイルを写す。
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const jsPath = resolve(process.argv[2] || resolve(here, 'cruto-idle.js'));
const shaPath = resolve(process.argv[3] || resolve(here, 'cruto-idle.sha256'));

function fail(msg) { console.error('cruto-idle: ' + msg); process.exit(1); }

let expected;
try {
  expected = (readFileSync(shaPath, 'utf8').trim().split(/\s+/)[0] || '').toLowerCase();
} catch (e) { fail('指紋のファイルが読めない: ' + shaPath); }
if (!/^[0-9a-f]{64}$/.test(expected)) fail('指紋のファイルの形が違う: ' + shaPath);

let buf;
try { buf = readFileSync(jsPath); } catch (e) { fail('部品のファイルが読めない: ' + jsPath); }
const actual = createHash('sha256').update(buf).digest('hex');
if (actual !== expected) {
  fail(`正本と違う（${jsPath}）\n  期待 ${expected}\n  実際 ${actual}\n  部品は各リポジトリで直さず、正本を直して全リポジトリへ写すこと。改行コードの変換（CRLF）でも変わる。`);
}
console.log('cruto-idle: 正本と同じ ' + actual);
