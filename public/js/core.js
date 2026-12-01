/* دفتر حساب — Utilities, secrets (SHA-256 / recovery codes), Jalali calendar and domain constants
   Classic script sharing one global scope with the other files in js/ (loaded in order by index.html). */
'use strict';

/* ============================== utils ============================== */
const FA = ['۰','۱','۲','۳','۴','۵','۶','۷','۸','۹'];
const faDigits = (s) => String(s).replace(/[0-9]/g, (d) => FA[+d]);
const AR = ['٠', '١', '٢', '٣', '٤', '٥', '٦', '٧', '٨', '٩']; // Arabic-Indic
const toEn = (s) => String(s == null ? '' : s)
  .replace(/[۰-۹]/g, (d) => String(FA.indexOf(d)))
  .replace(/[٠-٩]/g, (d) => String(AR.indexOf(d)))
  .replace(/[^0-9]/g, '');
// Like toEn but keeps letters and separators (IBAN, recovery codes)
const latinDigits = (s) => String(s == null ? '' : s)
  .replace(/[۰-۹]/g, (d) => String(FA.indexOf(d)))
  .replace(/[٠-٩]/g, (d) => String(AR.indexOf(d)));
let CUR_FACTOR = 1;
const fmt = (n) => faDigits(Math.round(Math.abs(n || 0) * CUR_FACTOR).toLocaleString('en-US'));
// Form fields hold what the user typed, in the *display* currency. Books are always stored in Toman.
const typedAmt = (v) => parseInt(toEn(v) || '0', 10);
const storeAmt = (v) => Math.round(typedAmt(v) / CUR_FACTOR);          // typed → stored (Toman)
const showAmt = (n) => (n ? String(Math.round(Math.abs(n) * CUR_FACTOR)) : ''); // stored → form value
const fmtIn = (n) => faDigits(Math.round(Math.abs(n || 0)).toLocaleString('en-US'));
const initials = (name) => (name || '').trim().split(/\s+/).slice(0, 2).map((w) => w[0] || '').join('');
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));

/* ============================== secrets (password + recovery code) ============================== */
// Pure-JS SHA-256 (sync, UTF-8) — works on file:// and http:// where crypto.subtle is missing.
const SHA_K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
];
function sha256(str) {
  const bytes = unescape(encodeURIComponent(str));
  const l = bytes.length;
  const words = [];
  for (let i = 0; i < l; i++) words[i >> 2] |= bytes.charCodeAt(i) << (24 - (i % 4) * 8);
  words[l >> 2] |= 0x80 << (24 - (l % 4) * 8);
  const n = (((l + 8) >> 6) + 1) * 16;
  for (let i = (l >> 2) + 1; i < n; i++) words[i] = words[i] | 0;
  words[n - 1] = l * 8;
  const h = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
  const w = new Array(64);
  const rotr = (x, r) => (x >>> r) | (x << (32 - r));
  for (let j = 0; j < n; j += 16) {
    let [a, b, c, d, e, f, g, hh] = h;
    for (let i = 0; i < 64; i++) {
      if (i < 16) w[i] = words[j + i] | 0;
      else {
        const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
        const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
        w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
      }
      const t1 = (hh + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + SHA_K[i] + w[i]) | 0;
      const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      hh = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    h[0] = (h[0] + a) | 0; h[1] = (h[1] + b) | 0; h[2] = (h[2] + c) | 0; h[3] = (h[3] + d) | 0;
    h[4] = (h[4] + e) | 0; h[5] = (h[5] + f) | 0; h[6] = (h[6] + g) | 0; h[7] = (h[7] + hh) | 0;
  }
  return h.map((x) => ('00000000' + (x >>> 0).toString(16)).slice(-8)).join('');
}
function randomHex(bytes) {
  const a = new Uint8Array(bytes);
  if (window.crypto && crypto.getRandomValues) crypto.getRandomValues(a);
  else for (let i = 0; i < bytes; i++) a[i] = Math.floor(Math.random() * 256);
  return Array.prototype.map.call(a, (x) => ('0' + x.toString(16)).slice(-2)).join('');
}
// Salted + stretched, so the stored value can't be reversed or looked up
function hashSecret(secret, salt) {
  let h = sha256(salt + '|' + secret);
  for (let i = 0; i < 2000; i++) h = sha256(h + salt);
  return h;
}
function setPassword(user, pw) { user.pwSalt = randomHex(16); user.pwHash = hashSecret(String(pw), user.pwSalt); delete user.password; }
function checkPassword(user, pw) { return !!user.pwHash && hashSecret(String(pw), user.pwSalt) === user.pwHash; }
const RC_ALPHA = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0/O/1/I/L — easy to copy by hand
function newRecoveryCode() {
  const hex = randomHex(12);
  let s = '';
  for (let i = 0; i < 12; i++) s += RC_ALPHA[parseInt(hex.substr(i * 2, 2), 16) % RC_ALPHA.length];
  return s.slice(0, 4) + '-' + s.slice(4, 8) + '-' + s.slice(8);
}
const normCode = (c) => latinDigits(c).toUpperCase().replace(/[^A-Z0-9]/g, '');
function setRecovery(user, code) { user.rcSalt = randomHex(16); user.rcHash = hashSecret(normCode(code), user.rcSalt); }
function checkRecovery(user, code) { return !!user.rcHash && hashSecret(normCode(code), user.rcSalt) === user.rcHash; }

/* ============================== jalali calendar ============================== */
const JMONTHS = ['فروردین', 'اردیبهشت', 'خرداد', 'تیر', 'مرداد', 'شهریور', 'مهر', 'آبان', 'آذر', 'دی', 'بهمن', 'اسفند'];
const WEEK = ['ش', 'ی', 'د', 'س', 'چ', 'پ', 'ج'];
const jFmt = new Intl.DateTimeFormat('en-US-u-ca-persian-nu-latn', { year: 'numeric', month: 'numeric', day: 'numeric' });
function jalaliOf(date) {
  const o = {};
  jFmt.formatToParts(date).forEach((p) => {
    if (p.type === 'year') o.jy = +p.value;
    if (p.type === 'month') o.jm = +p.value;
    if (p.type === 'day') o.jd = +p.value;
  });
  return o;
}
function jDoy(jm, jd) { return jm <= 6 ? (jm - 1) * 31 + jd : 6 * 31 + (jm - 7) * 30 + jd; }
function jalaliToDate(jy, jm, jd) {
  let guess = new Date(Date.UTC(jy + 621, 2, 21));
  const targetDoy = jDoy(jm, jd);
  for (let i = 0; i < 12; i++) {
    const g = jalaliOf(guess);
    if (g.jy === jy && g.jm === jm && g.jd === jd) return guess;
    const yDiff = jy - g.jy;
    let dd = yDiff * 365 + (targetDoy - jDoy(g.jm, g.jd));
    if (dd === 0) dd = (g.jy < jy || (g.jy === jy && jDoy(g.jm, g.jd) < targetDoy)) ? 1 : -1;
    guess = new Date(guess.getTime() + dd * 86400000);
  }
  return guess;
}
function jToday() { return jalaliOf(new Date()); }
function jDaysInMonth(jy, jm) {
  if (jm <= 6) return 31;
  if (jm <= 11) return 30;
  const back = jalaliOf(jalaliToDate(jy, 12, 30));
  return (back.jy === jy && back.jm === 12 && back.jd === 30) ? 30 : 29;
}
function jWeekday(jy, jm, jd) {
  const dow = jalaliToDate(jy, jm, jd).getUTCDay();
  return (dow + 1) % 7;
}
function dateKeyOf(t) { return t.jy * 10000 + t.jm * 100 + t.jd; }
function dateLabel(jy, jm, jd) { return faDigits(jd) + ' ' + JMONTHS[jm - 1] + ' ' + faDigits(jy); }
function shortDate(jy, jm, jd) { return faDigits(jd) + ' ' + JMONTHS[jm - 1]; }
function dOf(daysAgo) {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  const j = jalaliOf(d);
  return { jy: j.jy, jm: j.jm, jd: j.jd };
}
function addDays(jy, jm, jd, n) {
  const g = jalaliToDate(jy, jm, jd);
  g.setUTCDate(g.getUTCDate() + n);
  return jalaliOf(g);
}

/* ============================== domain constants ============================== */
const TYPES = {
  'واریز': { sign: 1, glyph: '↓', tone: 'pos' },
  'برداشت': { sign: -1, glyph: '↑', tone: 'neg' },
  'فروش': { sign: 1, glyph: 'ف', tone: 'pos' },
  'سود': { sign: 1, glyph: '٪', tone: 'pos' },
  'انتقال': { sign: 0, glyph: '⇄', tone: 'pri' },
  'وام': { sign: 1, glyph: 'و', tone: 'pri' }
};
// «انتقال» is gone: every card is a separate ledger, money moves as a withdrawal + a deposit
// «وام» removed at the user's request (it did not match how they think about loans)
const TYPE_ORDER = ['برداشت', 'واریز', 'فروش', 'سود'];
const CATS = {
  'خوراک و سوپرمارکت': 'شخصی', 'اجاره و قبوض': 'شخصی', 'حمل‌ونقل و خودرو': 'شخصی',
  'سلامت و درمان': 'شخصی', 'خانواده و آموزش': 'شخصی', 'تفریح و سفر': 'شخصی', 'پوشاک': 'شخصی',
  'خرید کالا برای فروش': 'کاری', 'حقوق و دستمزد': 'کاری', 'اجاره و هزینه دفتر': 'کاری',
  'حمل و بسته‌بندی': 'کاری', 'متفرقه': 'شخصی'
};
const CAT_LIST = Object.keys(CATS);
const COGS_CAT = 'خرید کالا برای فروش';
const SOLD_CAT = 'بهای کالای فروخته‌شده';
const TYPE_SCOPE = { 'فروش': 'کاری', 'واریز': 'کاری', 'سود': 'کاری', 'برداشت': 'شخصی', 'وام': 'شخصی', 'انتقال': '—' };
const guessScope = (type, cat) => (cat && CATS[cat]) ? CATS[cat] : (TYPE_SCOPE[type] || 'شخصی');
const BRANDS = [
  'linear-gradient(140deg,#ff8a2b,#c82819)',
  'linear-gradient(140deg,#e03a3a,#8d1414)',
  'linear-gradient(140deg,#3a7be0,#14418d)',
  'linear-gradient(140deg,#2f9e6d,#0f5238)'
];
const ACC_KINDS = ['جاری', 'سپرده', 'نقدی'];
const PARTY_ROLES = ['مشتری', 'تأمین‌کننده', 'همکار', 'دیگر'];
const NOTIF_META = {
  sms:     { glyph: '<path d="M4 5.5h16v10H9l-5 4z"></path>',                          tone: 'var(--pri)', tint: 'rgba(255,182,143,.15)', cta: 'ثبت پیامک' },
  recon:   { glyph: '<rect x="3" y="6" width="18" height="13" rx="3"></rect><path d="M3 10.5h18"></path>', tone: 'var(--pri)', tint: 'rgba(255,182,143,.15)', cta: 'تطبیق کارت' },
  unusual: { glyph: '<path d="M12 3 2 20h20z"></path><path d="M12 9v5M12 17.2v.1"></path>', tone: 'var(--neg)', tint: 'rgba(255,180,171,.14)', cta: 'دیدن هزینه‌ها' },
  due:     { glyph: '<circle cx="12" cy="12" r="9"></circle><path d="M12 7v5l3 2"></path>', tone: 'var(--neg)', tint: 'rgba(255,180,171,.14)', cta: 'دیدن طرف حساب' },
  weekly:  { glyph: '<path d="M5 19V9M12 19V5M19 19v-6"></path>',                       tone: 'var(--pos)', tint: 'rgba(74,225,131,.13)', cta: 'دیدن گزارش' },
  backup:  { glyph: '<path d="M12 16V4M8 8l4-4 4 4M4 16v3.5h16V16"></path>',            tone: 'var(--pos)', tint: 'rgba(74,225,131,.13)', cta: 'تنظیمات پشتیبان' }
};

// Bank SMS parsing lives in sms.js; free-text amounts and sentences in nlu.js

function tone(type) { return { pos: 'var(--pos)', neg: 'var(--neg)', pri: 'var(--pri)' }[(TYPES[type] || {}).tone || 'pri']; }
function cur() { return state.currency || 'تومان'; }

const CAT_AUTO_DESC = {
  'خوراک و سوپرمارکت': 'خرید خوراک و اقلام مصرفی',
  'اجاره و قبوض': 'پرداخت اجاره یا قبوض',
  'حمل‌ونقل و خودرو': 'هزینه حمل‌ونقل و خودرو',
  'سلامت و درمان': 'هزینه سلامت و درمان',
  'خانواده و آموزش': 'هزینه خانواده و آموزش',
  'تفریح و سفر': 'هزینه تفریح و سفر',
  'پوشاک': 'خرید پوشاک',
  'خرید کالا برای فروش': 'خرید موجودی کالا',
  'حقوق و دستمزد': 'پرداخت حقوق و دستمزد',
  'اجاره و هزینه دفتر': 'هزینه اجاره و دفتر',
  'حمل و بسته‌بندی': 'هزینه حمل و بسته‌بندی',
  'متفرقه': 'هزینه متفرقه'
};

function autoTxDescription(f, party, target) {
  if (!f) return 'تراکنش مالی';
  if (f.autoFor && f.title) return f.title;
  const pName = party && !party.internal ? party.name : '';
  if (f.type === 'انتقال' && target) return 'انتقال به ' + target.bank;
  if (f.fromProfit) return 'برداشت از صندوق سود' + (f.category ? ' · ' + f.category : '');
  if (f.type === 'فروش') return pName ? 'فروش کالا به ' + pName : 'ثبت فروش کالا';
  if (f.type === 'واریز') return pName ? 'دریافت وجه از ' + pName : (f.scope === 'کاری' ? 'واریز درآمد کاری' : 'واریز به حساب');
  if (f.type === 'سود') return 'سود بانکی و سپرده';
  if (f.type === 'وام') return pName ? 'تسهیلات با ' + pName : 'ثبت تسهیلات';
  if (f.type === 'برداشت') {
    if (f.category && CAT_AUTO_DESC[f.category]) return CAT_AUTO_DESC[f.category] + (pName ? ' (' + pName + ')' : '');
    return pName ? 'پرداخت به ' + pName : (f.scope === 'کاری' ? 'پرداخت هزینه کاری' : 'پرداخت هزینه شخصی');
  }
  return f.type || 'تراکنش مالی';
}

// Counterparty statement builder for PDF/print & share:
// Strictly excludes internal seller purchase cost (costPrice), profit margins, and profit pot details on sales.
function buildCounterpartyStatement(personId) {
  const p = state.people.find((x) => x.id === personId);
  if (!p) return null;
  const order = new Map(state.txs.map((t, i) => [t.id, i]));
  const chrono = (list) => list.slice().sort((a, b) => (dateKeyOf(a) - dateKeyOf(b)) || (a.autoFor === b.id ? 1 : b.autoFor === a.id ? -1 : 0) || ((a.at || 0) - (b.at || 0)) || (order.get(b.id) - order.get(a.id)));

  if (p.internal) {
    const acc = state.accounts.find((a) => a.id === activeAccId());
    const mine = chrono(cardTxs().filter((t) => t.personId === p.id));
    let inSum = 0, outSum = 0;
    const rows = mine.map((t) => {
      const imp = cashImpact(t);
      if (imp > 0) inSum += imp; else outSum += -imp;
      const sc = t.scope || guessScope(t.type, t.category);
      const desc = (t.title && t.title.trim()) || (t.note && t.note.trim()) || autoTxDescription(t, p, null);
      return {
        id: t.id,
        date: dateLabel(t.jy, t.jm, t.jd),
        typeLabel: t.type,
        desc: desc + (sc ? ' (' + sc + ')' : ''),
        debit: imp < 0 ? -imp : 0,
        credit: imp > 0 ? imp : 0,
        impactText: (imp >= 0 ? '+' : '−') + fmt(Math.abs(imp)),
        impactTone: imp >= 0 ? 'pos' : 'neg',
        runText: '',
        runTone: 'mut'
      };
    });
    const net = inSum - outSum;
    return {
      party: p,
      internal: true,
      accountName: acc ? acc.bank : '',
      opening: 0,
      rows,
      totalDebit: outSum,
      totalCredit: inSum,
      finalBalance: net,
      statusLabel: net > 0 ? 'خالص ورودی' : net < 0 ? 'خالص خروجی' : 'تراز',
      statusTone: net > 0 ? 'pos' : net < 0 ? 'neg' : 'mut',
      printedAt: dateLabel(jToday().jy, jToday().jm, jToday().jd)
    };
  }

  const acc = state.accounts.find((a) => a.id === p.accountId);
  const mine = chrono(state.txs.filter((t) => t.personId === p.id));
  let run = p.opening || 0;
  let totalDebit = 0;
  let totalCredit = 0;
  const rows = mine.map((t) => {
    const d = partyDelta(t, state.people);
    run += d;
    if (d > 0) totalDebit += d;
    else if (d < 0) totalCredit += -d;

    const isSale = t.type === 'فروش';
    const typeLabel = isSale ? (t.paid === false ? 'فروش نسیه' : 'فروش')
      : t.autoFor ? 'پرداخت نقدی'
      : t.type === 'واریز' ? 'دریافت از طرف حساب'
      : t.type === 'برداشت' ? 'پرداخت به طرف حساب'
      : t.type;

    const cleanNote = (t.note || '').trim();
    const rawTitle = (t.title || '').trim();
    const desc = rawTitle || cleanNote || autoTxDescription(t, p, null);
    const subNote = cleanNote && cleanNote !== desc ? cleanNote : '';

    return {
      id: t.id,
      date: dateLabel(t.jy, t.jm, t.jd),
      typeLabel,
      desc: subNote ? desc + ' — ' + subNote : desc,
      debit: d > 0 ? d : 0,
      credit: d < 0 ? -d : 0,
      impactText: (d > 0 ? '+' : d < 0 ? '−' : '') + fmt(Math.abs(d)),
      impactTone: d > 0 ? 'neg' : d < 0 ? 'pos' : 'mut',
      runBalance: run,
      runText: run === 0 ? 'تسویه' : (run > 0 ? 'بدهکار ' : 'طلبکار ') + fmt(run),
      runTone: run === 0 ? 'mut' : run > 0 ? 'neg' : 'pos'
    };
  });

  const finalBalance = p.balance || 0;
  return {
    party: p,
    internal: false,
    accountName: acc ? acc.bank : '',
    opening: p.opening || 0,
    rows,
    totalDebit,
    totalCredit,
    finalBalance,
    statusLabel: finalBalance === 0 ? 'حساب تسویه است' : (finalBalance > 0 ? 'بدهکار به شما' : 'طلبکار از شما'),
    statusTone: finalBalance === 0 ? 'mut' : (finalBalance > 0 ? 'neg' : 'pos'),
    printedAt: dateLabel(jToday().jy, jToday().jm, jToday().jd)
  };
}

let _uidN = 0;
function uid() { _uidN += 1; return 'id' + Date.now().toString(36) + _uidN.toString(36) + Math.random().toString(36).slice(2, 6); }
