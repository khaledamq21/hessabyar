/* دفتر حساب — Voice: Hybrid AI (Online Cloud Gemini + Strengthened Offline Vosk WASM).
   Unified 16 kHz anti-aliased capture works across iPhone/iPad Safari (PWA), Android, and Desktop:
   - Online: streams captured 16 kHz mono WAV + context hints to /api/voice/transcribe (gemini-3.5-transcribe),
     with browser SpeechRecognition fallback when server AI is unconfigured on supported browsers.
   - Offline: Vosk WebAssembly with Dual Recognizer (contextual grammar + open N-best), FindWord vocab check,
     pre-roll ring buffer, trailing silence padding, and Persian ASR phonetic repair.
   Classic script sharing one global scope with the other files in js/ (loaded in order by index.html). */
'use strict';

/* ============================== what we know about this device ============================== */
const VOICE_CACHE = 'daftar-voice-fa-v1';
const VOICE_DIR = 'voice/';
const VOICE_FLAG = 'daftar-voice-loading';
const voiceUrl = (p) => new URL(VOICE_DIR + p, document.baseURI).href;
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
  cloud: { checked: false, available: false, checking: false, model: 'gemini-3.5-transcribe' },
  vocabMap: {}, vocabCan: null,
  hasLocal: null,
  session: null, idle: null, crashed: false, used: false, test: null, seq: 0, preferOffline: false, showDiag: false, testRec: null, noNative: false,
  _holdAt: 0, _holdActive: false, _suppressClickUntil: 0
};
const voiceSR = () => (typeof window !== 'undefined' ? (window.SpeechRecognition || window.webkitSpeechRecognition) : null);

async function voiceStartAudio(ac, ms) {
  if (!ac) return false;
  try {
    if (ac.state !== 'running' && ac.resume) await Promise.race([ac.resume().catch(() => {}), new Promise((r) => setTimeout(r, ms || 1500))]);
  } catch (e) { /* ignore */ }
  return ac.state === 'running';
}
function voiceEnv() {
  const nav = typeof navigator !== 'undefined' ? navigator : {};
  const win = typeof window !== 'undefined' ? window : {};
  return {
    ios: typeof isIOS === 'function' && isIOS(), standalone: typeof isStandalone === 'function' && isStandalone(),
    secure: win.isSecureContext !== false, media: !!(nav.mediaDevices && nav.mediaDevices.getUserMedia),
    sr: !!voiceSR(), wasm: typeof WebAssembly === 'object' && typeof WebAssembly.instantiate === 'function',
    cache: typeof caches !== 'undefined' && 'caches' in win,
    ac: !!(win.AudioContext || win.webkitAudioContext), worker: typeof Worker === 'function'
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
  net: 'ارتباط شبکه برقرار نشد یا قطع شد.',
  hash: 'فایل دانلودشده سالم نبود؛ دوباره امتحان کنید.',
  nospeech: 'صدایی نشنیدم؛ دوباره امتحان کنید.',
  unclear: 'خوب متوجه نشدم؛ دوباره بگویید یا بنویسید.',
  offline: 'برای تشخیص آنلاین اینترنت لازم است.',
  nocloud: 'سرویس هوش مصنوعی آنلاین روی سرور فعال نیست؛ از حالت آفلاین استفاده کنید یا تنظیمات سرور را بررسی کنید.',
  noinet: 'برای دانلود بستهٔ صدا اینترنت لازم است؛ وقتی وصل شدید دوباره بزنید.',
  lang: 'این مرورگر گفتار فارسی را نمی‌فهمد.',
  busy: 'میکروفن الان در دسترس نیست.'
};
const voiceErr = (code, detail) => { const e = new Error(VOICE_MSG[code] || String(detail || code)); e.code = code; e.detail = detail; return e; };
function voiceLog(...a) { try { if (typeof window !== 'undefined' && window.__voiceDebug) console.log('[voice]', ...a); } catch (e) { /* ignore */ } }

/* ============================== 16 kHz DSP, Pre-Roll, WAV & Cloud Health ============================== */
function voiceDownsample16k(input, srcRate) {
  const len = input ? input.length : 0;
  if (!len) return new Float32Array(0);
  // 1. Remove DC offset so microphone electrical bias does not inflate RMS or skew MFCCs
  let mean = 0;
  for (let i = 0; i < len; i++) mean += input[i];
  mean /= len;

  const rate = srcRate || 16000;
  if (Math.abs(rate - 16000) < 100) {
    const out = new Float32Array(len);
    for (let i = 0; i < len; i++) {
      const v = input[i] - mean;
      out[i] = v > 1 ? 1 : v < -1 ? -1 : v;
    }
    return out;
  }

  // 2. Anti-alias moving-average pre-filter before decimation/interpolation to 16 kHz
  const ratio = rate / 16000;
  const outLen = Math.max(1, Math.round(len / ratio));
  const out = new Float32Array(outLen);
  const rad = ratio > 1.2 ? Math.max(1, Math.floor(ratio * 0.5)) : 0;
  for (let i = 0; i < outLen; i++) {
    const pos = i * ratio;
    let val;
    if (rad > 0) {
      const center = Math.round(pos);
      const a = Math.max(0, center - rad);
      const b = Math.min(len - 1, center + rad);
      let acc = 0;
      for (let k = a; k <= b; k++) acc += input[k] - mean;
      val = acc / (b - a + 1);
    } else {
      const idx = Math.floor(pos);
      const frac = pos - idx;
      const v0 = (input[idx] || 0) - mean;
      const v1 = (input[Math.min(len - 1, idx + 1)] || 0) - mean;
      val = v0 + (v1 - v0) * frac;
    }
    out[i] = val > 1 ? 1 : val < -1 ? -1 : val;
  }
  return out;
}

function voiceSilence16k(ms) {
  const samples = Math.max(0, Math.round(16000 * (ms || 400) / 1000));
  return new Float32Array(samples);
}

function voiceEncodeWav(chunks16k, sampleRate) {
  const sr = sampleRate || 16000;
  const list = Array.isArray(chunks16k) ? chunks16k : [chunks16k];
  let totalSamples = 0;
  for (let i = 0; i < list.length; i++) {
    if (list[i]) totalSamples += list[i].length;
  }
  const dataBytes = totalSamples * 2;
  const buf = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buf);
  const writeStr = (off, str) => { for (let i = 0; i < str.length; i++) view.setUint8(off + i, str.charCodeAt(i)); };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true);  // PCM format
  view.setUint16(22, 1, true);  // mono
  view.setUint32(24, sr, true);
  view.setUint32(28, sr * 2, true); // byte rate
  view.setUint16(32, 2, true);  // block align
  view.setUint16(34, 16, true); // bits per sample
  writeStr(36, 'data');
  view.setUint32(40, dataBytes, true);

  let offset = 44;
  for (let c = 0; c < list.length; c++) {
    const ch = list[c];
    if (!ch) continue;
    for (let i = 0; i < ch.length; i++) {
      let s = ch[i];
      if (s > 1) s = 1;
      else if (s < -1) s = -1;
      view.setInt16(offset, s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff), true);
      offset += 2;
    }
  }
  return buf;
}

function voiceArrayBufToBase64(buf) {
  const bytes = new Uint8Array(buf);
  const chunkSize = 0x8000;
  let bin = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const sub = bytes.subarray(i, i + chunkSize);
    bin += String.fromCharCode.apply(null, sub);
  }
  return btoa(bin);
}

async function voiceCloudCheck(force) {
  if (typeof fetch !== 'function') return VOICE.cloud;
  if (VOICE.cloud.checking && !force) return VOICE.cloud;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    VOICE.cloud.checked = true;
    VOICE.cloud.available = false;
    return VOICE.cloud;
  }
  VOICE.cloud.checking = true;
  try {
    const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    const t = ctrl ? setTimeout(() => ctrl.abort(), 3500) : null;
    const res = await fetch('/api/voice/health', { cache: 'no-store', signal: ctrl ? ctrl.signal : undefined });
    if (t) clearTimeout(t);
    if (res.ok) {
      const data = await res.json();
      VOICE.cloud.available = !!(data && data.available);
      if (data && data.model) VOICE.cloud.model = data.model;
    } else {
      VOICE.cloud.available = false;
    }
    VOICE.cloud.checked = true;
  } catch (e) {
    VOICE.cloud.available = false;
    VOICE.cloud.checked = true;
  } finally {
    VOICE.cloud.checking = false;
    voicePaint(true);
  }
  return VOICE.cloud;
}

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
  if (typeof caches === 'undefined') { VOICE.pack = { known: true, installed: false, unsupported: true, bytes: 0 }; return VOICE.pack; }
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
    if (!(typeof crypto !== 'undefined' && crypto.subtle && crypto.subtle.digest)) return null;
    const d = new Uint8Array(await crypto.subtle.digest('SHA-256', u8));
    let h = '';
    for (let i = 0; i < d.length; i++) h += (d[i] < 16 ? '0' : '') + d[i].toString(16);
    return h;
  } catch (e) { return null; }
}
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
async function voicePackDownload(opt) {
  opt = opt || {};
  const D = VOICE.dl;
  if (D.active) return false;
  Object.assign(D, { active: true, pct: 0, msg: 'آماده‌سازی دانلود…', err: '', detail: '', cancel: false, mirror: !!opt.mirror });
  voicePaint(true);
  let wake = null;
  try { if (navigator.wakeLock && navigator.wakeLock.request) wake = await navigator.wakeLock.request('screen'); } catch (e) { wake = null; }
  const unwake = () => { try { if (wake && wake.release) wake.release(); } catch (e) { /* ignore */ } wake = null; };
  try {
    if (typeof caches === 'undefined') throw voiceErr('nopack', 'no Cache Storage');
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
  try { if (typeof caches !== 'undefined') await caches.delete(VOICE_CACHE); } catch (e) { /* ignore */ }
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
    const fail = VOICE.waiters.splice(0, VOICE.waiters.length);
    fail.forEach((w) => { clearTimeout(w.t); w.reject(voiceErr('load', m.error)); });
    if (VOICE.session && VOICE.session.engine === 'offline') voiceSessionFail(voiceErr('load', m.error));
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
  VOICE.vocabMap = {}; VOICE.vocabCan = null;
  VOICE.waiters.splice(0, VOICE.waiters.length).forEach((w) => { clearTimeout(w.t); w.reject(voiceErr('load', 'terminated')); });
}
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
    VOICE.vocabMap = {}; VOICE.vocabCan = null;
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
function voiceRelease(delay) {
  if (!VOICE.worker || VOICE.idle) return;
  VOICE.idle = setTimeout(() => { if (!VOICE.session) voiceTerminate(); }, delay == null ? 45000 : delay);
}
function voiceKeep() { if (VOICE.idle) { clearTimeout(VOICE.idle); VOICE.idle = null; } }
const voiceIdleMs = () => (voiceEnv().ios ? 60000 : 180000);
function voiceCrashCheck() {
  try {
    if (localStorage.getItem(VOICE_FLAG)) {
      VOICE.crashed = true; localStorage.removeItem(VOICE_FLAG);
      localStorage.setItem('daftar-voice-crashes', String((+localStorage.getItem('daftar-voice-crashes') || 0) + 1));
    }
  } catch (e) { /* ignore */ }
}

// Check which custom/context words actually exist in the loaded Vosk graph before building an FST grammar
async function voiceFilterGrammar(words) {
  if (!Array.isArray(words) || !words.length) return null;
  if (!VOICE.worker || !VOICE.ready) return words;
  if (VOICE.vocabCan === false) return words;

  const missing = [];
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (!w || w === '[unk]') continue;
    if (VOICE.vocabMap[w] === undefined && missing.indexOf(w) === -1) missing.push(w);
  }
  if (missing.length) {
    try {
      const id = 'has-' + (++VOICE.seq);
      VOICE.worker.postMessage({ cmd: 'has', id, words: missing });
      const res = await voiceWait('has', (m) => m.id === id, 5000);
      VOICE.vocabCan = !!res.can;
      if (res.can) {
        const knownSet = {};
        (res.known || []).forEach((w) => { knownSet[w] = true; });
        missing.forEach((w) => { VOICE.vocabMap[w] = !!knownSet[w]; });
      }
    } catch (e) {
      return words;
    }
  }
  if (VOICE.vocabCan === false) return words;
  const out = [];
  const seen = {};
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (!w || seen[w]) continue;
    if (w === '[unk]' || VOICE.vocabMap[w]) { seen[w] = 1; out.push(w); }
  }
  if (out.indexOf('[unk]') < 0) out.push('[unk]');
  return out.length >= 3 ? out : null;
}

/* ============================== what to listen for: dual-recognizer + N-best ============================== */
const VOICE_YESNO = ['بله', 'بلی', 'آره', 'اره', 'نه', 'نخیر', 'خیر', 'باشه', 'درسته', 'لغو', 'انصراف', 'ثبت', 'کن', 'تایید', 'اوکی', 'حتما', '[unk]'];
const VOICE_TYPE = ['دریافت', 'پرداخت', 'فروش', 'سود', 'واریز', 'برداشت', 'گرفتم', 'دادم', 'خریدم', 'فروختم', 'کردم', 'لغو', 'نه', '[unk]'];
const VOICE_PAID = ['نقد', 'نقدی', 'نسیه', 'اعتباری', 'قسطی', 'چکی', 'بله', 'نه', 'لغو', '[unk]'];
const VOICE_DATEW = ['امروز', 'دیروز', 'پریروز', 'فردا', 'روز', 'پیش', 'قبل', 'هفته', 'ماه', 'اول', 'آخر', 'شنبه', 'یکشنبه', 'دوشنبه', 'سه‌شنبه', 'چهارشنبه', 'پنجشنبه', 'جمعه', 'لغو', '[unk]'];

function voiceContext() {
  const S = state.smart, f = S.flow, ask = S.ask;
  const step = f && f.step;
  const ctx = typeof assistCtx === 'function' ? assistCtx() : { parties: [], others: [], cards: [] };
  const numbers = () => nluVocab('amount', ctx).concat(['[unk]']);
  const both = (kind, expect, hint, grammar, gAlts) => ({
    kind, expect, hint,
    recs: [{ grammar, alts: gAlts || 4 }, { grammar: null, alts: 5 }]
  });
  if (ask && ask.kind === 'delete') return both('yesno', 'yesno', 'بگویید «بله» یا «نه»…', VOICE_YESNO);
  switch (step) {
    case 'amount': case 'cost': case 'field:amount': case 'field:cost': case 'amountpick':
      return both('amount', 'amount', 'مبلغ را بگویید…', numbers());
    case 'party': case 'field:party':
      return both('party', 'party', 'نام طرف حساب را بگویید…', nluVocab('party', Object.assign({}, ctx, { parties: (ctx.parties || []).concat(ctx.others || []) })).concat(['[unk]']));
    case 'partypick': {
      const d = curDraft();
      const w = []; ((d && d.partyAmbiguous) || []).forEach((p) => nluNorm(p.name).split(/\s+/).forEach((x) => { if (w.indexOf(x) < 0) w.push(x); }));
      return both('pick', null, 'کدام یک؟', w.concat(['اول', 'دوم', 'سوم', 'یک', 'دو', 'سه', '[unk]']));
    }
    case 'paid': return both('paid', 'paid', 'نقد یا نسیه؟', VOICE_PAID);
    case 'type': return both('type', 'type', 'دریافت بود یا پرداخت؟', VOICE_TYPE);
    case 'partyother': return both('yesno', 'yesno', 'بگویید «بله» یا «نه»…', VOICE_YESNO);
    case 'field:date': return both('date', 'date', 'تاریخ را بگویید…', nluVocab('amount', ctx).concat(VOICE_DATEW, typeof JMONTHS !== 'undefined' ? JMONTHS : []));
    case 'confirm': return both('free', null, 'بگویید «ثبت کن» یا چیزی را که باید عوض شود…', nluVocab('free', ctx), 3);
    default: return both('free', null, 'بگویید چه اتفاقی افتاد…', nluVocab('free', ctx), 3);
  }
}

function voiceClean(t) {
  return String(t || '').replace(/\[unk\]/g, ' ').replace(/\s+/g, ' ').trim();
}

// Parse Vosk Result/FinalResult whether SetMaxAlternatives produced {alternatives:[...]} or classic {text, result:[...]}
function voiceResultAlts(res) {
  if (!res) return [];
  const wordAvg = (words) => {
    if (!Array.isArray(words) || !words.length) return null;
    let sum = 0;
    for (let i = 0; i < words.length; i++) sum += (words[i] && words[i].conf != null ? words[i].conf : 1);
    return sum / words.length;
  };
  if (Array.isArray(res.alternatives) && res.alternatives.length) {
    const out = [];
    for (let i = 0; i < res.alternatives.length; i++) {
      const a = res.alternatives[i] || {};
      const raw = String(a.text || '');
      const text = voiceClean(raw);
      if (!text) continue;
      out.push({
        raw,
        text,
        unk: raw.indexOf('[unk]') > -1,
        conf: wordAvg(a.result),
        rank: i
      });
    }
    return out;
  }
  const raw = String(res.text || '');
  const text = voiceClean(raw);
  if (!text) return [];
  return [{ raw, text, unk: raw.indexOf('[unk]') > -1, conf: wordAvg(res.result), rank: 0 }];
}

// Combine per-segment alternatives into distinct sentence hypotheses for semantic+acoustic ranking
function voiceBuildHypotheses(segments) {
  if (!segments || !segments.length) return [];
  let hyps = [{ text: '', raw: '', confSum: 0, confN: 0, unk: false, rankSum: 0 }];
  for (let s = 0; s < segments.length; s++) {
    const alts = (segments[s] || []).slice(0, s === 0 && segments.length === 1 ? 5 : 2);
    if (!alts.length) continue;
    const next = [];
    for (let h = 0; h < hyps.length; h++) {
      for (let a = 0; a < alts.length; a++) {
        const cur = hyps[h], alt = alts[a];
        next.push({
          text: (cur.text ? cur.text + ' ' : '') + alt.text,
          raw: (cur.raw ? cur.raw + ' ' : '') + alt.raw,
          confSum: cur.confSum + (alt.conf == null ? 0 : alt.conf),
          confN: cur.confN + (alt.conf == null ? 0 : 1),
          unk: cur.unk || alt.unk,
          rankSum: cur.rankSum + alt.rank
        });
      }
    }
    hyps = next.slice(0, 8);
  }
  const seen = {};
  return hyps.filter((h) => {
    const t = h.text.trim();
    if (!t || seen[t]) return false;
    seen[t] = 1;
    return true;
  }).map((h) => ({
    text: h.text.trim(),
    raw: h.raw.trim(),
    unk: h.unk,
    conf: h.confN ? h.confSum / h.confN : null,
    rank: h.rankSum
  }));
}

function voicePickText(sess) {
  const info = sess.ctxInfo || { kind: 'free', expect: null, recs: [{ grammar: null }] };
  const cfg = voiceMicConfig();
  let ctx = {};
  try { ctx = typeof assistCtx === 'function' ? assistCtx() : {}; } catch (e) { ctx = {}; }

  const recBest = sess.recs.map((r) => {
    const hyps = (r.segments && r.segments.length) ? voiceBuildHypotheses(r.segments) : [];
    if (!hyps.length && r.texts && r.texts.length) {
      const raw = r.texts.join(' ');
      const clean = voiceClean(raw);
      if (clean) hyps.push({ raw, text: clean, unk: raw.indexOf('[unk]') > -1, conf: r.confs.length ? r.confs.reduce((a, b) => a + b, 0) / r.confs.length : null, rank: 0 });
    }
    if (!hyps.length) return { raw: '', text: '', unk: false, conf: null, nlu: { text: '', score: -10, valid: false, exactParty: false }, hyps: [] };

    let chosen = null;
    for (let i = 0; i < hyps.length; i++) {
      const h = hyps[i];
      const sc = typeof nluVoiceScore === 'function' ? nluVoiceScore(h.text, info, ctx) : { text: h.text, score: 0, valid: false, exactParty: false };
      const total = sc.score + (h.conf == null ? 0.45 : h.conf * 0.8) - h.rank * 0.08 - (h.unk ? 0.35 : 0);
      if (!chosen || total > chosen.total) {
        chosen = Object.assign({}, h, { nlu: sc, total });
      }
    }
    return Object.assign({}, chosen, { hyps });
  });

  if (!recBest.length) return { text: '', conf: null, heard: false };
  const repair = (t) => (typeof nluRepairVoice === 'function' ? nluRepairVoice(t, ctx) : voiceClean(t));
  const parses = (t) => { try { return t && info.expect && typeof nluAnswer === 'function' ? nluAnswer(repair(t), info.expect, ctx) : null; } catch (e) { return null; } };

  const g = recBest[0];
  const free = recBest[1] || { text: '', raw: '', conf: null, unk: false, nlu: { text: '', score: -10, valid: false }, hyps: [] };
  const heard = !!(g.text || free.text);
  const done = (t, conf) => ({ text: repair(t), conf: conf == null ? null : conf, heard });

  // Free-form or fallback single open recognizer: compare grammar-biased & open N-best candidates semantically
  if (info.kind === 'free' || !info.recs[0] || !info.recs[0].grammar) {
    if (!free.text) return done(g.nlu.text || g.text, g.conf);
    if (!g.text) return done(free.nlu.text || free.text, free.conf);
    // If open recognizer found an exact known party or higher semantic validity, prefer open; if grammar avoided phonetic drift without [unk], compare scores
    if (free.nlu.exactParty && !g.nlu.exactParty) return done(free.nlu.text, free.conf);
    if (g.unk && !free.unk && free.nlu.score >= g.nlu.score - 0.3) return done(free.nlu.text, free.conf);
    const winner = free.total >= g.total ? free : g;
    return done(winner.nlu.text || winner.text, winner.conf);
  }

  const gc = g.conf == null ? 0.6 : g.conf;
  const vocab = {};
  (info.recs[0].grammar || []).forEach((w) => { if (w !== '[unk]') vocab[nluFold(w)] = 1; });
  const fw = free.text ? free.text.split(/\s+/) : [];
  const inList = fw.filter((w) => vocab[nluFold(w)]).length;
  const disagree = fw.length >= 2 && inList / fw.length < cfg.disagreeRatio;
  const need = free.text ? (info.kind === 'yesno' ? cfg.needYesFree : cfg.needGrammarFree) : (info.kind === 'yesno' ? cfg.needYesSolo : cfg.needGrammarSolo);
  const gClean = !!g.text && !g.unk && gc >= need && !disagree;

  if (info.kind === 'party') {
    const pf = parses(free.nlu.text || free.text);
    if (pf && pf.party && !pf.party.weak) return done(free.nlu.text || free.text, free.conf);
    if (gClean && gc >= 0.58) {
      if (free.text && (free.conf || 0) >= 0.85 && nluSim(nluFold(free.text), nluFold(g.text)) < 0.6) return done(free.nlu.text || free.text, free.conf);
      return done(g.nlu.text || g.text, g.conf);
    }
    return done(free.nlu.text || free.text || g.nlu.text || g.text, free.conf);
  }
  if (info.kind === 'yesno' && gClean && free.text) {
    const a = parses(g.text), b = parses(free.text);
    if (a && b && a.yes !== undefined && b.yes !== undefined && a.yes !== b.yes) return { text: '', conf: null, heard };
  }
  if (gClean) return done(g.nlu.text || g.text, g.conf);
  if (info.kind === 'pick') return done(free.nlu.text || free.text || g.nlu.text || g.text, free.conf);
  if (free.text && parses(free.nlu.text || free.text)) return done(free.nlu.text || free.text, free.conf);
  if (g.text && !g.unk && parses(g.nlu.text || g.text)) return done(g.nlu.text || g.text, g.conf);
  return { text: '', conf: null, heard };
}

/* ============================== listening: unified 16 kHz PCM capture (Cloud AI + Offline Vosk) ============================== */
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
  sess.recs = [];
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
  say((env.ios ? 'برای تشخیص گفتار آفلاین روی آیفون یک بستهٔ صوتی فارسی لازم است. ' : 'برای شناسایی آفلاین فارسی یک بستهٔ صوتی لازم است. ') + `حدود ${sz} مگابایت است، یک بار دانلود می‌شود و بعد بدون اینترنت روی همین گوشی کار می‌کند.`);
  voiceOfferPackChips();
  voiceV().state = 'idle';
  voicePaint(true);
  if (typeof render === 'function') render();
}

let _voiceStarting = false;
function voiceStartCaptureSession(mode) {
  if (_voiceStarting) return Promise.resolve();
  _voiceStarting = true;
  return voiceStartCaptureNow(mode).then(() => { _voiceStarting = false; }, (e) => { _voiceStarting = false; console.error(e); });
}

async function voiceStartCaptureNow(mode) {
  const env = voiceEnv();
  voiceKeep();
  if (!env.secure || !env.media) { voiceExplain(voiceErr('insecure')); render(); return; }
  if (mode === 'offline' && !env.wasm) { voiceExplain(voiceErr('nowasm')); render(); return; }

  // AudioContext MUST be created synchronously inside the tap gesture on iOS Safari
  let ac = null;
  try { ac = new (window.AudioContext || window.webkitAudioContext)(); if (ac.resume) ac.resume().catch(() => {}); } catch (e) { ac = null; }
  const dropAc = () => { try { if (ac && ac.state !== 'closed') ac.close(); } catch (e) { /* ignore */ } };
  if (!ac) { voiceExplain(voiceErr('noaudio')); render(); return; }

  if (mode === 'offline') {
    if (!VOICE.pack.known) await voicePackCheck();
    if (!VOICE.pack.installed) { dropAc(); if (VOICE.hasLocal === null) await voiceProbeLocal(); voiceOfferPack(); return; }
    if (VOICE.crashed) { dropAc(); VOICE.crashed = false; voiceExplain(voiceErr('crashed')); render(); return; }
  }

  const sess = {
    id: ++VOICE.seq,
    engine: mode, // 'cloud' or 'offline'
    stopMode: voiceMicStopMode(),
    t0: Date.now(),
    ac,
    srcRate: Math.round(ac.sampleRate || 48000),
    stream: null, proc: null, src: null, mute: null,
    pending: [],
    pcm16k: [], pcmSamples: 0,
    preRoll: [], preRollSamples: 0,
    recs: [],
    ready: mode === 'cloud',
    speech: false, speechAt: 0, firstSpeechIdx: -1,
    voiceRun: 0, silentMs: 0, floor: 0, chunks: 0,
    ended: false, stopping: false, done: false,
    ctxInfo: voiceContext(), readyAt: 0
  };
  VOICE.session = sess;
  VOICE.used = true;
  try { localStorage.setItem('daftar-voice-used', '1'); } catch (e) { /* ignore */ }

  const initState = (mode === 'offline' && !VOICE.ready) ? 'preparing' : 'listening';
  voiceSet({ state: initState, partial: '', level: 0, error: '', engine: mode, hint: sess.ctxInfo.hint });

  try {
    sess.stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  } catch (e) {
    voiceSessionFail(voiceErr(e && (e.name === 'NotAllowedError' || e.name === 'SecurityError') ? 'denied' : 'nomic', e && e.message));
    return;
  }
  if (VOICE.session !== sess || sess.ended) { voiceRelCapture(sess); return; }
  if (!(await voiceStartAudio(sess.ac))) { if (VOICE.session === sess && !sess.ended) voiceSessionFail(voiceErr('noaudio')); return; }
  if (VOICE.session !== sess || sess.ended) { voiceRelCapture(sess); return; }
  sess.srcRate = Math.round(sess.ac.sampleRate || sess.srcRate || 48000);

  try {
    sess.src = sess.ac.createMediaStreamSource(sess.stream);
    sess.proc = sess.ac.createScriptProcessor(4096, 1, 1);
    sess.mute = sess.ac.createGain(); sess.mute.gain.value = 0;
    sess.src.connect(sess.proc); sess.proc.connect(sess.mute); sess.mute.connect(sess.ac.destination);
    sess.proc.onaudioprocess = (e) => voiceChunk(sess, e.inputBuffer.getChannelData(0));
    sess.ac.onstatechange = () => { if (sess.ac && sess.ac.state === 'interrupted' && !sess.stopping) voiceStopListening(sess, 'interrupted'); };
  } catch (e) { voiceSessionFail(voiceErr('noaudio', e && e.message)); return; }

  setTimeout(() => { if (VOICE.session === sess && !sess.ended && !sess.stopping && sess.chunks === 0) voiceSessionFail(voiceErr('noaudio')); }, 3000);

  if (mode === 'offline') {
    voiceLoad().then(() => voiceOpenRecs(sess)).catch((e) => { if (VOICE.session === sess) voiceSessionFail(e && e.code ? e : voiceErr('load', e && e.message)); });
  }
}

async function voiceOpenRecs(sess) {
  if (VOICE.session !== sess || sess.ended) return;
  // Filter grammar words through Vosk lexicon first so unknown words do not break FST recognition
  const defs = [];
  for (let i = 0; i < sess.ctxInfo.recs.length; i++) {
    const r = sess.ctxInfo.recs[i];
    let g = r.grammar;
    if (g) g = await voiceFilterGrammar(g);
    if (VOICE.session !== sess || sess.ended) return;
    if (g || !r.grammar) defs.push({ id: 's' + sess.id + '-' + defs.length, grammar: g, alts: r.alts || 4, texts: [], confs: [], segments: [], partial: '', finalDone: false });
  }
  if (!defs.length) defs.push({ id: 's' + sess.id + '-0', grammar: null, alts: 5, texts: [], confs: [], segments: [], partial: '', finalDone: false });
  sess.recs = defs;

  for (let i = 0; i < sess.recs.length; i++) {
    const r = sess.recs[i];
    VOICE.worker.postMessage({
      cmd: 'rec',
      id: r.id,
      rate: 16000,
      grammar: r.grammar ? JSON.stringify(r.grammar) : undefined,
      alts: r.alts || 4,
      words: true
    });
    await voiceWait('rec', (m) => m.id === r.id, 30000);
    if (VOICE.session !== sess || sess.ended) return;
  }
  sess.ready = true; sess.readyAt = Date.now();
  // Feed all 16 kHz chunks captured during model loading (no start-of-sentence clipping)
  for (let i = 0; i < sess.pending.length; i++) voiceFeed(sess, sess.pending[i]);
  sess.pending = [];
  if (!sess.stopping) voiceSet({ state: 'listening' });
  else voiceStopListening(sess, sess.reason || 'stop', true);
}

function voiceFeed(sess, chunk16k) {
  if (!VOICE.worker || !chunk16k || !chunk16k.length) return;
  sess.recs.forEach((r) => { const c = chunk16k.slice(); VOICE.worker.postMessage({ cmd: 'audio', id: r.id, data: c.buffer }, [c.buffer]); });
}

let _voiceLvlAt = 0;
function voiceChunk(sess, input) {
  if (sess.ended || sess.stopping) return;
  const cfg = voiceMicConfig();
  const chunk16k = voiceDownsample16k(input, sess.srcRate);
  let sum = 0;
  for (let i = 0; i < chunk16k.length; i++) sum += chunk16k[i] * chunk16k[i];
  const rms = chunk16k.length ? Math.sqrt(sum / chunk16k.length) : 0;
  const now = Date.now();
  const dur = chunk16k.length / 16000;
  sess.chunks++;

  if (sess.chunks <= 4) sess.floor = sess.floor ? Math.min(sess.floor, rms) : rms;
  const loud = rms > Math.max(cfg.minRms, sess.floor * cfg.floorMult);
  if (loud) {
    sess.voiceRun++;
    if (sess.voiceRun >= cfg.runFrames && !sess.speech) {
      sess.speech = true;
      sess.speechAt = now;
      if (sess.firstSpeechIdx < 0) sess.firstSpeechIdx = Math.max(0, sess.pcm16k.length - 4);
    }
    sess.silentMs = 0;
  } else {
    sess.voiceRun = 0;
    if (sess.speech) sess.silentMs += dur * 1000;
  }

  // Always retain full 16 kHz session PCM (cap ~45s) so cloud or fallback offline always has the full utterance + pre-roll
  if (sess.pcmSamples < 16000 * 45) {
    sess.pcm16k.push(chunk16k);
    sess.pcmSamples += chunk16k.length;
  }

  if (sess.engine === 'offline') {
    if (sess.ready) voiceFeed(sess, chunk16k);
    else sess.pending.push(chunk16k);
  }

  const v = voiceV();
  v.level = Math.min(1, rms * cfg.levelGain);
  if (now - _voiceLvlAt > 70) { _voiceLvlAt = now; voicePaintLevel(); }

  const stopMode = sess.stopMode || 'auto';
  if (stopMode === 'auto') {
    if (sess.speech && sess.silentMs > (sess.endpointSeen ? cfg.endpointMs : cfg.silentMs)) {
      voiceStopListening(sess, 'silence');
    } else if (!sess.speech && now - sess.t0 > 9000) {
      voiceSessionFail(voiceErr('nospeech'));
    } else if ((sess.speech && now - sess.speechAt > 25000) || now - sess.t0 > 40000) {
      voiceStopListening(sess, 'max');
    }
  } else {
    // Manual or Hold-to-Talk: safety ceiling only (~45s)
    if (now - sess.t0 > 45000) voiceStopListening(sess, 'max');
  }
}

function voiceStopListening(sess, reason, again) {
  if (sess.stopping && !again) return;
  sess.stopping = true; sess.reason = reason;
  voiceSet({ state: 'processing', level: 0 });
  voiceRelCapture(sess);

  if (sess.engine === 'cloud') {
    voiceTranscribeCloud(sess);
    return;
  }

  if (!sess.ready) return;
  for (let i = 0; i < sess.pending.length; i++) voiceFeed(sess, sess.pending[i]);
  sess.pending = [];
  // Append 400 ms of trailing silence so Kaldi finalizes end consonants/suffixes cleanly
  voiceFeed(sess, voiceSilence16k(400));
  sess.recs.forEach((r) => VOICE.worker.postMessage({ cmd: 'final', id: r.id }));
  clearTimeout(sess.finalTimer);
  sess.finalTimer = setTimeout(() => voiceSessionDone(sess), 4500);
}

async function voiceTranscribeCloud(sess) {
  if (sess.done || sess.ended) return;
  if (!sess.pcm16k.length) {
    voiceSessionFail(voiceErr('nospeech'));
    return;
  }
  const startIdx = sess.firstSpeechIdx > 0 ? sess.firstSpeechIdx : 0;
  const trimmed = sess.pcm16k.slice(startIdx);
  trimmed.push(voiceSilence16k(250));
  const wav = voiceEncodeWav(trimmed, 16000);
  const audioBase64 = voiceArrayBufToBase64(wav);

  let ctx = {};
  try { ctx = typeof assistCtx === 'function' ? assistCtx() : {}; } catch (e) { ctx = {}; }
  const hints = {
    expect: (sess.ctxInfo && sess.ctxInfo.expect) || (sess.ctxInfo && sess.ctxInfo.kind) || '',
    parties: (ctx.parties || []).filter((p) => p && !p.internal && p.name).slice(0, 45).map((p) => p.name),
    cards: (ctx.cards || []).filter((c) => c && c.bank).slice(0, 15).map((c) => c.bank)
  };

  try {
    const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    const timeout = ctrl ? setTimeout(() => ctrl.abort(), 16000) : null;
    const res = await fetch('/api/voice/transcribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ audioBase64, mimeType: 'audio/wav', hints }),
      signal: ctrl ? ctrl.signal : undefined
    });
    if (timeout) clearTimeout(timeout);
    if (sess.ended || sess.done) return;

    const payload = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (res.status === 503 && payload && payload.error === 'MISSING_API_KEY') {
        VOICE.cloud.checked = true;
        VOICE.cloud.available = false;
      }
      throw voiceErr(res.status === 503 ? 'nocloud' : 'net', (payload && payload.message) || ('HTTP ' + res.status));
    }

    const rawText = String(payload && payload.text ? payload.text : '').trim();
    const repaired = typeof nluRepairVoice === 'function' ? nluRepairVoice(rawText, ctx) : voiceClean(rawText);

    sess.done = true; sess.ended = true;
    if (VOICE.session === sess) VOICE.session = null;
    const v = voiceV();
    v.state = 'idle'; v.partial = ''; v.level = 0;
    voicePaint(true);
    if (!repaired) {
      voiceFlash(VOICE_MSG.nospeech);
      if (typeof render === 'function') render();
      return;
    }
    voiceDeliver(repaired, 0.96);
  } catch (err) {
    if (sess.ended || sess.done) return;
    // Automatic zero-re-speak fallback to Offline Vosk on the already captured 16 kHz PCM buffer!
    const pref = voicePref();
    if (!VOICE.pack.known) await voicePackCheck();
    if (pref === 'auto' && VOICE.pack.installed && voiceEnv().wasm && voiceEnv().worker && !VOICE.crashed) {
      voiceLog('cloud fallback to offline on captured buffer:', err && err.message);
      await voiceDecodeCapturedOffline(sess);
      return;
    }
    voiceSessionFail(err && err.code ? err : voiceErr('net', err && err.message));
  }
}

async function voiceDecodeCapturedOffline(sess) {
  if (sess.done || sess.ended) return;
  sess.engine = 'offline';
  sess.ready = false;
  voiceSet({ state: VOICE.ready ? 'processing' : 'preparing', engine: 'offline', partial: 'جایگزینی خودکار آفلاین…', level: 0 });
  try {
    await voiceLoad();
    if (sess.ended || sess.done) return;
    const defs = [];
    for (let i = 0; i < sess.ctxInfo.recs.length; i++) {
      const r = sess.ctxInfo.recs[i];
      let g = r.grammar;
      if (g) g = await voiceFilterGrammar(g);
      if (sess.ended || sess.done) return;
      if (g || !r.grammar) defs.push({ id: 's' + sess.id + '-fb-' + defs.length, grammar: g, alts: r.alts || 4, texts: [], confs: [], segments: [], partial: '', finalDone: false });
    }
    if (!defs.length) defs.push({ id: 's' + sess.id + '-fb-0', grammar: null, alts: 5, texts: [], confs: [], segments: [], partial: '', finalDone: false });
    sess.recs = defs;
    for (let i = 0; i < sess.recs.length; i++) {
      const r = sess.recs[i];
      VOICE.worker.postMessage({ cmd: 'rec', id: r.id, rate: 16000, grammar: r.grammar ? JSON.stringify(r.grammar) : undefined, alts: r.alts || 4, words: true });
      await voiceWait('rec', (m) => m.id === r.id, 30000);
      if (sess.ended || sess.done) return;
    }
    sess.ready = true;
    for (let i = 0; i < sess.pcm16k.length; i++) voiceFeed(sess, sess.pcm16k[i]);
    voiceFeed(sess, voiceSilence16k(400));
    sess.recs.forEach((r) => VOICE.worker.postMessage({ cmd: 'final', id: r.id }));
    clearTimeout(sess.finalTimer);
    sess.finalTimer = setTimeout(() => voiceSessionDone(sess), 4500);
  } catch (e) {
    voiceSessionFail(e && e.code ? e : voiceErr('load', e && e.message));
  }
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
    const alts = voiceResultAlts(m.result);
    if (alts.length) {
      r.segments.push(alts);
      r.texts.push(alts[0].text);
      if (alts[0].conf !== null) r.confs.push(alts[0].conf);
    }
    if (m.ev === 'final') {
      r.finalDone = true;
      if (sess.recs.every((x) => x.finalDone)) voiceSessionDone(sess);
    } else if (alts.length) {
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

/* ============================== engine config & browser SR fallback ============================== */
const voicePref = () => (typeof state !== 'undefined' && state.hints && state.hints.engine) || 'auto';
const voiceMicSens = () => (typeof state !== 'undefined' && state.hints && ['low', 'normal', 'high'].indexOf(state.hints.micSens) > -1 ? state.hints.micSens : 'normal');
const voiceMicPause = () => (typeof state !== 'undefined' && state.hints && ['fast', 'normal', 'long'].indexOf(state.hints.micPause) > -1 ? state.hints.micPause : 'normal');
const voiceMicAcc = () => (typeof state !== 'undefined' && state.hints && ['fast', 'balanced', 'strict'].indexOf(state.hints.micAcc) > -1 ? state.hints.micAcc : 'balanced');
const voiceMicStopMode = () => (typeof state !== 'undefined' && state.hints && ['auto', 'manual', 'hold'].indexOf(state.hints.micStopMode) > -1 ? state.hints.micStopMode : 'auto');

function voiceMicConfig() {
  const s = voiceMicSens(), p = voiceMicPause(), a = voiceMicAcc();
  const sens = s === 'high' ? { minRms: 0.0055, floorMult: 2.1, runFrames: 2, levelGain: 13 }
    : s === 'low' ? { minRms: 0.022, floorMult: 4.5, runFrames: 3, levelGain: 7 }
    : { minRms: 0.010, floorMult: 3.0, runFrames: 2, levelGain: 9.5 };
  const pause = p === 'fast' ? { endpointMs: 650, silentMs: 1150 }
    : p === 'long' ? { endpointMs: 1450, silentMs: 2600 }
    : { endpointMs: 950, silentMs: 1900 };
  const acc = a === 'fast' ? { holdConf: 0.28, disagreeRatio: 0.25, needYesFree: 0.58, needGrammarFree: 0.44, needYesSolo: 0.72, needGrammarSolo: 0.62 }
    : a === 'strict' ? { holdConf: 0.62, disagreeRatio: 0.45, needYesFree: 0.78, needGrammarFree: 0.68, needYesSolo: 0.90, needGrammarSolo: 0.84 }
    : { holdConf: 0.42, disagreeRatio: 0.34, needYesFree: 0.70, needGrammarFree: 0.55, needYesSolo: 0.85, needGrammarSolo: 0.75 };
  return Object.assign({}, sens, pause, acc);
}

// Returns 'cloud' (Gemini 16kHz WAV, works on iPhone too!), 'sr' (browser Web Speech), or 'offline' (Vosk WASM)
function voiceEngine() {
  const env = voiceEnv();
  const pref = voicePref();
  const onlineNet = typeof navigator === 'undefined' || navigator.onLine !== false;
  let nolang = false;
  try { nolang = localStorage.getItem('daftar-voice-nolang') === '1'; } catch (e) { /* ignore */ }

  if (pref === 'offline') return 'offline';
  if (pref === 'online') {
    if (VOICE.cloud.available || !VOICE.cloud.checked) return 'cloud';
    if (env.sr && !env.ios && !nolang) return 'sr';
    return 'cloud';
  }
  // auto
  if (onlineNet && !VOICE.preferOffline) {
    if (VOICE.cloud.available) return 'cloud';
    if (!VOICE.cloud.checked) return 'cloud';
    if (env.sr && !env.ios && !nolang) return 'sr';
  }
  return 'offline';
}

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
  } catch (e) { /* ignore */ }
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
    VOICE.preferOffline = true;
    if (code === 'lang') { try { localStorage.setItem('daftar-voice-nolang', '1'); } catch (e) { /* ignore */ } }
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
function voiceStartSR() {
  const SR = voiceSR();
  const env = voiceEnv();
  if (!SR) { VOICE.preferOffline = true; voiceExplain(voiceErr('lang')); render(); return; }
  if (!env.secure) { voiceExplain(voiceErr('insecure')); render(); return; }
  const sess = { id: ++VOICE.seq, engine: 'sr', t0: Date.now(), rec: null, ended: false, stopping: false, done: false, results: null, ctxInfo: voiceContext(), err: '', gotSpeech: false };
  VOICE.session = sess;
  VOICE.used = true;
  voiceSet({ state: 'preparing', partial: '', level: 0, error: '', engine: 'sr', hint: sess.ctxInfo.hint });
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
    if (err === 'service-not-allowed' || err === 'language-not-supported') return voiceOnlineFail(sess, 'lang');
    if (err === 'network') return voiceOnlineFail(sess, 'net');
    if (err === 'audio-capture') return voiceOnlineFail(sess, 'nomic');
    if (err === 'aborted') return voiceOnlineFail(sess, 'aborted');
    if (text) return voiceOnlineDone(sess, text);
    return voiceOnlineFail(sess, Date.now() - sess.t0 < 700 && !sess.gotSpeech && !err ? 'lang' : 'nospeech');
  };
  try { rec.start(); } catch (e) { voiceOnlineFail(sess, 'lang'); return; }
}
function voiceOnlineDone(sess, text) {
  if (sess.done) return;
  sess.done = true; sess.ended = true;
  if (VOICE.session === sess) VOICE.session = null;
  const v = voiceV();
  v.state = 'idle'; v.partial = ''; v.level = 0;
  voicePaint(true);
  let ctx = {};
  try { ctx = typeof assistCtx === 'function' ? assistCtx() : {}; } catch (e) { ctx = {}; }
  const fixed = typeof nluRepairVoice === 'function' ? nluRepairVoice(text, ctx) : text;
  voiceDeliver(fixed, null);
}
function voiceStopOnline(sess) {
  if (sess.stopping) return;
  sess.stopping = true;
  voiceSet({ state: 'processing' });
  try { sess.rec.stop(); } catch (e) { voiceOnlineFail(sess, 'aborted'); return; }
  setTimeout(() => { if (VOICE.session === sess && !sess.done) { try { sess.rec.abort(); } catch (e) { /* ignore */ } setTimeout(() => { if (!sess.done) voiceOnlineFail(sess, 'nospeech'); }, 400); } }, 5000);
}

/* ============================== what was heard goes to the assistant ============================== */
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

/* ============================== cancelling, the button, hold-to-talk, the panel ============================== */
function voiceCancel() {
  const sess = VOICE.session;
  if (!sess) return;
  voiceRelease(voiceIdleMs());
  sess.ended = true; sess.done = true;
  clearTimeout(sess.finalTimer);
  if (sess.engine === 'sr') { try { sess.rec.abort(); } catch (e) { /* ignore */ } }
  else { voiceRelCapture(sess); voiceFreeRecs(sess); }
  VOICE.session = null;
  VOICE._holdActive = false;
  const v = voiceV();
  if (v) { v.state = 'idle'; v.partial = ''; v.level = 0; }
  voicePaint(true);
}
const voiceStop = voiceCancel;

function voiceBeginListening(engOverride) {
  const v = voiceV();
  if (!v) return;
  if (v.state === 'processing') return;
  chatFlush();
  v.error = '';
  const ta = document.getElementById('chat-input');
  if (ta && document.activeElement === ta) ta.blur();
  if (typeof buzz === 'function') buzz(10);
  const eng = engOverride || voiceEngine();
  if (eng === 'sr') voiceStartSR();
  else voiceStartCaptureSession(eng);
}

function voiceToggle() {
  if (Date.now() < VOICE._suppressClickUntil) return;
  const v = voiceV();
  if (!v) return;
  if (VOICE.dl.active) { voicePaint(true); return; }
  const sess = VOICE.session;
  if (sess && !sess.ended) {
    if (v.state === 'processing') return;
    if (sess.engine === 'sr') { voiceStopOnline(sess); return; }
    if (v.state === 'preparing' && !sess.speech && sess.pcmSamples < 8000) { voiceCancel(); return; }
    voiceStopListening(sess, 'stop');
    return;
  }
  voiceBeginListening();
}

function voiceHoldStart() {
  if (voiceMicStopMode() !== 'hold') return;
  const v = voiceV();
  if (!v || v.state === 'processing' || VOICE.dl.active) return;
  if (VOICE.session && !VOICE.session.ended) return;
  VOICE._holdActive = true;
  VOICE._holdAt = Date.now();
  VOICE._suppressClickUntil = Date.now() + 900;
  voiceBeginListening();
}

function voiceHoldEnd(cancelled) {
  if (!VOICE._holdActive) return;
  VOICE._holdActive = false;
  VOICE._suppressClickUntil = Date.now() + 500;
  const sess = VOICE.session;
  if (!sess || sess.ended) return;
  const heldMs = Date.now() - VOICE._holdAt;
  if (cancelled) {
    voiceCancel();
    return;
  }
  if (heldMs < 320 && !sess.speech) {
    voiceCancel();
    voiceFlash('هنگام صحبت انگشت را روی دکمه نگه دارید.');
    return;
  }
  if (sess.engine === 'sr') voiceStopOnline(sess);
  else voiceStopListening(sess, 'hold');
}

function voiceUseOffline() { VOICE.preferOffline = true; voiceToggle(); }
const _vBars = '<i></i><i></i><i></i><i></i><i></i>';
function voicePanelHtml() {
  const v = voiceV() || {};
  const D = VOICE.dl;
  const stopMode = voiceMicStopMode();
  if (D.active) {
    return `<div class="cv-row"><span class="cv-main"><b>${esc(D.msg || 'دانلود بستهٔ صدا…')}</b><small>${D.mirror ? 'از نسخهٔ عمومی مدل' : 'روی همین گوشی ذخیره می‌شود'}؛ صفحه را نبندید.</small></span><button class="chip sm" data-action="chat" data-act="dlcancel">لغو</button></div>
      <div class="cv-bar"><i style="width:${D.pct}%"></i></div>`;
  }
  if (v.state === 'preparing' && v.engine === 'offline') {
    return `<div class="cv-row"><span class="cv-lvl" aria-hidden="true">${_vBars}</span><span class="cv-main"><b>آماده‌سازی صدا… ${faDigits(VOICE.loadPct)}٪</b><small>همین حالا می‌توانید صحبت کنید؛ گفته‌هایتان نگه داشته می‌شود.</small></span><button class="chip sm" data-action="chat" data-act="micstop">تمام</button></div>
      <div class="cv-bar"><i style="width:${VOICE.loadPct}%"></i></div>${v.partial ? `<div class="cv-text">${esc(v.partial)}</div>` : ''}`;
  }
  if (v.state === 'preparing' || v.state === 'listening') {
    const modeSub = stopMode === 'hold' ? 'تا پایان صحبت دکمه را نگه دارید…'
      : stopMode === 'manual' ? 'پس از پایان صحبت دکمهٔ «تمام» را بزنید'
      : (v.hint || '');
    const title = v.engine === 'cloud' ? 'در حال شنیدن… (هوش مصنوعی)' : v.engine === 'sr' ? 'در حال شنیدن… (آنلاین)' : 'در حال شنیدن… (آفلاین)';
    return `<div class="cv-row"><span class="cv-lvl${v.engine === 'sr' ? ' breathe' : ''}" aria-hidden="true">${_vBars}</span><span class="cv-main"><b>${title}</b><small>${esc(modeSub)}</small></span>${stopMode === 'hold' ? '' : '<button class="chip sm on" data-action="chat" data-act="micstop">تمام</button>'}</div>${v.partial ? `<div class="cv-text">${esc(v.partial)}</div>` : ''}`;
  }
  if (v.state === 'processing') {
    const title = v.engine === 'cloud' ? 'در حال پردازش با هوش مصنوعی…' : 'در حال تشخیص…';
    return `<div class="cv-row"><span class="cv-spin" aria-hidden="true"></span><span class="cv-main"><b>${title}</b><small>${esc(v.partial || '')}</small></span></div>`;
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
  const holdMode = voiceMicStopMode() === 'hold';
  mic.classList.toggle('hold-mode', holdMode);
  if (mic.dataset.vs !== st) {
    mic.dataset.vs = st;
    mic.innerHTML = micButtonHtml(st);
    mic.classList.toggle('rec', st === 'listening' || st === 'preparing');
    mic.setAttribute('aria-label', st === 'listening' ? 'پایان گفتن' : st === 'idle' ? (holdMode ? 'نگه دارید و بگویید' : 'گفتن با صدا') : 'در حال آماده‌سازی صدا');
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
      say(VOICE_MSG[D.err] || VOICE_MSG.net);
      setChips([chip('دوباره دانلود', 'voicedl', D.mirror ? 'mirror' : ''), chip('بعداً', 'cancel')]);
    }
  }
  S.scroll = true;
  render();
}
let _warmDone = false;
function voiceWarm() {
  if (_warmDone) return;
  _warmDone = true;
  voiceCloudCheck();
  let used = false, crashes = 0;
  try { used = localStorage.getItem('daftar-voice-used') === '1'; crashes = +localStorage.getItem('daftar-voice-crashes') || 0; } catch (e) { /* ignore */ }
  if (!used || crashes > 0 || VOICE.crashed || voiceEngine() !== 'offline' || voiceEnv().ios) return;
  voicePackCheck().then((p) => { if (p.installed && state.route === 'smart') voiceLoad().then(() => voiceRelease(), () => {}); });
}
function voiceRoute() {
  if (typeof state === 'undefined' || !state) return;
  if (state.route === 'smart' && state.authScreen === 'app') {
    voiceWarm();
  } else {
    _warmDone = false;
    if (VOICE.session) voiceCancel();
    voiceRelease(15000);
    if ((state.route === 'voiceSettings' || state.route === 'settings') && !VOICE.cloud.checked) voiceCloudCheck();
  }
}
if (typeof document !== 'undefined' && document.addEventListener) {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'hidden') return;
    if (VOICE.session) voiceCancel();
    if (voiceEnv().ios) voiceTerminate();
  });
}
if (typeof window !== 'undefined' && window.addEventListener) {
  window.addEventListener('pagehide', () => { if (VOICE.session) voiceCancel(); });
}

/* ============================== settings: «تنظیمات میکروفن», pack, and live hybrid test ============================== */
const VOICE_TEST_PHRASE = 'پانصد هزار تومان از علی گرفتم';
const mb = (n) => faDigits(Math.max(1, Math.round(n / 1e6)));
const voiceDec = (n) => faDigits(n.toFixed(1)).replace('.', '٫');
function voiceYes(ok) { return `<b class="vs-ok ${ok ? 'y' : 'n'}">${ok ? '✓' : '✗'}</b>`; }

function voiceDiagRows() {
  const env = voiceEnv(), P = VOICE.pack;
  const rows = [
    ['هوش مصنوعی آنلاین (سرور)', VOICE.cloud.available ? 'فعال و آماده' : VOICE.cloud.checked ? 'کلید سرور تنظیم نشده' : 'در حال بررسی…', VOICE.cloud.available],
    ['آیفون یا آیپد', env.ios ? 'بله' : 'خیر', null],
    ['نصب‌شده روی صفحهٔ اصلی', env.standalone ? 'بله' : 'خیر', null],
    ['آدرس امن (https)', env.secure ? 'بله' : 'خیر', env.secure],
    ['دسترسی به میکروفن', env.media ? 'هست' : 'نیست', env.media],
    ['تشخیص گفتار خود مرورگر', env.sr ? 'هست' : 'نیست', null],
    ['WebAssembly', env.wasm ? 'هست' : 'نیست', env.wasm],
    ['اجرای پس‌زمینه (Worker)', env.worker ? 'هست' : 'نیست', env.worker],
    ['حافظهٔ ذخیره (Cache)', env.cache ? 'هست' : 'نیست', env.cache],
    ['صدا (AudioContext · 16kHz)', env.ac ? 'هست' : 'نیست', env.ac],
    ['بستهٔ صدای آفلاین', P.installed ? 'نصب‌شده' : 'نصب نیست', P.installed]
  ];
  if (typeof navigator !== 'undefined' && navigator.deviceMemory) rows.push(['حافظهٔ دستگاه', '≈ ' + faDigits(navigator.deviceMemory) + ' گیگابایت', null]);
  if (VOICE.loadMs) rows.push(['آخرین بارگذاری مدل آفلاین', voiceDec(VOICE.loadMs / 1000) + ' ثانیه · حافظه ' + mb(VOICE.heap) + ' مگابایت', null]);
  return rows;
}
function voiceTestHtml() {
  const T = VOICE.test;
  if (!T) return '';
  let out = '<div class="vs-test">';
  if (T.running) {
    const say1 = T.phase === 'record' ? `<div class="vs-say">الان بگویید: <b>«${esc(VOICE_TEST_PHRASE)}»</b></div>` : '';
    const label = { mic: 'در حال گرفتن اجازهٔ میکروفن…', record: 'در حال شنیدن (۴٫۵ ثانیه)…', cloud: 'در حال ارسال به هوش مصنوعی آنلاین…', load: 'در حال آماده‌سازی مدل آفلاین…', decode: 'در حال تشخیص آفلاین…' }[T.phase] || '…';
    out += `<div class="cv-row"><span class="cv-lvl" aria-hidden="true">${_vBars}</span><span class="cv-main"><b>${label}</b></span></div>${say1}`;
  }
  out += T.steps.map((x) => `<div class="vs-step">${x.ok === null ? '<b class="vs-ok">•</b>' : voiceYes(x.ok)}<span><b>${esc(x.label)}</b>${x.detail ? `<small>${esc(x.detail)}</small>` : ''}</span></div>`).join('');
  return out + '</div>';
}

const VOICE_SENS_LBL = { low: 'کم', normal: 'معمول', high: 'زیاد' };
const VOICE_PAUSE_LBL = { fast: 'سریع', normal: 'معمول', long: 'زیاد' };
const VOICE_ACC_LBL = { fast: 'روان', balanced: 'متعادل', strict: 'دقیق' };
const VOICE_STOP_LBL = { auto: 'خودکار', manual: 'دستی', hold: 'نگه‌داشتن' };
const VOICE_PREF_LBL = { auto: 'خودکار (ترکیبی)', offline: 'فقط آفلاین', online: 'فقط آنلاین' };

function voiceSummaryInfo() {
  if (!VOICE.pack.known && !VOICE._checking) { VOICE._checking = true; voicePackCheck().then(() => { VOICE._checking = false; voicePaint(true); }); }
  if (!VOICE.cloud.checked && !VOICE.cloud.checking) voiceCloudCheck();
  const P = VOICE.pack, D = VOICE.dl, pref = voicePref(), eng = voiceEngine();
  const onlineReady = eng === 'cloud' || eng === 'sr';
  const ready = P.installed || (onlineReady && VOICE.cloud.available);
  const badge = D.active ? faDigits(D.pct) + '٪' : (eng === 'cloud' && VOICE.cloud.available ? 'هوش مصنوعی' : P.installed ? 'آماده' : eng === 'sr' ? 'مرورگر' : 'نیاز به بسته');
  const badgeCls = D.active ? 'pri' : (ready ? 'pos' : '');
  const sub = VOICE_PREF_LBL[pref] + ' · ' + VOICE_STOP_LBL[voiceMicStopMode()] + ' · حساسیت ' + VOICE_SENS_LBL[voiceMicSens()];
  return { badge, badgeCls, sub };
}

function voiceSettingsInner() {
  const env = voiceEnv(), P = VOICE.pack, D = VOICE.dl, pref = voicePref();
  const eng = voiceEngine();
  const sens = voiceMicSens(), pause = voiceMicPause(), acc = voiceMicAcc(), stopMode = voiceMicStopMode();
  const isCustomTuning = sens !== 'normal' || pause !== 'normal' || acc !== 'balanced' || stopMode !== 'auto';
  const onlineReady = VOICE.cloud.available || (env.sr && !env.ios);
  const ready = P.installed || onlineReady;

  let heroTitle = 'بستهٔ صدای آفلاین نصب نیست';
  let heroSub = 'برای استفاده بدون اینترنت بستهٔ آفلاین را دانلود کنید';
  if (VOICE.cloud.available && P.installed && pref === 'auto') {
    heroTitle = 'حالت ترکیبی (هوش مصنوعی + آفلاین) آماده است';
    heroSub = 'آنلاین با هوش مصنوعی و در نبود اینترنت به صورت آفلاین روی دستگاه';
  } else if (eng === 'cloud' && VOICE.cloud.available) {
    heroTitle = 'هوش مصنوعی آنلاین فعال است';
    heroSub = 'تشخیص دقیق فارسی روی آیفون و اندروید · نیازمند اینترنت';
  } else if (P.installed) {
    heroTitle = 'میکروفن آفلاین تقویت‌شده آماده است';
    heroSub = 'پردازش کامل روی همین دستگاه · بدون نیاز به اینترنت';
  } else if (eng === 'sr') {
    heroTitle = 'متصل به موتور آنلاین مرورگر';
    heroSub = 'در نبود اینترنت بستهٔ آفلاین لازم است';
  }

  let out = '';
  // Hero status strip (zero-pill typography: clean icon + status hierarchy)
  out += `<div class="vs-hero">
    <span class="s-ic ${ready ? 'pos' : 'pri'}">${icon('mic', 20)}</span>
    <span class="s-main">
      <span class="t1">${esc(heroTitle)}</span>
      <span class="t2">${esc(heroSub)}</span>
    </span>
  </div>`;

  // Group 1: Hybrid engine & Offline pack
  out += `<div class="section-label">موتور و نسخهٔ صوتی</div><div class="s-group vs-card">`;
  out += `<div class="vs-pad">
    <div class="s-row-top">
      <span class="s-ic pri">${icon('spark', 18)}</span>
      <span class="s-main"><span class="t1">نحوهٔ تشخیص گفتار</span><span class="t2">${pref === 'auto' ? 'با اینترنت از هوش مصنوعی دقیق و بدون اینترنت از بستهٔ آفلاین استفاده می‌شود' : pref === 'online' ? 'تشخیص گفتار فقط با اینترنت (هوش مصنوعی ابری)' : 'پردازش صددرصد آفلاین روی حافظهٔ دستگاه'}</span></span>
    </div>
    <div class="seg" data-seg="vengine">
      <button class="${pref === 'auto' ? 'on' : ''}" data-action="voiceSet" data-value="auto">خودکار (ترکیبی)</button>
      <button class="${pref === 'online' ? 'on' : ''}" data-action="voiceSet" data-value="online">فقط آنلاین</button>
      <button class="${pref === 'offline' ? 'on' : ''}" data-action="voiceSet" data-value="offline">فقط آفلاین</button>
    </div>
    <div class="vs-tip">${VOICE.cloud.available ? 'هوش مصنوعی آنلاین فعال است و در آیفون/آیپد هم کامل کار می‌کند.' : 'در صورت نبود کلید هوش مصنوعی روی سرور، سیستم به‌صورت خودکار روی موتور آفلاین دستگاه می‌ماند.'}</div>
  </div>`;
  if (D.active) {
    out += `<div class="vs-pad"><div class="cv-row"><span class="cv-main"><b>${esc(D.msg || 'دانلود بستهٔ صدا…')}</b><small>صفحه را نبندید؛ اگر قطع شود از همان‌جا ادامه می‌دهد.</small></span><button class="chip sm" data-action="voiceCancelDl">لغو</button></div><div class="cv-bar"><i style="width:${D.pct}%"></i></div></div>`;
  } else if (P.installed) {
    out += `<div class="s-row"><span class="s-ic pos">${icon('check', 18)}</span><span class="s-main"><span class="t1">بستهٔ صدای آفلاین فارسی</span><span class="t2">${mb(P.zsize || P.bytes)} مگابایت روی حافظهٔ دستگاه · بهینه‌شده برای ۱۶ کیلوهرتز</span></span><button class="chip sm" data-action="voiceRemove">حذف</button></div>`;
  } else {
    const useMirror = VOICE.hasLocal === false || D.err === 'nomanifest';
    const dlVal = useMirror ? 'mirror' : '';
    const dlMb = useMirror ? mb(VOICE_MIRROR.size) : '۶۲';
    const errMsg = D.err && D.err !== 'nomanifest' && D.err !== 'cancel' ? `<div class="vs-err">${esc(VOICE_MSG[D.err] || VOICE_MSG.net)}</div>` : '';
    const infoNote = D.err === 'nomanifest' ? `<div class="vs-note">بستهٔ محلی روی این سرور نیست؛ بستهٔ صدای فارسی مستقیم دانلود می‌شود (≈ ${mb(VOICE_MIRROR.size)} مگابایت).</div>` : '';
    out += `<div class="vs-pad"><div class="s-row-top"><span class="s-ic blu">${icon('phone', 18)}</span><span class="s-main"><span class="t1">بستهٔ صدای آفلاین نصب نیست</span><span class="t2">حدود ${dlMb} مگابایت، یک بار دانلود می‌شود${env.ios ? ' · برای آیفون پیشنهاد می‌شود' : ''}</span></span><button class="chip sm on" data-action="voiceDownload" data-value="${dlVal}">دانلود</button></div>${errMsg}${infoNote}</div>`;
  }
  out += '</div>';

  // Group 2: Sensitivity, pause, stop mode & accuracy
  out += `<div class="row-between" style="margin:var(--gap-section) 4px 8px">
    <span class="section-label" style="margin:0">حساسیت، پایان ضبط و دقت</span>
    ${isCustomTuning ? '<button class="chip sm" data-action="micReset">پیش‌فرض</button>' : ''}
  </div>
  <div class="s-group vs-card">
    <div class="vs-pad">
      <div class="s-row-top">
        <span class="s-main"><span class="t1">روش پایان ضبط</span><span class="t2">${stopMode === 'auto' ? 'توقف خودکار پس از سکوت' : stopMode === 'manual' ? 'تا زمان زدن دکمهٔ «تمام» ضبط ادامه دارد' : 'با نگه‌داشتن دکمهٔ میکروفن صحبت کنید'}</span></span>
      </div>
      <div class="seg" data-seg="micstop">
        <button class="${stopMode === 'auto' ? 'on' : ''}" data-action="micStopModeSet" data-value="auto">خودکار</button>
        <button class="${stopMode === 'manual' ? 'on' : ''}" data-action="micStopModeSet" data-value="manual">توقف دستی</button>
        <button class="${stopMode === 'hold' ? 'on' : ''}" data-action="micStopModeSet" data-value="hold">نگه‌داشتن دکمه</button>
      </div>
    </div>
    <div class="vs-pad">
      <div class="s-row-top">
        <span class="s-main"><span class="t1">حساسیت دریافت صدا</span><span class="t2">${sens === 'low' ? 'فیلتر قوی‌تر برای مغازه و محیط شلوغ' : sens === 'high' ? 'مناسب اتاق ساکت یا صحبت آرام' : 'متعادل برای استفادهٔ روزمره'}</span></span>
      </div>
      <div class="seg" data-seg="micsens">
        <button class="${sens === 'low' ? 'on' : ''}" data-action="micSensSet" data-value="low">کم (شلوغ)</button>
        <button class="${sens === 'normal' ? 'on' : ''}" data-action="micSensSet" data-value="normal">معمول</button>
        <button class="${sens === 'high' ? 'on' : ''}" data-action="micSensSet" data-value="high">زیاد (آرام)</button>
      </div>
    </div>
    <div class="vs-pad">
      <div class="s-row-top">
        <span class="s-main"><span class="t1">مکث پایان جمله</span><span class="t2">${pause === 'fast' ? 'پس از مکث کوتاه، گوش دادن تمام می‌شود' : pause === 'long' ? 'فرصت بیشتر بین کلمات برای جملات طولانی و اعداد' : 'توقف متعادل بعد از پایان صحبت'}</span></span>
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
        <span class="s-main"><span class="t1">آزمایش میکروفن و تشخیص صدا</span><span class="t2">تست هم‌زمان کیفیت ضبط ۱۶ کیلوهرتز، هوش مصنوعی آنلاین و مدل آفلاین</span></span>
      </div>
      <button class="ghost-btn vs-btn" data-action="voiceTest"${VOICE.test && VOICE.test.running ? ' disabled' : ''}>${icon('mic', 15)} ${VOICE.test && VOICE.test.running ? 'در حال آزمایش…' : 'شروع آزمایش میکروفن'}</button>
      ${voiceTestHtml()}
    </div>
    <button class="s-row" data-action="voiceDiag">
      <span class="s-ic">${icon('settings', 17)}</span>
      <span class="s-main"><span class="t1">جزئیات فنی دستگاه</span><span class="t2">${VOICE.showDiag ? 'بستن مشخصات مرورگر و مدل' : 'نمایش وضعیت سرویس ابری، مرورگر و مدل'}</span></span>
      <span class="s-chev" style="transform:${VOICE.showDiag ? 'rotate(90deg)' : 'scaleX(-1)'}">${icon('back', 14)}</span>
    </button>`;
  if (VOICE.showDiag) out += '<div class="vs-diag-wrap">' + voiceDiagRows().map((r) => `<div class="vs-d"><span>${esc(r[0])}</span><span>${r[2] === null ? '' : voiceYes(r[2])} ${esc(r[1])}</span></div>`).join('') + '</div>';
  out += '</div>';
  return out;
}
function renderVoiceSettings() {
  if (!VOICE.pack.known && !VOICE._checking) { VOICE._checking = true; voicePackCheck().then(() => { VOICE._checking = false; voicePaint(true); }); }
  if (!VOICE.cloud.checked && !VOICE.cloud.checking) voiceCloudCheck();
  let out = '<div class="screen">';
  out += `<div style="display:flex;align-items:center;gap:11px;margin:6px 0 4px">${backBtn()}
    <span style="flex:1 1 auto;min-width:0"><span style="display:block;font-size:21px;font-weight:700">تنظیمات میکروفن</span><span style="display:block;font-size:11.5px;color:var(--mut);margin-top:2px">تشخیص ترکیبی آنلاین و آفلاین، حساسیت و پایان ضبط</span></span></div>`;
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

/* ---- live hybrid microphone test ---- */
async function voiceSelfTest() {
  if (VOICE.test && VOICE.test.running) return;
  if (VOICE.session) voiceCancel();
  const env = voiceEnv();
  const T = VOICE.test = { running: true, phase: 'mic', steps: [], level: 0, peak: 0 };
  const add = (ok, label, detail) => { T.steps.push({ ok, label, detail: detail || '' }); voicePaint(true); };
  const cap = { ac: null, stream: null, src: null, proc: null, mute: null };
  const chunks16k = [];
  let srcRate = 48000;
  voicePaint(true);
  try {
    if (!env.secure || !env.media) throw voiceErr('insecure');
    if (!env.ac) throw voiceErr('noaudio');
    cap.ac = new (window.AudioContext || window.webkitAudioContext)();
    if (cap.ac.resume) cap.ac.resume().catch(() => {});
    srcRate = Math.round(cap.ac.sampleRate || 48000);
    add(true, 'موتور صدای مرورگر ساخته شد', faDigits(srcRate) + ' هرتز ← تبدیل به ۱۶۰۰۰ هرتز');
    try { cap.stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } }); }
    catch (e) { throw voiceErr(e && (e.name === 'NotAllowedError' || e.name === 'SecurityError') ? 'denied' : 'nomic', e && e.message); }
    add(true, 'اجازهٔ میکروفن داده شد', '');
    if (!(await voiceStartAudio(cap.ac))) throw voiceErr('noaudio');
    srcRate = Math.round(cap.ac.sampleRate || srcRate);
    cap.src = cap.ac.createMediaStreamSource(cap.stream);
    cap.proc = cap.ac.createScriptProcessor(4096, 1, 1);
    cap.mute = cap.ac.createGain(); cap.mute.gain.value = 0;
    let lastPaint = 0;
    cap.proc.onaudioprocess = (e) => {
      const c16 = voiceDownsample16k(e.inputBuffer.getChannelData(0), srcRate);
      chunks16k.push(c16);
      let sum = 0;
      for (let i = 0; i < c16.length; i++) sum += c16[i] * c16[i];
      const rms = c16.length ? Math.sqrt(sum / c16.length) : 0;
      T.peak = Math.max(T.peak, rms); T.level = Math.min(1, rms * 9.5);
      const now = Date.now();
      if (now - lastPaint > 70) { lastPaint = now; const b = document.getElementById('voice-settings'); if (b) b.style.setProperty('--lvl', T.level.toFixed(2)); }
    };
    cap.src.connect(cap.proc); cap.proc.connect(cap.mute); cap.mute.connect(cap.ac.destination);
    T.phase = 'record'; voicePaint(true);
    await new Promise((r) => setTimeout(r, 4500));
    let totalSamples = 0;
    chunks16k.forEach((c) => { totalSamples += c.length; });
    const secs = totalSamples / 16000;
    voiceRelCapture(cap);
    add(chunks16k.length > 0, 'صدا دریافت و استانداردسازی شد', chunks16k.length ? voiceDec(secs) + ' ثانیه · ۱۶ کیلوهرتز' : 'هیچ صدایی نرسید');
    add(T.peak > 0.015, T.peak > 0.015 ? 'بلندی صدا مناسب است' : 'صدای شما ضعیف بود', 'بیشترین بلندی: ' + faDigits(Math.round(Math.min(1, T.peak * 3) * 100)) + '٪');

    // Check online Cloud AI if reachable & configured
    await voiceCloudCheck(true);
    if (VOICE.cloud.available && typeof navigator !== 'undefined' && navigator.onLine !== false) {
      T.phase = 'cloud'; voicePaint(true);
      const tCloud0 = Date.now();
      try {
        const wav = voiceEncodeWav(chunks16k.concat([voiceSilence16k(250)]), 16000);
        const res = await fetch('/api/voice/transcribe', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ audioBase64: voiceArrayBufToBase64(wav), mimeType: 'audio/wav', hints: { expect: 'free' } })
        });
        const data = await res.json().catch(() => ({}));
        const cms = Date.now() - tCloud0;
        const cText = String(data && data.text ? data.text : '').trim();
        add(res.ok && !!cText, res.ok ? (cText ? 'تشخیص هوش مصنوعی آنلاین' : 'هوش مصنوعی صدایی تشخیص نداد') : 'خطای هوش مصنوعی آنلاین', (cText || data.message || ('HTTP ' + res.status)) + ' · ' + voiceDec(cms / 1000) + ' ثانیه');
      } catch (e) {
        add(false, 'تست هوش مصنوعی آنلاین ناموفق بود', String(e && e.message || e));
      }
    } else {
      add(null, 'هوش مصنوعی آنلاین فعال نیست', 'کلید Gemini روی سرور تنظیم نشده یا اینترنت قطع است');
    }

    // Check Offline Vosk pipeline
    if (!env.wasm || !env.worker) { add(false, 'موتور آفلاین اجرا نمی‌شود', VOICE_MSG.nowasm); return; }
    if (!VOICE.pack.known) await voicePackCheck();
    if (!VOICE.pack.installed) { add(null, 'تشخیص آفلاین آزموده نشد', 'اول بستهٔ صدا را دانلود کنید'); return; }
    T.phase = 'load'; voicePaint(true);
    const wasReady = VOICE.ready;
    await voiceLoad();
    add(true, wasReady ? 'مدل آفلاین آماده بود' : 'مدل آفلاین بارگذاری شد', wasReady ? '' : voiceDec(VOICE.loadMs / 1000) + ' ثانیه · حافظه ' + mb(VOICE.heap) + ' مگابایت');
    T.phase = 'decode'; voicePaint(true);
    const id = 'test-' + Date.now();
    VOICE.testRec = { id, msgs: [] };
    VOICE.worker.postMessage({ cmd: 'rec', id, rate: 16000, alts: 4, words: true });
    await voiceWait('rec', (m) => m.id === id, 30000);
    const t0 = Date.now();
    chunks16k.forEach((c) => { const cc = c.slice(); VOICE.worker.postMessage({ cmd: 'audio', id, data: cc.buffer }, [cc.buffer]); });
    const sil = voiceSilence16k(400);
    VOICE.worker.postMessage({ cmd: 'audio', id, data: sil.buffer }, [sil.buffer]);
    VOICE.worker.postMessage({ cmd: 'final', id });
    await voiceWait('final', (m) => m.id === id, 90000);
    const ms = Date.now() - t0;
    const rawHeard = VOICE.testRec.msgs.filter((m) => m.ev === 'result' || m.ev === 'final').map((m) => {
      const alts = voiceResultAlts(m.result);
      return alts.length ? alts[0].text : '';
    }).filter(Boolean).join(' ');
    const repaired = typeof nluRepairVoice === 'function' ? nluRepairVoice(rawHeard, typeof assistCtx === 'function' ? assistCtx() : null) : rawHeard;
    VOICE.worker.postMessage({ cmd: 'free', id });
    VOICE.testRec = null;
    T.text = repaired;
    add(!!repaired, repaired ? 'تشخیص آفلاین' : 'در حالت آفلاین تشخیص داده نشد', (repaired || 'با صدای واضح‌تر و نزدیک‌تر دوباره امتحان کنید') + ' · ' + voiceDec(ms / 1000) + ' ثانیه');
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
