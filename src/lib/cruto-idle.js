// cruto-idle.js — 全アプリ共通の「操作が無いと自動ログアウト」部品（v1）
//
// 正本: 設計書 mfa-idle-design-20261223.md の 10章。各リポジトリへは同じ中身で置き、
//       cruto-idle.sha256 と check-cruto-idle.mjs で同一を確かめる（1バイトでも変えたら落ちる）。
// 依存なし。React も Firebase も import しない。window / document が無い所（Node・SSR・
// Next の書き出し）で import しても落ちない。<script type="module"> で読むと window.CrutoIdle にも入る。
//
// 使い方（考え方）:
//   const stop = startIdle({ getIdleMs, warnMs, signOut, clear, flush, isExempt, isBusy,
//                            onWarn, onClearWarn, sessionId, storageKey, redirectTo });
//   const release = hold('recording');  …  release();   // 録音中・送信中は切らない（finally で必ず下げる）
//
// 決まり（設計書 10-1・10-2）:
//   - 長さは既定30分。getIdleMs で毎回読み直す（アプリの設定から分数を渡せる）。5分〜8時間に収める。
//   - 最後の操作の時刻は localStorage の `<storageKey>.lastActive`（ミリ秒）。同じサイトのタブで共有。書くのは最大5秒に1回。
//   - 操作に数えるのは pointerdown / keydown / wheel / touchstart / input（作り物のイベントは数えない）。
//     mousemove と scroll は数えない（勝手に流れる画面で延びないように）。
//   - どれか1つのタブがログアウトしたら `<storageKey>.loggedOutAt` で同じ人の全タブが続いてログアウトする。
//     別の人のログアウトの印・別の人のログインを見た古いタブは、signOut を呼ばずにログイン画面へ移るだけ。
//   - 再読み込みでは数え直さない。start() の時点で時間を超えていれば、画面を描く前にログアウトする。
//   - スリープ明けは visibilitychange / pageshow / focus と、最初の操作のときに、時計の差で判定する。
//   - 残り60秒で onWarn(残り秒)。何か操作すれば onClearWarn() で消えて延びる。
//   - 札（hold）・isBusy の間は切らない。ただし、時間を超えたあとに出した札は効かない。札1枚は2時間まで。
//     最後の操作から「長さ＋2時間」を超えたら、札があっても切る。札が下がった時点で時間を超えていたら、予告を出してから切る。
//   - isExempt（玄関の打刻画面）の間は数えない。そのタブの中だけで数えず、ほかのタブは延ばさない。
//   - ログアウトは flush を最大3秒待つ → signOut → clear の順。失敗しても画面を開いたままにしない。

const VERSION = 1;

const DEFAULTS = Object.freeze({
  limitMs: 30 * 60 * 1000,      // 30分
  minLimitMs: 5 * 60 * 1000,    // 設定で短くできる下限（5分）
  maxLimitMs: 8 * 60 * 60 * 1000, // 設定で長くできる上限（設計書の8時間）
  warnMs: 60 * 1000,            // 切れる1分前に予告
  storageKey: 'cruto.idle.v1',  // 端末の保存先の名前の頭
  writeEveryMs: 5000,           // 時刻を書くのは最大5秒に1回
  flushTimeoutMs: 3000,         // 書き込み途中を待つのは最大3秒
  signOutTimeoutMs: 10000,      // signOut / clear がこれを超えたら失敗として扱う
  holdMaxMs: 2 * 60 * 60 * 1000,// 札1枚の上限（2時間）
  maxTickMs: 10000,             // 予告前でも最低この間隔で判定し直す
  futureSkewMs: 60 * 1000,      // 保存された時刻が「今」よりこれ以上先なら、壊れた値・巻き戻しとして扱う
  heldBeatMs: 30 * 1000,        // 札を出しているタブが、ほかのタブへ知らせる間隔
  heldStaleMs: 90 * 1000,       // ほかのタブの知らせがこれより古ければ、札は無いものとして扱う
});

const ACTIVITY_EVENTS = ['pointerdown', 'keydown', 'wheel', 'touchstart', 'input'];
const WAKE_EVENTS_WIN = ['pageshow', 'focus'];
const WAKE_EVENTS_DOC = ['visibilitychange'];

const G = typeof globalThis !== 'undefined' ? globalThis : {};

// ---- 札（タブの中で共有。同じファイルが2回読まれても同じ表を使う） ----
const HOLDS = G.__crutoIdleHolds instanceof Map ? G.__crutoIdleHolds : (G.__crutoIdleHolds = new Map());
const LIVE = G.__crutoIdleLive instanceof Set ? G.__crutoIdleLive : (G.__crutoIdleLive = new Set());
let holdSeq = 0;

function nowWall() { return Date.now(); }
function nowMono() {
  try { if (G.performance && typeof G.performance.now === 'function') return G.performance.now(); } catch (_) { /* 無視 */ }
  return Date.now();
}
function notifyHolds() { for (const fn of [...LIVE]) { try { fn(); } catch (_) { /* 無視 */ } } }

/**
 * 札を出す。返り値の関数を呼ぶと札が下がる（何回呼んでもよい）。
 * 録音・保存の処理は try { … } finally { release(); } で必ず下げる。
 * 時間を超えたあとに出した札は効かない（スリープ明けに自動保存が走っても切れる）。
 */
function hold(reason, env) {
  const id = ++holdSeq;
  const e = env || {};
  const now = e.now || nowWall;
  const monoNow = e.mono || nowMono;
  HOLDS.set(id, { reason: String(reason || 'busy'), wall: now(), mono: monoNow(), now, monoNow });
  notifyHolds();
  let released = false;
  return function release() {
    if (released) return;
    released = true;
    HOLDS.delete(id);
    notifyHolds();
  };
}

function safeCall(fn, fallback) {
  if (typeof fn !== 'function') return fallback;
  try { return fn(); } catch (_) { return fallback; }
}

function parseTime(raw) {
  if (typeof raw !== 'string' || !/^\d{1,16}$/.test(raw)) return null;
  const v = Number(raw);
  return Number.isFinite(v) && v > 0 ? v : null;
}

// ログインごとの値（sessionId）の短い指紋。保存先には中身ではなくこれを書く。
function fingerprint(sid) {
  if (sid == null) return '-';
  let h = 0x811c9dc5;
  const s = String(sid);
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, '0');
}
function markRaw(t, sid) { return String(Math.round(t)) + ':' + fingerprint(sid); }
function markFp(raw) {
  if (typeof raw !== 'string') return null;
  const i = raw.indexOf(':');
  return i < 0 ? '-' : raw.slice(i + 1);
}

// 保存先。読みの失敗と書きの失敗を分けて扱う。
// 書きに失敗したら自分の鍵を消して1回だけ書き直す。それでも駄目ならそのタブの中だけで数える。
function makeStore(storage) {
  const mem = new Map();
  let readBroken = !storage;
  let writeBroken = !storage;
  return {
    get broken() { return readBroken || writeBroken; },
    get(k) {
      if (writeBroken && mem.has(k)) return mem.get(k);
      if (!readBroken) {
        try { const v = storage.getItem(k); return v == null ? null : String(v); } catch (_) { readBroken = true; }
      }
      return mem.has(k) ? mem.get(k) : null;
    },
    set(k, v) {
      mem.set(k, v);
      if (writeBroken) return;
      try { storage.setItem(k, v); return; } catch (_) { /* 1回だけ書き直す */ }
      try { storage.removeItem(k); storage.setItem(k, v); } catch (_) { writeBroken = true; }
    },
    remove(k) {
      mem.delete(k);
      if (!storage) return;
      try { storage.removeItem(k); } catch (_) { writeBroken = true; }
    },
  };
}

function defaultEnv() {
  const win = typeof window !== 'undefined' ? window : null;
  const doc = typeof document !== 'undefined' ? document : null;
  let storage = null;
  try { storage = win && win.localStorage ? win.localStorage : null; } catch (_) { storage = null; }
  return {
    win, doc, storage,
    now: nowWall, mono: nowMono,
    setTimeout: (f, ms) => G.setTimeout(f, ms),
    clearTimeout: (t) => G.clearTimeout(t),
    location: win ? win.location : null,
  };
}

/**
 * 部品を作る。start() で数え始め、stop() で全部の聞き耳を外す。
 * 設定の名前は設計書の形（limitMs / signOut / onClearWarn）を正とし、
 * 発注メモの名前（idleMs / getIdleMs / onLogout / onWarnClear）も同じ意味で受け付ける。
 */
function createIdle(options) {
  const o = options || {};
  const env = Object.assign(defaultEnv(), o.env || {});
  const inert = !env.win && !o.env; // ブラウザでない所（SSR など）では何もしない
  const store = makeStore(env.storage);
  const prefix = typeof o.storageKey === 'string' && o.storageKey ? o.storageKey : DEFAULTS.storageKey;
  const K = {
    last: prefix + '.lastActive',
    session: prefix + '.session',
    out: prefix + '.loggedOutAt',
    held: prefix + '.heldAt',
    failed: prefix + '.logoutFailedAt',
  };
  const num = (v, d) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : d);
  const cfg = {
    warnMs: num(o.warnMs, DEFAULTS.warnMs),
    minLimitMs: num(o.minLimitMs, DEFAULTS.minLimitMs),
    maxLimitMs: num(o.maxLimitMs, DEFAULTS.maxLimitMs),
    writeEveryMs: num(o.writeEveryMs, DEFAULTS.writeEveryMs),
    flushTimeoutMs: num(o.flushTimeoutMs, DEFAULTS.flushTimeoutMs),
    signOutTimeoutMs: num(o.signOutTimeoutMs, DEFAULTS.signOutTimeoutMs),
    holdMaxMs: num(o.holdMaxMs, DEFAULTS.holdMaxMs),
    maxTickMs: num(o.maxTickMs, DEFAULTS.maxTickMs),
    futureSkewMs: num(o.futureSkewMs, DEFAULTS.futureSkewMs),
    heldBeatMs: num(o.heldBeatMs, DEFAULTS.heldBeatMs),
    heldStaleMs: num(o.heldStaleMs, DEFAULTS.heldStaleMs),
  };
  const signOutFn = o.signOut || o.onLogout;
  const clearFn = o.clear;
  const flushFn = o.flush;
  const onWarn = o.onWarn;
  const onClearWarn = o.onClearWarn || o.onWarnClear;
  const onLogoutError = o.onLogoutError;
  const onStale = o.onStale;
  const limitSrc = o.getIdleMs || o.limitMs || o.idleMs;

  function limitMs() {
    const v = typeof limitSrc === 'function' ? safeCall(limitSrc, NaN) : limitSrc;
    const ms = num(v, DEFAULTS.limitMs);
    return Math.min(cfg.maxLimitMs, Math.max(cfg.minLimitMs, ms));
  }
  function warnFor(limit) { return Math.min(cfg.warnMs, limit); }
  function sessionId() {
    const v = typeof o.sessionId === 'function' ? safeCall(o.sessionId, null) : o.sessionId;
    return v == null || v === '' ? null : String(v);
  }

  // ---- 状態 ----
  let running = false;
  let loggingOut = null;      // ログアウト中の Promise（二重に呼ばれても同じものを返す）
  let lastWall = 0;           // 最後の操作の時刻（端末の時計）
  let lastMono = 0;           // 同じ瞬間の、巻き戻らない時計
  let lastSeenRaw = null;     // 保存先で最後に見た／書いた値
  let lastWriteMono = -Infinity;
  let writeTimer = null;
  let tickTimer = null;
  let warning = false;
  let lastWarnSec = null;
  let grace = null;           // 札が下がった時点で時間を超えていたときの猶予 { wall, mono }
  let wasHeld = false;
  let busySince = null;       // isBusy が続いている間の { wall, mono, el(付いた時点の経過) }
  let heldBeatMono = -Infinity;
  let myHeldRaw = null;
  let seenOutRaw = null;
  const listeners = [];

  const tNow = () => env.now();
  const mNow = () => env.mono();

  function elapsed() {
    // 端末の時計の差と、巻き戻らない時計の差の大きいほう。
    // 時計を戻されても巻き戻らない時計が進むので「永久に切れない」にならない。
    // スリープで巻き戻らない時計が止まっても端末の時計が進むので、戻った瞬間に切れる。
    return Math.max(tNow() - lastWall, mNow() - lastMono);
  }

  function writeNow() {
    if (writeTimer != null) { env.clearTimeout(writeTimer); writeTimer = null; }
    const raw = String(Math.round(lastWall));
    lastSeenRaw = raw;
    lastWriteMono = mNow();
    store.set(K.last, raw);
  }
  function scheduleWrite() {
    const since = mNow() - lastWriteMono;
    if (since >= cfg.writeEveryMs) { writeNow(); return; }
    if (writeTimer == null) {
      writeTimer = env.setTimeout(() => { writeTimer = null; if (running && !loggingOut) writeNow(); }, cfg.writeEveryMs - since);
    }
  }

  function setWarn(sec) {
    if (!warning || sec !== lastWarnSec) {
      warning = true;
      lastWarnSec = sec;
      safeCall(() => onWarn && onWarn(sec));
    }
  }
  function clearWarn() {
    if (!warning) return;
    warning = false;
    lastWarnSec = null;
    safeCall(() => onClearWarn && onClearWarn());
  }

  // shared=false: 自分のタブの時刻だけ進める（打刻画面。横のタブを延ばさない）
  function markActive(shared) {
    lastWall = tNow();
    lastMono = mNow();
    grace = null;
    if (shared) scheduleWrite();
  }

  // ほかのタブが書いた時刻を取り込む（新しいときだけ）
  function adoptRaw(raw) {
    if (raw == null || raw === lastSeenRaw) return false;
    const v = parseTime(raw);
    if (v == null) return false;
    const now = tNow();
    if (v > now + cfg.futureSkewMs) return false; // 先の時刻は壊れた値として無視（延ばさせない）
    lastSeenRaw = raw;
    const candMono = mNow() - Math.max(0, now - v);
    if (candMono > lastMono) {
      lastMono = candMono;
      lastWall = Math.min(v, now);
      grace = null;
      return true;
    }
    return false;
  }

  function localHeld(limit) {
    const now = tNow();
    const mono = mNow();
    let any = false;
    for (const h of HOLDS.values()) {
      const age = Math.max(h.now() - h.wall, h.monoNow() - h.mono); // 札は出したときの時計で測る
      if (age >= cfg.holdMaxMs) continue;
      // 出した時点で、最後の操作からすでに時間を超えていた札は効かない
      const takenEl = Math.max(h.wall - lastWall, h.mono - lastMono);
      if (takenEl >= limit) continue;
      any = true;
      break;
    }
    if (typeof o.isBusy === 'function') {
      const b = !!safeCall(o.isBusy, false);
      if (b) {
        if (busySince == null) busySince = { wall: now, mono, el: elapsed() };
        const age = Math.max(now - busySince.wall, mono - busySince.mono);
        if (age < cfg.holdMaxMs && busySince.el < limit) any = true;
      } else {
        busySince = null;
      }
    }
    return any;
  }
  function beatHeld() {
    const mono = mNow();
    if (mono - heldBeatMono < cfg.heldBeatMs) return;
    heldBeatMono = mono;
    myHeldRaw = String(Math.round(tNow()));
    store.set(K.held, myHeldRaw);
  }
  function otherHeld() {
    const raw = store.get(K.held);
    if (raw == null || raw === myHeldRaw) return false;
    const v = parseTime(raw);
    if (v == null) return false;
    const now = tNow();
    return v <= now + cfg.futureSkewMs && now - v <= cfg.heldStaleMs;
  }

  function schedule(ms) {
    if (tickTimer != null) env.clearTimeout(tickTimer);
    tickTimer = env.setTimeout(() => { tickTimer = null; check(); }, Math.max(1, Math.min(ms, cfg.maxTickMs)));
  }

  // 別の人のログイン・別の人のログアウトの印を見た古いタブ: signOut は呼ばない（次の人を追い出さない）
  function becomeStale() {
    if (loggingOut) return;
    loggingOut = Promise.resolve({ reason: 'stale', ok: true, error: null });
    detach();
    clearWarn();
    running = false;
    safeCall(() => onStale && onStale());
    cover();
    redirect();
  }
  function onOtherLogout(raw) {
    seenOutRaw = raw;
    const sid = sessionId();
    const ss = store.get(K.session);
    const sameUser = markFp(raw) === fingerprint(sid) && !(sid != null && ss != null && ss !== sid);
    if (sameUser) logout('other-tab'); else becomeStale();
  }

  function check() {
    if (!running || loggingOut) return;
    // 取りこぼした storage イベントの分を拾う
    const outRaw = store.get(K.out);
    if (outRaw != null && outRaw !== seenOutRaw) { onOtherLogout(outRaw); return; }
    const sid = sessionId();
    if (sid != null) {
      const ss = store.get(K.session);
      if (ss != null && ss !== sid) { becomeStale(); return; }
    }
    if (adoptRaw(store.get(K.last)) && warning) clearWarn();

    const limit = limitMs();
    const warnMs = warnFor(limit);

    if (safeCall(o.isExempt, false)) {
      // 例外（玄関の打刻画面）: このタブでは数えない。共有の保存先には書かない（横のタブを延ばさない）。
      markActive(false);
      clearWarn();
      schedule(cfg.maxTickMs);
      return;
    }
    const capped = elapsed() >= limit + cfg.holdMaxMs; // 最後の本当の操作から長さ＋2時間を超えたら、札があっても切る
    const mine = !capped && localHeld(limit);
    if (mine) beatHeld();
    if (mine || (!capped && otherHeld())) {
      wasHeld = true;
      grace = null;
      clearWarn();
      schedule(1000);
      return;
    }
    if (wasHeld) {
      wasHeld = false;
      if (!capped && elapsed() >= limit - warnMs) {
        // 札が下がった時点で時間を超えていた → すぐには切らず、予告を出す
        grace = { wall: tNow() + warnMs, mono: mNow() + warnMs };
      }
    }
    const remaining = grace
      ? Math.min(grace.wall - tNow(), grace.mono - mNow())
      : limit - elapsed();
    if (remaining <= 0) { logout('idle'); return; }
    if (remaining <= warnMs) {
      setWarn(Math.ceil(remaining / 1000));
      schedule(((remaining - 1) % 1000) + 1); // 次の1秒の境目
      return;
    }
    clearWarn();
    schedule(remaining - warnMs);
  }

  function onActivity(e) {
    if (e && e.isTrusted === false) return; // 作り物のイベントは数えない
    if (!running || loggingOut) return;
    const limit = limitMs();
    // スリープ明けの最初の操作: 延ばす前に判定する（時間を超えていれば切る）
    if (grace || elapsed() >= limit - warnFor(limit)) {
      check();
      if (!running || loggingOut) return;
    }
    const exempt = !!safeCall(o.isExempt, false);
    markActive(!exempt);
    if (warning) { clearWarn(); schedule(limit - warnFor(limit)); }
  }
  function onStorage(e) {
    if (!running || loggingOut || !e) return;
    if (e.key === K.out) {
      if (e.newValue != null && e.newValue !== seenOutRaw) onOtherLogout(e.newValue);
      return;
    }
    if (e.key === K.last) {
      if (adoptRaw(e.newValue) && warning) { clearWarn(); }
      check();
    }
  }
  function onWake() { if (running && !loggingOut) check(); }
  function onHoldChange() { if (running && !loggingOut) { heldBeatMono = -Infinity; check(); } }

  function listen(target, type, fn, opts) {
    if (!target || typeof target.addEventListener !== 'function') return;
    target.addEventListener(type, fn, opts);
    listeners.push(() => { try { target.removeEventListener(type, fn, opts); } catch (_) { /* 無視 */ } });
  }
  function detach() {
    while (listeners.length) listeners.pop()();
    LIVE.delete(onHoldChange);
    if (tickTimer != null) { env.clearTimeout(tickTimer); tickTimer = null; }
    if (writeTimer != null) { env.clearTimeout(writeTimer); writeTimer = null; }
  }

  function withTimeout(fn, ms) {
    return new Promise((resolve) => {
      let settled = false;
      const t = env.setTimeout(() => { if (!settled) { settled = true; resolve({ ok: false, timedOut: true }); } }, ms);
      let p;
      try { p = Promise.resolve(typeof fn === 'function' ? fn() : undefined); } catch (err) { p = Promise.reject(err); }
      p.then(
        (value) => { if (!settled) { settled = true; env.clearTimeout(t); resolve({ ok: true, value }); } },
        (error) => { if (!settled) { settled = true; env.clearTimeout(t); resolve({ ok: false, error }); } },
      );
    });
  }

  function redirect() {
    if (typeof o.redirectTo === 'string' && o.redirectTo && env.location && typeof env.location.replace === 'function') {
      try { env.location.replace(o.redirectTo); } catch (_) { /* 無視 */ }
    }
  }

  function cover() {
    // signOut が失敗・時間切れのとき（と古いタブ）、画面を開いたままにしない（中身を覆い、触れなくする）
    const doc = env.doc;
    if (!doc || typeof doc.createElement !== 'function' || !doc.body) return;
    try {
      const kids = doc.body.children ? Array.prototype.slice.call(doc.body.children) : [];
      for (const k of kids) { try { if (k && typeof k.setAttribute === 'function') k.setAttribute('inert', ''); } catch (_) { /* 無視 */ } }
    } catch (_) { /* 無視 */ }
    try { if (doc.activeElement && typeof doc.activeElement.blur === 'function') doc.activeElement.blur(); } catch (_) { /* 無視 */ }
    try {
      if (doc.fullscreenElement && typeof doc.exitFullscreen === 'function') {
        const p = doc.exitFullscreen();
        if (p && typeof p.catch === 'function') p.catch(() => {});
      }
    } catch (_) { /* 無視 */ }
    try {
      const d = doc.createElement('div');
      d.setAttribute('role', 'alert');
      d.setAttribute('data-cruto-idle', 'cover');
      d.style.cssText = 'position:fixed;inset:0;z-index:2147483647;background:#fff;color:#111;'
        + 'display:flex;align-items:center;justify-content:center;padding:24px;text-align:center;font:inherit;';
      d.textContent = typeof o.coverText === 'string' ? o.coverText : 'ログアウトしました。もう一度開いてください。';
      doc.body.appendChild(d);
    } catch (_) { /* 無視 */ }
  }

  /** ログアウトする。二重に呼ばれても1回だけ動く。理由: idle / startup / other-tab / manual など */
  function logout(reason) {
    if (loggingOut) return loggingOut;
    const why = reason || 'manual';
    loggingOut = (async () => {
      detach();
      clearWarn();
      const sid = sessionId();
      if (why !== 'other-tab') {
        let raw = markRaw(tNow(), sid);
        if (raw === seenOutRaw || raw === store.get(K.out)) raw = markRaw(tNow() + 1, sid); // 同じ値だと storage イベントが出ない
        seenOutRaw = raw;
        store.set(K.out, raw);
      }
      store.remove(K.last);
      await withTimeout(flushFn, cfg.flushTimeoutMs); // 失敗・時間切れでも先へ進む
      const r1 = await withTimeout(signOutFn ? () => signOutFn(why) : null, cfg.signOutTimeoutMs);
      const r2 = await withTimeout(clearFn ? () => clearFn(why) : null, cfg.signOutTimeoutMs);
      const failed = !r1.ok ? r1 : (!r2.ok ? r2 : null);
      if (failed) {
        // 失敗: 次に開いたときも必ず切れるよう、失敗の印を別の鍵に残す（同じログインのまま開き直されても入れない）
        store.set(K.failed, markRaw(tNow(), sid));
        if (sid) store.set(K.session, sid);
        safeCall(() => onLogoutError && onLogoutError(failed.error || new Error('timeout'), why));
        cover();
      } else {
        store.remove(K.session);
        store.remove(K.failed);
      }
      running = false;
      redirect();
      return { reason: why, ok: !failed, error: failed ? (failed.error || 'timeout') : null };
    })();
    // loggingOut は次の start() まで残す（終わったあとに呼ばれても、もう一度は動かない）
    return loggingOut;
  }

  /**
   * 数え始める。ログイン済みが確定した所（認証の状態を一番外で見ている所）で、画面を描く前に呼ぶ。
   * 返り値: true=数えている / false=すでに期限切れだったのでログアウトを始めた（画面を描かない）。
   * opts.fresh=true か、sessionId が保存されたものと違えば「新しいログイン」として今から数える。
   */
  function start(opts) {
    if (inert) return true;
    if (running) return true;
    loggingOut = null;
    wasHeld = false;
    grace = null;
    busySince = null;
    const now = tNow();
    const mono = mNow();
    seenOutRaw = store.get(K.out);
    const sid = sessionId();
    const freshAsked = !!(opts && opts.fresh);
    const raw = store.get(K.last);
    const v = parseTime(raw);
    const sessionChanged = sid != null && store.get(K.session) !== sid;
    const failedRaw = store.get(K.failed);
    let expired = false;
    if (failedRaw != null) {
      // 前のログアウトが失敗している: 同じログインのままなら、もう一度ログアウトを試みる
      if (!freshAsked && (sid == null || markFp(failedRaw) === fingerprint(sid))) expired = true;
      else store.remove(K.failed);
    }
    // requireRecord: 時刻の記録が無い・別の人の記録なら、切れた扱い（共通ログインの中継画面で使う。
    // ログイン画面はログインできた直後に start({ fresh: true }) で記録を作る）
    if (o.requireRecord && !freshAsked && (v == null || sessionChanged)) expired = true;
    const fresh = freshAsked || sessionChanged || v == null;
    if (fresh) {
      lastWall = now;
      lastMono = mono;
      if (sid != null) store.set(K.session, sid); else store.remove(K.session);
      writeNow();
    } else {
      lastSeenRaw = raw;
      lastWall = Math.min(v, now);
      lastMono = mono - Math.max(0, now - v);
      if (v > now + cfg.futureSkewMs) expired = true; // 時計を大きく戻した・壊れた値 → 安全側
      else if (now - v >= limitMs() && !safeCall(o.isExempt, false) && !otherHeld()) expired = true; // 録音中のタブがあれば待つ
    }
    running = true;
    if (expired) { logout('startup'); return false; }
    const w = env.win;
    for (const t of ACTIVITY_EVENTS) listen(w, t, onActivity, { capture: true, passive: true });
    for (const t of WAKE_EVENTS_WIN) listen(w, t, onWake, { capture: true, passive: true });
    for (const t of WAKE_EVENTS_DOC) listen(env.doc, t, onWake, { capture: true, passive: true });
    listen(w, 'storage', onStorage);
    LIVE.add(onHoldChange);
    check();
    return true;
  }

  /** 全部の聞き耳とタイマーを外す。保存した時刻は残す（再読み込みと同じ扱い）。forget:true で消す */
  function stop(opts) {
    if (!running && !loggingOut) return;
    if (!loggingOut) { detach(); clearWarn(); running = false; }
    if (opts && opts.forget) { store.remove(K.last); store.remove(K.session); }
  }

  function state() {
    const limit = limitMs();
    return {
      running, inert, warning,
      loggingOut: !!loggingOut && running,
      limitMs: limit,
      remainingMs: running ? Math.max(0, grace ? Math.min(grace.wall - tNow(), grace.mono - mNow()) : limit - elapsed()) : 0,
      lastActive: lastWall,
      tabOnly: store.broken,
    };
  }

  return {
    start, stop, check, state, logout,
    touch: () => onActivity(null),
    hold: (reason) => hold(reason, env),
  };
}

/** 設計書の呼び方: startIdle(opts) は stop を返す。stop.started が false なら期限切れでログアウトを始めた。 */
function startIdle(options) {
  const c = createIdle(options);
  const started = c.start();
  const stop = (opts) => c.stop(opts);
  stop.started = started;
  stop.controller = c;
  return stop;
}

// ---- 任意で使える予告の帯（素の DOM。絵文字なし・動きなし） ----

function hexToRgb(hex) {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(hex || '').trim());
  if (!m) return null;
  let h = m[1];
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
}
function luminance(rgb) {
  const a = rgb.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
  return 0.2126 * a[0] + 0.7152 * a[1] + 0.0722 * a[2];
}
function contrast(a, b) {
  const la = luminance(a), lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}
function toHex(rgb) { return '#' + rgb.map((v) => Math.round(v).toString(16).padStart(2, '0')).join(''); }

/** 帯の色を決める。字と地の比が 4.5:1 以上になるよう、必要なら地を暗くする。 */
function warnColors(color) {
  const WHITE = [255, 255, 255], INK = [17, 17, 17];
  let bg = hexToRgb(color) || [31, 41, 55];
  if (contrast(bg, INK) >= 4.5 && contrast(bg, INK) > contrast(bg, WHITE)) return { bg: toHex(bg), fg: toHex(INK) };
  for (let i = 0; i < 40 && contrast(bg, WHITE) < 4.5; i++) bg = bg.map((v) => v * 0.92);
  return { bg: toHex(bg), fg: '#ffffff' };
}

/**
 * 予告の帯を作る。返り値の onWarn / onClearWarn を startIdle に渡す。
 * text: 見える文言。'あと{s}秒で…' のような文字列（{s} が残り秒）か、(秒) => 文字列。
 * srText: 読み上げの最初の1回の文言。読み上げは最初と残り10秒の2回だけ（毎秒は読まない）。
 * color: アプリのイメージカラー（#rrggbb）。button: 置くなら文言（設計書の既定は置かない）。
 * z-index は 2147483646（失敗時の覆いが 2147483647）。アプリのダイアログより上に出る。
 */
function defaultWarnUI(opts) {
  const o = opts || {};
  const doc = o.document || (typeof document !== 'undefined' ? document : null);
  const fmt = typeof o.text === 'function'
    ? o.text
    : (s) => String(typeof o.text === 'string' && o.text ? o.text : 'あと{s}秒でログアウトします。続けるときは画面のどこかを触ってください').replace('{s}', String(s));
  const firstSr = typeof o.srText === 'string' && o.srText ? o.srText : 'まもなくログアウトします。続けるときは画面のどこかを触ってください。';
  const c = warnColors(o.color);
  const label = o.button === true ? '続ける' : (typeof o.button === 'string' && o.button ? o.button : null);
  const bottom = o.position === 'bottom';
  let el = null, vis = null, sr = null, btn = null, prevFocus = null, said10 = false;

  function build() {
    el = doc.createElement('div');
    el.setAttribute('data-cruto-idle', 'warn');
    el.setAttribute('role', label ? 'alertdialog' : 'alert');
    el.style.cssText = 'position:fixed;left:0;right:0;' + (bottom ? 'bottom:0;' : 'top:0;')
      + 'z-index:2147483646;display:flex;align-items:center;justify-content:center;gap:16px;flex-wrap:wrap;'
      + 'min-height:44px;box-sizing:border-box;font:inherit;line-height:1.4;'
      + (bottom
        ? 'padding:6px 16px calc(6px + env(safe-area-inset-bottom, 0px));'
        : 'padding:calc(6px + env(safe-area-inset-top, 0px)) 16px 6px;')
      + 'background:' + c.bg + ';color:' + c.fg + ';transition:none;animation:none;';
    vis = doc.createElement('span');
    vis.setAttribute('aria-hidden', 'true'); // 秒は毎秒変わるので読み上げない
    el.appendChild(vis);
    sr = doc.createElement('span');
    sr.setAttribute('aria-live', 'assertive');
    sr.style.cssText = 'position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;border:0;';
    el.appendChild(sr);
    if (label) {
      btn = doc.createElement('button');
      btn.type = 'button';
      btn.textContent = label;
      btn.style.cssText = 'min-height:44px;min-width:44px;padding:0 20px;font:inherit;cursor:pointer;'
        + 'border:2px solid ' + c.fg + ';border-radius:6px;background:' + c.fg + ';color:' + c.bg + ';'
        + 'transition:none;animation:none;outline-offset:3px;';
      // 押した・Enter/Space は部品の pointerdown/keydown で数えられて延びる。ここでは帯を消すだけ。
      btn.addEventListener('click', () => api.onClearWarn());
      el.appendChild(btn);
    }
  }

  const api = {
    onWarn(sec) {
      if (!doc || !doc.body) return;
      if (!el) build();
      vis.textContent = fmt(sec);
      if (!el.parentNode) {
        said10 = sec <= 10;
        sr.textContent = said10 ? fmt(sec) : firstSr;
        doc.body.appendChild(el);
        if (btn) { prevFocus = doc.activeElement; try { btn.focus({ preventScroll: true }); } catch (_) { /* 無視 */ } }
      } else if (sec <= 10 && !said10) {
        said10 = true;
        sr.textContent = 'あと' + sec + '秒でログアウトします。';
      }
    },
    onClearWarn() {
      if (el && el.parentNode) {
        const hadFocus = btn && doc.activeElement === btn;
        el.parentNode.removeChild(el);
        if (hadFocus && prevFocus && typeof prevFocus.focus === 'function') { try { prevFocus.focus({ preventScroll: true }); } catch (_) { /* 無視 */ } }
        prevFocus = null;
        said10 = false;
      }
    },
    destroy() { api.onClearWarn(); el = vis = sr = btn = null; },
    colors: c,
  };
  return api;
}

const CrutoIdle = { VERSION, DEFAULTS, startIdle, createIdle, hold, defaultWarnUI, warnColors, contrast, hexToRgb };

if (typeof window !== 'undefined') {
  try { window.CrutoIdle = CrutoIdle; } catch (_) { /* 無視 */ }
}

export { VERSION, DEFAULTS, startIdle, createIdle, hold, defaultWarnUI, warnColors, contrast, hexToRgb };
export default CrutoIdle;
