/* دفتر حساب — Voice: two engines behind one microphone button.
   Online: the browser's own speech recognition (Chrome, Android). Offline: Vosk compiled to WebAssembly with a Persian model —
   the only thing that understands Persian on an iPhone, where Safari has no Persian recognition at all.
   The offline model (about 62 MB) is downloaded once, kept in the browser's cache storage and runs entirely on the phone.
   Classic script sharing one global scope with the other files in js/ (loaded in order by index.html). */
'use strict';

/* ============================== what we know about this device ============================== */
const VOICE_CACHE = 'daftar-voice-fa-v1';
const VOICE_DIR = 'voice/';
const VOICE_FLAG = 'daftar-voice-loading';
const voiceUrl = (p) => new URL(VOICE_DIR + p, document.baseURI).href;
// If the pack is not next to the app, the unpacked model can be fetched from a public copy of it (only when the person agrees)
const VOICE_MIRROR = {
  base: 'https://raw.githubusercontent.com/sanadgol83/Voice-assistant-plus/main/vosk-model-small-fa-0.5/',
  files: [['am/final.mdl', 19548365], ['conf/mfcc.conf', 82], ['conf/model.conf', 289], ['graph/Gr.fst', 51218235], ['graph/HCLr.fst', 58550234], ['graph/disambig_tid.int', 130],
    ['graph/phones/word_boundary.int', 1311], ['ivector/final.dubm', 168048], ['ivector/final.ie', 8288887], ['ivector/final.mat', 22575], ['ivector/global_cmvn.stats', 556],
    ['ivector/online_cmvn.conf', 95], ['ivector/splice.conf', 35]],
  size: 137798866
};
const VOICE = {
  worker: null, ready: false, loading: null, loadPct: 0, loadMs: 0, heap: 0, waiters: [],
  pack: { known: false, installed: false, bytes: 0 }, dl: { active: false, pct: 0, msg: '', err: '', mirror: false },
  hasLocal: null,
  session: null, idle: null, crashed: false, used: false, test: null, seq: 0, preferOffline: false, showDiag: false, testRec: null, noNative: false
};
const voiceSR = () => window.SpeechRecognition || window.webkitSpeechRecognition;
// AudioContext.resume() never answers if the browser refuses to start audio: do not wait for it for ever
async function voiceStartAudio(ac, ms) {
  if (!ac) return false;
  try {
    // «suspended» (not started yet) and «interrupted» (iOS parks the audio while its permission dialog is up) both need a resume()
    if (ac.state !== 'running' && ac.resume) await Promise.race([ac.resume().catch(() => {}), new Promise((r) => setTimeout(r, ms || 1500))]);
  } catch (e) { /* ignore */ }
  return ac.state === 'running';
}
function voiceEnv() {
  return {
    ios: typeof isIOS === 'function' && isIOS(), standalone: typeof isStandalone === 'function' && isStandalone(),
    secure: window.isSecureContext !== false, media: !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia),
    sr: !!voiceSR(), wasm: typeof WebAssembly === 'object' && typeof WebAssembly.instantiate === 'function',
    cache: 'caches' in window, ac: !!(window.AudioContext || window.webkitAudioContext), worker: typeof Worker === 'function'
  };
}
const VOICE_MSG = {
  nopack: 'بستهٔ صدای فارسی روی این دستگاه نصب نیست.',
  insecure: 'میکروفن فقط در آدرس‌های امن (https) کار می‌کند. برنامه را از یک آدرس https باز کنید.',
  denied: 'دسترسی به میکروفن داده نشد. در آیفون: تنظیمات ← Safari ← میکروفون ← «اجازه» را بزنید (برای برنامهٔ نصب‌شده، وقتی می‌پرسد «اجازه» را انتخاب کنید) و دوباره امتحان کنید.',
  nomic: 'میکروفن پیدا نشد یا کس دیگری از آن استفاده می‌کند.',
  nowasm: 'موتور صدا (WebAssembly) در این مرورگر اجرا نمی‌شود. اگر iOS قدیمی است به‌روزش کنید؛ اگر «حالت قفل» (Lockdown Mode) روشن است، برای Safari خاموشش کنید.',
  noaudio: 'صدا شروع نشد. دوباره دکمهٔ میکروفن را بزنید؛ اگر باز هم نشد، برنامه را کامل ببندید و دوباره باز کنید (تماس یا برنامهٔ دیگری ممکن است میکروفن را گرفته باشد).',
  noworker: 'این مرورگر اجرای پس‌زمینه (Worker) را پشتیبانی نمی‌کند.',
  crashed: 'دفعهٔ قبل آماده‌سازی صدا با کمبود حافظه بسته شد. روی گوشی‌های قدیمی‌تر (کمتر از ۴ گیگابایت حافظه) ممکن است شدنی نباشد. می‌توانید یک بار دیگر امتحان کنید.',
  nospace: 'فضای کافی برای بستهٔ صدا (حدود ۶۲ مگابایت) روی گوشی نیست.',
  net: 'دانلود قطع شد. دوباره بزنید؛ از همان‌جا ادامه می‌دهد.',
  hash: 'فایل دانلودشده سالم نبود؛ دوباره امتحان کنید.',
  nospeech: 'صدایی نشنیدم؛ دوباره امتحان کنید.',
  unclear: 'خوب متوجه نشدم؛ دوباره بگویید یا بنویسید.',
  offline: 'برای صدای آنلاین اینترنت لازم است.',
  noinet: 'برای دانلود بستهٔ صدا اینترنت لازم است؛ وقتی وصل شدید دوباره بزنید.',
  lang: 'این مرورگر گفتار فارسی را نمی‌فهمد.',
  busy: 'میکروفن الان در دسترس نیست.'
};
const voiceErr = (code, detail) => { const e = new Error(VOICE_MSG[code] || String(detail || code)); e.code = code; e.detail = detail; return e; };
function voiceLog(...a) { try { if (window.__voiceDebug) console.log('[voice]', ...a); } catch (e) { /* ignore */ } }

/* ============================== the downloaded pack ============================== */
async function voiceProbeLocal() {
  if (VOICE.hasLocal !== null) return VOICE.hasLocal;
  try {
    const r = await fetch(voiceUrl('manifest.json'), { cache: 'no-store' });
    if (!r.ok) { VOICE.hasLocal = false; return false; }
    const man = await r.json();
    if (typeof man.hasLocal === 'boolean') { VOICE.hasLocal = man.hasLocal; return VOICE.hasLocal; }
    const first = man && man.files && man.files[0] && man.files[0].parts && man.files[0].parts[0] && man.files[0].parts[0].u;
    if (!first) { VOICE.hasLocal = false; return false; }
    const h = await fetch(/^https?:/.test(first) ? first : voiceUrl(first), { method: 'HEAD', cache: 'no-store' });
    VOICE.hasLocal = !!h.ok;
  } catch (e) {
    VOICE.hasLocal = false;
  }
  return VOICE.hasLocal;
}
async function voicePackCheck() {
  if (!('caches' in window)) { VOICE.pack = { known: true, installed: false, unsupported: true, bytes: 0 }; return VOICE.pack; }
  const shouldProbe = typeof state !== 'undefined' && state && (state.route === 'voiceSettings' || state.route === 'smart');
  try {
    const cache = await caches.open(VOICE_CACHE);
    const mr = await cache.match(voiceUrl('manifest.json'));
    const wr = await cache.match(voiceUrl('vosk-worker.js'));
    if (!mr || !wr) {
      VOICE.pack = { known: true, installed: false, bytes: 0 };
      if (VOICE.hasLocal === null && shouldProbe) voiceProbeLocal().then(() => voicePaint(true));
      return VOICE.pack;
    }
    const man = await mr.json();
    let ok = true, bytes = 0;
    for (let i = 0; i < man.files.length && ok; i++) {
      for (let j = 0; j < man.files[i].parts.length; j++) {
        const p = man.files[i].parts[j];
        const hit = await cache.match(/^https?:/.test(p.u) ? p.u : voiceUrl(p.u));
        if (!hit) { ok = false; break; }
        bytes += p.z || p.n;
      }
    }
    VOICE.pack = { known: true, installed: ok, bytes, name: man.name, size: man.size, zsize: man.zsize || bytes, mirror: !!man.fromMirror };
    if (!ok && VOICE.hasLocal === null && shouldProbe) voiceProbeLocal().then(() => voicePaint(true));
  } catch (e) { VOICE.pack = { known: true, installed: false, bytes: 0, error: String(e && e.message || e) }; }
  return VOICE.pack;
}
async function voiceSha256(u8) {
  try {
    if (!(window.crypto && crypto.subtle && crypto.subtle.digest)) return null;
    const d = new Uint8Array(await crypto.subtle.digest('SHA-256', u8));
    let h = '';
    for (let i = 0; i < d.length; i++) h += (d[i] < 16 ? '0' : '') + d[i].toString(16);
    return h;
  } catch (e) { return null; }
}
// One part, streamed so the progress bar moves; three tries
async function voiceFetchBytes(url, expected, onBytes) {
  let lastErr = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    let got = 0;
    try {
      const res = await fetch(url, { cache: 'no-store' });
      if (!res.ok) throw voiceErr('net', 'HTTP ' + res.status + ' ' + url);
      const total = expected || +res.headers.get('content-length') || 0;
      if (!res.body || !res.body.getReader || !total) {
        const buf = new Uint8Array(await res.arrayBuffer());
        onBytes(buf.length); got = buf.length;
        return buf;
      }
      const out = new Uint8Array(total);
      const rd = res.body.getReader();
      for (;;) {
        const r = await rd.read();
        if (r.done) break;
        if (got + r.value.length > total) throw voiceErr('net', 'longer than expected: ' + url);
        out.set(r.value, got); got += r.value.length; onBytes(r.value.length);
      }
      if (got !== total) throw voiceErr('net', 'incomplete: ' + url);
      return out;
    } catch (e) { lastErr = e; onBytes(-got); await new Promise((r) => setTimeout(r, 600 * (attempt + 1))); }
  }
  throw lastErr && lastErr.code ? lastErr : voiceErr('net', lastErr && lastErr.message);
}
// mirror: true → fetch the unpacked model from the public copy instead of parts next to the app
async function voicePackDownload(opt) {
  opt = opt || {};
  const D = VOICE.dl;
  if (D.active) return false;
  Object.assign(D, { active: true, pct: 0, msg: 'آماده‌سازی دانلود…', err: '', detail: '', cancel: false, mirror: !!opt.mirror });
  voicePaint(true);
  // keep the screen on while it downloads: a phone that locks itself would cut the download
  let wake = null;
  try { if (navigator.wakeLock && navigator.wakeLock.request) wake = await navigator.wakeLock.request('screen'); } catch (e) { wake = null; }
  const unwake = () => { try { if (wake && wake.release) wake.release(); } catch (e) { /* ignore */ } wake = null; };
  try {
    if (!('caches' in window)) throw voiceErr('nopack', 'no Cache Storage');
    if (navigator.onLine === false) throw voiceErr('noinet');
    try { if (navigator.storage && navigator.storage.estimate) { const e = await navigator.storage.estimate(); if (e.quota && e.usage != null && e.quota - e.usage < 190e6) throw voiceErr('nospace'); } } catch (e) { if (e.code) throw e; }
    const cache = await caches.open(VOICE_CACHE);
    let man = null;
    if (!opt.mirror) {
      try { const r = await fetch(voiceUrl('manifest.json'), { cache: 'no-store' }); if (r.ok) man = await r.json(); } catch (e) { man = null; }
      if (!man || !man.files) { VOICE.hasLocal = false; unwake(); D.active = false; D.err = 'nomanifest'; voicePaint(true); voiceAfterDownload(false); return false; }
    } else {
      man = { v: 1, name: 'vosk-model-small-fa-0.5', fromMirror: true, size: VOICE_MIRROR.size, zsize: VOICE_MIRROR.size, files: VOICE_MIRROR.files.map((f) => ({ path: f[0], size: f[1], parts: [{ u: VOICE_MIRROR.base + f[0], n: f[1], z: 0, raw: true }] })) };
    }
    const total = man.files.reduce((n, f) => n + f.parts.reduce((m, p) => m + (p.z || p.n), 0), 0);
    let done = 0;
    const bump = (d) => { done = Math.max(0, done + d); D.pct = Math.min(99, Math.round(done / total * 100)); D.msg = 'دانلود بستهٔ صدا… ' + faDigits(D.pct) + '٪ (' + faDigits(Math.round(done / 1e6)) + ' از ' + faDigits(Math.round(total / 1e6)) + ' مگابایت)'; voicePaint(); };
    for (let i = 0; i < man.files.length; i++) {
      const f = man.files[i];
      for (let j = 0; j < f.parts.length; j++) {
        const p = f.parts[j];
        if (D.cancel) throw voiceErr('cancel');
        const key = /^https?:/.test(p.u) ? p.u : voiceUrl(p.u);
        const have = await cache.match(key);
        if (have) { bump(p.z || p.n); continue; }
        let bytes;
        try { bytes = await voiceFetchBytes(key, p.z || p.n, bump); }
        catch (e) { if (!opt.mirror && /HTTP 404/.test(e && e.detail || '')) { VOICE.hasLocal = false; throw voiceErr('nomanifest'); } throw e; }
        if (p.h) {
          const h = await voiceSha256(bytes);
          if (h && h !== p.h) { bump(-bytes.length); throw voiceErr('hash', p.u); }
        }
        await cache.put(key, new Response(bytes, { headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': String(bytes.length) } }));
      }
    }
    D.msg = 'ذخیرهٔ موتور شناسایی…';
    const wr = await fetch(voiceUrl('vosk-worker.js'), { cache: 'no-store' });
    if (!wr.ok) throw voiceErr('net', 'vosk-worker.js HTTP ' + wr.status);
    await cache.put(voiceUrl('vosk-worker.js'), new Response(await wr.text(), { headers: { 'Content-Type': 'text/javascript' } }));
    await cache.put(voiceUrl('manifest.json'), new Response(JSON.stringify(man), { headers: { 'Content-Type': 'application/json' } }));
    try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (e) { /* ignore */ }
    await voicePackCheck();
    unwake();
    D.active = false; D.pct = 100; D.msg = '';
    voicePaint(true);
    voiceAfterDownload(true);
    return true;
  } catch (e) {
    unwake();
    D.active = false; D.err = e && e.code ? e.code : 'net'; D.msg = '';
    D.detail = e && e.detail ? String(e.detail) : '';
    D.pct = 0;
    voicePaint(true);
    voiceAfterDownload(false);
    return false;
  }
}
async function voicePackRemove() {
  voiceTerminate();
  try { await caches.delete(VOICE_CACHE); } catch (e) { /* ignore */ }
  VOICE.pack = { known: true, installed: false, bytes: 0 };
  VOICE.dl = { active: false, pct: 0, msg: '', err: '', mirror: false };
  voicePaint(true);
}

/* ============================== the recogniser (a worker holding the model) ============================== */
function voiceWait(ev, pred, ms) {
  return new Promise((resolve, reject) => {
    const w = { ev, pred, resolve, reject, t: null };
    if (ms) w.t = setTimeout(() => { VOICE.waiters = VOICE.waiters.filter((x) => x !== w); reject(voiceErr('load', 'timeout waiting for ' + ev)); }, ms);
    VOICE.waiters.push(w);
  });
}
function voiceWorkerMsg(m) {
  if (m.ev === 'file') { VOICE.parts = (VOICE.parts || 0) + 1; if (m.native) VOICE.nativeParts = (VOICE.nativeParts || 0) + 1; }
  if (m.ev === 'error') {
    voiceLog('worker error', m);
    const i = VOICE.waiters.findIndex((w) => !w.pred || w.ev === 'error' || (m.cmd && w.ev === m.cmd));
    const fail = VOICE.waiters.splice(0, VOICE.waiters.length);
    fail.forEach((w) => { clearTimeout(w.t); w.reject(voiceErr('load', m.error)); });
    void i;
    if (VOICE.session) voiceSessionFail(voiceErr('load', m.error));
    return;
  }
  if (VOICE.testRec && m.id === VOICE.testRec.id && (m.ev === 'partial' || m.ev === 'result' || m.ev === 'final')) VOICE.testRec.msgs.push(m);
  for (let i = 0; i < VOICE.waiters.length; i++) {
    const w = VOICE.waiters[i];
    if (w.ev === m.ev && (!w.pred || w.pred(m))) { VOICE.waiters.splice(i, 1); clearTimeout(w.t); w.resolve(m); return; }
  }
  if (VOICE.session && m.id && (m.ev === 'partial' || m.ev === 'result' || m.ev === 'final')) voiceSessionMsg(m);
}
function voiceTerminate() {
  if (VOICE.idle) { clearTimeout(VOICE.idle); VOICE.idle = null; }
  if (VOICE.worker) { try { VOICE.worker.postMessage({ cmd: 'terminate' }); } catch (e) { /* ignore */ } try { VOICE.worker.terminate(); } catch (e) { /* ignore */ } }
  VOICE.worker = null; VOICE.ready = false; VOICE.loading = null; VOICE.loadPct = 0;
  VOICE.waiters.splice(0, VOICE.waiters.length).forEach((w) => { clearTimeout(w.t); w.reject(voiceErr('load', 'terminated')); });
}
// Build the model inside the worker: parts come out of the cache one at a time, so the phone never holds a second copy
function voiceLoad() {
  if (VOICE.ready) return Promise.resolve(true);
  if (VOICE.loading) return VOICE.loading;
  VOICE.loadPct = 1;
  VOICE.loading = (async () => {
    const t0 = Date.now();
    const env = voiceEnv();
    if (!env.wasm) throw voiceErr('nowasm');
    if (!env.worker) throw voiceErr('noworker');
    const pack = VOICE.pack.installed && VOICE.pack.name ? VOICE.pack : await voicePackCheck();
    if (!pack.installed) throw voiceErr('nopack');
    const cache = await caches.open(VOICE_CACHE);
    const man = await (await cache.match(voiceUrl('manifest.json'))).json();
    const src = await (await cache.match(voiceUrl('vosk-worker.js'))).text();
    try { localStorage.setItem(VOICE_FLAG, String(t0)); } catch (e) { /* ignore */ }
    const url = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
    const w = new Worker(url);
    VOICE.worker = w;
    w.onmessage = (e) => voiceWorkerMsg(e.data || {});
    w.onerror = (e) => voiceWorkerMsg({ ev: 'error', error: (e && e.message) || 'worker failed' });
    w.postMessage({ cmd: 'init' });
    const ready = await voiceWait('ready', null, 60000);
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    voiceLog('worker ready', ready.heap);
    const total = man.files.reduce((n, f) => n + f.size, 0);
    let fed = 0;
    for (let i = 0; i < man.files.length; i++) {
      const f = man.files[i];
      let off = 0;
      for (let j = 0; j < f.parts.length; j++) {
        const p = f.parts[j];
        const hit = await cache.match(/^https?:/.test(p.u) ? p.u : voiceUrl(p.u));
        if (!hit) throw voiceErr('nopack', p.u);
        const buf = await hit.arrayBuffer();
        w.postMessage({ cmd: 'file', path: f.path, data: buf, z: !p.raw && p.z !== 0, n: p.n, offset: off, total: f.size, native: VOICE.noNative ? false : undefined }, [buf]);
        await voiceWait('file', (m) => m.path === f.path && m.offset === off, 120000);
        off += p.n; fed += p.n;
        VOICE.loadPct = Math.min(88, Math.round(fed / total * 88));
        voicePaint();
      }
    }
    VOICE.loadPct = 90; voicePaint();
    w.postMessage({ cmd: 'model' });
    const model = await voiceWait('model', null, 180000);
    VOICE.heap = model.heap; VOICE.loadMs = Date.now() - t0; VOICE.ready = true; VOICE.loadPct = 100;
    try { localStorage.removeItem(VOICE_FLAG); localStorage.removeItem('daftar-voice-crashes'); } catch (e) { /* ignore */ }
    VOICE.crashed = false;
    voiceLog('model ready in', VOICE.loadMs, 'ms; heap', VOICE.heap);
    return true;
  })().catch((e) => {
    VOICE.loading = null; VOICE.ready = false;
    voiceTerminate();
    try { localStorage.removeItem(VOICE_FLAG); } catch (err) { /* ignore */ }
    throw e;
  });
  return VOICE.loading;
}
// Keep the model while the chat is open, drop it a little after (it holds about 250 MB)
function voiceRelease(delay) {
  if (!VOICE.worker || VOICE.idle) return;
  VOICE.idle = setTimeout(() => { if (!VOICE.session) voiceTerminate(); }, delay == null ? 45000 : delay);
}
function voiceKeep() { if (VOICE.idle) { clearTimeout(VOICE.idle); VOICE.idle = null; } }
// The model holds about 250 MB: on an iPhone it goes a minute after the last sentence (and at once when the app is left), elsewhere after three
const voiceIdleMs = () => (voiceEnv().ios ? 60000 : 180000);
// A previous load that never finished means the phone ran out of memory and closed the page
function voiceCrashCheck() {
  try {
    if (localStorage.getItem(VOICE_FLAG)) {
      VOICE.crashed = true; localStorage.removeItem(VOICE_FLAG);
      localStorage.setItem('daftar-voice-crashes', String((+localStorage.getItem('daftar-voice-crashes') || 0) + 1));
    }
  } catch (e) { /* ignore */ }
}

/* ============================== what to listen for: the moment of the conversation decides ============================== */
const VOICE_YESNO = ['بله', 'بلی', 'آره', 'اره', 'نه', 'نخیر', 'خیر', 'باشه', 'درسته', 'لغو', 'انصراف', 'ثبت', 'کن', 'تایید', 'اوکی', 'حتما', '[unk]'];
const VOICE_TYPE = ['دریافت', 'پرداخت', 'فروش', 'سود', 'واریز', 'برداشت', 'گرفتم', 'دادم', 'خریدم', 'فروختم', 'کردم', 'لغو', 'نه', '[unk]'];
const VOICE_PAID = ['نقد', 'نقدی', 'نسیه', 'اعتباری', 'قسطی', 'چکی', 'بله', 'نه', 'لغو', '[unk]'];
const VOICE_DATEW = ['امروز', 'دیروز', 'پریروز', 'فردا', 'روز', 'پیش', 'قبل', 'هفته', 'ماه', 'اول', 'آخر', 'شنبه', 'یکشنبه', 'دوشنبه', 'سه‌شنبه', 'چهارشنبه', 'پنجشنبه', 'جمعه', 'لغو', '[unk]'];
// {kind, expect, hint, recs}: what the recogniser should listen for right now. recs[0].grammar = the only words it may say;
// the open recogniser (grammar null) always listens too, to catch what the grammar cannot: names, extra words, doubts about junk.
function voiceContext() {
  const S = state.smart, f = S.flow, ask = S.ask;
  const step = f && f.step;
  const ctx = assistCtx();
  const numbers = () => nluVocab('amount', ctx).concat(['[unk]']);
  const both = (kind, expect, hint, grammar) => ({ kind, expect, hint, recs: [{ grammar }, { grammar: null }] });
  if (ask && ask.kind === 'delete') return both('yesno', 'yesno', 'بگویید «بله» یا «نه»…', VOICE_YESNO);
  switch (step) {
    case 'amount': case 'cost': case 'field:amount': case 'field:cost': case 'amountpick':
      return both('amount', 'amount', 'مبلغ را بگویید…', numbers());
    case 'party': case 'field:party':
      return both('party', 'party', 'نام طرف حساب را بگویید…', nluVocab('party', Object.assign({}, ctx, { parties: ctx.parties.concat(ctx.others) })).concat(['[unk]']));
    case 'partypick': {
      const d = curDraft();
      const w = []; ((d && d.partyAmbiguous) || []).forEach((p) => nluNorm(p.name).split(/\s+/).forEach((x) => { if (w.indexOf(x) < 0) w.push(x); }));
      return both('pick', null, 'کدام یک؟', w.concat(['اول', 'دوم', 'سوم', 'یک', 'دو', 'سه', '[unk]']));
    }
    case 'paid': return both('paid', 'paid', 'نقد یا نسیه؟', VOICE_PAID);
    case 'type': return both('type', 'type', 'دریافت بود یا پرداخت؟', VOICE_TYPE);
    case 'partyother': return both('yesno', 'yesno', 'بگویید «بله» یا «نه»…', VOICE_YESNO);
    case 'field:date': return both('date', 'date', 'تاریخ را بگویید…', nluVocab('amount', ctx).concat(VOICE_DATEW, JMONTHS));
    case 'confirm': return { kind: 'free', expect: null, hint: 'بگویید «ثبت کن» یا چیزی را که باید عوض شود…', recs: [{ grammar: null }] };
    default: return { kind: 'free', expect: null, hint: 'بگویید چه اتفاقی افتاد…', recs: [{ grammar: null }] };
  }
}
// The words the recogniser gave, without its «unknown» marks
function voiceClean(t) {
  return String(t || '').replace(/\[unk\]/g, ' ').replace(/\s+/g, ' ').trim();
}
// A restricted recogniser must say something from its list, so noise comes out as plausible words. Its answer is trusted only when
// every word was in the list and the engine was sure; otherwise what the open recogniser heard is used — and only if it fits the question.
function voicePickText(sess) {
  const info = sess.ctxInfo;
  const cfg = voiceMicConfig();
  const outs = sess.recs.map((r) => {
    const raw = r.texts.join(' ');
    return { raw, text: voiceClean(raw), unk: raw.indexOf('[unk]') > -1, conf: r.confs.length ? r.confs.reduce((a, b) => a + b, 0) / r.confs.length : null };
  });
  if (!outs.length) return { text: '', conf: null };
  if (!info.recs[0].grammar) return { text: outs[0].text, conf: outs[0].conf };   // an open sentence: the engine's own doubt is shown, not acted on
  const g = outs[0], free = outs[1] || { text: '', conf: null, unk: false };
  let ctx = null;
  try { ctx = assistCtx(); } catch (e) { ctx = {}; }
  const parses = (t) => { try { return t && info.expect ? nluAnswer(t, info.expect, ctx) : null; } catch (e) { return null; } };
  const gc = g.conf == null ? 0.6 : g.conf;
  // Do the two recognisers hear the same kind of thing? If most of what the open one heard is outside the list, the person did not say
  // anything from the list, and whatever the restricted one produced is noise turned into plausible words.
  const vocab = {};
  (info.recs[0].grammar || []).forEach((w) => { if (w !== '[unk]') vocab[nluFold(w)] = 1; });
  const fw = free.text ? free.text.split(/\s+/) : [];
  const inList = fw.filter((w) => vocab[nluFold(w)]).length;
  const disagree = fw.length >= 2 && inList / fw.length < cfg.disagreeRatio;
  const need = free.text ? (info.kind === 'yesno' ? cfg.needYesFree : cfg.needGrammarFree) : (info.kind === 'yesno' ? cfg.needYesSolo : cfg.needGrammarSolo);
  const gClean = !!g.text && !g.unk && gc >= need && !disagree;
  const done = (t) => ({ text: t, conf: null, heard: !!(g.text || free.text) });
  if (info.kind === 'party') {
    const pf = parses(free.text);
    if (pf && pf.party && !pf.party.weak) return done(free.text);                       // the open hearing is a name we know
    if (gClean && gc >= 0.6) {
      if (free.text && (free.conf || 0) >= 0.85 && nluSim(nluFold(free.text), nluFold(g.text)) < 0.6) return done(free.text);   // confidently something else: a new name
      return done(g.text);
    }
    return done(free.text);
  }
  if (info.kind === 'yesno' && gClean && free.text) {
    const a = parses(g.text), b = parses(free.text);
    if (a && b && a.yes !== undefined && b.yes !== undefined && a.yes !== b.yes) return done('');   // the two hearings disagree: better ask again than delete by mistake
  }
  if (gClean) return done(g.text);
  if (info.kind === 'pick') return done(free.text);
  return parses(free.text) ? done(free.text) : done('');
}

/* ============================== listening: the offline engine ============================== */
const voiceV = () => state.smart.voice;
function voiceSet(patch) { Object.assign(voiceV(), patch); voicePaint(); }
function voiceRelCapture(sess) {
  try { if (sess.proc) { sess.proc.onaudioprocess = null; sess.proc.disconnect(); } } catch (e) { /* ignore */ }
  try { if (sess.src) sess.src.disconnect(); } catch (e) { /* ignore */ }
  try { if (sess.mute) sess.mute.disconnect(); } catch (e) { /* ignore */ }
  try { if (sess.stream) sess.stream.getTracks().forEach((t) => t.stop()); } catch (e) { /* ignore */ }
  try { if (sess.ac && sess.ac.state !== 'closed') sess.ac.close(); } catch (e) { /* ignore */ }
  sess.proc = sess.src = sess.mute = sess.stream = sess.ac = null;
}
function voiceFreeRecs(sess) {
  (sess.recs || []).forEach((r) => { try { if (VOICE.worker) VOICE.worker.postMessage({ cmd: 'free', id: r.id }); } catch (e) { /* ignore */ } });
}
let _flashT = null;
function voiceFlash(msg) {
  const v = voiceV();
  if (!v) return;
  v.error = msg;
  voicePaint(true);
  clearTimeout(_flashT);
  _flashT = setTimeout(() => { if (voiceV() && voiceV().error === msg) { voiceV().error = ''; voicePaint(true); } }, 5000);
}
function voiceExplain(err) {
  const S = state.smart;
  const msg = err && err.message ? err.message : String(err);
  say(msg);
  if (err && err.code === 'nopack') voiceOfferPackChips();
  else setChips(idleChips());
  S.scroll = true;
}
function voiceSessionFail(err) {
  const sess = VOICE.session;
  voiceRelease(voiceIdleMs());
  if (sess) { sess.ended = true; sess.done = true; clearTimeout(sess.finalTimer); voiceRelCapture(sess); voiceFreeRecs(sess); if (sess.rec) { try { sess.rec.abort(); } catch (e) { /* ignore */ } } }
  VOICE.session = null;
  voiceV().state = 'idle'; voiceV().partial = ''; voiceV().level = 0;
  if (err && err.code === 'nospeech') voiceFlash(err.message);
  else voiceExplain(err);
  voicePaint(true);
  if (typeof render === 'function') render();
}
function voiceOfferPackChips() {
  if (VOICE.hasLocal === false) {
    return setChips([chip('دانلود بستهٔ صدا (' + mb(VOICE_MIRROR.size) + ' مگابایت)', 'voicedl', 'mirror'), chip('بعداً', 'cancel')]);
  }
  setChips([chip('دانلود بستهٔ صدا (۶۲ مگابایت)', 'voicedl', ''), chip('بعداً', 'cancel')]);
}
function voiceOfferPack() {
  const env = voiceEnv();
  const sz = VOICE.hasLocal === false ? mb(VOICE_MIRROR.size) : '۶۲';
  say((env.ios ? 'روی آیفون، Safari گفتار فارسی را نمی‌فهمد؛ برای همین یک بستهٔ صوتی فارسی لازم است. ' : 'برای شناسایی آفلاین فارسی یک بستهٔ صوتی لازم است. ') + `حدود ${sz} مگابایت است، یک بار دانلود می‌شود و بعد بدون اینترنت و فقط روی همین گوشی کار می‌کند. بهتر است با وای‌فای دانلود کنید.`);
  voiceOfferPackChips();
  voiceV().state = 'idle';
  voicePaint(true);
  if (typeof render === 'function') render();
}
let _voiceStarting = false;
function voiceStartOffline() {
  if (_voiceStarting) return Promise.resolve();
  _voiceStarting = true;
  return voiceStartOfflineNow().then(() => { _voiceStarting = false; }, (e) => { _voiceStarting = false; console.error(e); });
}
async function voiceStartOfflineNow() {
  const S = state.smart, v = voiceV();
  const env = voiceEnv();
  voiceKeep();
  if (!env.secure || !env.media) { voiceExplain(voiceErr('insecure')); render(); return; }
  if (!env.wasm) { voiceExplain(voiceErr('nowasm')); render(); return; }
  // Whatever needs the tap comes first, before anything asynchronous: the audio context has to be born inside the tap, or iOS keeps it silent
  let ac = null;
  try { ac = new (window.AudioContext || window.webkitAudioContext)(); if (ac.resume) ac.resume().catch(() => {}); } catch (e) { ac = null; }
  const dropAc = () => { try { if (ac && ac.state !== 'closed') ac.close(); } catch (e) { /* ignore */ } };
  if (!ac) { voiceExplain(voiceErr('noaudio')); render(); return; }
  if (!VOICE.pack.known) await voicePackCheck();
  if (!VOICE.pack.installed) { dropAc(); if (VOICE.hasLocal === null) await voiceProbeLocal(); voiceOfferPack(); return; }
  if (VOICE.crashed) { dropAc(); VOICE.crashed = false; voiceExplain(voiceErr('crashed')); render(); return; }
  const sess = { id: ++VOICE.seq, engine: 'offline', t0: Date.now(), ac, stream: null, proc: null, src: null, mute: null, pending: [], recs: [], ready: false, speech: false, voiceRun: 0, silentMs: 0, floor: 0, chunks: 0, ended: false, stopping: false, done: false, ctxInfo: voiceContext(), readyAt: 0 };
  VOICE.session = sess;
  VOICE.used = true;
  try { localStorage.setItem('daftar-voice-used', '1'); } catch (e) { /* ignore */ }
  voiceSet({ state: VOICE.ready ? 'listening' : 'preparing', partial: '', level: 0, error: '', engine: 'offline', hint: sess.ctxInfo.hint });
  try {
    sess.stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  } catch (e) {
    voiceSessionFail(voiceErr(e && (e.name === 'NotAllowedError' || e.name === 'SecurityError') ? 'denied' : 'nomic', e && e.message));
    return;
  }
  if (VOICE.session !== sess || sess.ended) { voiceRelCapture(sess); return; }
  if (!(await voiceStartAudio(sess.ac))) { if (VOICE.session === sess && !sess.ended) voiceSessionFail(voiceErr('noaudio')); return; }
  if (VOICE.session !== sess || sess.ended) { voiceRelCapture(sess); return; }
  try {
    sess.src = sess.ac.createMediaStreamSource(sess.stream);
    sess.proc = sess.ac.createScriptProcessor(4096, 1, 1);
    sess.mute = sess.ac.createGain(); sess.mute.gain.value = 0;
    sess.src.connect(sess.proc); sess.proc.connect(sess.mute); sess.mute.connect(sess.ac.destination);
    sess.proc.onaudioprocess = (e) => voiceChunk(sess, e.inputBuffer.getChannelData(0));
    sess.ac.onstatechange = () => { if (sess.ac && sess.ac.state === 'interrupted' && !sess.stopping) voiceStopListening(sess, 'interrupted'); };
  } catch (e) { voiceSessionFail(voiceErr('noaudio', e && e.message)); return; }
  // connected, but no sound ever arrives (audio session taken, phone call…): say so instead of waiting
  setTimeout(() => { if (VOICE.session === sess && !sess.ended && !sess.stopping && sess.chunks === 0) voiceSessionFail(voiceErr('noaudio')); }, 3000);
  // the model loads while the person already talks: what they say is kept and decoded as soon as it is ready
  voiceLoad().then(() => voiceOpenRecs(sess)).catch((e) => { if (VOICE.session === sess) voiceSessionFail(e && e.code ? e : voiceErr('load', e && e.message)); });
  void S; void v;
}
async function voiceOpenRecs(sess) {
  if (VOICE.session !== sess || sess.ended) return;
  const rate = Math.round(sess.ac ? sess.ac.sampleRate : 16000);
  sess.recs = sess.ctxInfo.recs.map((r, i) => ({ id: 's' + sess.id + '-' + i, grammar: r.grammar, texts: [], confs: [], partial: '', finalDone: false }));
  for (let i = 0; i < sess.recs.length; i++) {
    const r = sess.recs[i];
    VOICE.worker.postMessage({ cmd: 'rec', id: r.id, rate, grammar: r.grammar ? JSON.stringify(r.grammar) : undefined, words: true });
    await voiceWait('rec', (m) => m.id === r.id, 30000);
    if (VOICE.session !== sess || sess.ended) return;
  }
  sess.ready = true; sess.readyAt = Date.now();
  sess.pending.forEach((c) => voiceFeed(sess, c));
  sess.pending = [];
  if (!sess.stopping) voiceSet({ state: 'listening' });
  else voiceStopListening(sess, sess.reason || 'stop', true);
}
function voiceFeed(sess, chunk) {
  if (!VOICE.worker) return;
  sess.recs.forEach((r) => { const c = chunk.slice(); VOICE.worker.postMessage({ cmd: 'audio', id: r.id, data: c.buffer }, [c.buffer]); });
}
let _voiceLvlAt = 0;
function voiceChunk(sess, input) {
  if (sess.ended || sess.stopping) return;
  const cfg = voiceMicConfig();
  const chunk = new Float32Array(input.length);
  chunk.set(input);
  let sum = 0;
  for (let i = 0; i < chunk.length; i++) sum += chunk[i] * chunk[i];
  const rms = Math.sqrt(sum / chunk.length);
  const now = Date.now();
  const dur = chunk.length / (sess.ac ? sess.ac.sampleRate : 16000);
  sess.chunks++;
  if (sess.chunks <= 4) sess.floor = sess.floor ? Math.min(sess.floor, rms) : rms;   // the first third of a second is the room itself
  const loud = rms > Math.max(cfg.minRms, sess.floor * cfg.floorMult);
  if (loud) { sess.voiceRun++; if (sess.voiceRun >= cfg.runFrames && !sess.speech) { sess.speech = true; sess.speechAt = now; } sess.silentMs = 0; } else { sess.voiceRun = 0; if (sess.speech) sess.silentMs += dur * 1000; }
  if (sess.ready) voiceFeed(sess, chunk); else sess.pending.push(chunk);
  const v = voiceV();
  v.level = Math.min(1, rms * cfg.levelGain);
  if (now - _voiceLvlAt > 70) { _voiceLvlAt = now; voicePaintLevel(); }
  if (sess.speech && sess.silentMs > (sess.endpointSeen ? cfg.endpointMs : cfg.silentMs)) voiceStopListening(sess, 'silence');
  else if (!sess.speech && now - sess.t0 > 9000) voiceSessionFail(voiceErr('nospeech'));            // nothing but room noise for nine seconds
  else if ((sess.speech && now - sess.speechAt > 25000) || now - sess.t0 > 40000) voiceStopListening(sess, 'max');   // one sentence, not a lecture
}
// the mic button was tapped again, silence followed speech, or the model said the sentence is over
function voiceStopListening(sess, reason, again) {
  if (sess.stopping && !again) return;
  sess.stopping = true; sess.reason = reason;
  voiceSet({ state: 'processing', level: 0 });
  voiceRelCapture(sess);
  if (!sess.ready) { if (reason === 'silence' || reason === 'stop' || reason === 'max') { /* model still loading: decode what was buffered once it is */ } return; }
  sess.pending.forEach((c) => voiceFeed(sess, c));
  sess.pending = [];
  sess.recs.forEach((r) => VOICE.worker.postMessage({ cmd: 'final', id: r.id }));
  clearTimeout(sess.finalTimer);
  sess.finalTimer = setTimeout(() => voiceSessionDone(sess), 4000);
}
function voiceResultText(res) {
  const words = res && res.result && res.result.length ? res.result : null;
  return { text: (res && res.text) || '', conf: words ? words.reduce((a, w) => a + (w.conf == null ? 1 : w.conf), 0) / words.length : null };
}
function voiceSessionMsg(m) {
  const sess = VOICE.session;
  if (!sess || sess.engine !== 'offline') return;
  const r = sess.recs.find((x) => x.id === m.id);
  if (!r) return;
  if (m.ev === 'partial') {
    r.partial = voiceClean(m.result && m.result.partial);
    const shown = sess.recs.map((x) => x.partial).filter(Boolean).pop() || '';
    if (shown !== voiceV().partial) { voiceV().partial = shown; voicePaint(); }
    return;
  }
  if (m.ev === 'result' || m.ev === 'final') {
    const o = voiceResultText(m.result);
    if (voiceClean(o.text)) { r.texts.push(o.text); if (o.conf !== null) r.confs.push(o.conf); }
    if (m.ev === 'final') {
      r.finalDone = true;
      if (sess.recs.every((x) => x.finalDone)) voiceSessionDone(sess);
    } else if (voiceClean(o.text)) {
      // the model thinks the sentence is over: a shorter silence is enough now (a pause inside a sentence must not cut it)
      sess.endpointSeen = true;
    }
  }
}
function voiceSessionDone(sess) {
  if (sess.done) return;
  sess.done = true; sess.ended = true;
  voiceRelease(voiceIdleMs());
  clearTimeout(sess.finalTimer);
  voiceRelCapture(sess);
  const pick = voicePickText(sess);
  const text = pick.text;
  voiceFreeRecs(sess);
  if (VOICE.session === sess) VOICE.session = null;
  const v = voiceV();
  v.state = 'idle'; v.partial = ''; v.level = 0;
  voicePaint(true);
  if (!text) { voiceFlash(pick.heard ? VOICE_MSG.unclear : VOICE_MSG.nospeech); render(); return; }
  voiceDeliver(text, pick.conf);
}

/* ============================== the online engine (Chrome on Android and desktop) ============================== */
const voicePref = () => (state.hints && state.hints.engine) || 'auto';
const voiceMicSens = () => (state.hints && ['low', 'normal', 'high'].indexOf(state.hints.micSens) > -1 ? state.hints.micSens : 'normal');
const voiceMicPause = () => (state.hints && ['fast', 'normal', 'long'].indexOf(state.hints.micPause) > -1 ? state.hints.micPause : 'normal');
const voiceMicAcc = () => (state.hints && ['fast', 'balanced', 'strict'].indexOf(state.hints.micAcc) > -1 ? state.hints.micAcc : 'balanced');
function voiceMicConfig() {
  const s = voiceMicSens(), p = voiceMicPause(), a = voiceMicAcc();
  const sens = s === 'high' ? { minRms: 0.0055, floorMult: 2.1, runFrames: 2, levelGain: 13 }
    : s === 'low' ? { minRms: 0.022, floorMult: 4.6, runFrames: 3, levelGain: 7 }
    : { minRms: 0.011, floorMult: 3.2, runFrames: 2, levelGain: 9 };
  const pause = p === 'fast' ? { endpointMs: 550, silentMs: 1000 }
    : p === 'long' ? { endpointMs: 1250, silentMs: 2300 }
    : { endpointMs: 800, silentMs: 1500 };
  const acc = a === 'fast' ? { holdConf: 0.28, disagreeRatio: 0.25, needYesFree: 0.58, needGrammarFree: 0.44, needYesSolo: 0.72, needGrammarSolo: 0.62 }
    : a === 'strict' ? { holdConf: 0.62, disagreeRatio: 0.45, needYesFree: 0.78, needGrammarFree: 0.68, needYesSolo: 0.90, needGrammarSolo: 0.84 }
    : { holdConf: 0.42, disagreeRatio: 0.34, needYesFree: 0.70, needGrammarFree: 0.55, needYesSolo: 0.85, needGrammarSolo: 0.75 };
  return Object.assign({}, sens, pause, acc);
}
// Which engine answers the next tap? iPhone: only the on-device one (Safari has no Persian). Elsewhere: the browser's own, and the
// on-device one after the browser's failed (no network, language missing…) or when the person chose it.
function voiceEngine() {
  const env = voiceEnv();
  const pref = voicePref();
  if (pref === 'online' && env.sr) return 'online';
  if (env.ios || pref === 'offline' || !env.sr) return 'offline';
  let nolang = false;
  try { nolang = localStorage.getItem('daftar-voice-nolang') === '1'; } catch (e) { /* ignore */ }
  return VOICE.preferOffline || nolang ? 'offline' : 'online';
}
// The best of the alternatives the browser offers: the one that makes sense for the question that was asked
function voiceScoreAlt(t, conf, info) {
  let s = conf == null ? 0.5 : conf;
  try {
    const ctx = assistCtx();
    const k = info.kind;
    if (k === 'amount') { const a = nluAnswer(t, 'amount', ctx); if (a && (a.amount || a.no)) s += 1; }
    else if (k === 'yesno') { if (nluAnswer(t, 'yesno', ctx)) s += 1; }
    else if (k === 'paid') { if (nluAnswer(t, 'paid', ctx)) s += 1; }
    else if (k === 'type') { if (nluAnswer(t, 'type', ctx)) s += 1; }
    else if (k === 'date') { if (nluAnswer(t, 'date', ctx)) s += 1; }
    else if (k === 'party') {
      const a = nluAnswer(t, 'party', ctx);
      if (a && a.party) s += a.party.weak ? 0.6 : 1.1; else if (a && a.newParty) s += 0.15;
    } else {
      const p = nluParse(t, ctx);
      if (p.intent && p.intent !== 'unknown') s += 0.6;
      if (p.complete) s += 0.3;
      if (p.rec && p.rec.party) s += 0.2;
    }
  } catch (e) { /* scoring is only a tie-breaker */ }
  return s;
}
function voicePickAlt(results, info) {
  const parts = [];
  for (let i = 0; i < results.length; i++) {
    const r = results[i];
    if (!r || !r.length) continue;
    let best = null, bs = -1;
    for (let j = 0; j < r.length; j++) {
      const sc = voiceScoreAlt(r[j].transcript || '', r[j].confidence, info) - j * 0.02;
      if (sc > bs) { bs = sc; best = r[j].transcript || ''; }
    }
    if (best && best.trim()) parts.push(best.trim());
  }
  return parts.join(' ').replace(/\s+/g, ' ').trim();
}
// Some Android builds report every growing hypothesis as a new result («پانصد», «پانصد هزار»…): only the last of such a chain counts
function voiceDedupe(all) {
  const t = (r) => (r && r[0] ? String(r[0].transcript || '').trim() : '');
  return all.filter((r, i) => { const a = t(r), b = t(all[i + 1]); return !(b && a && b.indexOf(a) === 0); });
}
function voiceOnlineFail(sess, code, detail) {
  if (sess.done) return;
  sess.done = true; sess.ended = true;
  if (VOICE.session === sess) VOICE.session = null;
  const v = voiceV();
  v.state = 'idle'; v.partial = ''; v.level = 0;
  const S = state.smart;
  if (code === 'aborted') { voicePaint(true); return; }
  if (code === 'nospeech') { voiceFlash(VOICE_MSG.nospeech); render(); return; }
  else if (code === 'denied') say(VOICE_MSG.denied);
  else if (code === 'nomic') say(VOICE_MSG.nomic);
  else {
    // the browser's own recogniser is not available (offline, blocked, no Persian): the next tap uses the on-device one
    VOICE.preferOffline = true;
    if (code === 'lang') { try { localStorage.setItem('daftar-voice-nolang', '1'); } catch (e) { /* ignore */ } }   // this browser cannot do Persian: stop trying it on every launch
    if (code === 'net') say(VOICE_MSG.offline + ' اگر بستهٔ آفلاین را نصب کنید بدون اینترنت هم کار می‌کند.');
    else say(VOICE_MSG.lang + ' اگر بستهٔ آفلاین را نصب کنید این مشکل حل می‌شود.');
    if (VOICE.pack.installed) setChips([chip('امتحان با صدای آفلاین', 'voiceoff', ''), chip('بعداً', 'cancel')]);
    else voiceOfferPackChips();
    S.scroll = true;
    voicePaint(true); render();
    return;
  }
  setChips(idleChips());
  S.scroll = true;
  voicePaint(true); render();
  void detail;
}
function voiceStartOnline() {
  const SR = voiceSR();
  const S = state.smart;
  const env = voiceEnv();
  if (!SR) { VOICE.preferOffline = true; voiceExplain(voiceErr('lang')); render(); return; }
  if (!env.secure) { voiceExplain(voiceErr('insecure')); render(); return; }
  const sess = { id: ++VOICE.seq, engine: 'online', t0: Date.now(), rec: null, ended: false, stopping: false, done: false, results: null, ctxInfo: voiceContext(), err: '', gotSpeech: false };
  VOICE.session = sess;
  VOICE.used = true;
  voiceSet({ state: 'preparing', partial: '', level: 0, error: '', engine: 'online', hint: sess.ctxInfo.hint });
  let rec;
  try { rec = new SR(); } catch (e) { voiceOnlineFail(sess, 'lang'); return; }
  sess.rec = rec;
  rec.lang = 'fa-IR'; rec.interimResults = true; rec.continuous = false; rec.maxAlternatives = 4;
  rec.onaudiostart = () => { if (!sess.ended && VOICE.session === sess) voiceSet({ state: 'listening' }); };
  rec.onstart = () => { if (!sess.ended && VOICE.session === sess && voiceV().state === 'preparing') voiceSet({ state: 'listening' }); };
  rec.onspeechstart = () => { sess.gotSpeech = true; };
  rec.onresult = (e) => {
    if (sess.ended) return;
    sess.results = e.results;
    let live = '';
    for (let i = 0; i < e.results.length; i++) { const r = e.results[i]; if (r && r[0]) live += (live ? ' ' : '') + r[0].transcript; }
    live = live.trim();
    if (live !== voiceV().partial) { voiceV().partial = live; voicePaint(); }
    sess.gotSpeech = true;
  };
  rec.onerror = (e) => { sess.err = (e && e.error) || 'error'; };
  rec.onend = () => {
    if (sess.done) return;
    const all = [];
    if (sess.results) for (let i = 0; i < sess.results.length; i++) { const r = sess.results[i]; const alts = []; for (let j = 0; j < r.length; j++) alts.push({ transcript: r[j].transcript, confidence: r[j].confidence }); all.push(alts); }
    const text = all.length ? voicePickAlt(voiceDedupe(all), sess.ctxInfo) : '';
    const err = sess.err;
    if (text && (!err || err === 'no-speech' || err === 'aborted')) { voiceOnlineDone(sess, text); return; }
    if (err === 'not-allowed') return voiceOnlineFail(sess, 'denied');
    if (err === 'service-not-allowed') return voiceOnlineFail(sess, 'lang');
    if (err === 'language-not-supported') return voiceOnlineFail(sess, 'lang');
    if (err === 'network') return voiceOnlineFail(sess, 'net');
    if (err === 'audio-capture') return voiceOnlineFail(sess, 'nomic');
    if (err === 'aborted') return voiceOnlineFail(sess, 'aborted');
    if (text) return voiceOnlineDone(sess, text);
    // ended by itself with nothing heard: no speech (a start that never produced audio at all points to a blocked service)
    return voiceOnlineFail(sess, Date.now() - sess.t0 < 700 && !sess.gotSpeech && !err ? 'lang' : 'nospeech');
  };
  try { rec.start(); } catch (e) { voiceOnlineFail(sess, 'lang'); return; }
  void S;
}
function voiceOnlineDone(sess, text) {
  if (sess.done) return;
  sess.done = true; sess.ended = true;
  if (VOICE.session === sess) VOICE.session = null;
  const v = voiceV();
  v.state = 'idle'; v.partial = ''; v.level = 0;
  voicePaint(true);
  voiceDeliver(text, null);
}
function voiceStopOnline(sess) {
  if (sess.stopping) return;
  sess.stopping = true;
  voiceSet({ state: 'processing' });
  try { sess.rec.stop(); } catch (e) { voiceOnlineFail(sess, 'aborted'); return; }
  // the browser answers with a result and «end»; if it never does, do not stay stuck
  setTimeout(() => { if (VOICE.session === sess && !sess.done) { try { sess.rec.abort(); } catch (e) { /* ignore */ } setTimeout(() => { if (!sess.done) voiceOnlineFail(sess, 'nospeech'); }, 400); } }, 5000);
}

/* ============================== what was heard goes to the assistant ============================== */
// low: the engine was not sure — the sentence goes into the box to be checked instead of being sent
function voiceDeliver(text, conf) {
  const S = state.smart;
  const cfg = voiceMicConfig();
  if (conf !== null && conf !== undefined && conf < cfg.holdConf && voiceClean(text).split(/\s+/).length >= 3) {
    const ta = document.getElementById('chat-input');
    S.input = text;
    if (ta) { ta.value = text; autosize(ta); }
    say('مطمئن نشدم درست شنیده‌ام؛ متن زیر را بررسی کنید و اگر لازم است اصلاح و ارسال کنید.');
    setChips(idleChips());
    S.scroll = true;
    render();
    return;
  }
  chatSend(text, 'voice');
}

/* ============================== cancelling, the button, the panel ============================== */
function voiceCancel() {
  const sess = VOICE.session;
  if (!sess) return;
  voiceRelease(voiceIdleMs());
  sess.ended = true; sess.done = true;
  clearTimeout(sess.finalTimer);
  if (sess.engine === 'online') { try { sess.rec.abort(); } catch (e) { /* ignore */ } } else { voiceRelCapture(sess); voiceFreeRecs(sess); }
  VOICE.session = null;
  const v = voiceV();
  if (v) { v.state = 'idle'; v.partial = ''; v.level = 0; }
  voicePaint(true);
}
const voiceStop = voiceCancel;
function voiceToggle() {
  const v = voiceV();
  if (!v) return;
  if (VOICE.dl.active) { voicePaint(true); return; }
  const sess = VOICE.session;
  if (sess && !sess.ended) {
    if (v.state === 'processing') return;
    if (sess.engine === 'online') { voiceStopOnline(sess); return; }
    // still loading and nothing said yet: the tap means «never mind»
    if (v.state === 'preparing' && !sess.speech) { voiceCancel(); return; }
    voiceStopListening(sess, 'stop');
    return;
  }
  if (v.state === 'processing') return;
  chatFlush();
  v.error = '';
  const ta = document.getElementById('chat-input');
  if (ta && document.activeElement === ta) ta.blur();   // the keyboard would cover the conversation while someone speaks
  if (typeof buzz === 'function') buzz(10);
  if (voiceEngine() === 'online') voiceStartOnline(); else voiceStartOffline();
}
// The person's own first tap after choosing «offline» from a chip
function voiceUseOffline() { VOICE.preferOffline = true; voiceToggle(); }
const _vBars = '<i></i><i></i><i></i><i></i><i></i>';
function voicePanelHtml() {
  const v = voiceV() || {};
  const D = VOICE.dl;
  if (D.active) {
    return `<div class="cv-row"><span class="cv-main"><b>${esc(D.msg || 'دانلود بستهٔ صدا…')}</b><small>${D.mirror ? 'از نسخهٔ عمومی مدل' : 'روی همین گوشی ذخیره می‌شود'}؛ صفحه را نبندید.</small></span><button class="chip sm" data-action="chat" data-act="dlcancel">لغو</button></div>
      <div class="cv-bar"><i style="width:${D.pct}%"></i></div>`;
  }
  if (v.state === 'preparing' && v.engine === 'offline') {
    return `<div class="cv-row"><span class="cv-lvl" aria-hidden="true">${_vBars}</span><span class="cv-main"><b>آماده‌سازی صدا… ${faDigits(VOICE.loadPct)}٪</b><small>همین حالا می‌توانید صحبت کنید؛ گفته‌هایتان نگه داشته می‌شود.</small></span><button class="chip sm" data-action="chat" data-act="micstop">تمام</button></div>
      <div class="cv-bar"><i style="width:${VOICE.loadPct}%"></i></div>${v.partial ? `<div class="cv-text">${esc(v.partial)}</div>` : ''}`;
  }
  if (v.state === 'preparing' || v.state === 'listening') {
    return `<div class="cv-row"><span class="cv-lvl${v.engine === 'online' ? ' breathe' : ''}" aria-hidden="true">${_vBars}</span><span class="cv-main"><b>در حال شنیدن…</b><small>${esc(v.hint || '')}</small></span><button class="chip sm on" data-action="chat" data-act="micstop">تمام</button></div>${v.partial ? `<div class="cv-text">${esc(v.partial)}</div>` : ''}`;
  }
  if (v.state === 'processing') {
    return `<div class="cv-row"><span class="cv-spin" aria-hidden="true"></span><span class="cv-main"><b>در حال تشخیص…</b><small>${esc(v.partial || '')}</small></span></div>`;
  }
  if (v.error) {
    return `<div class="cv-row"><span class="cv-main"><b>${esc(v.error)}</b></span><button class="chip sm" data-action="chat" data-act="voiceok">باشه</button></div>`;
  }
  return '';
}
function micButtonHtml(st) {
  if (st === 'preparing' || st === 'processing') return '<span class="cv-spin" aria-hidden="true"></span>';
  if (st === 'listening') return icon('stop', 17);
  return icon('mic', 19);
}
function chatPatchVoice() {
  const box = document.getElementById('chat-voice');
  const mic = document.getElementById('chat-mic');
  const v = voiceV();
  if (!box || !mic || !v) return;
  const html = voicePanelHtml();
  if (box.dataset.h !== html) { box.innerHTML = html; box.dataset.h = html; }
  box.hidden = !html;
  const st = v.state || 'idle';
  if (mic.dataset.vs !== st) {
    mic.dataset.vs = st;
    mic.innerHTML = micButtonHtml(st);
    mic.classList.toggle('rec', st === 'listening' || st === 'preparing');
    mic.setAttribute('aria-label', st === 'listening' ? 'پایان گفتن' : st === 'idle' ? 'گفتن با صدا' : 'در حال آماده‌سازی صدا');
    mic.setAttribute('aria-pressed', st === 'listening' ? 'true' : 'false');
  }
  if (typeof chatPatchHead === 'function') { chatPatchHead(); chatPatchChips(); }
  voicePaintLevel();
}
function voicePaintLevel() {
  const v = voiceV();
  if (!v) return;
  const l = Math.max(0, Math.min(1, v.level || 0)).toFixed(2);
  const box = document.getElementById('chat-voice');
  if (box) box.style.setProperty('--lvl', l);
  const mic = document.getElementById('chat-mic');
  if (mic) mic.style.setProperty('--lvl', l);
}
let _vpAt = 0, _vpTimer = null;
function voicePaint(force) {
  const now = Date.now();
  if (!force && now - _vpAt < 120) {
    if (!_vpTimer) _vpTimer = setTimeout(() => { _vpTimer = null; voicePaint(true); }, 130);
    return;
  }
  _vpAt = now;
  try { chatPatchVoice(); voicePatchSettings(); } catch (e) { console.error(e); }
}
// The pack came down: say so, and say what happens next
function voiceAfterDownload(ok) {
  const S = state.smart;
  if (!S || !S.msgs) return;
  if (state.route !== 'smart') {
    if (ok) toast('بستهٔ صدا نصب شد');
    else if (VOICE.dl.err === 'cancel') toast('دانلود لغو شد');
    else if (VOICE.dl.err !== 'nomanifest') toast(VOICE_MSG[VOICE.dl.err] || VOICE_MSG.net, 'err');
    if (ok || VOICE.dl.err !== 'nomanifest') return;
  }
  if (ok) {
    say('بستهٔ صدا آماده است. دکمهٔ میکروفن را بزنید و بگویید؛ بار اول چند ثانیه طول می‌کشد تا صدا آماده شود.');
    setChips(idleChips());
  } else {
    const D = VOICE.dl;
    if (D.err === 'nomanifest') {
      say(`فایل‌های محلی بستهٔ صدا روی این سرور موجود نیست. می‌توانید بستهٔ صدای فارسی را مستقیم دریافت کنید (حدود ${mb(VOICE_MIRROR.size)} مگابایت، بهتر است با وای‌فای).`);
      setChips([chip('دانلود بستهٔ صدا (' + mb(VOICE_MIRROR.size) + ' مگابایت)', 'voicedl', 'mirror'), chip('بعداً', 'cancel')]);
    } else if (D.err === 'cancel') {
      say('دانلود لغو شد.'); setChips(idleChips());
    } else {
      say((VOICE_MSG[D.err] || VOICE_MSG.net) + (D.detail ? '' : ''));
      setChips([chip('دوباره دانلود', 'voicedl', D.mirror ? 'mirror' : ''), chip('بعداً', 'cancel')]);
    }
  }
  S.scroll = true;
  render();
}
// Opening the chat: if the person has used the microphone before, get the model ready so the first tap is instant
let _warmDone = false;
function voiceWarm() {
  if (_warmDone) return;
  _warmDone = true;
  let used = false, crashes = 0;
  try { used = localStorage.getItem('daftar-voice-used') === '1'; crashes = +localStorage.getItem('daftar-voice-crashes') || 0; } catch (e) { /* ignore */ }
  if (!used || crashes > 0 || VOICE.crashed || voiceEngine() !== 'offline' || voiceEnv().ios) return;
  voicePackCheck().then((p) => { if (p.installed && state.route === 'smart') voiceLoad().then(() => voiceRelease(), () => {}); });
}
// Called after every render: the chat keeps the model warm, any other screen lets it go a little later
function voiceRoute() {
  if (typeof state === 'undefined' || !state) return;
  if (state.route === 'smart' && state.authScreen === 'app') voiceWarm();
  else {
    _warmDone = false;
    if (VOICE.session) voiceCancel();
    voiceRelease(15000);
  }
}
// leaving the page or the app while listening: stop, do not keep the microphone
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'hidden') return;
  if (VOICE.session) voiceCancel();
  if (voiceEnv().ios) voiceTerminate();   // a page that sits in the background holding 250 MB is the first one iOS closes
});
window.addEventListener('pagehide', () => { if (VOICE.session) voiceCancel(); });

/* ============================== settings: «دستیار صوتی», the pack, and the microphone test ============================== */
const VOICE_TEST_PHRASE = 'پانصد هزار تومان از علی گرفتم';
const mb = (n) => faDigits(Math.max(1, Math.round(n / 1e6)));
const voiceDec = (n) => faDigits(n.toFixed(1)).replace('.', '٫');
function voiceYes(ok) { return `<b class="vs-ok ${ok ? 'y' : 'n'}">${ok ? '✓' : '✗'}</b>`; }
function voiceDiagRows() {
  const env = voiceEnv(), P = VOICE.pack;
  const rows = [
    ['آیفون یا آیپد', env.ios ? 'بله' : 'خیر', null],
    ['نصب‌شده روی صفحهٔ اصلی', env.standalone ? 'بله' : 'خیر', null],
    ['آدرس امن (https)', env.secure ? 'بله' : 'خیر', env.secure],
    ['دسترسی به میکروفن', env.media ? 'هست' : 'نیست', env.media],
    ['تشخیص گفتار خود مرورگر', env.sr ? 'هست' : 'نیست', null],
    ['WebAssembly', env.wasm ? 'هست' : 'نیست', env.wasm],
    ['اجرای پس‌زمینه (Worker)', env.worker ? 'هست' : 'نیست', env.worker],
    ['حافظهٔ ذخیره (Cache)', env.cache ? 'هست' : 'نیست', env.cache],
    ['صدا (AudioContext)', env.ac ? 'هست' : 'نیست', env.ac],
    ['بستهٔ صدای آفلاین', P.installed ? 'نصب‌شده' : 'نصب نیست', null]
  ];
  if (navigator.deviceMemory) rows.push(['حافظهٔ دستگاه', '≈ ' + faDigits(navigator.deviceMemory) + ' گیگابایت', null]);
  if (VOICE.loadMs) rows.push(['آخرین بارگذاری مدل', voiceDec(VOICE.loadMs / 1000) + ' ثانیه · حافظه ' + mb(VOICE.heap) + ' مگابایت', null]);
  if (VOICE.parts) rows.push(['بازکردن بسته', VOICE.nativeParts ? 'با ابزار خود مرورگر' : 'با کد داخلی', null]);
  return rows;
}
function voiceTestHtml() {
  const T = VOICE.test;
  if (!T) return '';
  let out = '<div class="vs-test">';
  if (T.running) {
    const say1 = T.phase === 'record' ? `<div class="vs-say">الان بگویید: <b>«${esc(VOICE_TEST_PHRASE)}»</b></div>` : '';
    const label = { mic: 'در حال گرفتن اجازهٔ میکروفن…', record: 'در حال شنیدن (چند ثانیه)…', load: 'در حال آماده‌سازی مدل صدا…', decode: 'در حال تشخیص…' }[T.phase] || '…';
    out += `<div class="cv-row"><span class="cv-lvl" aria-hidden="true">${_vBars}</span><span class="cv-main"><b>${label}</b></span></div>${say1}`;
  }
  out += T.steps.map((x) => `<div class="vs-step">${x.ok === null ? '<b class="vs-ok">•</b>' : voiceYes(x.ok)}<span><b>${esc(x.label)}</b>${x.detail ? `<small>${esc(x.detail)}</small>` : ''}</span></div>`).join('');
  return out + '</div>';
}
const VOICE_SENS_LBL = { low: 'کم', normal: 'معمول', high: 'زیاد' };
const VOICE_PAUSE_LBL = { fast: 'سریع', normal: 'معمول', long: 'زیاد' };
const VOICE_ACC_LBL = { fast: 'روان', balanced: 'متعادل', strict: 'دقیق' };
const VOICE_PREF_LBL = { auto: 'خودکار', offline: 'فقط آفلاین', online: 'فقط آنلاین' };
function voiceSummaryInfo() {
  if (!VOICE.pack.known && !VOICE._checking) { VOICE._checking = true; voicePackCheck().then(() => { VOICE._checking = false; voicePaint(true); }); }
  const P = VOICE.pack, D = VOICE.dl, pref = voicePref(), eng = voiceEngine();
  const ready = P.installed || eng === 'online';
  const badge = D.active ? faDigits(D.pct) + '٪' : (eng === 'online' ? 'آنلاین' : P.installed ? 'آماده' : 'نیاز به بسته');
  const badgeCls = D.active ? 'pri' : (ready ? 'pos' : '');
  const sub = VOICE_PREF_LBL[pref] + ' · حساسیت ' + VOICE_SENS_LBL[voiceMicSens()] + ' · دقت ' + VOICE_ACC_LBL[voiceMicAcc()];
  return { badge, badgeCls, sub };
}
function voiceSettingsInner() {
  const env = voiceEnv(), P = VOICE.pack, D = VOICE.dl, pref = voicePref();
  const eng = voiceEngine();
  const sens = voiceMicSens(), pause = voiceMicPause(), acc = voiceMicAcc();
  const isCustomTuning = sens !== 'normal' || pause !== 'normal' || acc !== 'balanced';
  const ready = P.installed || eng === 'online';
  const status = eng === 'online' ? 'متصل به موتور آنلاین مرورگر' : P.installed ? 'آفلاین · پردازش کامل روی همین گوشی' : 'آفلاین · بستهٔ صدا هنوز نصب نشده';

  let out = '';
  // Hero status strip
  out += `<div class="vs-hero">
    <span class="s-ic ${ready ? 'pos' : 'pri'}">${icon('mic', 20)}</span>
    <span class="s-main">
      <span class="t1">${eng === 'online' ? 'حالت آنلاین فعال است' : P.installed ? 'میکروفن آفلاین آماده است' : 'بستهٔ صدای آفلاین نصب نیست'}</span>
      <span class="t2">${esc(status)}</span>
    </span>
    <span class="s-badge ${ready ? 'pos' : 'pri'}">${eng === 'online' ? 'آنلاین' : P.installed ? 'آماده' : 'نیاز به بسته'}</span>
  </div>`;

  // Group 1: Engine & Offline pack
  out += `<div class="section-label">موتور و نسخهٔ صوتی</div><div class="s-group vs-card">`;
  out += `<div class="vs-pad">
    <div class="s-row-top">
      <span class="s-ic pri">${icon('spark', 18)}</span>
      <span class="s-main"><span class="t1">نحوهٔ تشخیص گفتار</span><span class="t2">${env.ios ? 'در آیفون، Safari فارسی را ندارد و از نسخهٔ آفلاین استفاده می‌شود.' : 'خودکار در صورت نبود اینترنت به نسخهٔ آفلاین می‌رود.'}</span></span>
    </div>
    <div class="seg" data-seg="vengine">
      <button class="${pref === 'auto' ? 'on' : ''}" data-action="voiceSet" data-value="auto">خودکار</button>
      <button class="${pref === 'offline' ? 'on' : ''}" data-action="voiceSet" data-value="offline">فقط آفلاین</button>
      <button class="${pref === 'online' ? 'on' : ''}"${env.sr ? ' data-action="voiceSet" data-value="online"' : ' disabled style="opacity:.4"'}>فقط آنلاین</button>
    </div>
    ${env.sr && !env.ios ? '<div class="vs-tip">آنلاین دقت بالاتری دارد ولی اینترنت می‌خواهد؛ آفلاین بدون اینترنت و فقط روی گوشی شما کار می‌کند.</div>' : ''}
  </div>`;
  if (D.active) {
    out += `<div class="vs-pad"><div class="cv-row"><span class="cv-main"><b>${esc(D.msg || 'دانلود بستهٔ صدا…')}</b><small>صفحه را نبندید؛ اگر قطع شود از همان‌جا ادامه می‌دهد.</small></span><button class="chip sm" data-action="voiceCancelDl">لغو</button></div><div class="cv-bar"><i style="width:${D.pct}%"></i></div></div>`;
  } else if (P.installed) {
    out += `<div class="s-row"><span class="s-ic pos">${icon('check', 18)}</span><span class="s-main"><span class="t1">بستهٔ صدای آفلاین فارسی</span><span class="t2">${mb(P.zsize || P.bytes)} مگابایت روی حافظهٔ دستگاه · بدون نیاز به اینترنت</span></span><button class="chip sm" data-action="voiceRemove">حذف</button></div>`;
  } else {
    const useMirror = VOICE.hasLocal === false || D.err === 'nomanifest';
    const dlVal = useMirror ? 'mirror' : '';
    const dlMb = useMirror ? mb(VOICE_MIRROR.size) : '۶۲';
    const errMsg = D.err && D.err !== 'nomanifest' && D.err !== 'cancel' ? `<div class="vs-err">${esc(VOICE_MSG[D.err] || VOICE_MSG.net)}</div>` : '';
    const infoNote = D.err === 'nomanifest' ? `<div class="vs-note">بستهٔ محلی روی این سرور نیست؛ بستهٔ صدای فارسی مستقیم دانلود می‌شود (≈ ${mb(VOICE_MIRROR.size)} مگابایت).</div>` : '';
    out += `<div class="vs-pad"><div class="s-row-top"><span class="s-ic blu">${icon('phone', 18)}</span><span class="s-main"><span class="t1">بستهٔ صدای آفلاین نصب نیست</span><span class="t2">حدود ${dlMb} مگابایت، یک بار دانلود می‌شود${env.ios ? ' · در آیفون ضروری است' : ''}</span></span><button class="chip sm on" data-action="voiceDownload" data-value="${dlVal}">دانلود</button></div>${errMsg}${infoNote}</div>`;
  }
  out += '</div>';

  // Group 2: Sensitivity, pause & accuracy
  out += `<div class="row-between" style="margin:var(--gap-section) 4px 8px">
    <span class="section-label" style="margin:0">حساسیت و دقت میکروفن</span>
    ${isCustomTuning ? '<button class="chip sm" data-action="micReset">پیش‌فرض</button>' : ''}
  </div>
  <div class="s-group vs-card">
    <div class="vs-pad">
      <div class="s-row-top">
        <span class="s-main"><span class="t1">حساسیت دریافت صدا</span><span class="t2">${sens === 'low' ? 'فیلتر قوی‌تر برای مغازه و محیط شلوغ' : sens === 'high' ? 'مناسب اتاق ساکت یا صحبت آرام' : 'متعادل برای استفادهٔ روزمره'}</span></span>
        <span class="s-badge">${VOICE_SENS_LBL[sens]}</span>
      </div>
      <div class="seg" data-seg="micsens">
        <button class="${sens === 'low' ? 'on' : ''}" data-action="micSensSet" data-value="low">کم (شلوغ)</button>
        <button class="${sens === 'normal' ? 'on' : ''}" data-action="micSensSet" data-value="normal">معمول</button>
        <button class="${sens === 'high' ? 'on' : ''}" data-action="micSensSet" data-value="high">زیاد (آرام)</button>
      </div>
    </div>
    <div class="vs-pad">
      <div class="s-row-top">
        <span class="s-main"><span class="t1">مکث پایان جمله</span><span class="t2">${pause === 'fast' ? 'بلافاصله پس از مکث کوتاه، گوش دادن تمام می‌شود' : pause === 'long' ? 'فرصت بیشتر بین کلمات برای جملات طولانی' : 'توقف متعادل بعد از پایان صحبت'}</span></span>
        <span class="s-badge">${VOICE_PAUSE_LBL[pause]}</span>
      </div>
      <div class="seg" data-seg="micpause">
        <button class="${pause === 'fast' ? 'on' : ''}" data-action="micPauseSet" data-value="fast">سریع</button>
        <button class="${pause === 'normal' ? 'on' : ''}" data-action="micPauseSet" data-value="normal">معمول</button>
        <button class="${pause === 'long' ? 'on' : ''}" data-action="micPauseSet" data-value="long">زیاد</button>
      </div>
    </div>
    <div class="vs-pad">
      <div class="s-row-top">
        <span class="s-main"><span class="t1">دقت و تأیید خودکار</span><span class="t2">${acc === 'fast' ? 'حداکثر سرعت ارسال بدون توقف بازبینی' : acc === 'strict' ? 'جملات مشکوک را اول برای بررسی در کادر می‌گذارد' : 'تعادل بین سرعت ارسال و جلوگیری از خطا'}</span></span>
        <span class="s-badge">${VOICE_ACC_LBL[acc]}</span>
      </div>
      <div class="seg" data-seg="micacc">
        <button class="${acc === 'fast' ? 'on' : ''}" data-action="micAccSet" data-value="fast">روان</button>
        <button class="${acc === 'balanced' ? 'on' : ''}" data-action="micAccSet" data-value="balanced">متعادل</button>
        <button class="${acc === 'strict' ? 'on' : ''}" data-action="micAccSet" data-value="strict">دقیق</button>
      </div>
    </div>
  </div>`;

  // Group 3: Microphone live test & diagnostics
  out += `<div class="section-label">آزمایش و عیب‌یابی</div><div class="s-group vs-card">
    <div class="vs-pad">
      <div class="s-row-top" style="gap:10px">
        <span class="s-ic blu">${icon('mic', 18)}</span>
        <span class="s-main"><span class="t1">آزمایش میکروفن و تشخیص صدا</span><span class="t2">بررسی دسترسی میکروفن، بلندی صدا و سرعت تشخیص</span></span>
      </div>
      <button class="ghost-btn vs-btn" data-action="voiceTest"${VOICE.test && VOICE.test.running ? ' disabled' : ''}>${icon('mic', 15)} ${VOICE.test && VOICE.test.running ? 'در حال آزمایش…' : 'شروع آزمایش میکروفن'}</button>
      ${voiceTestHtml()}
    </div>
    <button class="s-row" data-action="voiceDiag">
      <span class="s-ic">${icon('settings', 17)}</span>
      <span class="s-main"><span class="t1">جزئیات فنی دستگاه</span><span class="t2">${VOICE.showDiag ? 'بستن مشخصات مرورگر و مدل' : 'نمایش وضعیت مرورگر، حافظه و مدل صدا'}</span></span>
      <span class="s-chev" style="transform:${VOICE.showDiag ? 'rotate(90deg)' : 'scaleX(-1)'}">${icon('back', 14)}</span>
    </button>`;
  if (VOICE.showDiag) out += '<div class="vs-diag-wrap">' + voiceDiagRows().map((r) => `<div class="vs-d"><span>${esc(r[0])}</span><span>${r[2] === null ? '' : voiceYes(r[2])} ${esc(r[1])}</span></div>`).join('') + '</div>';
  out += '</div>';
  return out;
}
function renderVoiceSettings() {
  if (!VOICE.pack.known && !VOICE._checking) { VOICE._checking = true; voicePackCheck().then(() => { VOICE._checking = false; voicePaint(true); }); }
  let out = '<div class="screen">';
  out += `<div style="display:flex;align-items:center;gap:11px;margin:6px 0 4px">${backBtn()}
    <span style="flex:1 1 auto;min-width:0"><span style="display:block;font-size:21px;font-weight:700">تنظیمات میکروفن</span><span style="display:block;font-size:11.5px;color:var(--mut);margin-top:2px">تنظیم نسخهٔ آنلاین و آفلاین، حساسیت و دقت تشخیص</span></span></div>`;
  out += `<div id="voice-settings">${voiceSettingsInner()}</div>`;
  out += '</div>';
  out += renderNav();
  return out;
}
function voicePatchSettings() {
  const box = document.getElementById('voice-settings');
  if (box) {
    const h = voiceSettingsInner();
    if (box.dataset.h !== h) {
      box.innerHTML = h; box.dataset.h = h;
      if (typeof animateSegs === 'function') animateSegs();
      if (typeof a11yStates === 'function') a11yStates();
    }
    return;
  }
  const badge = document.getElementById('vs-summary-badge');
  const sub = document.getElementById('vs-summary-sub');
  if (badge || sub) {
    const info = voiceSummaryInfo();
    if (badge) { badge.textContent = info.badge; badge.className = 's-badge ' + info.badgeCls; }
    if (sub) sub.textContent = info.sub;
  }
}
// What the assistant has learned, and the one question it may ask about slang («۵۰ تومن»)
function assistSettingsHtml() {
  const H = hintsOf();
  const sl = H.slang === 1 || H.slang === 1000 || H.slang === 1000000 ? H.slang : null;
  const learned = Object.keys(H.pt).length + Object.keys(H.cat).length;
  const opt = (v, l) => `<button class="chip${sl === v ? ' on' : ''}" style="flex:1 1 0;text-align:center" data-action="slangSet" data-value="${v == null ? '' : v}">${l}</button>`;
  return `<div class="section-label">دستیار دفتر</div><div class="s-group vs-card">
    <div class="vs-pad">
      <div class="s-row-top"><span class="s-ic pri">${icon('spark', 18)}</span><span class="s-main"><span class="t1">وقتی می‌گویید «۵۰ تومن»</span><span class="t2">مبلغ‌هایی که «تومن» بدون هزار و میلیون می‌گویید</span></span></div>
      <div class="vs-seg" style="flex-wrap:wrap">${opt(null, 'هر بار بپرس')}${opt(1, '۵۰ تومان')}${opt(1000, '۵۰ هزار')}${opt(1000000, '۵۰ میلیون')}</div>
    </div>
    <div class="s-row">
      <span class="s-ic blu">${icon('history', 18)}</span>
      <span class="s-main"><span class="t1">چیزهایی که یاد گرفته‌ام</span><span class="t2">${faDigits(learned)} مورد؛ دستهٔ هر طرف حساب، مبلغ و یادداشت معمولش</span></span>
      <button class="chip sm" data-action="assistForget"${learned || H.slang ? '' : ' disabled'}>فراموش کن</button>
    </div>
  </div>`;
}

/* ---- the microphone test: does sound arrive, is it loud enough, does the model understand it, how fast ---- */
async function voiceSelfTest() {
  if (VOICE.test && VOICE.test.running) return;
  if (VOICE.session) voiceCancel();
  const env = voiceEnv();
  const T = VOICE.test = { running: true, phase: 'mic', steps: [], level: 0, peak: 0 };
  const add = (ok, label, detail) => { T.steps.push({ ok, label, detail: detail || '' }); voicePaint(true); };
  const cap = { ac: null, stream: null, src: null, proc: null, mute: null };
  const chunks = [];
  let rate = 16000;
  voicePaint(true);
  try {
    if (!env.secure) throw voiceErr('insecure');
    if (!env.media) throw voiceErr('insecure');
    if (!env.ac) throw voiceErr('noaudio');
    // the context and the permission request are created right inside the tap (iOS insists)
    cap.ac = new (window.AudioContext || window.webkitAudioContext)();
    if (cap.ac.resume) cap.ac.resume().catch(() => {});
    rate = Math.round(cap.ac.sampleRate);
    add(true, 'موتور صدای مرورگر ساخته شد', faDigits(rate) + ' هرتز');
    try { cap.stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } }); }
    catch (e) { throw voiceErr(e && (e.name === 'NotAllowedError' || e.name === 'SecurityError') ? 'denied' : 'nomic', e && e.message); }
    add(true, 'اجازهٔ میکروفن داده شد', '');
    if (!(await voiceStartAudio(cap.ac))) throw voiceErr('noaudio');
    cap.src = cap.ac.createMediaStreamSource(cap.stream);
    cap.proc = cap.ac.createScriptProcessor(4096, 1, 1);
    cap.mute = cap.ac.createGain(); cap.mute.gain.value = 0;
    let lastPaint = 0;
    cap.proc.onaudioprocess = (e) => {
      const d = e.inputBuffer.getChannelData(0);
      const c = new Float32Array(d.length); c.set(d);
      chunks.push(c);
      let sum = 0;
      for (let i = 0; i < c.length; i++) sum += c[i] * c[i];
      const rms = Math.sqrt(sum / c.length);
      T.peak = Math.max(T.peak, rms); T.level = Math.min(1, rms * 9);
      const now = Date.now();
      if (now - lastPaint > 70) { lastPaint = now; const b = document.getElementById('voice-settings'); if (b) b.style.setProperty('--lvl', T.level.toFixed(2)); }
    };
    cap.src.connect(cap.proc); cap.proc.connect(cap.mute); cap.mute.connect(cap.ac.destination);
    T.phase = 'record'; voicePaint(true);
    await new Promise((r) => setTimeout(r, 4500));
    const secs = chunks.length * 4096 / rate;
    voiceRelCapture(cap);
    add(chunks.length > 0, 'صدا به برنامه می‌رسد', chunks.length ? faDigits(chunks.length) + ' قطعه ≈ ' + voiceDec(secs) + ' ثانیه' : 'هیچ صدایی نرسید؛ میکروفن را با برنامهٔ دیگری امتحان کنید');
    add(T.peak > 0.02, T.peak > 0.02 ? 'صدای شما شنیده شد' : 'صدای شما خیلی ضعیف بود', 'بیشترین بلندی: ' + faDigits(Math.round(Math.min(1, T.peak * 3) * 100)) + '٪' + (T.peak > 0.02 ? '' : ' — نزدیک‌تر و بلندتر بگویید'));
    if (!env.wasm || !env.worker) { add(false, 'موتور آفلاین اجرا نمی‌شود', VOICE_MSG.nowasm); return; }
    if (!VOICE.pack.known) await voicePackCheck();
    if (!VOICE.pack.installed) { add(null, 'تشخیص آفلاین آزموده نشد', 'اول بستهٔ صدا را دانلود کنید'); return; }
    T.phase = 'load'; voicePaint(true);
    const wasReady = VOICE.ready;
    await voiceLoad();
    add(true, wasReady ? 'مدل صدا از قبل آماده بود' : 'مدل صدا بارگذاری شد', wasReady ? '' : voiceDec(VOICE.loadMs / 1000) + ' ثانیه · حافظه ' + mb(VOICE.heap) + ' مگابایت');
    T.phase = 'decode'; voicePaint(true);
    const id = 'test-' + Date.now();
    VOICE.testRec = { id, msgs: [] };
    VOICE.worker.postMessage({ cmd: 'rec', id, rate, words: true });
    await voiceWait('rec', (m) => m.id === id, 30000);
    const t0 = Date.now();
    chunks.forEach((c) => { const cc = c.slice(); VOICE.worker.postMessage({ cmd: 'audio', id, data: cc.buffer }, [cc.buffer]); });
    VOICE.worker.postMessage({ cmd: 'final', id });
    await voiceWait('final', (m) => m.id === id, 90000);
    const ms = Date.now() - t0;
    const heard = VOICE.testRec.msgs.filter((m) => m.ev === 'result' || m.ev === 'final').map((m) => voiceClean(m.result && m.result.text)).filter(Boolean).join(' ');
    VOICE.worker.postMessage({ cmd: 'free', id });
    VOICE.testRec = null;
    T.text = heard;
    add(!!heard, heard ? 'این را شنیدم' : 'چیزی تشخیص داده نشد', heard || 'با صدای واضح‌تر و نزدیک‌تر دوباره امتحان کنید');
    add(ms < secs * 1000 * 1.5, 'سرعت تشخیص', voiceDec(ms / 1000) + ' ثانیه برای ' + voiceDec(secs) + ' ثانیه صدا');
    voiceRelease();
  } catch (e) {
    add(false, e && e.message ? e.message : 'آزمایش ناموفق بود', e && e.detail ? String(e.detail) : '');
  } finally {
    voiceRelCapture(cap);
    VOICE.testRec = null;
    T.running = false; T.phase = 'done';
    voicePaint(true);
  }
}
