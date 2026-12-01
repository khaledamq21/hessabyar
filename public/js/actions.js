/* دفتر حساب — User actions: toast, navigation, sheets, reports, settings, auth, profile, notifications, smart entry
   Classic script sharing one global scope with the other files in js/ (loaded in order by index.html). */
'use strict';

/* ============================== toast ============================== */
let _toastTimer = null, _toastTimer2 = null;
// Dynamic-Island style toast: springs down, then lifts away. Removal touches only
// the toast node (no full render), so it never disturbs typing.
// act = { label, action } renders a tappable button (e.g. Undo) and keeps the toast up longer
function toast(msg, kind, act) {
  state.toast = msg;
  state.toastKind = kind || 'ok';
  state.toastAct = act || null;
  _lastToast = '';
  clearTimeout(_toastTimer); clearTimeout(_toastTimer2);
  _toastTimer = setTimeout(() => {
    const t = document.querySelector('#toast-wrap .toast');
    if (t) t.classList.add('leaving');
    _toastTimer2 = setTimeout(() => {
      state.toast = ''; state.toastAct = null; _lastToast = '';
      const w = document.getElementById('toast-wrap'); if (w) w.innerHTML = '';
    }, 260);
  }, act ? 5000 : 2300);
  render();
}
// Validation failure: red toast + shake the offending control (macOS wrong-password shake)
function fail(msg, sel) {
  toast(msg, 'err');
  if (sel) shake(sel);
  buzz([10, 40, 10]);
}
function shake(sel) {
  const el = typeof sel === 'string' ? document.querySelector(sel) : sel;
  if (!el) return;
  el.classList.remove('shake'); void el.offsetWidth; el.classList.add('shake');
}
function buzz(p) { try { if (navigator.vibrate) navigator.vibrate(p); } catch (e) { /* unsupported (iOS) */ } }

/* ============================== navigation ============================== */
// _navDir drives the screen transition: push/pop slide (iOS navigation), tab = fade-through
let _navDir = null;
const PARENT_ROUTE = {
  person: 'people',
  profit: 'people',
  voiceSettings: 'settings',
  profile: 'settings',
  accounts: 'home',
  report: 'home',
  notifications: 'home',
  smart: 'home'
};
function showNav() { const n = document.getElementById('nav-wrap'); if (n) n.classList.remove('nav-hidden'); }
function leaveSmartIfNeeded(nextRoute) { if (state.route === 'smart' && nextRoute !== 'smart' && typeof chatAbortTurn === 'function') chatAbortTurn(); }
function go(route) {
  if (typeof hideTip === 'function') hideTip();
  leaveSmartIfNeeded(route);
  showNav();
  if (route !== state.route) _navDir = 'tab';
  state.route = route;
  state.navStack = [];
  state.tx.filterSheet = false;
  if (state.peopleUi) state.peopleUi.filterSheet = false;
  render();
}
function push(route, params) {
  if (typeof hideTip === 'function') hideTip();
  const nextAcc = params && 'accountId' in params ? params.accountId : state.currentAccountId;
  const nextPer = params && 'personId' in params ? params.personId : state.currentPersonId;
  if (state.route === route && state.currentAccountId === nextAcc && state.currentPersonId === nextPer) {
    showNav();
    render();
    return;
  }
  leaveSmartIfNeeded(route);
  showNav();
  _navDir = 'push';
  state.navStack.push({ route: state.route, currentAccountId: state.currentAccountId, currentPersonId: state.currentPersonId });
  if (state.navStack.length > 20) state.navStack.shift();
  state.route = route;
  if (params && 'accountId' in params) state.currentAccountId = params.accountId;
  if (params && 'personId' in params) state.currentPersonId = params.personId;
  render();
}
function back() {
  if (typeof hideTip === 'function') hideTip();
  showNav();
  _navDir = 'pop';
  let prev = state.navStack.pop();
  while (prev && prev.route === 'person' && !state.people.some((p) => p.id === prev.currentPersonId)) {
    prev = state.navStack.pop();
  }
  const nextRoute = prev ? prev.route : (PARENT_ROUTE[state.route] || 'home');
  leaveSmartIfNeeded(nextRoute);
  if (prev) {
    state.route = prev.route;
    state.currentAccountId = prev.currentAccountId;
    state.currentPersonId = prev.currentPersonId;
  } else {
    state.route = nextRoute;
  }
  render();
}

/* ============================== tx sheet actions ============================== */
function openSheet(type, accountId) {
  const t = jToday();
  const s = emptySheet(t);
  s.open = true;
  s.type = type || 'برداشت';
  const active = homeActiveAccount();
  s.accountId = accountId || activeAccId();
  const live = liveAccounts();
  const other = live.find((a) => a.id !== s.accountId);
  s.targetId = other ? other.id : null;
  // interest comes from the bank, not from a person
  if (s.type === 'سود') s.personId = 0;
  if (state.route === 'person') s.personId = state.currentPersonId;
  state.sheet = s;
  render();
}
function closeSheet() { state.sheet.open = false; render(); }
function pickType(type) {
  state.sheet.type = type;
  if (type !== 'فروش') state.sheet.paid = true;
  if (type === 'فروش' && state.sheet.personId === 0) state.sheet.personId = null;
  // a person chosen for a withdrawal is not the source of bank interest
  if (type === 'سود') { state.sheet.personId = 0; state.sheet.query = ''; }
  render();
}
function pickAccount(id) {
  state.sheet.accountId = id;
  if (state.sheet.targetId === id) {
    const other = liveAccounts().find((a) => a.id !== id);
    state.sheet.targetId = other ? other.id : null;
  }
  render();
}
function pickTarget(id) { state.sheet.targetId = id; render(); }
function clearSheetPerson() { state.sheet.personId = null; render(); }
function pickSheetPerson(id) { state.sheet.personId = id; state.sheet.query = ''; render(); }
function createSheetPerson() {
  const name = state.sheet.query.trim();
  if (!name) return;
  const accId = state.sheet.accountId || activeAccId();
  const nq = typeof normPeopleText === 'function' ? normPeopleText(name) : name;
  const existing = state.people.find((x) => !x.internal && !x.archived && x.accountId === accId && (typeof normPeopleText === 'function' ? normPeopleText(x.name) : x.name) === nq);
  if (existing) {
    state.sheet.personId = existing.id;
    state.sheet.query = '';
    render();
    return;
  }
  const p = { id: uid(), name, role: 'دیگر', opening: 0, balance: 0, internal: false, accountId: accId };
  state.people.push(p);
  recalc();
  state.sheet.personId = p.id;
  state.sheet.query = '';
  save();
  render();
}
function pickDateToday() {
  const t = jToday();
  state.sheet.jy = t.jy; state.sheet.jm = t.jm; state.sheet.jd = t.jd; state.sheet.calOpen = false;
  render();
}
function pickDateYesterday() {
  const t = addDays(jToday().jy, jToday().jm, jToday().jd, -1);
  state.sheet.jy = t.jy; state.sheet.jm = t.jm; state.sheet.jd = t.jd; state.sheet.calOpen = false;
  render();
}
function toggleCal() {
  state.sheet.calOpen = !state.sheet.calOpen;
  state.sheet.calY = state.sheet.jy; state.sheet.calM = state.sheet.jm;
  render();
}
let _calDir = null;
function calPrev() {
  _calDir = 'prev';
  state.sheet.calM -= 1;
  if (state.sheet.calM < 1) { state.sheet.calM = 12; state.sheet.calY -= 1; }
  render();
}
function calNext() {
  _calDir = 'next';
  state.sheet.calM += 1;
  if (state.sheet.calM > 12) { state.sheet.calM = 1; state.sheet.calY += 1; }
  render();
}
function pickCalDay(d) {
  state.sheet.jy = state.sheet.calY; state.sheet.jm = state.sheet.calM; state.sheet.jd = d; state.sheet.calOpen = false;
  render();
}
function pickScope(scope) { state.sheet.scope = scope; render(); }
function pickCategory(cat) { state.sheet.category = state.sheet.category === cat ? '' : cat; render(); }
function setPaid(v) { state.sheet.paid = v; render(); }

// One place that says what a valid entry is: the form and the assistant both come through here.
// f is in stored units (Toman). Returns {tx, isSale, isDraw, title} or {err, sel}; sel names the control to shake.
function buildTx(f) {
  const val = f.amount || 0;
  const isSale = f.type === 'فروش';
  const isLoan = f.type === 'وام';
  const isTransfer = f.type === 'انتقال';
  if (!val) return { err: isSale ? 'مبلغ فروش را وارد کنید' : 'مبلغ را وارد کنید', sel: isSale ? 'price' : 'amount' };
  const party = state.people.find((p) => p.id === f.personId);
  const internalOk = f.allowInternal && party && party.internal && !isSale;
  if (!party || (party.internal && !internalOk)) return { err: 'طرف حساب را انتخاب یا بسازید', sel: 'party' };
  if (!f.accountId) return { err: 'حساب را انتخاب کنید', sel: 'form' };
  const costVal = isSale ? (f.costPrice || 0) : 0;
  const expVal = isLoan ? (f.expectedReturn || val) : 0;
  if (isSale && !costVal) return { err: 'قیمت خرید (تمام‌شده) را وارد کنید', sel: 'cost' };
  if (isSale && costVal >= val) return { err: 'قیمت فروش باید بیشتر از قیمت خرید باشد', sel: 'pair' };
  if (isLoan && expVal < val) return { err: 'مبلغ بازگشت نمی‌تواند کمتر از مبلغ وام باشد', sel: 'amount' };
  if (isTransfer && f.accountId === f.targetId) return { err: 'حساب مبدأ و مقصد نمی‌توانند یکی باشند', sel: 'form' };
  if (isTransfer && !f.targetId) return { err: 'حساب مقصد را انتخاب کنید', sel: 'form' };
  const target = state.accounts.find((a) => a.id === f.targetId);
  const isDraw = f.type === 'برداشت' && !!f.fromProfit;
  const trimmedNote = (f.note || '').trim();
  const autoDesc = autoTxDescription(f, party, target);
  const note = trimmedNote || autoDesc;
  const title = trimmedNote
    || (f.type === 'برداشت' && f.category ? f.category : '')
    || autoDesc;
  const old = f.editingId ? (state.txs.find((x) => x.id === f.editingId) || {}) : null;
  const tx = {
    id: f.editingId || uid(), at: f.editingId ? (old.at || 0) : Date.now(),
    type: f.type, amount: val, accountId: f.accountId,
    costPrice: isSale ? costVal : null, expectedReturn: isLoan ? expVal : null, paid: isSale ? f.paid !== false : true,
    targetId: isTransfer ? f.targetId : null, personId: f.personId,
    jy: f.jy, jm: f.jm, jd: f.jd, note, noteAuto: !trimmedNote, title,
    category: f.type === 'برداشت' ? (f.category || '') : '',
    scope: f.scope || guessScope(f.type, f.category),
    fromProfit: isDraw,
    ...(old && old.autoFor ? { autoFor: old.autoFor } : {})
  };
  return { tx, isSale, isLoan, isDraw, title, costVal, expVal };
}
const SHEET_SEL = { amount: '.sheet .amt-compact', price: '.sheet .amt-pair .amt-compact:last-child', cost: '.sheet .amt-pair .amt-compact:first-child', pair: '.sheet .amt-pair', party: '#sh-party-row', form: '.sheet .form-group' };
function submitTx() {
  const s = state.sheet;
  const f = {
    type: s.type, amount: storeAmt(s.amount), costPrice: s.type === 'فروش' ? storeAmt(s.costPrice) : 0,
    expectedReturn: s.type === 'وام' ? storeAmt(s.expectedReturn) : 0, paid: s.paid, personId: s.personId, accountId: s.accountId,
    targetId: s.targetId, jy: s.jy, jm: s.jm, jd: s.jd, note: s.note, category: s.category, scope: s.scope,
    // the form can leave the party empty («بدون طرف حساب»); a sale still needs a customer
    fromProfit: s.fromProfit, editingId: s.editingId, allowInternal: true
  };
  const r = buildTx(f);
  if (r.err) { fail(r.err, SHEET_SEL[r.sel]); return; }
  const { tx, isSale, isLoan, isDraw, title, costVal, expVal } = r;
  const val = tx.amount;
  const wasEdit = !!s.editingId;
  commitTx(tx, s.editingId);
  if (!wasEdit) assistLearn(tx);
  state.sheet.open = false;
  // a bank SMS: remember its sender, then open the next SMS of the paste (if any)
  const rc = s.fromSms ? smsAfterSave(tx.personId) : null;
  const rcNote = !rc ? '' : rc.ok ? ' · با ماندهٔ بانک یکی است ✓' : ' · ماندهٔ بانک ' + fmt(rc.bankBal) + ' است؛ ' + fmt(Math.abs(rc.diff)) + ' اختلاف دارد';
  const lead = wasEdit ? 'ویرایش شد · ' : 'ثبت شد · ';
  const msg = isSale
    ? lead + title + ' · خرید ' + fmt(costVal) + ' کم شد' + (s.paid === false ? ' · بدهی مشتری ' + fmt(val) : ' · سود ' + fmt(val - costVal) + ' ' + cur())
    : isDraw ? lead + title + ' · ' + fmt(val) + ' از صندوق سود'
    : isLoan ? lead + title + ' · ' + fmt(val) + ' · بازگشت ' + fmt(expVal) + ' ' + cur()
    : lead + title + ' · ' + fmt(val) + ' ' + cur();
  buzz(12);
  toast(msg + rcNote, rc && !rc.ok ? 'err' : undefined);
}

function openEditSheet(id) {
  const raw = state.txs.find((x) => x.id === id);
  if (!raw) return;
  const parent = raw.autoFor ? state.txs.find((x) => x.id === raw.autoFor) : null;
  const t = parent || raw;
  state.sheet = {
    open: true, editingId: t.id, type: t.type, amount: showAmt(t.amount),
    costPrice: showAmt(t.costPrice), expectedReturn: showAmt(t.expectedReturn),
    paid: t.paid !== false, accountId: t.accountId,
    targetId: t.targetId || (liveAccounts().find((a) => a.id !== t.accountId) || {}).id || null,
    personId: t.personId, note: t.noteAuto ? '' : (t.note || ''), query: '',
    jy: t.jy, jm: t.jm, jd: t.jd, calOpen: false, calY: t.jy, calM: t.jm,
    category: t.category || '', scope: t.scope || null, fromProfit: !!t.fromProfit
  };
  state.detail = { open: false, id: null, confirmDelete: false };
  render();
}
function openDetail(id) { state.detail = { open: true, id, confirmDelete: false }; render(); }
function closeDetail() { state.detail.open = false; render(); }
function toggleSheetFromProfit() { state.sheet.fromProfit = !state.sheet.fromProfit; render(); }
// Money taken out of the profit pot is my own spending: no party to name
function drawFromProfit() { openSheet('برداشت', null); state.sheet.fromProfit = true; state.sheet.scope = 'شخصی'; state.sheet.personId = 0; render(); }

/* ============================== report actions ============================== */
function pickReportMonth(jy, jm) { state.reportMonth = { jy, jm }; render(); }
function exportReportCsv() {
  const m = state.reportMonth;
  const c = cur();
  const scaleAmt = (n) => Math.round((n || 0) * CUR_FACTOR);
  const head = ['تاریخ', 'نوع', 'عنوان', 'دسته', 'شخصی یا کاری', 'طرف حساب', 'حساب', 'مبلغ (' + c + ')', 'قیمت خرید (' + c + ')', 'سود (' + c + ')'];
  const rows = cardTxs().filter((t) => t.jy === m.jy && t.jm === m.jm).sort((a, b) => b.jd - a.jd).map((t) => {
    const acc = state.accounts.find((a) => a.id === t.accountId);
    const per = state.people.find((p) => p.id === t.personId);
    const pr = profitOf(t);
    return [
      dateLabel(t.jy, t.jm, t.jd), t.type + (t.paid === false ? ' (نسیه)' : ''), t.title,
      t.category || '—', t.scope || guessScope(t.type, t.category),
      per ? per.name : '—', acc ? acc.bank : '—', scaleAmt(t.amount), t.costPrice ? scaleAmt(t.costPrice) : '', pr ? scaleAmt(pr) : ''
    ];
  });
  const csv = '﻿' + [head, ...rows].map((r) => r.map((c) => '"' + String(c).replace(/"/g, '""') + '"').join(',')).join('\r\n');
  try {
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url; a.download = 'گزارش-' + JMONTHS[m.jm - 1] + '-' + m.jy + '.csv';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    toast('فایل اکسل ' + JMONTHS[m.jm - 1] + ' دانلود شد');
  } catch (e) { toast('خروجی در این مرورگر ممکن نیست'); }
}
function copyReportSummary() {
  const m = state.reportMonth;
  const r = monthReport(m.jy, m.jm);
  const txt = [
    'گزارش ' + JMONTHS[m.jm - 1] + ' ' + faDigits(m.jy),
    'ورودی نقدی: ' + fmt(r.cashIn), 'خروجی نقدی: ' + fmt(r.cashOut),
    'سود ناخالص: ' + fmt(r.gross), 'هزینه کاری: ' + fmt(r.biz),
    'سود خالص کاری: ' + (r.net < 0 ? '−' : '') + fmt(r.net), 'هزینه شخصی: ' + fmt(r.personal)
  ].join('\n');
  if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(txt).then(() => toast('خلاصه کپی شد'), () => toast('کپی نشد'));
  else toast('کپی در این مرورگر پشتیبانی نمی‌شود');
}
// Delete: sheet slides away, then the row collapses out of the list (iOS Mail) before the data is removed
let _deleting = false;
function deleteDetailTx() {
  if (!state.detail.confirmDelete) { state.detail.confirmDelete = true; render(); return; }
  if (_deleting) return;
  const id = state.detail.id;
  const targetTx = state.txs.find((x) => x.id === id);
  const wasAutoReceipt = !!(targetTx && targetTx.autoFor);
  state.detail = { open: false, id: null, confirmDelete: false };
  render();
  const rows = document.querySelectorAll('#content .list-row[data-id="' + cssEscape(id) + '"], #content .list-row[data-id="' + cssEscape(id + '-r') + '"]');
  const finish = () => {
    _deleting = false;
    const hadAuto = removeTxUndoable(id);
    const msg = hadAuto ? 'فروش و وصول خودکارش حذف شد' : wasAutoReceipt ? 'وصول حذف شد — فروش به نسیه تبدیل شد' : 'تراکنش حذف شد';
    toast(msg, 'ok', { label: 'برگرداندن', action: 'undoDelete' });
  };
  if (!rows.length || reducedMotion()) { finish(); return; }
  _deleting = true;
  rows.forEach(collapseOut);
  setTimeout(finish, 320);
}
// Gmail-style undo: put the removed rows back exactly where they were
let _undoBuf = null;
// Remove an entry (and its automatic receipt) but keep it for «برگرداندن»
function removeTxUndoable(id) {
  _undoBuf = state.txs.map((t, i) => ({ t, i })).filter((x) => x.t.id === id || x.t.autoFor === id);
  return removeTxById(id);
}
function undoDelete() {
  if (!_undoBuf || !_undoBuf.length) return;
  let txs = state.txs.slice();
  _undoBuf.slice().sort((a, b) => a.i - b.i).forEach((x) => { txs.splice(Math.min(x.i, txs.length), 0, x.t); });
  const restoredParents = _undoBuf.filter((x) => x.t.autoFor).map((x) => x.t.autoFor);
  if (restoredParents.length) {
    txs = txs.map((t) => (restoredParents.indexOf(t.id) > -1 && t.type === 'فروش' ? { ...t, paid: true } : t));
  }
  state.txs = txs;
  state.lastAddedId = (_undoBuf.find((x) => !x.t.autoFor) || _undoBuf[0]).t.id;
  _undoBuf = null;
  recalc(); save();
  toast('تراکنش برگردانده شد');
}
function collapseOut(el) {
  const g = el.parentElement ? parseFloat(getComputedStyle(el.parentElement).rowGap) || 0 : 0;
  el.style.setProperty('--gap', g + 'px');
  el.style.height = el.offsetHeight + 'px';
  void el.offsetWidth;
  el.classList.add('row-out');
}
function reducedMotion() { return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches); }

/* ============================== account sheet actions ============================== */
function shortName(name) { return name.replace('بانک ', '').slice(0, 3); }
function openAccSheet(id) {
  const a = id ? state.accounts.find((x) => x.id === id) : null;
  state.accSheet = {
    open: true, editingId: a ? a.id : null, bank: a ? a.bank : '', kind: a ? a.kind : 'جاری',
    pan: a ? a.pan : '', iban: a ? (a.iban || '') : '', opening: a ? showAmt(a.opening) : '', brand: a ? a.brand : BRANDS[0],
    accNo: a ? (a.accNo || '') : '', smsUnit: a ? (a.smsUnit || 'ریال') : 'ریال'
  };
  render();
}
function closeAccSheet() { state.accSheet.open = false; render(); }
function pickAccKind(k) { state.accSheet.kind = k; render(); }
function pickAccBrand(b) { state.accSheet.brand = b; render(); }
function saveAccount() {
  const s = state.accSheet;
  const name = (s.bank || '').trim();
  if (!name) { fail('نام حساب را بنویسید', '.acc-form'); return; }
  const panDigits = toEn(s.pan || '').replace(/\D/g, '');
  if (panDigits && panDigits.length !== 16) { fail('شماره کارت باید ۱۶ رقم باشد', '.acc-form'); return; }
  const bal = storeAmt(s.opening);
  if (s.editingId) {
    state.accounts = state.accounts.map((a) => a.id === s.editingId
      ? { ...a, bank: name, short: shortName(name), kind: s.kind, pan: s.pan, iban: s.iban, opening: bal, brand: s.brand, accNo: toEn(s.accNo || ''), smsUnit: s.smsUnit || 'ریال' }
      : a);
    toast('حساب به‌روزرسانی شد');
  } else {
    const nid = uid();
    state.accounts.push({ id: nid, bank: name, short: shortName(name), kind: s.kind, pan: s.pan, iban: s.iban, opening: bal, brand: s.brand, archived: false, accNo: toEn(s.accNo || ''), smsUnit: s.smsUnit || 'ریال' });
    state.activeAccId = nid; // a new card opens its own, empty ledger
    toast('«' + name + '» اضافه شد');
  }
  state.accSheet.open = false;
  recalc(); save(); render();
}
// Deleting a card deletes its whole ledger (its transactions and its parties) — snapshot first
function deleteAccount(id) {
  const s = state.accSheet;
  if (liveAccounts().length <= 1) { fail('آخرین کارت را نمی‌شود حذف کرد', '.acc-form'); return; }
  if (!s.delArmed) { s.delArmed = true; render(); return; }
  const a = state.accounts.find((x) => x.id === id);
  takeSnapshot('wipe');
  state.accounts = state.accounts.filter((x) => x.id !== id);
  state.txs = state.txs.filter((t) => t.accountId !== id);
  state.people = state.people.filter((p) => p.internal || p.accountId !== id);
  if (state.activeAccId === id) state.activeAccId = liveAccounts()[0].id;
  state.accSheet = { open: false };
  recalc(); save();
  if (state.route !== 'accounts' && state.route !== 'home') go('home'); else render();
  toast('«' + (a ? a.bank : '') + '» و دفترش حذف شد — نسخهٔ قبلی در «نسخه‌های خودکار» هست');
}

/* ============================== person sheet actions ============================== */
function openPersonSheet(id) {
  const hasId = id !== null && id !== undefined && id !== '';
  const p = hasId ? state.people.find((x) => x.id === id) : null;
  if (p && p.internal) return;
  const op = p ? (p.opening || 0) : 0;
  state.personSheet = { open: true, editingId: p ? p.id : null, name: p ? p.name : '', role: p ? p.role : 'مشتری', opening: showAmt(op), dir: op < 0 ? 'me' : 'they' };
  render();
}
function closePersonSheet() { state.personSheet.open = false; render(); }
function pickPersonRole(r) { state.personSheet.role = r; render(); }
function deletePerson(id) {
  const s = state.personSheet;
  const p = state.people.find((x) => x.id === id);
  if (!p || p.internal || state.txs.some((t) => t.personId === id)) return;
  if (!s.delArmed) { s.delArmed = true; render(); return; }
  state.people = state.people.filter((x) => x.id !== id);
  state.personSheet = { open: false };
  recalc(); save();
  if (state.route === 'person') back(); else render();
  toast('«' + p.name + '» حذف شد');
}
function archivePerson(id) {
  const p = state.people.find((x) => x.id === id);
  if (!p || p.internal) return;
  p.archived = !p.archived;
  state.personSheet = { open: false };
  save(); render();
  toast(p.archived ? '«' + p.name + '» بایگانی شد' : '«' + p.name + '» به فهرست برگشت');
}
function savePerson() {
  const s = state.personSheet;
  const name = (s.name || '').trim();
  if (!name) { fail('نام را وارد کنید', '.person-form'); return; }
  const norm = (v) => (typeof normPeopleText === 'function' ? normPeopleText(v) : String(v || '').trim());
  const existingObj = s.editingId ? state.people.find((p) => p.id === s.editingId) : null;
  const accId = (existingObj && existingObj.accountId) || activeAccId();
  const nName = norm(name);
  const dup = state.people.some((p) => !p.internal && !p.archived && p.accountId === accId && p.id !== s.editingId && norm(p.name) === nName);
  if (dup) { fail('طرف حسابی با این نام در این کارت وجود دارد', '.person-form'); return; }
  const opening = storeAmt(s.opening) * (s.dir === 'me' ? -1 : 1);
  if (s.editingId) {
    state.people = state.people.map((p) => (p.id === s.editingId ? { ...p, name, role: s.role, opening } : p));
    toast('طرف حساب به‌روزرسانی شد');
  } else {
    state.people.push({ id: uid(), name, role: s.role, opening, internal: false, archived: false, accountId: accId });
    toast('«' + name + '» اضافه شد');
  }
  state.personSheet.open = false;
  recalc(); save(); render();
}
function settleParty(id) {
  const p = state.people.find((x) => x.id === id);
  if (!p || p.internal || p.balance === 0) return;
  const targetAccId = (p.accountId && state.accounts.some((a) => a.id === p.accountId)) ? p.accountId : activeAccId();
  if (targetAccId && typeof setActiveCard === 'function' && setActiveCard(targetAccId)) recalc();
  const owed = p.balance > 0;
  openSheet(owed ? 'واریز' : 'برداشت', targetAccId);
  state.sheet.personId = p.id;
  // the amount field holds the display currency (Rial shows the books' Toman × 10)
  state.sheet.amount = showAmt(Math.abs(p.balance));
  state.sheet.note = 'تسویه کامل حساب';
  state.sheet.scope = 'کاری';
  render();
}
function shareStatement(id) {
  const p = state.people.find((x) => x.id === id);
  if (!p) return;
  state.statement = { open: true, personId: p.id };
  render();
}
function closeStatement() {
  state.statement = { open: false, personId: null };
  render();
}
function statementPrintHtml(st) {
  if (!st) return '';
  const p = st.party;
  const biz = state.user && (state.user.business || state.user.name) ? (state.user.business || state.user.name) : 'دفتر حساب';
  const rowsHtml = st.rows.map((r, i) => `
    <tr>
      <td>${faDigits(i + 1)}</td>
      <td>${esc(r.date)}</td>
      <td><b>${esc(r.typeLabel)}</b><div class="pr-sub">${esc(r.desc)}</div></td>
      <td class="pr-num">${r.debit ? fmt(r.debit) : '—'}</td>
      <td class="pr-num">${r.credit ? fmt(r.credit) : '—'}</td>
      ${st.internal ? '' : `<td class="pr-num ${r.runTone}">${esc(r.runText)}</td>`}
    </tr>`).join('');
  return `<div class="pr-doc" dir="rtl">
    <div class="pr-head">
      <div>
        <div class="pr-brand">${esc(biz)}</div>
        <h1>صورت‌حساب ${esc(p.name)}</h1>
        <div class="pr-meta">${p.role && !p.internal ? esc(p.role) + ' · ' : ''}${st.accountName ? 'حساب ' + esc(st.accountName) + ' · ' : ''}تاریخ صدور: ${esc(st.printedAt)}</div>
      </div>
      <div class="pr-badge ${st.statusTone}">
        <small>${esc(st.statusLabel)}</small>
        <b>${fmt(Math.abs(st.finalBalance))} ${esc(cur())}</b>
      </div>
    </div>
    ${st.opening ? `<div class="pr-opening">مانده اولیه پیش از شروع دفتر: <b>${fmt(Math.abs(st.opening))} ${esc(cur())}</b> (${st.opening > 0 ? 'بدهکار' : 'طلبکار'})</div>` : ''}
    <table class="pr-tbl">
      <thead>
        <tr>
          <th>#</th>
          <th>تاریخ</th>
          <th>شرح تراکنش</th>
          <th>${st.internal ? 'خروجی' : 'بدهکار'}</th>
          <th>${st.internal ? 'ورودی' : 'طلبکار / پرداخت'}</th>
          ${st.internal ? '' : '<th>مانده</th>'}
        </tr>
      </thead>
      <tbody>${rowsHtml || `<tr><td colspan="${st.internal ? 5 : 6}" class="pr-empty">تراکنشی ثبت نشده است</td></tr>`}</tbody>
    </table>
    <div class="pr-foot">
      <div><span>جمع ${st.internal ? 'خروجی' : 'بدهکاری'}:</span> <b>${fmt(st.totalDebit)} ${esc(cur())}</b></div>
      <div><span>جمع ${st.internal ? 'ورودی' : 'پرداخت‌ها'}:</span> <b>${fmt(st.totalCredit)} ${esc(cur())}</b></div>
      <div class="${st.statusTone}"><span>مانده نهایی:</span> <b>${fmt(Math.abs(st.finalBalance))} ${esc(cur())} (${esc(st.statusLabel)})</b></div>
    </div>
  </div>`;
}
function printStatementPdf(id) {
  const st = buildCounterpartyStatement(id);
  if (!st) return;
  const root = document.getElementById('print-root');
  if (root) root.innerHTML = statementPrintHtml(st);
  if (typeof window.print === 'function') window.print();
  else toast('چاپ در این مرورگر در دسترس نیست', 'err');
}
function copyStatementText(id) {
  const st = buildCounterpartyStatement(id);
  if (!st) return;
  const p = st.party;
  const lines = st.rows.map((r) =>
    r.date + ' · ' + r.typeLabel + ' (' + r.desc + ') · ' + r.impactText + (r.runText ? ' · مانده: ' + r.runText : '')
  );
  const txt = [
    'صورت‌حساب ' + p.name + (st.accountName ? ' (' + st.accountName + ')' : ''),
    ...(st.opening ? ['مانده اولیه: ' + fmt(Math.abs(st.opening)) + ' ' + cur() + ' (' + (st.opening > 0 ? 'بدهکار' : 'طلبکار') + ')'] : []),
    ...lines,
    '───',
    'مانده نهایی: ' + fmt(Math.abs(st.finalBalance)) + ' ' + cur() + ' — ' + st.statusLabel
  ].join('\n');
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(txt).then(() => toast('صورت‌حساب ' + p.name + ' کپی شد'), () => toast('کپی نشد'));
  } else toast('کپی در این مرورگر پشتیبانی نمی‌شود');
}

/* ============================== settings actions ============================== */
// Telegram-style theme switch: the new theme grows as a circle from the tapped button
function toggleTheme(el) {
  const flip = () => { state.theme = state.theme === 'dark' ? 'light' : 'dark'; applyTheme(); save(); render(); };
  if (!document.startViewTransition || reducedMotion() || !el) { flip(); return; }
  const r = el.getBoundingClientRect();
  const x = r.left + r.width / 2, y = r.top + r.height / 2;
  const rad = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
  const vt = document.startViewTransition(flip);
  vt.ready.then(() => {
    document.documentElement.animate(
      { clipPath: ['circle(0px at ' + x + 'px ' + y + 'px)', 'circle(' + rad + 'px at ' + x + 'px ' + y + 'px)'] },
      { duration: 520, easing: 'cubic-bezier(.4,0,.2,1)', pseudoElement: '::view-transition-new(root)' }
    );
  }).catch(() => {});
}
function applyTheme() { document.documentElement.setAttribute('data-theme', state.theme); }
function setCurrency(c) { state.currency = c; save(); render(); }
// On phones this opens the share sheet (save to Files, Telegram…); elsewhere it downloads
function exportBackup() {
  const payload = { app: 'daftar-hesab', v: 1, at: Date.now(), currency: state.currency, accounts: state.accounts, people: state.people, txs: state.txs };
  const json = JSON.stringify(payload, null, 2);
  const name = 'daftar-backup-' + new Date().toISOString().slice(0, 10) + '.json';
  const done = (msg) => {
    state.lastExportAt = Date.now();
    state.notifs = state.notifs.map((n) => (n.id.indexOf('bk-') === 0 ? { ...n, read: true } : n));
    save(); toast(msg);
  };
  let file = null;
  try { file = new File([json], name, { type: 'application/json' }); } catch (e) { file = null; }
  if (file && navigator.canShare && navigator.share && navigator.canShare({ files: [file] })) {
    navigator.share({ files: [file], title: 'پشتیبان دفتر حساب' })
      .then(() => done('فایل پشتیبان ذخیره شد'))
      .catch((err) => { if (!err || err.name !== 'AbortError') downloadFile(json, name, done); });
    return;
  }
  downloadFile(json, name, done);
}
function downloadFile(text, name, done) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
  done('فایل پشتیبان دانلود شد');
}
function restoreBackupFile(file) {
  if (!file) return;
  const r = new FileReader();
  r.onload = () => {
    try {
      const d = JSON.parse(r.result);
      if (!d || !Array.isArray(d.txs) || !Array.isArray(d.accounts)) throw new Error('bad');
      takeSnapshot('restore');
      const dropped = applyBooks(d);
      toast('بازگردانی شد — ' + faDigits(state.txs.length) + ' تراکنش' + (dropped ? ' · ' + faDigits(dropped) + ' ردیف نامعتبر کنار گذاشته شد' : ''));
    } catch (e) { toast('فایل پشتیبان نامعتبر است'); }
  };
  r.readAsText(file);
}
function wipeTransactions() {
  if (!state.settingsUi.wipeArmed) {
    state.settingsUi.wipeArmed = true;
    render();
    clearTimeout(state.settingsUi._t);
    state.settingsUi._t = setTimeout(() => { state.settingsUi.wipeArmed = false; render(); }, 5000);
    return;
  }
  takeSnapshot('wipe');
  state.txs = [];
  state.settingsUi.wipeArmed = false;
  recalc(); save();
  toast('همه تراکنش‌ها حذف شد — نسخهٔ قبلی در «نسخه‌های خودکار» هست');
}

/* ============================== auth actions ============================== */
function goAuth(screen) {
  _navDir = screen === 'login' ? 'pop' : 'push';
  state.authScreen = screen;
  if (screen === 'login') state.loginForm = { username: '', password: '', showPw: false, remember: true };
  if (screen === 'signup') state.signupForm = { name: '', mobile: '', business: '', username: '', password: '', password2: '', showPw: false };
  if (screen === 'recover') state.recoverForm = recoverDefaults();
  render();
}
function toggleLoginPw() { state.loginForm.showPw = !state.loginForm.showPw; render(); }
function toggleRemember() { state.loginForm.remember = !state.loginForm.remember; render(); }
function doLogin() {
  const f = state.loginForm;
  if (!state.user) { goAuth('welcome'); return; }
  if (!f.username.trim()) { fail('نام کاربری را وارد کنید', '.auth-form'); return; }
  if (!f.password) { fail('رمز عبور را وارد کنید', '.auth-form'); return; }
  if (f.username.trim() !== state.user.username || !checkPassword(state.user, f.password)) { fail('نام کاربری یا رمز اشتباه است', '.auth-form'); return; }
  _navDir = 'tab';
  state.authed = true; state.authScreen = 'app'; state.route = 'home'; state.navStack = [];
  save(); render();
  toast('خوش آمدید ' + (state.user.name.split(' ')[0] || ''));
}
function toggleSignupPw() { state.signupForm.showPw = !state.signupForm.showPw; render(); }
function doSignup() {
  const f = state.signupForm;
  if (!f.name.trim()) { fail('نام و نام خانوادگی را وارد کنید', '.auth-form'); return; }
  if (toEn(f.mobile).length < 10) { fail('شمارهٔ موبایل معتبر وارد کنید', '.auth-form'); return; }
  if (!f.username.trim()) { fail('نام کاربری را انتخاب کنید', '.auth-form'); return; }
  if (!f.password || f.password.length < 4) { fail('رمز حداقل ۴ کاراکتر', '.auth-form'); return; }
  if (f.password !== f.password2) { fail('رمز و تکرارش یکی نیست', '.auth-form'); return; }
  if (state.txs.length && !state.demo) takeSnapshot('signup');
  const user = {
    name: f.name.trim(), username: f.username.trim(),
    mobile: faDigits(f.mobile), business: f.business.trim(), email: '',
    avatarColor: 'linear-gradient(140deg,#ff8a2b,#c82819)'
  };
  setPassword(user, f.password);
  const code = newRecoveryCode();
  setRecovery(user, code);
  state.user = user;
  state.rcode = { open: true, code };
  // Real start: an empty ledger — nothing from the demo is carried over
  Object.assign(state, emptyBooks());
  state.activeAccId = state.accounts[0].id; state.homeSlide = 0;
  state.notifs = [];
  state.demo = false;
  state.lastExportAt = 0;
  state.authed = true; state.authScreen = 'app'; state.route = 'home'; state.navStack = [];
  recalc(); save(); render();
  toast('حساب ساخته شد — خوش آمدید ' + f.name.split(' ')[0]);
}
function recoverDefaults() { return { step: 1, username: '', code: '', password: '', password2: '', wipeArmed: false }; }
// Local recovery: the one-time code shown at signup (only its hash is stored) proves ownership
function recoverVerify() {
  const f = state.recoverForm;
  if (!state.user) { goAuth('welcome'); return; }
  if (!f.username.trim()) { fail('نام کاربری را وارد کنید', '.auth-form'); return; }
  if (normCode(f.code).length < 12) { fail('کد بازیابی ۱۲ حرفی را کامل وارد کنید', '.auth-form'); return; }
  if (f.username.trim() !== state.user.username || !checkRecovery(state.user, f.code)) { fail('نام کاربری یا کد بازیابی درست نیست', '.auth-form'); return; }
  _navDir = 'push';
  f.step = 2; render();
}
function recoverBack() { _navDir = 'pop'; state.recoverForm.step = 1; state.recoverForm.password = ''; state.recoverForm.password2 = ''; render(); }
// Labelled demo: sample books + sample user, with a one-tap way out to a real ledger
function startDemo() {
  const seed = seedData();
  const user = { ...seed.user };
  setPassword(user, user.password || '1234');
  const b = sanitizeBooks(seed);
  Object.assign(state, { accounts: b.accounts, people: b.people, txs: b.txs, notifs: seed.notifs, user, demo: true, authed: true, authScreen: 'app', route: 'home', navStack: [], activeAccId: b.accounts[0].id, homeSlide: 0 });
  _navDir = 'tab';
  recalc(); save(); render();
  toast('حالت نمونه — داده‌ها ساختگی است');
}
function startReal() {
  state.authed = false;
  save();
  goAuth('signup');
}
function recoverWipe() {
  const f = state.recoverForm;
  if (!f.wipeArmed) { f.wipeArmed = true; render(); return; }
  takeSnapshot('wipe');
  try { localStorage.removeItem(STORE_KEY); } catch (e) { /* ignore */ }
  location.reload();
}
function recoverReset() {
  const f = state.recoverForm;
  if (f.step !== 2) return;
  if (!f.password || f.password.length < 4) { fail('رمز حداقل ۴ کاراکتر', '.auth-form'); return; }
  if (f.password !== f.password2) { fail('رمز و تکرارش یکی نیست', '.auth-form'); return; }
  setPassword(state.user, f.password);
  save();
  goAuth('login');
  toast('رمز بازنشانی شد — وارد شوید');
}
function logout() {
  state.authed = false; save();
  goAuth('login');
}

/* ============================== profile actions ============================== */
function openProfile() {
  const u = state.user;
  state.profileForm = { name: u.name, mobile: u.mobile, business: u.business || '', email: u.email || '', avatarColor: u.avatarColor, pwOpen: false, pwCur: '', pwNew: '', pwNew2: '' };
  push('profile');
}
function toggleProfilePw() { state.profileForm.pwOpen = !state.profileForm.pwOpen; render(); }
function pickAvatarColor(c) { state.profileForm.avatarColor = c; render(); }
function rotateRecoveryCode() {
  const code = newRecoveryCode();
  setRecovery(state.user, code);
  save();
  state.rcode = { open: true, code };
  render();
}
function saveProfile() {
  const f = state.profileForm;
  if (!f.name.trim()) { toast('نام را وارد کنید'); return; }
  if (f.pwOpen && f.pwNew) {
    if (!checkPassword(state.user, f.pwCur)) { fail('رمز فعلی درست نیست', '.pw-box'); return; }
    if (f.pwNew.length < 4) { fail('رمز جدید حداقل ۴ کاراکتر', '.pw-box'); return; }
    if (f.pwNew !== f.pwNew2) { fail('رمز جدید و تکرارش یکی نیست', '.pw-box'); return; }
  }
  state.user = {
    ...state.user, name: f.name.trim(), mobile: f.mobile, business: f.business.trim(),
    email: f.email.trim(), avatarColor: f.avatarColor
  };
  if (f.pwOpen && f.pwNew) setPassword(state.user, f.pwNew);
  save();
  back();
  toast((f.pwOpen && f.pwNew) ? 'پروفایل و رمز به‌روزرسانی شد' : 'پروفایل ذخیره شد');
}

/* ============================== notification actions ============================== */
function unreadCount() { return state.notifs.filter((n) => !n.read).length; }
function readNotif(id) { state.notifs = state.notifs.map((n) => (n.id === id ? { ...n, read: true } : n)); save(); }
function markAllRead() {
  const dots = document.querySelectorAll('#content .notif-dot');
  const apply = () => { state.notifs = state.notifs.map((n) => ({ ...n, read: true })); save(); render(); };
  if (!dots.length || reducedMotion()) { apply(); return; }
  dots.forEach((d) => d.classList.add('dot-out'));
  setTimeout(apply, 220);
}
// Notification Center style: card swipes aside and the gap closes
function removeNotif(id) {
  const card = document.querySelector('#content .notif-card[data-nid="' + cssEscape(id) + '"]');
  const apply = () => { state.notifs = state.notifs.filter((n) => n.id !== id); save(); render(); };
  if (!card || reducedMotion()) { apply(); return; }
  card.style.overflow = 'hidden';
  collapseOut(card);
  card.classList.add('notif-out');
  setTimeout(apply, 340);
}
function notifAct(id) {
  const n = state.notifs.find((x) => x.id === id);
  if (!n) return;
  readNotif(n.id);
  const acc = liveAccounts();
  if (n.type === 'sms') { openSheet('برداشت', null); }
  else if (n.type === 'recon') { push('accounts'); }
  else if (n.type === 'due') { const p = realPeople().find((x) => x.balance !== 0) || realPeople()[0]; if (p) push('person', { personId: p.id }); }
  else if (n.type === 'weekly') push('report');
  else if (n.type === 'backup') push('settings');
  else if (n.type === 'unusual') { state.tx = { ...txDefaults(), filter: 'برداشت' }; go('tx'); }
  else go('tx');
}
function notifGroups() {
  const now = jToday();
  const nowIdx = jalaliToDate(now.jy, now.jm, now.jd).getTime();
  const buckets = [
    { key: 'today', label: 'امروز', items: [] },
    { key: 'week', label: 'این هفته', items: [] },
    { key: 'older', label: 'قدیمی‌تر', items: [] }
  ];
  state.notifs.slice().sort((a, b) => dateKeyOf(b) - dateKeyOf(a)).forEach((n) => {
    const diffDays = Math.round((nowIdx - jalaliToDate(n.jy, n.jm, n.jd).getTime()) / 86400000);
    if (diffDays <= 0) buckets[0].items.push(n);
    else if (diffDays <= 7) buckets[1].items.push(n);
    else buckets[2].items.push(n);
  });
  return buckets.filter((b) => b.items.length);
}
