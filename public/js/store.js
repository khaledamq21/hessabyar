/* دفتر حساب — State, persistence, local snapshots and the accounting engine
   Classic script sharing one global scope with the other files in js/ (loaded in order by index.html). */
'use strict';

/* ============================== state & persistence ============================== */
const STORE_KEY = 'daftar-hesab-v1';
let state = null;

function txDefaults() { return { filter: 'همه', sort: 'date', partyFilter: null, q: '', filterSheet: false }; }
function activeTxFilterCount() {
  const s = state.tx;
  return (s.filter !== 'همه' ? 1 : 0) + (s.partyFilter !== null ? 1 : 0) + (s.sort !== 'date' ? 1 : 0);
}
function txMatches(t, q) {
  if (!q) return true;
  const acc = state.accounts.find((a) => a.id === t.accountId);
  const per = state.people.find((p) => p.id === t.personId);
  const hay = [t.title, t.note, t.category, t.type, acc && acc.bank, per && per.name,
    String(t.amount), faDigits(t.amount), fmt(t.amount)].filter(Boolean).join(' ');
  if (hay.indexOf(q) > -1) return true;
  const numericOnly = /^[\d۰-۹٠-٩,٬\s]+$/.test(q);
  const digits = toEn(q);
  return numericOnly && !!digits && hay.indexOf(digits) > -1;
}
// Called several times per render (count, results, filter sheet) — cache on data + filter values
let _ftCache = null;
function filteredTxs() {
  const s = state.tx;
  const key = [s.filter, s.partyFilter, s.q].join('|');
  if (_ftCache && _ftCache.txs === state.txs && _ftCache.rev === state.rev && _ftCache.key === key && _ftCache.acc === state.activeAccId) return _ftCache.list;
  const list = filteredTxsCalc(s);
  _ftCache = { txs: state.txs, rev: state.rev, key, list, acc: state.activeAccId };
  return list;
}
function filteredTxsCalc(s) {
  const src = cardTxs();
  let list = s.filter === 'همه' ? src.slice() : src.filter((t) => t.type === s.filter);
  if (s.partyFilter !== null) list = list.filter((t) => t.personId === s.partyFilter);
  const q = (s.q || '').trim();
  if (q) list = list.filter((t) => txMatches(t, q));
  return list;
}

function peopleFilterDefaults() {
  return { q: '', status: 'همه', role: 'همه', sort: 'recent', archived: false, filterSheet: false };
}
function activePeopleFilterCount() {
  const s = state.peopleUi || peopleFilterDefaults();
  return (s.status !== 'همه' ? 1 : 0) + (s.role !== 'همه' ? 1 : 0) + (s.sort !== 'recent' ? 1 : 0) + (s.archived ? 1 : 0);
}
function normPeopleText(s) {
  return latinDigits(s || '').replace(/\u200c+/g, ' ').replace(/[يى]/g, 'ی').replace(/ك/g, 'ک').replace(/ة/g, 'ه').replace(/\s+/g, ' ').trim().toLowerCase();
}
function filteredPeople() {
  const s = state.peopleUi || peopleFilterDefaults();
  const id = activeAccId();
  const q = normPeopleText(s.q);
  let list = s.archived ? realPeople().filter((p) => p.archived && p.accountId === id) : cardPeople();
  if (s.role !== 'همه') list = list.filter((p) => (p.role || 'دیگر') === s.role);
  if (s.status === 'بدهکار') list = list.filter((p) => p.balance > 0);
  else if (s.status === 'طلبکار') list = list.filter((p) => p.balance < 0);
  else if (s.status === 'تسویه') list = list.filter((p) => p.balance === 0);
  if (q) list = list.filter((p) => normPeopleText(p.name + ' ' + (p.role || '')).indexOf(q) > -1);
  const txIdx = new Map();
  state.txs.forEach((t, i) => { if (t.accountId === id && !txIdx.has(t.personId)) txIdx.set(t.personId, i); });
  list = list.slice().sort((a, b) => {
    if (s.sort === 'balance') return (Math.abs(b.balance) - Math.abs(a.balance)) || a.name.localeCompare(b.name, 'fa');
    if (s.sort === 'name') return a.name.localeCompare(b.name, 'fa');
    const ai = txIdx.has(a.id) ? txIdx.get(a.id) : 999999;
    const bi = txIdx.has(b.id) ? txIdx.get(b.id) : 999999;
    return (ai - bi) || a.name.localeCompare(b.name, 'fa');
  });
  if (!s.archived && s.status === 'همه' && s.role === 'همه') {
    const misc = state.people.find((p) => p.internal);
    const miscMatch = !q || normPeopleText('خودم متفرقه شخصی داخلی بدون طرف حساب').indexOf(q) > -1;
    if (misc && miscMatch) return [misc].concat(list);
  }
  return list;
}

function uiDefaults() {
  const t = jToday();
  return {
    route: 'home', navStack: [], homeSlide: 0, toast: '',
    tx: txDefaults(),
    peopleUi: peopleFilterDefaults(),
    currentAccountId: null, currentPersonId: null,
    recon: { open: false, value: '' },
    reportMonth: { jy: t.jy, jm: t.jm },
    sheet: emptySheet(t),
    smsPaste: { open: false, text: '' },
    smsBatch: { open: false, items: [], extraOpen: false, extraText: '' },
    statement: { open: false, personId: null },
    smsSeen: [], hints: cleanHints(null), smsQueue: [], smsQueueTotal: 0, smsCurrent: null, smsRecon: {},
    accSheet: { open: false },
    personSheet: { open: false },
    detail: { open: false, id: null, confirmDelete: false },
    settingsUi: { wipeArmed: false, snapsOpen: false },
    authScreen: 'app',
    loginForm: { username: '', password: '', showPw: false, remember: true },
    signupForm: { name: '', mobile: '', business: '', username: '', password: '', password2: '', showPw: false },
    recoverForm: recoverDefaults(),
    rcode: { open: false, code: '' },
    profileForm: null,
    smart: chatDefaults()
  };
}
function emptySheet(t) {
  return {
    open: false, editingId: null, type: 'برداشت', amount: '', costPrice: '', expectedReturn: '',
    paid: true, accountId: null, targetId: null, personId: null, note: '', query: '',
    jy: t.jy, jm: t.jm, jd: t.jd, calOpen: false, calY: t.jy, calM: t.jm,
    category: '', scope: null, fromProfit: false
  };
}

function seedData() {
  const accounts = [
    { id: 'acc1', bank: 'بانک ملت', short: 'ملت', kind: 'جاری', pan: '6104 3378 9021 4821', iban: 'IR62 0120 0000 0000 4821 7730 01', brand: BRANDS[1], opening: 75000000, archived: false },
    { id: 'acc2', bank: 'بانک سامان', short: 'سام', kind: 'سپرده', pan: '6219 8610 4455 1077', iban: 'IR41 0560 0000 0000 1077 4412 05', brand: BRANDS[2], opening: 115000000, archived: false },
    { id: 'acc3', bank: 'کیف نقد', short: 'نقد', kind: 'نقدی', pan: '', iban: '', brand: BRANDS[0], opening: 9000000, archived: false }
  ];
  const people = [
    { id: 0, name: 'خودم / متفرقه', role: 'داخلی', opening: 0, internal: true },
    { id: 'p1', name: 'شرکت آریا پخش', role: 'تأمین‌کننده', opening: -20000000 },
    { id: 'p2', name: 'علی رضایی', role: 'مشتری', opening: 0 },
    { id: 'p3', name: 'مریم صادقی', role: 'همکار', opening: 0 },
    { id: 'p4', name: 'چاپ و بسته‌بندی نوین', role: 'تأمین‌کننده', opening: -6800000 },
    { id: 'p5', name: 'کافه ترنج', role: 'مشتری', opening: 0 }
  ];
  const sale = (id, title, amount, costPrice, accountId, personId, daysAgo, note, paid) => {
    const d = dOf(daysAgo);
    const t = { id, at: 1, type: 'فروش', title, amount, costPrice, accountId, personId, ...d, note: note || '', paid: paid !== false, scope: 'کاری' };
    const out = [t];
    if (t.paid) out.push({ id: id + '-r', at: 2, type: 'واریز', title: 'وصول ' + title, amount, accountId, personId, ...d, note: '', scope: 'کاری', autoFor: id });
    return out;
  };
  const txs = [
    ...sale('s1', 'فروش سفارش ۲۱۴', 9600000, 6400000, 'acc2', 'p2', 0, '', true),
    { id: 't2', type: 'برداشت', title: 'اجاره دفتر', amount: 4500000, accountId: 'acc1', personId: 0, ...dOf(0), category: 'اجاره و هزینه دفتر', scope: 'کاری' },
    { id: 't3', type: 'واریز', title: 'واریز علی رضایی', amount: 5250000, accountId: 'acc1', personId: 'p2', ...dOf(1), note: 'بابت بدهی', scope: 'کاری' },
    { id: 't4', type: 'برداشت', title: 'خرید مواد اولیه', amount: 7800000, accountId: 'acc1', personId: 'p1', ...dOf(1), note: 'فاکتور ۸۹', category: 'خرید کالا برای فروش', scope: 'کاری' },
    { id: 't5', type: 'برداشت', title: 'شهریه دانشگاه', amount: 5000000, accountId: 'acc1', personId: 0, ...dOf(2), category: 'خانواده و آموزش', scope: 'شخصی' },
    { id: 't6', type: 'برداشت', title: 'خرید خانه', amount: 3800000, accountId: 'acc3', personId: 0, ...dOf(3), category: 'خوراک و سوپرمارکت', scope: 'شخصی' },
    { id: 't7', type: 'سود', title: 'سود سپرده', amount: 1830000, accountId: 'acc2', personId: 0, ...dOf(4), scope: 'کاری' },
    ...sale('s9', 'فروش حضوری', 26000000, 17200000, 'acc2', 'p5', 6, 'کافه ترنج', true),
    { id: 't10', type: 'وام', title: 'قرض از مریم صادقی', amount: 4200000, expectedReturn: 4200000, accountId: 'acc1', personId: 'p3', ...dOf(7), note: 'بازپرداخت بعدی', scope: 'شخصی' },
    { id: 't11', type: 'برداشت', title: 'حقوق پرسنل', amount: 6500000, accountId: 'acc2', personId: 0, ...dOf(7), category: 'حقوق و دستمزد', scope: 'کاری' },
    { id: 't12', type: 'برداشت', title: 'قبض برق و گاز', amount: 1450000, accountId: 'acc1', personId: 0, ...dOf(9), category: 'اجاره و قبوض', scope: 'شخصی' },
    ...sale('s13', 'فروش عمده', 31200000, 23500000, 'acc2', 'p2', 10, 'نسیه یک‌ماهه', false),
    { id: 't14', type: 'برداشت', title: 'بیمهٔ تأمین اجتماعی', amount: 2350000, accountId: 'acc1', personId: 0, ...dOf(11), category: 'حقوق و دستمزد', scope: 'کاری' },
    { id: 't15', type: 'برداشت', title: 'خرید دارو', amount: 680000, accountId: 'acc3', personId: 0, ...dOf(13), category: 'سلامت و درمان', scope: 'شخصی' },
    { id: 't16', type: 'برداشت', title: 'چاپ کاتالوگ', amount: 2900000, accountId: 'acc1', personId: 'p4', ...dOf(16), category: 'حمل و بسته‌بندی', scope: 'کاری' },
    { id: 't17', type: 'برداشت', title: 'اجاره دفتر', amount: 6000000, accountId: 'acc1', personId: 0, ...dOf(38), category: 'اجاره و هزینه دفتر', scope: 'کاری' },
    { id: 't18', type: 'برداشت', title: 'خرید مواد اولیه', amount: 6400000, accountId: 'acc1', personId: 'p1', ...dOf(46), category: 'خرید کالا برای فروش', scope: 'کاری' },
    ...sale('s19', 'فروش نمایشگاه', 18000000, 12500000, 'acc2', 'p2', 51, '', true)
  ];
  const user = {
    name: 'نیما مرادی', username: 'nima', password: '1234',
    mobile: '۰۹۱۲ ۴۴۸ ۲۲۹۱', business: 'دفتر پخش آریا', email: 'nima@example.com',
    avatarColor: 'linear-gradient(140deg,#ff8a2b,#c82819)'
  };
  const notifs = [
    { id: 'n1', type: 'sms', read: false, ...dOf(0), time: '۱۲:۱۴', title: 'پیامک بانک ملت خوانده شد', body: 'برداشت ۲٬۴۰۰٬۰۰۰ — برای ثبت تأیید کنید' },
    { id: 'n2', type: 'recon', read: false, ...dOf(0), time: '۱۰:۰۲', title: 'مغایرت موجودی کارت سامان', body: 'مانده واقعی با دفتر ۳۲۰٬۰۰۰ اختلاف دارد' },
    { id: 'n3', type: 'unusual', read: false, ...dOf(0), time: '۰۹:۱۸', title: 'هزینهٔ غیرمعمول شناسایی شد', body: '«حقوق پرسنل» ۲۵٪ بیشتر از میانگین سه ماه' },
    { id: 'n4', type: 'due', read: true, ...dOf(1), time: '۱۸:۴۰', title: 'سررسید بدهی آریا پخش', body: '۵٬۸۰۰٬۰۰۰ تا فردا باید پرداخت شود' },
    { id: 'n5', type: 'weekly', read: true, ...dOf(2), time: '۰۸:۰۰', title: 'خلاصهٔ هفتگی آماده شد', body: 'این هفته ۳۵٬۶۰۰٬۰۰۰ ورودی، ۱۹٬۲۰۰٬۰۰۰ خروجی' },
    { id: 'n6', type: 'backup', read: true, ...dOf(4), time: '۰۳:۰۰', title: 'پشتیبان خودکار گرفته شد', body: '۱۹ تراکنش و ۳ حساب ذخیره شد' },
    { id: 'n7', type: 'due', read: true, ...dOf(7), time: '۱۹:۱۰', title: 'سررسید طلب از مریم صادقی', body: '۴٬۲۰۰٬۰۰۰ بازپرداخت می‌شود' }
  ];
  return { accounts, people, txs, user, notifs };
}

function load() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (raw) { _lastSavedRaw = raw; return JSON.parse(raw); }
  } catch (e) { /* ignore */ }
  return null;
}
let _lastSavedRaw = null;
// Returns false only if the books could not be written even after freeing snapshot space.
// Never fails silently: state.storageFull drives a persistent warning banner.
function save() {
  const raw = JSON.stringify({
    theme: state.theme, currency: state.currency,
    accounts: state.accounts, people: state.people, txs: state.txs,
    user: state.user, notifs: state.notifs, authed: state.authed, purgedDemo: state.purgedDemo,
    lastExportAt: state.lastExportAt || 0, demo: !!state.demo, activeAccId: state.activeAccId || null,
    smsSeen: (state.smsSeen || []).slice(-500), hints: state.hints || cleanHints(null)
  });
  state.rev = (state.rev || 0) + 1;
  const attempt = () => { try { localStorage.setItem(STORE_KEY, raw); return true; } catch (e) { return false; } };
  let ok = attempt();
  if (!ok) { trimSnapshots(1); ok = attempt(); }
  if (!ok) { trimSnapshots(0); ok = attempt(); }
  if (ok) _lastSavedRaw = raw;
  const wasFull = state.storageFull;
  state.storageFull = !ok;
  if (wasFull !== state.storageFull && typeof render === 'function' && document.getElementById('content')) setTimeout(render, 0);
  return ok;
}
function storageUsage() {
  let chars = 0;
  try { [STORE_KEY, SNAP_KEY].forEach((k) => { chars += (localStorage.getItem(k) || '').length; }); } catch (e) { /* ignore */ }
  return chars * 2; // UTF-16 bytes
}

/* ---------- validation: anything read from storage or a backup file passes through here ---------- */
const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;
const SAFE_COLOR = /^(#[0-9a-fA-F]{3,8}|(linear|radial)-gradient\([#0-9a-fA-F%,.\sa-z()-]{1,200}\))$/;
const numOr = (v, d) => (typeof v === 'number' && isFinite(v) ? v : (typeof v === 'string' && v.trim() && isFinite(+v) ? +v : d));
const strOr = (v, d) => (typeof v === 'string' ? v.slice(0, 300) : d);
const idOk = (v) => (v === 0 || (typeof v === 'string' && SAFE_ID.test(v)));
// Returns clean books plus how many rows had to be dropped
function sanitizeBooks(d) {
  let dropped = 0;
  const accounts = (Array.isArray(d && d.accounts) ? d.accounts : []).filter((a) => {
    const ok = a && idOk(a.id) && typeof a.bank === 'string';
    if (!ok) dropped++;
    return ok;
  }).map((a) => ({
    id: a.id, bank: strOr(a.bank, 'حساب'), short: strOr(a.short, shortName(a.bank)), kind: ACC_KINDS.indexOf(a.kind) > -1 ? a.kind : 'جاری',
    accNo: strOr(a.accNo, '').replace(/[^0-9]/g, '').slice(0, 24), smsUnit: a.smsUnit === 'تومان' ? 'تومان' : 'ریال',
    pan: strOr(a.pan, '').replace(/[^0-9 ]/g, '').slice(0, 19), iban: strOr(a.iban, '').replace(/[^A-Za-z0-9 ]/g, '').slice(0, 34),
    brand: SAFE_COLOR.test(a.brand || '') ? a.brand : BRANDS[0], opening: Math.round(numOr(a.opening, 0)), archived: false
  }));
  let people = (Array.isArray(d && d.people) ? d.people : []).filter((p) => {
    const ok = p && idOk(p.id) && typeof p.name === 'string';
    if (!ok) dropped++;
    return ok;
  }).map((p) => ({ id: p.id, name: strOr(p.name, ''), role: strOr(p.role, 'دیگر'), opening: Math.round(numOr(p.opening, 0)), internal: !!p.internal || p.id === 0, archived: !!p.archived, accountId: p.accountId }));
  if (!people.some((p) => p.id === 0)) people = [{ id: 0, name: 'خودم / متفرقه', role: 'داخلی', opening: 0, internal: true }].concat(people);
  const accIds = new Set(accounts.map((a) => a.id));
  const txs = (Array.isArray(d && d.txs) ? d.txs : []).filter((t) => {
    const ok = t && idOk(t.id) && TYPES[t.type] && t.type !== 'انتقال' && numOr(t.amount, -1) >= 0 && accIds.has(t.accountId)
      && numOr(t.jy, 0) > 1300 && numOr(t.jm, 0) >= 1 && numOr(t.jm, 0) <= 12 && numOr(t.jd, 0) >= 1 && numOr(t.jd, 0) <= 31;
    if (!ok) dropped++;
    return ok;
  }).map((t) => ({
    ...t,
    amount: Math.round(numOr(t.amount, 0)), costPrice: t.costPrice == null ? null : Math.round(numOr(t.costPrice, 0)),
    expectedReturn: t.expectedReturn == null ? null : Math.round(numOr(t.expectedReturn, 0)),
    jy: numOr(t.jy, 0), jm: numOr(t.jm, 0), jd: numOr(t.jd, 0),
    targetId: accIds.has(t.targetId) ? t.targetId : null, personId: idOk(t.personId) ? t.personId : 0,
    autoFor: idOk(t.autoFor) ? t.autoFor : undefined,
    title: strOr(t.title, t.type), note: strOr(t.note, ''), category: strOr(t.category, ''), scope: strOr(t.scope, '')
  }));
  // Each party belongs to exactly one card: keep its card, else the card of its first transaction
  people.forEach((p) => {
    if (p.internal) { delete p.accountId; return; }
    if (!accIds.has(p.accountId)) {
      const first = txs.find((t) => t.personId === p.id);
      p.accountId = first ? first.accountId : (accounts[0] ? accounts[0].id : null);
    }
  });
  // A party used on another card gets its own copy there, so cards never share parties
  const byId = new Map(people.map((p) => [p.id, p]));
  txs.forEach((t) => {
    const p = byId.get(t.personId);
    if (!p || p.internal || p.accountId === t.accountId) return;
    const cid = (String(p.id) + '-' + t.accountId).slice(0, 64);
    if (!byId.has(cid)) {
      const copy = { ...p, id: cid, accountId: t.accountId, opening: 0 };
      people.push(copy); byId.set(cid, copy);
    }
    t.personId = cid;
  });
  return { accounts, people, txs, currency: d && d.currency === 'ریال' ? 'ریال' : 'تومان', dropped };
}
// What the assistant remembers, plain data only, capped: sender→party (cp), word→category (cat), party→usual category/note/amount (pt),
// how «تومن» is meant (slang / sv votes) and the voice engine choice
function cleanHints(h) {
  const out = { cp: {}, cat: {}, pt: {}, slang: null, sv: {}, engine: 'auto', micSens: 'normal', micPause: 'normal', micAcc: 'balanced', micStopMode: 'auto' };
  if (!h || typeof h !== 'object') return out;
  if (h.cp && typeof h.cp === 'object') {
    Object.keys(h.cp).slice(-200).forEach((k) => { if (k.length < 80 && typeof h.cp[k] === 'string' && SAFE_ID.test(h.cp[k])) out.cp[k] = h.cp[k]; });
  }
  if (h.cat && typeof h.cat === 'object') {
    Object.keys(h.cat).slice(-300).forEach((k) => { if (k.length < 40 && CAT_LIST.indexOf(h.cat[k]) > -1) out.cat[k] = h.cat[k]; });
  }
  if (h.pt && typeof h.pt === 'object') {
    Object.keys(h.pt).slice(-300).forEach((k) => {
      const v = h.pt[k];
      if (SAFE_ID.test(k) && v && typeof v === 'object') {
        out.pt[k] = { c: CAT_LIST.indexOf(v.c) > -1 ? v.c : '', n: strOr(v.n, '').slice(0, 60), a: Math.max(0, Math.round(numOr(v.a, 0))), t: TYPES[v.t] ? v.t : '', k: Math.min(999, Math.max(0, Math.round(numOr(v.k, 1)))) };
      }
    });
  }
  if ([1, 1000, 1000000].indexOf(+h.slang) > -1) out.slang = +h.slang;
  if (h.sv && typeof h.sv === 'object') [1, 1000, 1000000].forEach((k) => { if (numOr(h.sv[k], 0) > 0) out.sv[k] = Math.min(99, Math.round(numOr(h.sv[k], 0))); });
  if (['auto', 'offline', 'online'].indexOf(h.engine) > -1) out.engine = h.engine;
  if (['low', 'normal', 'high'].indexOf(h.micSens) > -1) out.micSens = h.micSens;
  if (['fast', 'normal', 'long'].indexOf(h.micPause) > -1) out.micPause = h.micPause;
  if (['fast', 'balanced', 'strict'].indexOf(h.micAcc) > -1) out.micAcc = h.micAcc;
  if (['auto', 'manual', 'hold'].indexOf(h.micStopMode) > -1) out.micStopMode = h.micStopMode;
  return out;
}
function sanitizeNotifs(list) {
  return (Array.isArray(list) ? list : []).filter((n) => n && typeof n.id === 'string' && SAFE_ID.test(n.id) && NOTIF_META[n.type])
    .map((n) => ({ ...n, title: strOr(n.title, ''), body: strOr(n.body, ''), time: strOr(n.time, ''), jy: numOr(n.jy, 0), jm: numOr(n.jm, 1), jd: numOr(n.jd, 1), read: !!n.read }));
}
function sanitizeUser(u) {
  if (!u || typeof u !== 'object' || typeof u.username !== 'string') return null;
  const out = {};
  ['name', 'username', 'mobile', 'business', 'email', 'password', 'pwHash', 'pwSalt', 'rcHash', 'rcSalt'].forEach((k) => { if (typeof u[k] === 'string') out[k] = u[k].slice(0, 200); });
  out.name = out.name || out.username;
  out.avatarColor = SAFE_COLOR.test(u.avatarColor || '') ? u.avatarColor : BRANDS[0];
  return out;
}
// Fresh, real books: one cash wallet and the internal «خودم» party
function emptyBooks() {
  return {
    accounts: [{ id: uid(), bank: 'کیف پول نقد', short: 'نقد', kind: 'نقدی', pan: '', iban: '', brand: BRANDS[0], opening: 0, archived: false }],
    people: [{ id: 0, name: 'خودم / متفرقه', role: 'داخلی', opening: 0, internal: true }],
    txs: []
  };
}

/* ============================== local safety net: rolling snapshots ==============================
   Up to 5 copies of the books live in their own localStorage key: one per day, plus one
   right before anything destructive (wipe, restore, fresh signup). */
const SNAP_KEY = 'daftar-hesab-snaps';
const SNAP_MAX = 5;
const SNAP_REASON = { daily: 'خودکار روزانه', wipe: 'قبل از حذف همه', restore: 'قبل از بازگردانی', signup: 'قبل از ثبت‌نام تازه' };
function booksOf() { return { currency: state.currency, accounts: state.accounts, people: state.people, txs: state.txs }; }
function loadSnaps() {
  try { const v = JSON.parse(localStorage.getItem(SNAP_KEY) || '[]'); return Array.isArray(v) ? v : []; } catch (e) { return []; }
}
// Snapshots may use at most this share of storage (UTF-16 chars) so the books always have room
const SNAP_BUDGET = 1200000;
function takeSnapshot(reason) {
  const data = JSON.parse(JSON.stringify(booksOf()));
  const list = loadSnaps();
  if (reason === 'daily' && list[0] && JSON.stringify(list[0].data) === JSON.stringify(data)) return;
  list.unshift({ at: Date.now(), reason, n: data.txs.length, data });
  while (list.length > SNAP_MAX) list.pop();
  while (list.length > 1 && JSON.stringify(list).length > SNAP_BUDGET) list.pop();
  // if storage is full, give up the oldest copies first
  while (list.length) {
    try { localStorage.setItem(SNAP_KEY, JSON.stringify(list)); return; } catch (e) { list.pop(); }
  }
  try { localStorage.removeItem(SNAP_KEY); } catch (e) { /* ignore */ }
}
function trimSnapshots(keep) {
  try {
    if (!keep) { localStorage.removeItem(SNAP_KEY); return; }
    localStorage.setItem(SNAP_KEY, JSON.stringify(loadSnaps().slice(0, keep)));
  } catch (e) { try { localStorage.removeItem(SNAP_KEY); } catch (e2) { /* ignore */ } }
}
function dailySnapshot() {
  const last = loadSnaps()[0];
  const start = new Date(); start.setHours(0, 0, 0, 0);
  if (state.txs.length && (!last || last.at < start.getTime())) takeSnapshot('daily');
}
function restoreSnapshot(at) {
  const snap = loadSnaps().find((x) => x.at === at);
  if (!snap) return;
  if (state.settingsUi.snapArmed !== at) {
    state.settingsUi.snapArmed = at; render();
    clearTimeout(state.settingsUi._st);
    state.settingsUi._st = setTimeout(() => { state.settingsUi.snapArmed = null; render(); }, 5000);
    return;
  }
  state.settingsUi.snapArmed = null;
  takeSnapshot('restore');
  applyBooks(snap.data);
  toast('بازگردانی شد — ' + faDigits(snap.n) + ' تراکنش');
}
function applyBooks(d) {
  const b = sanitizeBooks(d);
  state.accounts = b.accounts; state.people = b.people; state.txs = b.txs;
  state.currency = b.currency || state.currency;
  const live = b.accounts.filter((a) => !a.archived);
  const firstAcc = live[0] || b.accounts[0] || null;
  if (!live.some((a) => a.id === state.activeAccId)) {
    state.activeAccId = firstAcc ? firstAcc.id : null;
  }
  state.homeSlide = Math.max(0, live.findIndex((a) => a.id === state.activeAccId));
  if (typeof txDefaults === 'function') state.tx = txDefaults();
  if (typeof peopleFilterDefaults === 'function') state.peopleUi = peopleFilterDefaults();
  state.currentPersonId = null;
  state.currentAccountId = null;
  state.detail = { open: false, id: null, confirmDelete: false };
  state.statement = { open: false, personId: null };
  recalc(); save();
  go('home');
  return b.dropped;
}
const BACKUP_EVERY = 7 * 86400000;
function backupDue() { return state.txs.length > 0 && Date.now() - (state.lastExportAt || 0) > BACKUP_EVERY; }
function daysAgoLabel(ts) {
  if (!ts) return 'هرگز';
  const d = Math.floor((Date.now() - ts) / 86400000);
  return d <= 0 ? 'امروز' : d === 1 ? 'دیروز' : faDigits(d) + ' روز پیش';
}
function snapWhen(ts) {
  const d = new Date(ts);
  const j = jalaliOf(d);
  return shortDate(j.jy, j.jm, j.jd) + ' · ' + faDigits(('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2));
}
// Remind once per overdue period through the notification centre
function backupReminder() {
  if (!backupDue()) return;
  if (state.notifs.some((n) => n.type === 'backup' && !n.read && n.id.indexOf('bk-') === 0)) return;
  state.notifs.unshift({
    id: 'bk-' + Date.now(), type: 'backup', read: false, ...dOf(0), time: 'امروز',
    title: 'وقت پشتیبان‌گیری است',
    body: (state.lastExportAt ? 'آخرین فایل پشتیبان ' + daysAgoLabel(state.lastExportAt) + ' گرفته شده' : 'هنوز فایل پشتیبانی نگرفته‌اید') + ' — از تنظیمات یک نسخه ذخیره کنید'
  });
  save();
}

/* ============================== accounting engine ============================== */
function accEffect(t, accId) {
  if (t.type === 'انتقال') {
    if (t.accountId === accId) return -t.amount;
    if (t.targetId === accId) return t.amount;
    return 0;
  }
  if (t.accountId !== accId) return 0;
  if (t.type === 'فروش') return -(t.costPrice || 0);
  return (TYPES[t.type] || { sign: 0 }).sign * t.amount;
}
function partyDelta(t, people) {
  const per = people.find((p) => p.id === t.personId);
  if (per && per.internal) return 0;
  if (t.type === 'فروش') return t.amount;
  if (t.type === 'واریز') return -t.amount;
  if (t.type === 'برداشت') return t.amount;
  if (t.type === 'وام') return -(t.expectedReturn || t.amount);
  return 0;
}
function cashImpact(t) {
  if (t.type === 'انتقال') return 0;
  if (t.type === 'فروش') return -(t.costPrice || 0);
  return (TYPES[t.type] || { sign: 0 }).sign * t.amount;
}
function profitOf(t) {
  if (t.type === 'فروش' && t.costPrice) return t.amount - t.costPrice;
  if (t.type === 'سود') return t.amount;
  return 0;
}
// Derived data is cached per data revision: `save()` bumps state.rev and every commit
// replaces the txs array, so either change invalidates the cache.
const _memo = {};
function memo(name, fn) {
  const m = _memo[name];
  if (m && m.txs === state.txs && m.rev === state.rev && m.people === state.people && m.acc === state.activeAccId) return m.val;
  const val = fn();
  _memo[name] = { txs: state.txs, rev: state.rev, people: state.people, acc: state.activeAccId, val };
  return val;
}
/* ---------- every card is its own ledger ---------- */
function activeAccId() {
  const live = liveAccounts();
  if (live.some((a) => a.id === state.activeAccId)) return state.activeAccId;
  return live.length ? live[0].id : null;
}
// Parties of a card, most recently used first, then the rest; archived and internal ones never appear
function recentPartiesOf(accountId, n) {
  const seen = {};
  const out = [];
  const ok = (p) => p && !p.internal && !p.archived && p.accountId === accountId;
  state.txs.forEach((t) => {
    if (t.accountId === accountId && t.personId && !seen[t.personId]) {
      seen[t.personId] = 1;
      const p = state.people.find((x) => x.id === t.personId);
      if (ok(p)) out.push(p);
    }
  });
  state.people.forEach((p) => { if (ok(p) && !seen[p.id]) { seen[p.id] = 1; out.push(p); } });
  return out.slice(0, n || 6);
}
function cardTxs() { return memo('cardTxs', () => { const id = activeAccId(); return state.txs.filter((t) => t.accountId === id); }); }
function cardPeople() { const id = activeAccId(); return state.people.filter((p) => !p.internal && !p.archived && p.accountId === id); }
// Balance of the active card after each of its transactions, in the order they happened
function txChrono(list) {
  const order = new Map(state.txs.map((t, i) => [t.id, i]));
  return list.slice().sort((a, b) => (dateKeyOf(a) - dateKeyOf(b)) || (a.autoFor === b.id ? 1 : b.autoFor === a.id ? -1 : 0) || ((a.at || 0) - (b.at || 0)) || (order.get(b.id) - order.get(a.id)));
}
function cardRunning() {
  return memo('cardRunning', () => {
    const id = activeAccId();
    const acc = state.accounts.find((a) => a.id === id);
    let run = acc ? (acc.opening || 0) : 0;
    const map = new Map();
    txChrono(cardTxs()).forEach((t) => { run += accEffect(t, id); map.set(t.id, run); });
    return map;
  });
}
function setActiveCard(id) {
  if (!state.accounts.some((a) => a.id === id) || state.activeAccId === id) return false;
  state.activeAccId = id;
  state.homeSlide = Math.max(0, liveAccounts().findIndex((a) => a.id === id));
  state.tx.partyFilter = null;
  save();
  return true;
}
// نسبت وصولِ هر فروش نسیه (FIFO): پرداخت‌شده = ۱۰۰٪؛ واریزهای دستی به قدیمی‌ترین نسیه‌های باز تخصیص می‌یابند
// One pass per party over all credit sales (was one pass per sale — quadratic on long histories)
function saleRatios() {
  return memo('saleRatios', () => {
    const internal = new Set(state.people.filter((p) => p.internal).map((p) => p.id));
    const pool = new Map();
    const credits = new Map();
    cardTxs().forEach((x) => {
      if (x.type === 'واریز' && !x.autoFor) pool.set(x.personId, (pool.get(x.personId) || 0) + x.amount);
      else if (x.type === 'فروش' && x.paid === false && !internal.has(x.personId)) {
        if (!credits.has(x.personId)) credits.set(x.personId, []);
        credits.get(x.personId).push(x);
      }
    });
    const ratio = new Map();
    credits.forEach((list, pid) => {
      let left = pool.get(pid) || 0;
      list.sort((a, b) => (dateKeyOf(a) - dateKeyOf(b)) || String(a.id).localeCompare(String(b.id)));
      list.forEach((c) => {
        const take = Math.max(0, Math.min(left, c.amount));
        left -= take;
        ratio.set(c.id, c.amount ? take / c.amount : 1);
      });
    });
    return ratio;
  });
}
function saleRatio(t) {
  if (t.type !== 'فروش' || t.paid !== false) return 1;
  const r = saleRatios().get(t.id);
  return r === undefined ? 1 : r;
}
// صندوق سود (مبنای نقدی): سود فروش نقدی همان لحظه، سود نسیه به نسبت وصول
function profitBook() { return memo('profitBook', profitBookCalc); }
function profitBookCalc() {
  const src = cardTxs();
  const rows = src.filter((t) => profitOf(t) > 0).map((t) => {
    const full = profitOf(t);
    const ratio = saleRatio(t);
    return { t, full, ratio, credit: ratio < 1, realized: Math.round(full * ratio), pending: Math.round(full * (1 - ratio)) };
  });
  const withdrawn = src.filter((t) => t.fromProfit).reduce((n, t) => n + t.amount, 0);
  const realized = rows.reduce((n, r) => n + r.realized, 0);
  const pending = rows.reduce((n, r) => n + r.pending, 0);
  return {
    rows, realized, pending, withdrawn,
    remaining: realized - withdrawn,
    sale: rows.filter((r) => r.t.type === 'فروش').reduce((n, r) => n + r.realized, 0),
    fin: rows.filter((r) => r.t.type !== 'فروش').reduce((n, r) => n + r.realized, 0),
    withdrawals: src.filter((t) => t.fromProfit)
  };
}
// ماه‌های موجود در داده‌ها (به‌علاوهٔ ماه جاری)، جدیدترین اول
function availableMonths() {
  const set = {};
  cardTxs().forEach((t) => { set[t.jy * 100 + t.jm] = { jy: t.jy, jm: t.jm }; });
  const now = jToday();
  set[now.jy * 100 + now.jm] = { jy: now.jy, jm: now.jm };
  return Object.keys(set).map((k) => set[k]).sort((a, b) => (b.jy * 100 + b.jm) - (a.jy * 100 + a.jm));
}
function prevMonth(jy, jm) { return jm > 1 ? { jy, jm: jm - 1 } : { jy: jy - 1, jm: 12 }; }
function monthReport(jy, jm) {
  const src = cardTxs().filter((t) => t.jy === jy && t.jm === jm);
  const paidOut = src.filter((t) => t.type === 'برداشت' && t.paid !== false);
  const cashIn = src.reduce((n, t) => n + Math.max(cashImpact(t), 0), 0);
  const cashOut = src.reduce((n, t) => n + Math.max(-cashImpact(t), 0), 0);
  const gross = src.reduce((n, t) => {
    if (t.type === 'فروش' && t.costPrice) return n + Math.round((t.amount - t.costPrice) * saleRatio(t));
    if (t.type === 'سود') return n + t.amount;
    return n;
  }, 0);
  // Buy-and-sell happen together: the cost of goods is the cost price of this month's sales, counted once
  const goods = src.filter((t) => t.type === 'فروش' && t.costPrice).reduce((n, t) => n + t.costPrice, 0);
  const biz = paidOut.filter((t) => (t.scope || guessScope(t.type, t.category)) === 'کاری' && t.category !== COGS_CAT).reduce((n, t) => n + t.amount, 0);
  const personal = paidOut.filter((t) => (t.scope || guessScope(t.type, t.category)) === 'شخصی').reduce((n, t) => n + t.amount, 0);
  // Loan interest (expected return − amount) is a finance cost of the month the loan was taken
  const loans = src.filter((t) => t.type === 'وام' && (t.expectedReturn || 0) > t.amount);
  const loanCost = (scope) => loans.filter((t) => (t.scope || 'شخصی') === scope).reduce((n, t) => n + (t.expectedReturn - t.amount), 0);
  const bizLoan = loanCost('کاری');
  const personalLoan = loanCost('شخصی');
  const byCat = {};
  paidOut.forEach((t) => { const k = t.category || 'بدون دسته'; byCat[k] = (byCat[k] || 0) + t.amount; });
  if (goods) byCat[SOLD_CAT] = (byCat[SOLD_CAT] || 0) + goods;
  return { cashIn, cashOut, gross, goods, biz, bizLoan, personal, personalLoan, net: gross - biz - bizLoan, saved: cashIn - cashOut, byCat, count: src.length };
}
function recalc() {
  state.accounts.forEach((a) => {
    a.balance = (a.opening || 0) + state.txs.reduce((n, t) => n + accEffect(t, a.id), 0);
  });
  state.people.forEach((p) => {
    if (p.internal) { p.balance = 0; p.last = null; return; }
    const mine = state.txs.filter((t) => t.personId === p.id);
    p.balance = (p.opening || 0) + mine.reduce((n, t) => n + partyDelta(t, state.people), 0);
    const sorted = mine.slice().sort((a, b) => dateKeyOf(b) - dateKeyOf(a));
    p.last = sorted.length ? shortDate(sorted[0].jy, sorted[0].jm, sorted[0].jd) : null;
  });
}
function liveAccounts() { return state.accounts.filter((a) => !a.archived); }
function realPeople() { return state.people.filter((p) => !p.internal); }
// Pickers and lists hide archived parties; their history stays intact
function activePeople() { return state.people.filter((p) => !p.internal && !p.archived); }

function autoReceipt(t) {
  return {
    id: t.id + '-r', at: t.at || Date.now(), type: 'واریز', title: 'وصول ' + t.title, amount: t.amount,
    accountId: t.accountId, personId: t.personId, jy: t.jy, jm: t.jm, jd: t.jd,
    note: '', scope: t.scope || 'کاری', autoFor: t.id
  };
}
function commitTx(tx, editingId) {
  if (editingId) state.txs = state.txs.map((t) => (t.id === editingId ? tx : t));
  else state.txs = [tx, ...state.txs];
  state.txs = state.txs.filter((t) => t.autoFor !== tx.id);
  if (tx.type === 'فروش' && tx.paid !== false) state.txs = [autoReceipt(tx), ...state.txs];
  state.lastAddedId = tx.id;
  recalc(); save();
}
function removeTxById(id) {
  const target = state.txs.find((t) => t.id === id);
  const before = state.txs.length;
  let next = state.txs.filter((t) => t.id !== id && t.autoFor !== id);
  if (target && target.autoFor) {
    next = next.map((t) => (t.id === target.autoFor && t.type === 'فروش' ? { ...t, paid: false } : t));
  }
  state.txs = next;
  const hadAuto = state.txs.length < before - 1;
  recalc(); save();
  return hadAuto;
}

// Row model: line 1 = party (or «بدون طرف حساب») + type badge; line 2 = what it was for
function txView(t) {
  const info = TYPES[t.type] || TYPES['واریز'];
  const per = state.people.find((p) => p.id === t.personId);
  const party = per && !per.internal ? per.name : 'بدون طرف حساب';
  const isSale = t.type === 'فروش';
  const typeLabel = t.autoFor ? 'وصول فروش' : (isSale && t.paid === false ? 'فروش نسیه' : t.type);
  const autoDesc = autoTxDescription(t, per, null);
  const tPart = t.title && t.title !== party && t.title.indexOf(party) < 0 ? t.title : '';
  const nPart = t.note && t.note !== tPart ? t.note : '';
  const cPart = t.category && t.category !== tPart && t.category !== nPart ? t.category : '';
  const desc = [tPart, nPart, cPart].filter(Boolean);
  const base = { id: t.id, glyph: info.glyph, title: party, party, typeLabel, date: dateLabel(t.jy, t.jm, t.jd) };
  // A sale reads as a sale: its price in the accent colour, profit on the second line
  if (isSale) {
    const profit = (t.amount || 0) - (t.costPrice || 0);
    return { ...base, meta: ['سود ' + fmt(profit)].concat(desc.length ? desc : [autoDesc]).join(' · '), amountText: fmt(t.amount), color: 'var(--pri)', typeColor: 'var(--pri)' };
  }
  const imp = cashImpact(t);
  const sign = imp > 0 ? '+' : imp < 0 ? '−' : '';
  return { ...base, meta: desc.join(' · ') || autoDesc, amountText: sign + fmt(t.amount), color: tone(t.type), typeColor: tone(t.type) };
}
