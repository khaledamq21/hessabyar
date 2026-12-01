/* دفتر حساب — The assistant: what it says, asks, answers and remembers.
   Offline and rule-based. Understanding lives in nlu.js, drawing in chat.js; nothing in this file touches the DOM.
   Classic script sharing one global scope with the other files in js/ (loaded in order by index.html). */
'use strict';

/* ============================== chat state and messages ============================== */
function chatDefaults() {
  return {
    msgs: [], input: '', typing: false, flow: null, ask: null, chips: null, last: null, undo: [], scroll: false, lastQuery: null,
    voice: { state: 'idle', partial: '', level: 0, pct: 0, engine: '', error: '' }
  };
}
let _msgN = 0;
function chatSay(m) {
  const S = state.smart;
  m.id = ++_msgN; m.rev = 1; m.from = m.from || 'ai';
  S.msgs.push(m);
  if (S.msgs.length > 90) S.msgs.splice(0, S.msgs.length - 90);
  S.scroll = true;
  return m;
}
const chatTouch = (m) => { m.rev++; };
const say = (text, extra) => chatSay(Object.assign({ kind: 'text', text }, extra || {}));
const said = (text, extra) => chatSay(Object.assign({ from: 'me', kind: 'text', text }, extra || {}));
const chip = (l, a, g, o) => Object.assign({ l, a, g: g == null ? '' : String(g) }, o || {});
function setChips(list) { state.smart.chips = list && list.length ? list : null; }
const hintsOf = () => { if (!state.hints || !state.hints.pt) state.hints = cleanHints(state.hints); return state.hints; };

/* ============================== small helpers ============================== */
const A_TYPE = { 'واریز': 'دریافت', 'برداشت': 'پرداخت', 'فروش': 'فروش', 'سود': 'سود' };
const money = (n) => (n < 0 ? '−' : '') + fmt(n) + ' ' + cur();
// 2500000 → «۲٫۵ میلیون» (in the display currency)
function amountWords(n) {
  const x = Math.round(Math.abs(n) * CUR_FACTOR);
  const f = (v) => faDigits(String(+v.toFixed(2)).replace('.', '٫'));
  if (x >= 1e9) return f(x / 1e9) + ' میلیارد';
  if (x >= 1e6) return f(x / 1e6) + ' میلیون';
  if (x >= 1e3) return f(x / 1e3) + ' هزار';
  return faDigits(x);
}
const moneyWords = (n) => amountWords(n) + ' ' + cur();
const WEEKDAY_NAMES = ['شنبه', 'یکشنبه', 'دوشنبه', 'سه‌شنبه', 'چهارشنبه', 'پنجشنبه', 'جمعه'];
function dayWords(jy, jm, jd) {
  const t = jToday();
  const diff = Math.round((jalaliToDate(jy, jm, jd) - jalaliToDate(t.jy, t.jm, t.jd)) / 86400000);
  if (diff === 0) return 'امروز';
  if (diff === -1) return 'دیروز';
  if (diff === -2) return 'پریروز';
  if (diff === 1) return 'فردا';
  return dateLabel(jy, jm, jd);
}
const partyOf = (id) => state.people.find((p) => p.id === id) || null;
const cardOf = (id) => state.accounts.find((a) => a.id === id) || null;
function makeParty(name, role, accountId) {
  const clean = String(name || '').trim();
  const accId = accountId || activeAccId();
  const fold = (v) => (typeof nluFold === 'function' ? nluFold(v) : (typeof normPeopleText === 'function' ? normPeopleText(v) : String(v || '').trim()));
  const nf = fold(clean);
  const existing = state.people.find((x) => !x.internal && !x.archived && x.accountId === accId && fold(x.name) === nf);
  if (existing) return existing;
  const p = { id: uid(), name: clean, role: role || 'دیگر', opening: 0, balance: 0, internal: false, archived: false, accountId: accId };
  state.people.push(p); recalc(); save();
  return p;
}
const dayKey = (o) => o.jy * 10000 + o.jm * 100 + o.jd;
// what the language layer needs to know about this person's books right now
function assistCtx() {
  const H = hintsOf();
  const S = state.smart;
  const id = activeAccId();
  const lastP = S.last && S.last.partyId != null && S.last.partyId !== 0 ? partyOf(S.last.partyId) : null;
  return {
    today: jToday(),
    parties: cardPeople().map((p) => ({ id: p.id, name: p.name, accountId: p.accountId })),
    others: state.people.filter((p) => !p.internal && !p.archived && p.accountId !== id).map((p) => ({ id: p.id, name: p.name, accountId: p.accountId })),
    cards: liveAccounts().map((a) => ({ id: a.id, bank: a.bank, short: a.short, kind: a.kind })),
    activeCardId: id, currency: cur(), slang: H.slang || null,
    learned: { cat: H.cat || {}, party: H.pt || {} },
    lastParty: lastP && lastP.accountId === id ? { id: lastP.id, name: lastP.name } : null
  };
}

/* ============================== what it learns ============================== */
// After every saved entry (from the form or the chat): the party's usual category, note and amount; words → category
function assistLearn(tx) {
  if (!tx || tx.autoFor) return;
  const H = hintsOf();
  if (tx.personId && tx.personId !== 0) {
    const k = String(tx.personId);
    const prev = H.pt[k] || { c: '', n: '', a: 0, t: '', k: 0 };
    delete H.pt[k];
    H.pt[k] = { c: tx.category || prev.c, n: (tx.note || prev.n || '').slice(0, 60), a: tx.amount, t: tx.type, k: Math.min(999, prev.k + 1) };
    const keys = Object.keys(H.pt);
    if (keys.length > 300) delete H.pt[keys[0]];
  }
  if (tx.category && tx.note) {
    nluLeftover(nluPrep(tx.note), nluTokens(nluPrep(tx.note)), []).filter((t) => t.k === 'w').slice(0, 2).forEach((t) => {
      const f = nluFold(t.t);
      if (f.length > 2) { delete H.cat[f]; H.cat[f] = tx.category; }
    });
    const ck = Object.keys(H.cat);
    if (ck.length > 300) ck.slice(0, ck.length - 300).forEach((k) => delete H.cat[k]);
  }
  save();
}
// «۵۰۰ تومن» resolved the same way twice: stop asking
function learnSlang(factor) {
  const H = hintsOf();
  H.sv = H.sv || {};
  H.sv[factor] = (H.sv[factor] || 0) + 1;
  if (H.sv[factor] >= 2) H.slang = factor;
  save();
}

/* ============================== drafts ============================== */
let _draftN = 0;
function newDraft(o) {
  const t = jToday();
  return Object.assign({
    key: ++_draftN, type: null, typeGuessed: false, amount: 0, amountOptions: null, amountAssumed: null, costPrice: 0, paid: null,
    personId: null, newParty: '', partyGuess: false, partyAmbiguous: null, partyOther: null, noParty: false, spend: false, qty: null,
    accountId: activeAccId(), jy: t.jy, jm: t.jm, jd: t.jd, dateSet: false,
    note: '', noteGuessed: false, category: '', categoryGuessed: false, scope: null, fromProfit: false,
    src: 'text', fromSms: null, smsDraft: null, bankBal: null, suggest: null, seenBefore: false, why: ''
  }, o || {});
}
function setAmountFromSlot(d, slot) {
  if (slot.ambiguous) { d.amount = 0; d.amountOptions = slot.options.slice(); d.amountAssumed = null; return; }
  d.amount = slot.value; d.amountOptions = null; d.amountAssumed = slot.assumed || null; d.qty = null;
}
function setPartyFromRec(d, rec) {
  if (rec.party) {
    d.newParty = ''; d.noParty = false; d.partyAmbiguous = null; d.partyOther = null; d.personId = null;
    if (rec.party.ambiguous && rec.party.ambiguous.length > 1) d.partyAmbiguous = rec.party.ambiguous;
    else if (rec.party.otherCard) d.partyOther = { id: rec.party.id, name: rec.party.name, accountId: rec.party.accountId };
    else { d.personId = rec.party.id; d.partyGuess = !!rec.party.weak; }
  } else if (rec.newParty) { d.newParty = rec.newParty; d.personId = null; d.noParty = false; d.partyAmbiguous = null; d.partyOther = null; }
}
function draftFromRec(rec, extra) {
  const d = newDraft(extra);
  if (rec.type) { d.type = rec.type; d.typeGuessed = !!rec.typeGuessed; }
  if (rec.amount) setAmountFromSlot(d, rec.amount);
  if (rec.cost) d.costPrice = rec.cost.value;
  if (rec.paid !== null && rec.paid !== undefined) d.paid = rec.paid;
  setPartyFromRec(d, rec);
  if (rec.card) d.accountId = rec.card.id;
  if (rec.date) { d.jy = rec.date.jy; d.jm = rec.date.jm; d.jd = rec.date.jd; d.dateSet = true; }
  if (rec.note) d.note = rec.note;
  if (rec.category) { d.category = rec.category; d.categoryGuessed = !!rec.categoryGuessed; }
  if (rec.scope) d.scope = rec.scope;
  if (rec.fromProfit) d.fromProfit = true;
  if (rec.spend) d.spend = true;
  if (rec.quantity) d.qty = rec.quantity;
  return d;
}
// Change only what the message says (a fragment like «دیروز» or «نه ۳۰۰ هزار»); only: optional list of fields allowed to change
function patchDraft(d, rec, only) {
  const ok = (k) => !only || only.indexOf(k) >= 0;
  const changed = [];
  if (rec.type && !rec.typeGuessed && ok('type') && rec.type !== d.type) { d.type = rec.type; d.typeGuessed = false; changed.push('type'); }
  if (rec.amount && ok('amount')) { setAmountFromSlot(d, rec.amount); if (rec.quantity) d.qty = rec.quantity; changed.push('amount'); }
  if (rec.cost && ok('cost')) { d.costPrice = rec.cost.value; changed.push('cost'); }
  if (rec.paid !== null && rec.paid !== undefined && ok('paid')) { d.paid = rec.paid; changed.push('paid'); }
  if ((rec.party || rec.newParty) && ok('party')) { setPartyFromRec(d, rec); changed.push('party'); }
  if (rec.card && ok('card') && rec.card.id !== d.accountId) { d.accountId = rec.card.id; d.personId = null; d.partyGuess = false; changed.push('card'); }
  if (rec.date && ok('date')) { d.jy = rec.date.jy; d.jm = rec.date.jm; d.jd = rec.date.jd; d.dateSet = true; changed.push('date'); }
  if (rec.note && ok('note')) { d.note = rec.note; d.noteGuessed = false; changed.push('note'); }
  if (rec.category && ok('category')) { d.category = rec.category; d.categoryGuessed = false; changed.push('category'); }
  if (rec.scope && ok('scope')) { d.scope = rec.scope; changed.push('scope'); }
  if (rec.fromProfit && ok('fromProfit')) { d.fromProfit = true; changed.push('fromProfit'); }
  return changed;
}
// The first thing still missing before this can be saved
// What the money with this party usually was (learned, or from the latest entry): offered first when asking «دریافت یا پرداخت؟»
function usualType(d) {
  const id = d.personId != null && d.personId !== 0 ? d.personId : null;
  if (!id) return null;
  const pt = hintsOf().pt[String(id)];
  if (pt && TYPE_ORDER.indexOf(pt.t) >= 0) return pt.t;
  const last = state.txs.filter((t) => t.personId === id && TYPE_ORDER.indexOf(t.type) >= 0).sort((a, b) => dateKeyOf(b) - dateKeyOf(a))[0];
  return last ? last.type : null;
}
function draftMissing(d) {
  if (!d.type) return 'type';
  if (d.amountOptions) return 'amountpick';
  if (!d.amount) return 'amount';
  if (d.type !== 'سود' && d.personId == null && !d.newParty && !(d.noParty && d.type !== 'فروش')) return d.partyAmbiguous ? 'partypick' : d.partyOther ? 'partyother' : 'party';
  if (d.type === 'فروش') {
    if (!d.costPrice) return 'cost';
    if (d.paid === null) return 'paid';
  }
  return null;
}
// What earlier entries teach: the party's usual category and note; the scope
function applyDefaults(d) {
  const H = hintsOf();
  if (d.newParty && d.personId == null) {
    const same = state.people.find((p) => !p.internal && !p.archived && p.accountId === d.accountId && nluFold(p.name) === nluFold(d.newParty));
    if (same) { d.personId = same.id; d.newParty = ''; }
  }
  const pt = d.personId != null && d.personId !== 0 ? H.pt[String(d.personId)] : null;
  if (pt) {
    if (!d.category && d.type === 'برداشت' && pt.c) { d.category = pt.c; d.categoryGuessed = true; }
    if (!d.note && pt.n) { d.note = pt.n; d.noteGuessed = true; }
  }
  if (d.type === 'سود') d.personId = 0;
  // «ناهار ۳۰۰ هزار»: everyday expenses need no party unless one is named
  if (d.type === 'برداشت' && d.personId == null && !d.newParty && !d.partyAmbiguous && !d.partyOther && !d.noParty && ((d.category && !d.categoryGuessed && QUICK_CATS.indexOf(d.category) >= 0) || d.spend)) { d.noParty = true; d.personId = 0; d.partyAuto = true; }
  return d;
}
const QUICK_CATS = ['خوراک و سوپرمارکت', 'حمل‌ونقل و خودرو', 'پوشاک', 'تفریح و سفر', 'سلامت و درمان', 'اجاره و قبوض'];
// Soft warnings: never block, only say
function draftWarnings(d) {
  const w = [];
  if (!d.amount) return w;
  const acc = cardOf(d.accountId);
  const dk = dayKey(d);
  const dup = state.txs.find((t) => !t.autoFor && t.accountId === d.accountId && t.type === d.type && t.amount === d.amount && t.personId === (d.personId == null ? 0 : d.personId) && dayKey(t) === dk);
  if (dup) w.push('مثل همین را همان روز قبلاً هم ثبت کرده‌اید؛ اگر عمداً است، اشکالی ندارد.');
  const hist = state.txs.filter((t) => !t.autoFor && t.accountId === d.accountId && t.type === d.type && ((d.personId != null && d.personId !== 0 && t.personId === d.personId) || (d.category && t.category === d.category))).map((t) => t.amount).sort((a, b) => a - b);
  if (hist.length >= 4) {
    const med = hist[Math.floor(hist.length / 2)];
    if (med && d.amount > med * 5) w.push('از معمول خیلی بیشتر است؛ معمولاً حدود ' + moneyWords(med) + ' ثبت می‌کنید.');
    else if (med && d.amount * 5 < med) w.push('از معمول خیلی کمتر است؛ معمولاً حدود ' + moneyWords(med) + ' ثبت می‌کنید.');
  }
  if (acc) {
    const out = d.type === 'برداشت' ? d.amount : d.type === 'فروش' ? d.costPrice : 0;
    if (out && out > acc.balance) w.push('ماندهٔ «' + acc.bank + '» (' + money(acc.balance) + ') از این مبلغ کمتر است.');
  }
  const t = jToday();
  if (dk > dayKey(t)) w.push('تاریخش در آینده است (' + dateLabel(d.jy, d.jm, d.jd) + ').');
  if (d.amountAssumed) w.push('«تومن» را ' + (d.amountAssumed === 1000 ? 'هزار تومان' : d.amountAssumed === 1000000 ? 'میلیون تومان' : 'تومان') + ' حساب کردم؛ اگر اشتباه است، مبلغ را بزنید.');
  return w;
}
// Plain snapshot of a draft for the card in the chat (the card is redrawn from this, never from the live draft)
function snapOf(d, idx, total) {
  const party = d.personId != null && d.personId !== 0 ? partyOf(d.personId) : null;
  const acc = cardOf(d.accountId);
  const profit = d.type === 'فروش' && d.costPrice ? d.amount - d.costPrice : null;
  return {
    type: d.type, guessed: d.typeGuessed, amount: d.amount, cost: d.costPrice || 0, profit, paid: d.paid, card: acc ? acc.bank : '',
    party: party ? party.name : d.newParty || (d.noParty || d.personId === 0 ? '' : ''), partyNew: !party && !!d.newParty, noParty: d.noParty || d.personId === 0,
    date: dayWords(d.jy, d.jm, d.jd), dateFull: dateLabel(d.jy, d.jm, d.jd), note: d.note, noteGuessed: d.noteGuessed, category: d.category, categoryGuessed: d.categoryGuessed,
    src: d.src, sms: !!d.fromSms, fromProfit: d.fromProfit, warns: draftWarnings(d), idx: idx || 1, total: total || 1, state: 'live', seen: d.seenBefore,
    qty: d.qty && d.amount ? { count: d.qty.count, each: d.qty.each } : null
  };
}

/* ============================== the entry flow: ask only what is missing ============================== */
const curDraft = () => { const f = state.smart.flow; return f && f.items.length ? f.items[0] : null; };
function closeCard(st) {
  const S = state.smart, f = S.flow;
  if (!f || !f.cardMsg) return;
  const m = S.msgs.find((x) => x.id === f.cardMsg);
  if (m && m.snap && m.snap.state === 'live') { m.snap.state = st; chatTouch(m); }
  f.cardMsg = null;
}
function flowStart(drafts, lead) {
  const S = state.smart;
  if (S.flow) closeCard('replaced');
  S.flow = { items: drafts, total: drafts.length, done: 0, step: null, cardMsg: null, recon: {}, saved: [] };
  S.ask = null;
  if (lead) say(lead);
  flowNext();
}
// «دریافت ۵۰۰ هزار تومان»: what has been understood so far
function gist(d) {
  const parts = [];
  if (d.type) parts.push(A_TYPE[d.type]);
  if (d.amount) parts.push(moneyWords(d.amount));
  return parts.join(' ');
}
function partyChips(d) {
  const out = [];
  const seen = {};
  const add = (p) => { if (p && !p.internal && !p.archived && !seen[p.id]) { seen[p.id] = 1; out.push(chip(p.name, 'party', p.id)); } };
  (d.suggest || []).forEach((sg) => add(partyOf(sg.id)));
  const same = {};
  state.txs.forEach((t) => { if (!t.autoFor && t.accountId === d.accountId && t.type === d.type && t.amount === d.amount && t.personId) same[t.personId] = (same[t.personId] || 0) + 1; });
  Object.keys(same).sort((a, b) => same[b] - same[a]).forEach((id) => add(partyOf(/^\d+$/.test(id) ? +id : id)));
  recentPartiesOf(d.accountId, 8).forEach(add);
  return out.slice(0, 6);
}
function amountChips(d) {
  const out = [];
  const H = hintsOf();
  const pt = d.personId != null && d.personId !== 0 ? H.pt[String(d.personId)] : null;
  if (pt && pt.a) out.push(chip('مثل قبل: ' + moneyWords(pt.a), 'amtval', pt.a));
  return out;
}
function flowNext() {
  const S = state.smart, f = S.flow;
  if (!f) return;
  if (!f.items.length) { flowEnd(); return; }
  const d = f.items[0];
  if (d.accountId !== activeAccId() && cardOf(d.accountId)) { setActiveCard(d.accountId); recalc(); }
  applyDefaults(d);
  const miss = draftMissing(d);
  if (miss) f.batch = false;
  const pre = f.total > 1 && !d.introduced ? 'تراکنش ' + faDigits(f.done + 1) + ' از ' + faDigits(f.total) + ': ' : '';
  if (miss) d.introduced = true;
  const g = gist(d);
  const cancel = chip('لغو', 'cancel');
  switch (miss) {
    case 'type':
      f.step = 'type';
      { const usual = usualType(d), per = d.personId != null && d.personId !== 0 ? partyOf(d.personId) : null;
        say(pre + (d.amount ? 'مبلغ ' + moneyWords(d.amount) + ' را فهمیدم. ' : '') + 'این یک دریافت است یا پرداخت؟' + (usual && per ? ' (با «' + per.name + '» معمولاً «' + (A_TYPE[usual] || usual) + '» بوده)' : ''));
        const opts = [['دریافت کردم', 'واریز'], ['پرداخت کردم', 'برداشت'], ['فروش', 'فروش'], ['سود بانکی', 'سود']].map((o) => chip(o[0], 'type', o[1], o[1] === usual ? { p: 1 } : undefined));
        opts.sort((x, y) => (y.p ? 1 : 0) - (x.p ? 1 : 0));
        setChips(opts.concat([cancel])); }
      return;
    case 'amountpick': {
      f.step = 'amountpick';
      const raw = d.amountOptions[0];
      say(pre + '«' + faDigits(raw) + ' تومان» را چطور حساب کنم؟');
      setChips(d.amountOptions.map((v, i) => chip(moneyWords(v), 'amt', i)).concat([cancel]));
      return;
    }
    case 'amount':
      f.step = 'amount';
      say(pre + (g ? g + ' را فهمیدم. ' : '') + 'مبلغش چقدر بود؟');
      setChips(amountChips(d).concat([cancel]));
      return;
    case 'party':
      f.step = 'party';
      say(pre + (g ? g + '؛ ' : '') + (d.type === 'فروش' ? 'مشتری کیه؟' : d.type === 'واریز' ? 'از طرف چه کسی؟' : 'به چه کسی؟') + ' یکی را بزنید یا اسمش را بنویسید.');
      setChips(partyChips(d).concat(d.type === 'فروش' ? [] : [chip('بدون طرف حساب', 'party0')], [cancel]));
      return;
    case 'partypick':
      f.step = 'partypick';
      say(pre + 'منظورتان کدام است؟');
      setChips(d.partyAmbiguous.map((p) => chip(p.name, 'party', p.id)).concat([cancel]));
      return;
    case 'partyother': {
      f.step = 'partyother';
      const c = cardOf(d.partyOther.accountId);
      say(pre + '«' + d.partyOther.name + '» در کارت «' + (c ? c.bank : '—') + '» است. همان‌جا ثبت کنم؟');
      setChips([chip('بله، همان‌جا', 'other', 'yes'), chip('نه، اینجا', 'other', 'no'), cancel]);
      return;
    }
    case 'cost':
      f.step = 'cost';
      say(pre + (g ? g + '؛ ' : '') + 'قیمت خرید (تمام‌شده) چقدر بود؟');
      setChips([cancel]);
      return;
    case 'paid':
      f.step = 'paid';
      say(pre + 'مشتری نقد پرداخت کرد یا نسیه؟');
      setChips([chip('نقد', 'paid', 1), chip('نسیه', 'paid', 0), cancel]);
      return;
    default:
      if (f.batch) { flowSave(); return; }
      showCard(d);
  }
}
function showCard(d) {
  const S = state.smart, f = S.flow;
  closeCard('replaced');
  const m = chatSay({ kind: 'entry', snap: snapOf(d, f.done + 1, f.total) });
  f.cardMsg = m.id;
  f.step = 'confirm';
  const rest = f.items.slice(1);
  const chips = [];
  if (rest.length && rest.every((x) => !draftMissing(applyDefaults(x)))) chips.push(chip('ثبت همه (' + faDigits(f.items.length) + ')', 'all', '', { p: 1 }));
  chips.push(chip('تاریخ', 'field', 'date'), chip('یادداشت', 'field', 'note'));
  if (d.type === 'برداشت') chips.push(chip('دسته', 'field', 'category'));
  if (d.type !== 'سود') chips.push(chip('طرف حساب', 'field', 'party'));
  chips.push(chip('مبلغ', 'field', 'amount'));
  setChips(chips);
}
function flowCancel(said2) {
  const S = state.smart;
  if (!S.flow) return;
  closeCard('cancelled');
  const n = S.flow.items.length;
  S.flow = null;
  if (said2 !== false) say(n > 1 ? 'باشه، ' + faDigits(n) + ' تراکنش کنار گذاشته شد.' : 'باشه، لغو شد.');
  setChips(idleChips());
}
function flowEnd() {
  const S = state.smart, f = S.flow;
  S.flow = null;
  if (!f) return;
  if (f.total > 1) say('هر ' + faDigits(f.done) + ' تراکنش ثبت شد.');
  Object.keys(f.recon).forEach((id) => {
    const r = smsReconcile(id, f.recon[id].bal);
    const acc = cardOf(id);
    if (!r || !acc) return;
    say(r.ok ? 'ماندهٔ «' + acc.bank + '» با ماندهٔ اعلام‌شدهٔ بانک یکی است ✓' : 'ماندهٔ بانک ' + money(f.recon[id].bal) + ' است ولی در دفتر ' + money(acc.balance) + ' است؛ ' + fmt(Math.abs(r.diff)) + ' اختلاف دارد (شاید تراکنشی جا مانده).');
  });
  setChips(idleChips());
}
// Party line after a save: who owes whom now
function partyLine(p) {
  if (!p || p.internal) return '';
  if (p.balance > 0) return p.name + ' الان ' + money(p.balance) + ' به شما بدهکار است';
  if (p.balance < 0) return 'شما ' + money(-p.balance) + ' به ' + p.name + ' بدهکارید';
  return 'حساب ' + p.name + ' صاف است';
}
function flowSave() {
  const S = state.smart, f = S.flow, d = curDraft();
  if (!f || !d) return;
  let party = d.personId != null ? partyOf(d.personId) : null;
  let created = null;
  if (!party && d.newParty) party = created = makeParty(d.newParty, d.type === 'فروش' ? 'مشتری' : 'دیگر', d.accountId);
  const pid = party ? party.id : 0;
  const r = buildTx({
    type: d.type, amount: d.amount, costPrice: d.costPrice, paid: d.type === 'فروش' ? d.paid !== false : true, personId: pid, accountId: d.accountId,
    jy: d.jy, jm: d.jm, jd: d.jd, note: d.note, category: d.type === 'برداشت' ? d.category : '', scope: d.scope, fromProfit: d.fromProfit, allowInternal: true
  });
  if (r.err) {
    if (created) { state.people = state.people.filter((x) => x !== created); recalc(); save(); }
    say('این‌طور ثبت نمی‌شود: ' + r.err + '.');
    if (r.sel === 'pair' || r.sel === 'cost') { d.costPrice = 0; f.step = null; flowNext(); }
    return;
  }
  const tx = r.tx;
  tx.fromSms = !!d.fromSms;
  commitTx(tx, null);
  assistLearn(tx);
  if (d.fromSms) {
    smsRemember(d.smsDraft || d, pid);
    state.smsSeen = (state.smsSeen || []).concat(d.fromSms).slice(-500);
    if (d.bankBal != null) { const prev = f.recon[d.accountId]; if (!prev || prev.at <= d.smsAt) f.recon[d.accountId] = { at: d.smsAt, bal: d.bankBal }; }
    save();
  }
  const acc = cardOf(d.accountId);
  const snap = snapOf(Object.assign({}, d, { personId: pid, newParty: '' }), f.done + 1, f.total);
  const cardM = f.cardMsg ? S.msgs.find((x) => x.id === f.cardMsg) : null;
  const info = [];
  info.push('ماندهٔ «' + (acc ? acc.bank : '') + '»: ' + money(acc ? acc.balance : 0));
  const pl = partyLine(party);
  if (pl) info.push(pl);
  if (r.isSale) info.push(d.paid === false ? 'نسیه است؛ بعد از وصول در سود ثبت می‌شود.' : 'سود این فروش ' + money(d.amount - d.costPrice));
  if (created) info.push('«' + created.name + '» به طرف حساب‌ها اضافه شد.');
  snap.state = 'saved';
  // Collapse the draft card cleanly and append the receipt below the user's confirmation
  if (cardM) { cardM.snap.state = 'saved'; chatTouch(cardM); }
  chatSay({ kind: 'saved', snap, info, txId: tx.id });
  S.last = { txId: tx.id, partyId: pid, accountId: d.accountId, type: d.type };
  S.undo.push({ kind: 'save', id: tx.id });
  if (S.undo.length > 20) S.undo.shift();
  f.items.shift(); f.done++; f.saved.push(tx.id); f.step = null; f.cardMsg = null;
  buzz(12);
  if (f.items.length) { setChips([]); flowNext(); }
  else { flowEnd(); setChips([chip('برگرداندن', 'undo')].concat(idleChips().slice(0, 4))); }
}
function flowSaveAll() {
  const f = state.smart.flow;
  if (!f || !f.items.length) return;
  f.batch = true;
  flowNext();
}

/* ============================== answers while a question is open ============================== */
const FIELD_KEY = { amount: 'amount', cost: 'cost', date: 'date', party: 'party', note: 'note', category: 'category', type: 'type', card: 'card' };
function pickAmount(d, i) {
  const v = d.amountOptions[i];
  d.amount = v; d.amountOptions = null; d.amountAssumed = null;
  learnSlang([1, 1000, 1000000][i] || 1);
}
function pickPartyAnswer(d, pa) {
  d.newParty = ''; d.noParty = false; d.partyAmbiguous = null; d.partyOther = null; d.personId = null; d.partyGuess = false;
  if (pa.ambiguous && pa.ambiguous.length > 1) d.partyAmbiguous = pa.ambiguous;
  else if (pa.otherCard) {
    const p = partyOf(pa.id);
    if (p && p.accountId && cardOf(p.accountId) && p.accountId !== d.accountId) d.partyOther = { id: pa.id, name: pa.name, accountId: p.accountId };
    else d.personId = pa.id;
  } else d.personId = pa.id;
}
function switchToOther(d) {
  const o = d.partyOther;
  if (!o) return;
  d.partyOther = null;
  if (o.accountId && cardOf(o.accountId)) {
    d.accountId = o.accountId; d.personId = o.id;
    setActiveCard(d.accountId); recalc();
  } else {
    d.personId = o.id;
  }
}
// While answering one thing, the person often says more («۳۰۰ هزار به علی»): take the rest too
function alsoPatch(d, raw, ctx, keys) {
  const p = nluParse(raw, ctx);
  if ((p.intent === 'record' || p.intent === 'patch') && p.items.length === 1) patchDraft(d, p.items[0], keys);
}
const SIDE_KEYS = ['party', 'date', 'note', 'category', 'paid'];
const COMMAND_INTENTS = ['query', 'transfer', 'nav', 'card', 'theme', 'currency', 'backup', 'undo', 'delete', 'edit', 'repeat', 'settle', 'help', 'greet', 'thanks', 'bye', 'smalltalk', 'sms', 'new', 'debtnote'];
// «موجودی» typed while the assistant waits for a party name is a question, not a name
const isCommand = (raw, ctx) => COMMAND_INTENTS.indexOf(nluParse(raw, ctx).intent) >= 0;
// A whole new sentence («۲ میلیون به مریم دادم») or a question typed while one detail is awaited is not the answer to it
function looksNew(raw, ctx) {
  const p = nluParse(raw, ctx);
  return COMMAND_INTENTS.indexOf(p.intent) >= 0 || (p.intent === 'record' && !!p.complete);
}
function askField(key) {
  const S = state.smart, f = S.flow, d = curDraft();
  if (!f || !d) return;
  f.step = 'field:' + key;
  const back = chip('انصراف', 'back');
  switch (key) {
    case 'date': say('تاریخ را چه روزی بگذارم؟'); setChips([chip('امروز', 'date', 'today'), chip('دیروز', 'date', 'yesterday'), chip('پریروز', 'date', 'before'), back]); break;
    case 'note': say('یادداشت چه باشد؟ (یا بگویید «بدون یادداشت»)'); setChips([chip('بدون یادداشت', 'note0'), back]); break;
    case 'category': say('در کدام دسته باشد؟'); setChips(CAT_LIST.map((c, i) => chip(c, 'cat', i)).concat([chip('بدون دسته', 'cat', -1), back])); break;
    case 'party': say('طرف حساب چه کسی باشد؟'); setChips(partyChips(d).concat(d.type === 'فروش' ? [] : [chip('بدون طرف حساب', 'party0')], [back])); break;
    case 'amount': say('مبلغ چقدر باشد؟'); setChips([back]); break;
    case 'cost': say('قیمت خرید (تمام‌شده) چقدر باشد؟'); setChips([back]); break;
    case 'type': say('نوعش چیست؟'); setChips([chip('دریافت', 'type', 'واریز'), chip('پرداخت', 'type', 'برداشت'), chip('فروش', 'type', 'فروش'), chip('سود بانکی', 'type', 'سود'), back]); break;
    case 'card': say('روی کدام کارت ثبت شود؟'); setChips(liveAccounts().map((a) => chip(a.bank, 'card', a.id)).concat([back])); break;
    default: f.step = null; flowNext();
  }
}
function flowReask() {
  const S = state.smart, f = S.flow;
  if (!f || !f.items.length) return;
  const step = f.step;
  if (step === 'confirm') { showCard(curDraft()); return; }
  if (step && step.indexOf('field:') === 0) { askField(step.slice(6)); return; }
  f.step = null; f.batch = false;
  flowNext();
}
function flowAnswer(raw, ctx) {
  const S = state.smart, f = S.flow, d = curDraft();
  if (!f || !d || !f.step) return false;
  const step = f.step;
  const A = (kind, extra) => nluAnswer(raw, kind, Object.assign({}, ctx, extra || {}));
  const yn = A('yesno');
  const isNo = !!yn && yn.yes === false;
  const isYes = !!yn && yn.yes === true;
  if (yn && yn.cancel && step.indexOf('field:') !== 0) { flowCancel(); return true; }
  const done = () => { f.step = null; flowNext(); return true; };
  const back = () => { f.step = null; flowNext(); return true; };
  // amounts, cards and the final card take their own kind of answer; everywhere else a new sentence or a question goes to the router
  // (a note may well be any words, so there only questions and commands count)
  if (!/^(?:amount|cost|amountpick|field:amount|field:cost|field:card|confirm)$/.test(step)) {
    if (step === 'field:note' ? (!/^\s*(?:بابت|برای|یادداشت|توضیح|به ?عنوان)/.test(raw) && isCommand(raw, ctx)) : looksNew(raw, ctx)) return false;
  }
  if (step.indexOf('field:') === 0) {
    const key = step.slice(6);
    if (isNo || (yn && yn.cancel)) return back();
    if (key === 'date') { const a = A('date'); if (a) { d.jy = a.date.jy; d.jm = a.date.jm; d.jd = a.date.jd; d.dateSet = true; return done(); } say('تاریخ را نفهمیدم؛ مثلاً بگویید «دیروز» یا «۱۵ مهر».'); return true; }
    if (key === 'note') { const a = A('note'); if (a) { d.note = a.note; d.noteGuessed = false; return done(); } return false; }
    if (key === 'category') {
      const a = A('category');
      if (a) { d.category = a.category; d.categoryGuessed = false; return done(); }
      if (/^بدون/.test(raw.trim())) { d.category = ''; return done(); }
      say('دسته را نفهمیدم؛ یکی از دکمه‌ها را بزنید.'); return true;
    }
    if (key === 'party') {
      const a = A('party');
      if (a && a.none && d.type !== 'فروش') { d.noParty = true; d.personId = 0; d.newParty = ''; return done(); }
      if (a && a.party) { pickPartyAnswer(d, a.party); return done(); }
      if (a && a.newParty && !isCommand(raw, ctx)) { d.newParty = a.newParty; d.personId = null; d.noParty = false; return done(); }
      return false;
    }
    if (key === 'amount' || key === 'cost') {
      const a = A('amount');
      if (a && a.amount) {
        if (key === 'amount') { setAmountFromSlot(d, a.amount); } else if (a.amount.ambiguous) { d.costPrice = a.amount.options[1]; } else d.costPrice = a.amount.value;
        return done();
      }
      return false;
    }
    if (key === 'type') { const a = A('type'); if (a) { d.type = a.type; d.typeGuessed = false; return done(); } return false; }
    if (key === 'card') {
      const a = A('card');
      if (a) { d.accountId = a.card.id; d.personId = null; return done(); }
      return false;
    }
  }
  switch (step) {
    case 'type': {
      const a = A('type');
      if (a) { d.type = a.type; d.typeGuessed = false; alsoPatch(d, raw, ctx, ['party', 'date', 'note', 'category', 'amount']); return done(); }
      if (isNo) { flowCancel(); return true; }
      return false;
    }
    case 'amount': {
      const a = A('amount');
      if (a && a.no) { flowCancel(); return true; }
      if (a && a.amount) { setAmountFromSlot(d, a.amount); alsoPatch(d, raw, ctx, SIDE_KEYS); return done(); }
      return false;
    }
    case 'amountpick': {
      const opts = d.amountOptions.map((v) => moneyWords(v));
      const c = A('choice', { options: opts });
      const a = A('amount');
      if (c) { pickAmount(d, c.index); return done(); }
      if (a && a.amount && !a.amount.ambiguous) { setAmountFromSlot(d, a.amount); return done(); }
      const mult = /هزار/.test(raw) ? 1 : /میلیون/.test(raw) ? 2 : -1;
      if (mult >= 0) { pickAmount(d, mult); return done(); }
      if (isNo) { flowCancel(); return true; }
      return false;
    }
    case 'party': {
      const a = A('party');
      if (a && a.none) {
        if (d.type === 'فروش') { say('برای فروش باید مشتری مشخص باشد.'); return true; }
        d.noParty = true; d.personId = 0; d.newParty = '';
        return done();
      }
      if (a && a.party) { pickPartyAnswer(d, a.party); alsoPatch(d, raw, ctx, ['date', 'note', 'category', 'paid']); return done(); }
      if (a && a.newParty && !isCommand(raw, ctx)) { d.newParty = a.newParty; return done(); }
      return false;
    }
    case 'partypick': {
      const c = A('choice', { options: d.partyAmbiguous.map((p) => p.name) });
      if (c) { d.personId = d.partyAmbiguous[c.index].id; d.partyAmbiguous = null; return done(); }
      const a = A('party');
      if (a && a.party && !(a.party.ambiguous && a.party.ambiguous.length > 1)) { pickPartyAnswer(d, a.party); return done(); }
      if (isNo) { flowCancel(); return true; }
      return false;
    }
    case 'partyother': {
      if (isYes) { switchToOther(d); return done(); }
      if (isNo) { d.newParty = d.partyOther.name; d.partyOther = null; return done(); }
      return false;
    }
    case 'cost': {
      const a = A('amount');
      if (a && a.no) { flowCancel(); return true; }
      if (a && a.amount) {
        const v = a.amount.ambiguous ? a.amount.options[a.amount.options.length > 1 ? 1 : 0] : a.amount.value;
        if (v >= d.amount) { say('قیمت خرید باید کمتر از قیمت فروش (' + moneyWords(d.amount) + ') باشد. دوباره بگویید.'); return true; }
        d.costPrice = v; alsoPatch(d, raw, ctx, ['paid', 'date', 'note']); return done();
      }
      return false;
    }
    case 'paid': {
      const a = A('paid');
      if (a) { d.paid = a.paid; return done(); }
      if (isNo) { d.paid = false; return done(); }
      return false;
    }
    case 'confirm': {
      if (f.items.length > 1 && /(?:^|[^\u0600-\u06ff])(?:همه|هر ?دو|تمام|همشون|همش)(?![\u0600-\u06ff])/.test(raw) && (isYes || /ثبت|تایید|تأیید|بزن|کن/.test(raw))) { flowSaveAll(); return true; }
      if (isYes) { flowSave(); return true; }
      if (isNo) { flowCancel(); return true; }
      return flowPatch(nluParse(raw, ctx), ctx);
    }
  }
  return false;
}
// A fragment while the card waits: «دیروز», «نه ۳۰۰ هزار», «یادداشتش رو بذار اجاره»
function flowPatch(p) {
  const d = curDraft();
  if (!d) return false;
  if (p.intent === 'edit') {
    const keys = p.fields.map((x) => FIELD_KEY[x.field]).filter(Boolean);
    const changed = patchDraft(d, p.rec, keys);
    if (changed.length) { state.smart.flow.step = null; flowNext(); return true; }
    if (keys.length) { askField(keys[0]); return true; }
    return false;
  }
  if (p.intent === 'record' || p.intent === 'patch') {
    // a whole new entry replaces this one (handled by the router); a fragment changes it
    if (p.intent === 'record' && p.complete && !p.neg && !p.correct) return false;
    const changed = patchDraft(d, p.items[0]);
    if (changed.length) { state.smart.flow.step = null; flowNext(); return true; }
    return false;
  }
  if (p.intent === 'card') {
    const changed = patchDraft(d, { card: p.card });
    state.smart.flow.step = null;
    if (changed.length) say('باشه، روی «' + (cardOf(p.card.id) || {}).bank + '» ثبت می‌شود.');
    flowNext();
    return true;
  }
  if (p.intent === 'delete' || p.intent === 'undo') { flowCancel(); return true; }
  return false;
}

/* ============================== questions about the books ============================== */
function monthPeriod(jy, jm, label) { return { kind: 'month', from: { jy, jm, jd: 1 }, to: { jy, jm, jd: jDaysInMonth(jy, jm) }, label: label || 'این ماه' }; }
const thisMonth = () => { const t = jToday(); return monthPeriod(t.jy, t.jm, 'این ماه'); };
function periodTxs(per, accId) {
  const a = dayKey(per.from), b = dayKey(per.to);
  return state.txs.filter((t) => t.accountId === accId && dayKey(t) >= a && dayKey(t) <= b);
}
// The same arithmetic as the monthly report (monthReport), for any window
function periodStats(list) {
  const r = { count: list.length, cashIn: 0, cashOut: 0, expense: 0, income: 0, sales: 0, salesCost: 0, gross: 0, interest: 0, biz: 0, personal: 0, byCat: {}, byParty: {}, saleN: 0, expenseN: 0, incomeN: 0 };
  list.forEach((t) => {
    const imp = cashImpact(t);
    if (imp > 0) r.cashIn += imp; else r.cashOut += -imp;
    if (t.type === 'برداشت') {
      r.expense += t.amount; r.expenseN++;
      const sc = t.scope || guessScope(t.type, t.category);
      if (t.paid !== false) {
        if (sc === 'کاری' && t.category !== COGS_CAT) r.biz += t.amount;
        if (sc === 'شخصی') r.personal += t.amount;
        const k = t.category || 'بدون دسته';
        r.byCat[k] = (r.byCat[k] || 0) + t.amount;
      }
      if (t.personId) r.byParty[t.personId] = (r.byParty[t.personId] || 0) + t.amount;
    } else if (t.type === 'واریز') { r.income += t.amount; r.incomeN++; }
    else if (t.type === 'سود') { r.interest += t.amount; r.gross += t.amount; r.income += t.amount; r.incomeN++; }
    else if (t.type === 'فروش') {
      r.sales += t.amount; r.saleN++;
      if (t.costPrice) { r.salesCost += t.costPrice; r.gross += Math.round((t.amount - t.costPrice) * saleRatio(t)); }
    }
  });
  if (r.salesCost) r.byCat[SOLD_CAT] = (r.byCat[SOLD_CAT] || 0) + r.salesCost;
  r.net = r.gross - r.biz;
  r.saved = r.cashIn - r.cashOut;
  return r;
}
const catRows = (byCat, n) => Object.keys(byCat).map((k) => ({ k, v: byCat[k] })).sort((a, b) => b.v - a.v).slice(0, n || 5);
function withPct(rows) { const max = rows.reduce((m, x) => Math.max(m, Math.abs(x.v)), 0) || 1; return rows.map((x) => Object.assign({ pct: Math.max(4, Math.round(Math.abs(x.v) / max * 100)) }, x)); }
const PERIOD_CHIPS = [['امروز', 'today'], ['این هفته', 'week'], ['ماه قبل', 'lastmonth'], ['امسال', 'year'], ['همه', 'all']];
function periodChips(cur) { return PERIOD_CHIPS.filter((x) => x[0] !== cur).slice(0, 4).map((x) => chip(x[0], 'per', x[1])); }

function qBalance(p) {
  const live = liveAccounts();
  const one = p.card && p.card !== 'all' ? cardOf(p.card) : null;
  const cards = one ? [one] : live;
  const act = activeAccId();
  const total = !one && live.length > 1 ? live.reduce((n, a) => n + a.balance, 0) : null;
  chatSay({ kind: 'balance', cards: cards.map((a) => ({ id: a.id, name: a.bank, bal: a.balance, brand: a.brand, active: a.id === act })), total });
  setChips([chip('گزارش این ماه', 'send', 'گزارش این ماه'), chip('آخرین تراکنش‌ها', 'send', 'آخرین تراکنش ها'), chip('کی بدهکاره؟', 'send', 'کی بهم بدهکاره؟')]);
}
function qParty(p, more) {
  const rp = p.party || (p.rec && p.rec.party);
  const per = rp ? partyOf(rp.id) : null;
  if (!per) { say('کدام طرف حساب؟ اسمش را بنویسید.'); return; }
  const list = state.txs.filter((t) => t.personId === per.id);
  const rows = list.slice(0, more ? 8 : 4).map((t) => { const v = txView(t); return { id: t.id, type: v.typeLabel, color: v.color, amt: v.amountText, date: shortDate(t.jy, t.jm, t.jd), meta: v.meta }; });
  const c = cardOf(per.accountId);
  chatSay({ kind: 'party', id: per.id, name: per.name, bal: per.balance, card: c && c.id !== activeAccId() ? c.bank : '', rows, count: list.length, role: per.role });
  const chips = [];
  if (per.balance !== 0) chips.push(chip('تسویه', 'settle', per.id, { p: 1 }));
  chips.push(chip('صورت‌حساب', 'statement', per.id), chip('باز کردن', 'open', 'person:' + per.id));
  setChips(chips);
}
const SUM_TITLE = { expense: 'هزینه‌ها', income: 'دریافتی‌ها', sale: 'فروش', profit: 'سود' };
const allTime = () => ({ kind: 'all', from: { jy: 1300, jm: 1, jd: 1 }, to: { jy: 1500, jm: 12, jd: 29 }, label: 'در کل' });
function qSum(p) {
  const rec = p.rec || {};
  const party = p.party ? partyOf(p.party.id) : (rec.party ? partyOf(rec.party.id) : null);
  // «چقدر به علی دادم؟» means ever, unless a period is said
  const per = p.period || (party ? allTime() : thisMonth());
  const accId = activeAccId();
  let list = periodTxs(per, accId);
  if (party) list = list.filter((t) => t.personId === party.id);
  if (p.category) list = list.filter((t) => t.category === p.category);
  const kind = p.kind || 'expense';
  const S = state.smart;
  S.lastQuery = { intent: 'query', q: 'sum', kind, party: p.party, category: p.category, rec: p.rec };
  const rows = [];
  let total = 0, count = 0, foot = '';
  if (kind === 'expense') {
    const l = list.filter((t) => t.type === 'برداشت');
    total = l.reduce((n, t) => n + t.amount, 0); count = l.length;
    const st = periodStats(l);
    if (!party && !p.category) { if (st.biz) rows.push({ k: 'کاری', v: st.biz }); if (st.personal) rows.push({ k: 'شخصی', v: st.personal }); }
    catRows(st.byCat, 3).forEach((x) => rows.push(x));
  } else if (kind === 'income') {
    const l = list.filter((t) => t.type === 'واریز' || t.type === 'سود');
    total = l.reduce((n, t) => n + t.amount, 0); count = l.length;
    if (!party) {
      const by = {};
      l.forEach((t) => { if (t.personId) by[t.personId] = (by[t.personId] || 0) + t.amount; });
      Object.keys(by).sort((a, b) => by[b] - by[a]).slice(0, 3).forEach((id) => { const q2 = partyOf(/^\d+$/.test(id) ? +id : id); if (q2 && !q2.internal) rows.push({ k: q2.name, v: by[id] }); });
    }
  } else if (kind === 'sale') {
    const l = list.filter((t) => t.type === 'فروش');
    const st = periodStats(l);
    total = st.sales; count = l.length;
    rows.push({ k: 'قیمت خرید', v: st.salesCost }, { k: 'سود ناخالص', v: st.gross });
  } else {
    const st = periodStats(list);
    total = st.gross; count = list.length;
    rows.push({ k: 'هزینهٔ کاری', v: st.biz }, { k: 'سود خالص کاری', v: st.net });
    foot = 'سود نسیه‌ها به نسبت وصول حساب شده است.';
  }
  if (!count && !total) {
    say('در «' + per.label + '» ' + (kind === 'expense' ? 'هزینه‌ای' : kind === 'income' ? 'دریافتی‌ای' : kind === 'sale' ? 'فروشی' : 'سودی') + (party ? ' با ' + party.name : '') + ' ثبت نشده.');
    setChips(periodChips(per.label));
    return;
  }
  const title = SUM_TITLE[kind] + (party ? ' · ' + party.name : '') + (p.category ? ' · ' + p.category : '');
  chatSay({ kind: 'sum', title, period: per.label, total, count, rows, foot, tone: kind === 'expense' ? 'neg' : 'pos' });
  setChips(periodChips(per.label).concat([chip('گزارش کامل', 'send', 'گزارش ' + per.label)]));
}
function qReport(p) {
  const per = p.period || thisMonth();
  const list = periodTxs(per, activeAccId());
  const S = state.smart;
  S.lastQuery = { intent: 'query', q: 'report' };
  if (!list.length) { say('در «' + per.label + '» تراکنشی ثبت نشده.'); setChips(periodChips(per.label)); return; }
  const st = periodStats(list);
  const rows = [{ k: 'ورودی نقدی', v: st.cashIn, tone: 'pos' }, { k: 'خروجی نقدی', v: st.cashOut, tone: 'neg' }, { k: 'مانده‌ای که ماند', v: st.saved, tone: st.saved >= 0 ? 'pos' : 'neg', strong: true }];
  if (st.sales) rows.push({ k: 'فروش', v: st.sales }, { k: 'سود ناخالص', v: st.gross });
  if (st.biz || st.sales) rows.push({ k: 'هزینهٔ کاری', v: st.biz }, { k: 'سود خالص کاری', v: st.net, tone: st.net >= 0 ? 'pos' : 'neg', strong: true });
  if (st.personal) rows.push({ k: 'هزینهٔ شخصی', v: st.personal });
  const month = (per.kind === 'month' || per.kind === 'named' || per.kind === 'lastmonth') ? { jy: per.from.jy, jm: per.from.jm } : null;
  chatSay({ kind: 'report', period: per.label, count: list.length, rows, bars: withPct(catRows(st.byCat, 4)), month });
  setChips([chip('باز کردن گزارش کامل', 'open', 'report' + (month ? ':' + month.jy + '-' + month.jm : '')), chip('مقایسه با قبل', 'send', 'با ماه قبل مقایسه کن')].concat(periodChips(per.label).slice(0, 2)));
}
function qList(p, more) {
  const accId = activeAccId();
  let list = state.txs.filter((t) => t.accountId === accId);
  const rec = p.rec || {};
  const party = p.party ? partyOf(p.party.id) : (rec.party ? partyOf(rec.party.id) : null);
  if (p.type !== 'واریز') list = list.filter((t) => !t.autoFor);
  if (p.period) { const a = dayKey(p.period.from), b = dayKey(p.period.to); list = list.filter((t) => dayKey(t) >= a && dayKey(t) <= b); }
  if (party) list = list.filter((t) => t.personId === party.id);
  if (p.type) list = list.filter((t) => t.type === p.type);
  if (p.category) list = list.filter((t) => t.category === p.category);
  if (p.min) list = list.filter((t) => t.amount >= p.min);
  if (p.max) list = list.filter((t) => t.amount <= p.max);
  if (p.text) { const f = nluFold(p.text); list = list.filter((t) => nluFold((t.note || '') + ' ' + (t.title || '')).indexOf(f) >= 0); }
  list = list.slice().sort((a, b) => (dayKey(b) - dayKey(a)) || ((b.at || 0) - (a.at || 0)));
  const limit = (p.limit || 5) + (more ? 8 : 0);
  const S = state.smart;
  S.lastQuery = Object.assign({}, p, { limit });
  if (!list.length) { say('تراکنشی با این مشخصات پیدا نکردم.'); setChips(idleChips()); return; }
  const rows = list.slice(0, limit).map((t) => { const v = txView(t); return { id: t.id, party: v.party, type: v.typeLabel, glyph: v.glyph, color: v.color, amt: v.amountText, date: dayWords(t.jy, t.jm, t.jd), meta: v.meta }; });
  const bits = [];
  if (party) bits.push(party.name); if (p.type) bits.push(A_TYPE[p.type] + '‌ها'); if (p.category) bits.push(p.category); if (p.period) bits.push(p.period.label); if (p.min) bits.push('بالای ' + moneyWords(p.min)); if (p.max) bits.push('زیر ' + moneyWords(p.max));
  chatSay({ kind: 'txlist', title: bits.length ? bits.join(' · ') : 'آخرین تراکنش‌ها', rows, total: list.length, more: Math.max(0, list.length - rows.length) });
  setChips(list.length > rows.length ? [chip('بیشتر نشان بده', 'more')] : idleChips().slice(0, 4));
}
function qPeople(kind) {
  const list = cardPeople().filter((p) => (kind === 'recv' ? p.balance > 0 : p.balance < 0)).sort((a, b) => Math.abs(b.balance) - Math.abs(a.balance));
  if (!list.length) { say(kind === 'recv' ? 'الان هیچ‌کس به شما بدهکار نیست 👌' : 'الان به هیچ‌کس بدهکار نیستید 👌'); setChips(idleChips()); return; }
  const total = list.reduce((n, p) => n + Math.abs(p.balance), 0);
  chatSay({ kind: 'people', title: kind === 'recv' ? 'بدهکاران به شما' : 'طلبکاران از شما', total, tone: kind === 'recv' ? 'neg' : 'pos', rows: list.slice(0, 8).map((p) => ({ id: p.id, name: p.name, bal: Math.abs(p.balance) })), more: Math.max(0, list.length - 8) });
  setChips(list.slice(0, 3).map((p) => chip('تسویه ' + p.name, 'settle', p.id)).concat([chip('گزارش این ماه', 'send', 'گزارش این ماه')]));
}
function qTopCat(p) {
  const per = p.period || thisMonth();
  const st = periodStats(periodTxs(per, activeAccId()));
  const rows = catRows(st.byCat, 6);
  if (!rows.length) { say('در «' + per.label + '» هزینه‌ای ثبت نشده.'); setChips(periodChips(per.label)); return; }
  const total = rows.reduce((n, x) => n + x.v, 0);
  chatSay({ kind: 'bars', title: 'هزینه‌ها به تفکیک دسته', period: per.label, rows: withPct(rows), total });
  setChips(periodChips(per.label));
}
function qTopParty(p) {
  const per = p.period || thisMonth();
  const list = periodTxs(per, activeAccId());
  const by = {};
  let title;
  if (p.kind === 'debt') { cardPeople().filter((x) => x.balance > 0).forEach((x) => { by[x.id] = x.balance; }); title = 'بیشترین بدهکاران'; }
  else if (p.kind === 'sale') { list.filter((t) => t.type === 'فروش').forEach((t) => { by[t.personId] = (by[t.personId] || 0) + t.amount; }); title = 'بیشترین فروش به'; }
  else if (p.kind === 'income') { list.filter((t) => t.type === 'واریز' && !t.autoFor).forEach((t) => { by[t.personId] = (by[t.personId] || 0) + t.amount; }); title = 'بیشترین دریافتی از'; }
  else { list.filter((t) => t.type === 'برداشت').forEach((t) => { by[t.personId] = (by[t.personId] || 0) + t.amount; }); title = 'بیشترین پرداخت به'; }
  const rows = Object.keys(by).map((id) => ({ p: partyOf(/^\d+$/.test(id) ? +id : id), v: by[id] })).filter((x) => x.p && !x.p.internal).sort((a, b) => b.v - a.v).slice(0, 5).map((x) => ({ k: x.p.name, v: x.v }));
  if (!rows.length) { say('داده‌ای برای این پرسش در «' + per.label + '» نیست.'); setChips(periodChips(per.label)); return; }
  chatSay({ kind: 'bars', title, period: p.kind === 'debt' ? '' : per.label, rows: withPct(rows), total: rows.reduce((n, x) => n + x.v, 0) });
  setChips(p.kind === 'debt' ? [chip('بدهکاران', 'send', 'کی بهم بدهکاره؟')] : periodChips(per.label));
}
function qCompare(p) {
  const T = jToday();
  let cur0 = p.period, prev;
  if (!cur0 || cur0.kind === 'month' || cur0.kind === 'named' || cur0.kind === 'lastmonth' || cur0.kind === 'all') {
    const base = cur0 && cur0.kind !== 'all' ? cur0.from : { jy: T.jy, jm: T.jm };
    cur0 = monthPeriod(base.jy, base.jm, cur0 && cur0.kind !== 'all' ? cur0.label : 'این ماه');
    const pm = prevMonth(base.jy, base.jm);
    prev = monthPeriod(pm.jy, pm.jm, JMONTHS[pm.jm - 1]);
  } else if (cur0.kind === 'week' || cur0.kind === 'lastweek') {
    const f = cur0.from;
    const pf = addDays(f.jy, f.jm, f.jd, -7), pt = addDays(f.jy, f.jm, f.jd, -1);
    prev = { kind: 'week', from: { jy: pf.jy, jm: pf.jm, jd: pf.jd }, to: { jy: pt.jy, jm: pt.jm, jd: pt.jd }, label: 'هفتهٔ قبل' };
  } else if (cur0.kind === 'year') {
    prev = { kind: 'year', from: { jy: cur0.from.jy - 1, jm: 1, jd: 1 }, to: { jy: cur0.from.jy - 1, jm: 12, jd: jDaysInMonth(cur0.from.jy - 1, 12) }, label: 'پارسال' };
  } else { const pm = prevMonth(T.jy, T.jm); cur0 = thisMonth(); prev = monthPeriod(pm.jy, pm.jm, JMONTHS[pm.jm - 1]); }
  const a = periodStats(periodTxs(cur0, activeAccId())), b = periodStats(periodTxs(prev, activeAccId()));
  if (!a.count && !b.count) { say('برای مقایسه تراکنشی در این دو بازه نیست.'); return; }
  const row = (k, x, y, goodUp) => ({ k, a: x, b: y, d: x - y, pct: y ? Math.round((x - y) / y * 100) : null, good: goodUp ? x >= y : x <= y });
  chatSay({ kind: 'compare', a: cur0.label, b: prev.label, rows: [row('خروجی نقدی', a.cashOut, b.cashOut, false), row('ورودی نقدی', a.cashIn, b.cashIn, true), row('فروش', a.sales, b.sales, true), row('سود ناخالص', a.gross, b.gross, true)] });
  setChips(idleChips().slice(0, 4));
}
function qPot() {
  const pb = profitBook();
  chatSay({ kind: 'pot', realized: pb.realized, pending: pb.pending, withdrawn: pb.withdrawn, remaining: pb.remaining });
  setChips([chip('برداشت از سود', 'drawpot'), chip('باز کردن', 'open', 'profit')]);
}
function qCount(p) {
  const per = p.period;
  let list = state.txs.filter((t) => t.accountId === activeAccId() && !t.autoFor);
  if (per) { const a = dayKey(per.from), b = dayKey(per.to); list = list.filter((t) => dayKey(t) >= a && dayKey(t) <= b); }
  const k = { sale: 'فروش', income: 'واریز', expense: 'برداشت', profit: 'سود' }[p.kind];
  if (k) list = list.filter((t) => t.type === k);
  say(faDigits(list.length) + ' ' + (k ? (k === 'واریز' ? 'دریافتی' : k === 'برداشت' ? 'پرداخت' : k) : 'تراکنش') + (per ? ' در «' + per.label + '»' : ' روی این کارت') + ' ثبت شده است.');
  setChips(idleChips().slice(0, 4));
}
function qStatement(p) {
  qParty(Object.assign({}, p, { rec: { party: p.party } }), true);
}
function answerQuery(p) {
  const rec = p.rec || {};
  if (rec.card && rec.card.id !== activeAccId() && p.q !== 'balance' && cardOf(rec.card.id)) { setActiveCard(rec.card.id); recalc(); say('روی کارت «' + cardOf(rec.card.id).bank + '»:'); }
  switch (p.q) {
    case 'balance': case 'cards': return qBalance(p.q === 'cards' ? { card: 'all' } : p);
    case 'party': return qParty(p);
    case 'statement': return qStatement(p);
    case 'sum': return qSum(p);
    case 'report': return qReport(p);
    case 'list': return qList(p);
    case 'payables': return qPeople('pay');
    case 'receivables': return qPeople('recv');
    case 'top_cat': return qTopCat(p);
    case 'top_party': return qTopParty(p);
    case 'compare': return qCompare(p);
    case 'pot': return qPot();
    case 'count': return qCount(p);
    default: say('این پرسش را نفهمیدم.'); setChips(idleChips());
  }
}

/* ============================== changing what is already in the books ============================== */
const fieldsOfTx = (t) => ({
  type: t.type, amount: t.amount, costPrice: t.costPrice || 0, expectedReturn: t.expectedReturn || 0, paid: t.paid !== false, personId: t.personId, accountId: t.accountId,
  targetId: t.targetId, jy: t.jy, jm: t.jm, jd: t.jd, note: t.noteAuto ? '' : (t.note || ''), category: t.category || '', scope: t.scope, fromProfit: !!t.fromProfit
});
function txBrief(t) {
  const v = txView(t);
  return { id: t.id, party: v.party, type: v.typeLabel, color: v.color, amt: v.amountText, date: dayWords(t.jy, t.jm, t.jd), meta: v.meta };
}
// The entry the person most likely means by «آخری»
function lastTx() {
  const S = state.smart;
  if (S.last && S.last.txId) { const t = state.txs.find((x) => x.id === S.last.txId); if (t) return t; }
  return state.txs.find((t) => !t.autoFor && t.accountId === activeAccId()) || state.txs.find((t) => !t.autoFor) || null;
}
function findTxs(p) {
  const acc = activeAccId();
  let list = state.txs.filter((t) => !t.autoFor && t.accountId === acc);
  if (p.party) list = list.filter((t) => t.personId === p.party.id);
  if (p.amount) list = list.filter((t) => t.amount === p.amount.value);
  if (p.type) list = list.filter((t) => t.type === p.type);
  if (p.date) list = list.filter((t) => dayKey(t) === dayKey(p.date));
  if (p.category) list = list.filter((t) => t.category === p.category);
  return list;
}
function doDelete(p) {
  const S = state.smart;
  if (p.all) { say('حذف همهٔ تراکنش‌ها از اینجا ممکن نیست؛ اگر واقعاً می‌خواهید، از «تنظیمات» انجام دهید.'); return; }
  let list;
  if (p.last) { const t = lastTx(); list = t ? [t] : []; }
  else list = findTxs(p);
  if (!list.length) { say('تراکنشی پیدا نکردم که حذف کنم.'); setChips(idleChips()); return; }
  if (list.length === 1) {
    const t = list[0];
    S.ask = { kind: 'delete', id: t.id };
    chatSay({ kind: 'txone', title: 'این تراکنش را حذف کنم؟', tx: txBrief(t) });
    setChips([chip('بله، حذف کن', 'del', 'yes', { p: 1 }), chip('نه', 'del', 'no')]);
    return;
  }
  say(faDigits(list.length) + ' تراکنش با این مشخصات هست. کدام را حذف کنم؟');
  chatSay({ kind: 'txlist', title: 'یکی را انتخاب کنید', rows: list.slice(0, 6).map((t) => Object.assign({ glyph: '' }, txBrief(t))), total: list.length, more: 0, pick: 'del' });
  setChips([chip('هیچ‌کدام', 'del', 'no')]);
}
function confirmDelete(id) {
  const S = state.smart;
  const t = state.txs.find((x) => x.id === id);
  S.ask = null;
  if (!t) { say('این تراکنش دیگر نیست.'); return; }
  const had = removeTxUndoable(id);
  S.undo.push({ kind: 'delete' });
  if (S.last && S.last.txId === id) S.last = null;
  say('حذف شد' + (had ? ' (فروش و وصول خودکارش هم)' : '') + '.');
  setChips([chip('برگرداندن', 'undo')].concat(idleChips().slice(0, 3)));
}
function doUndo() {
  const S = state.smart;
  const u = S.undo.pop();
  if (!u) { say('چیزی برای برگرداندن ندارم.'); setChips(idleChips()); return; }
  if (u.kind === 'save') {
    const t = state.txs.find((x) => x.id === u.id);
    if (!t) { say('آن تراکنش دیگر نیست.'); return; }
    removeTxUndoable(u.id);
    if (S.last && S.last.txId === u.id) S.last = null;
    chatSay({ kind: 'txone', title: 'برگردانده شد؛ این تراکنش حذف شد', tx: txBrief(t), quiet: true });
  } else if (u.kind === 'edit') {
    commitTx(u.old, u.old.id);
    chatSay({ kind: 'txone', title: 'ویرایش برگردانده شد', tx: txBrief(u.old), quiet: true });
  } else if (u.kind === 'delete') {
    if (typeof undoDelete === 'function' && _undoBuf && _undoBuf.length) {
      const txs = state.txs.slice();
      _undoBuf.slice().sort((a, b) => a.i - b.i).forEach((x) => { txs.splice(Math.min(x.i, txs.length), 0, x.t); });
      state.txs = txs;
      const first = (_undoBuf.find((x) => !x.t.autoFor) || _undoBuf[0]).t;
      S.last = { txId: first.id, partyId: first.personId, accountId: first.accountId, type: first.type };
      _undoBuf = null;
      recalc(); save();
      chatSay({ kind: 'txone', title: 'تراکنش برگردانده شد', tx: txBrief(first), quiet: true });
    } else say('برگرداندنش دیگر ممکن نیست.');
  }
  setChips(idleChips());
}
function doEdit(p, ctx) {
  const S = state.smart;
  const keys = p.fields.map((x) => FIELD_KEY[x.field]).filter(Boolean);
  // a card is waiting: change the card
  if (S.flow && curDraft()) {
    const d = curDraft();
    const changed = patchDraft(d, p.rec, keys);
    if (changed.length) { S.flow.step = null; flowNext(); }
    else if (keys.length) askField(keys[0]);
    else say('چه چیزی را عوض کنم؟');
    return;
  }
  const t = lastTx();
  if (!t) { say('چیزی برای ویرایش پیدا نکردم؛ اول یک تراکنش ثبت کنید.'); return; }
  const f = fieldsOfTx(t);
  f.editingId = t.id; f.allowInternal = true;
  const rec = p.rec || {};
  const changed = [];
  const key = keys[0];
  if (keys.indexOf('amount') >= 0 && rec.amount) {
    if (rec.amount.ambiguous) { S.ask = { kind: 'editfield', field: 'amount', id: t.id }; say('«' + faDigits(rec.amount.raw) + ' تومان» را چطور حساب کنم؟'); setChips(rec.amount.options.map((v, i) => chip(moneyWords(v), 'editamt', i))); S.ask.options = rec.amount.options; return; }
    f.amount = rec.amount.value; changed.push('مبلغ');
  }
  if (keys.indexOf('cost') >= 0 && (rec.cost || rec.amount)) { f.costPrice = (rec.cost || rec.amount).value; changed.push('قیمت خرید'); }
  if (keys.indexOf('date') >= 0 && rec.date) { f.jy = rec.date.jy; f.jm = rec.date.jm; f.jd = rec.date.jd; changed.push('تاریخ'); }
  if (keys.indexOf('note') >= 0 && rec.note !== undefined) { f.note = rec.note; changed.push('یادداشت'); }
  if (keys.indexOf('category') >= 0 && rec.category) { f.category = rec.category; changed.push('دسته'); }
  if (keys.indexOf('type') >= 0 && rec.type) { f.type = rec.type; changed.push('نوع'); }
  if (keys.indexOf('party') >= 0 && (rec.party || rec.newParty)) {
    if (rec.party && !rec.party.otherCard && !(rec.party.ambiguous && rec.party.ambiguous.length > 1)) { f.personId = rec.party.id; changed.push('طرف حساب'); }
    else if (rec.newParty) { const np = makeParty(rec.newParty, 'دیگر', t.accountId); f.personId = np.id; changed.push('طرف حساب'); }
  }
  if (!changed.length) {
    if (!key) { say('چه چیزی را عوض کنم؟ مثلاً بگویید «مبلغش را ۳ میلیون کن».'); return; }
    const q = { amount: 'مبلغ را به چه عددی تغییر بدهم؟', cost: 'قیمت خرید را به چه عددی تغییر بدهم؟', date: 'تاریخ را به چه روزی تغییر بدهم؟', note: 'یادداشت چه باشد؟', category: 'در کدام دسته باشد؟', party: 'طرف حساب چه کسی باشد؟', type: 'نوعش چه باشد؟' }[key];
    S.ask = { kind: 'editfield', field: key, id: t.id };
    say(q || 'چه مقدار؟');
    if (key === 'category') setChips(CAT_LIST.map((c, i) => chip(c, 'editcat', i)));
    if (key === 'date') setChips([chip('امروز', 'editdate', 'today'), chip('دیروز', 'editdate', 'yesterday')]);
    return;
  }
  applyTxEdit(t, f, changed);
}
function applyTxEdit(t, f, changed) {
  const S = state.smart;
  const r = buildTx(f);
  if (r.err) { say('این تغییر ممکن نیست: ' + r.err + '.'); return; }
  const old = t;
  if (JSON.stringify(fieldsOfTx(old)) === JSON.stringify(fieldsOfTx(r.tx))) {
    S.ask = null;
    say(changed.indexOf('دسته') >= 0 && old.type !== 'برداشت' ? 'دسته فقط برای پرداخت‌ها ثبت می‌شود؛ این تراکنش دسته ندارد.' : 'تغییری لازم نبود؛ همین بود.');
    setChips(idleChips());
    return;
  }
  commitTx(r.tx, t.id);
  S.undo.push({ kind: 'edit', old });
  S.last = { txId: r.tx.id, partyId: r.tx.personId, accountId: r.tx.accountId, type: r.tx.type };
  S.ask = null;
  chatSay({ kind: 'edited', changed: changed.join('، '), before: txBrief(old), after: txBrief(r.tx) });
  setChips([chip('برگرداندن', 'undo')].concat(idleChips().slice(0, 3)));
}
// The answer to «مبلغ را به چه عددی تغییر بدهم؟» and friends
function askAnswer(raw, ctx) {
  const S = state.smart, a = S.ask;
  if (!a) return false;
  const yn = nluAnswer(raw, 'yesno', ctx);
  if (a.kind === 'delete') {
    if (yn && yn.yes) { confirmDelete(a.id); return true; }
    if (yn && yn.yes === false) { S.ask = null; say('باشه، دست نزدم.'); setChips(idleChips()); return true; }
    S.ask = null; return false;
  }
  if (a.kind === 'editfield') {
    const t = state.txs.find((x) => x.id === a.id);
    if (!t) { S.ask = null; return false; }
    if (yn && yn.yes === false) { S.ask = null; say('باشه، بدون تغییر ماند.'); setChips(idleChips()); return true; }
    const f = fieldsOfTx(t); f.editingId = t.id; f.allowInternal = true;
    const changed = [];
    if (a.field === 'amount' || a.field === 'cost') {
      const r = nluAnswer(raw, 'amount', ctx);
      if (!r || !r.amount) return false;
      if (r.amount.ambiguous) { a.options = r.amount.options; say('«' + faDigits(r.amount.raw) + ' تومان» را چطور حساب کنم؟'); setChips(r.amount.options.map((v, i) => chip(moneyWords(v), 'editamt', i))); return true; }
      if (a.field === 'amount') { f.amount = r.amount.value; changed.push('مبلغ'); } else { f.costPrice = r.amount.value; changed.push('قیمت خرید'); }
    } else if (a.field === 'date') { const r = nluAnswer(raw, 'date', ctx); if (!r) return false; f.jy = r.date.jy; f.jm = r.date.jm; f.jd = r.date.jd; changed.push('تاریخ'); }
    else if (a.field === 'note') { const r = nluAnswer(raw, 'note', ctx); if (!r) return false; f.note = r.note; changed.push('یادداشت'); }
    else if (a.field === 'category') { const r = nluAnswer(raw, 'category', ctx); if (!r) return false; f.category = r.category; changed.push('دسته'); }
    else if (a.field === 'type') { const r = nluAnswer(raw, 'type', ctx); if (!r) return false; f.type = r.type; changed.push('نوع'); }
    else if (a.field === 'party') {
      const r = nluAnswer(raw, 'party', ctx);
      if (r && r.party && !r.party.otherCard && !(r.party.ambiguous && r.party.ambiguous.length > 1)) { f.personId = r.party.id; changed.push('طرف حساب'); }
      else if (r && r.newParty) { f.personId = makeParty(r.newParty, 'دیگر', t.accountId).id; changed.push('طرف حساب'); }
      else return false;
    }
    if (!changed.length) return false;
    applyTxEdit(t, f, changed);
    return true;
  }
  S.ask = null;
  return false;
}
// «مثل قبل»: the last entry again, dated today
function doRepeat(p) {
  const t = lastTx();
  if (!t) { say('هنوز تراکنشی ثبت نکرده‌اید که تکرار کنم.'); return; }
  const rec = p.rec || {};
  const d = newDraft({ type: t.type, amount: t.amount, costPrice: t.costPrice || 0, paid: t.type === 'فروش' ? t.paid !== false : null, personId: t.personId === 0 ? null : t.personId, noParty: t.personId === 0, accountId: t.accountId, note: t.note || '', category: t.category || '', scope: t.scope || null, fromProfit: !!t.fromProfit });
  if (t.type === 'سود') d.personId = 0;
  patchDraft(d, rec.noteExplicit ? rec : Object.assign({}, rec, { note: '' }));
  const v = txView(t);
  flowStart([d], 'همان «' + v.party + ' · ' + v.amountText + '» را دوباره آماده کردم:');
}
// Every card is its own ledger, so money moved between two cards is a withdrawal on one and a deposit on the other
function doTransfer(p) {
  const from = cardOf(p.from), to = cardOf(p.to);
  const a = p.amount;
  if (!from || !to || !a) { unknownMsg(''); return; }
  if (a.ambiguous) {
    say('«' + faDigits(a.raw) + ' تومان» را چطور حساب کنم؟');
    setChips(a.options.map((v) => chip(moneyWords(v), 'send', 'از ' + from.bank + ' به ' + to.bank + ' ' + faDigits(v) + ' تومان منتقل کردم')).concat([chip('لغو', 'cancel')]));
    return;
  }
  const mk = (type, acc, note) => {
    const d = newDraft({ type, amount: a.value, accountId: acc.id, noParty: true, personId: 0, note, scope: 'شخصی' });
    if (p.date) { d.jy = p.date.jy; d.jm = p.date.jm; d.jd = p.date.jd; d.dateSet = true; }
    return d;
  };
  flowStart([mk('برداشت', from, 'انتقال به ' + to.bank), mk('واریز', to, 'انتقال از ' + from.bank)],
    'انتقال ' + moneyWords(a.value) + ' از «' + from.bank + '» به «' + to.bank + '» را این‌طور ثبت می‌کنم: یک برداشت از مبدأ و یک واریز به مقصد.');
}
function doSettle(p) {
  const rec = p.party;
  const per = rec ? partyOf(rec.id) : null;
  if (!per) {
    const list = cardPeople().filter((x) => x.balance !== 0).sort((a, b) => Math.abs(b.balance) - Math.abs(a.balance)).slice(0, 6);
    if (!list.length) { say('حساب همه صاف است؛ چیزی برای تسویه نیست 👌'); return; }
    say('حساب کدام طرف را تسویه کنیم؟');
    setChips(list.map((x) => chip(x.name + ' (' + amountWords(Math.abs(x.balance)) + ')', 'settle', x.id)));
    return;
  }
  if (rec.otherCard) { say('«' + per.name + '» در کارت دیگری است؛ اول به همان کارت بروید.'); return; }
  if (per.balance === 0) { say('حساب ' + per.name + ' الان صاف است.'); setChips(idleChips()); return; }
  const owed = per.balance > 0;
  const d = newDraft({ type: owed ? 'واریز' : 'برداشت', amount: Math.abs(per.balance), personId: per.id, note: 'تسویه کامل حساب', scope: 'کاری', accountId: per.accountId });
  flowStart([d], owed ? per.name + ' ' + money(per.balance) + ' به شما بدهکار است؛ تسویه‌اش این می‌شود:' : 'شما ' + money(-per.balance) + ' به ' + per.name + ' بدهکارید؛ تسویه‌اش این می‌شود:');
}

/* ============================== the router: what does this message ask for? ============================== */
function idleChips() {
  const S = state.smart;
  const out = [chip('چسباندن پیامک', 'paste'), chip('موجودی', 'send', 'موجودی'), chip('این ماه چقدر خرج کردم؟', 'send', 'این ماه چقدر خرج کردم؟')];
  if (cardPeople().some((p) => p.balance > 0)) out.push(chip('کی بدهکاره؟', 'send', 'کی بهم بدهکاره؟'));
  out.push(chip('گزارش این ماه', 'send', 'گزارش این ماه'), chip('راهنما', 'help'));
  if (S && S.undo && S.undo.length) out.splice(1, 0, chip('برگرداندن آخری', 'undo'));
  return out;
}
function statusLines() {
  const lines = [];
  const acc = cardOf(activeAccId());
  if (acc) lines.push('موجودی «' + acc.bank + '»: ' + money(acc.balance));
  const recv = cardPeople().filter((p) => p.balance > 0);
  if (recv.length) lines.push(faDigits(recv.length) + ' نفر جمعاً ' + money(recv.reduce((n, p) => n + p.balance, 0)) + ' به شما بدهکارند.');
  if (typeof backupDue === 'function' && backupDue()) lines.push('مدتی است پشتیبان نگرفته‌اید.');
  return lines;
}
function assistantOpen() {
  const S = state.smart;
  if (S.msgs.length) return;
  const h = new Date().getHours();
  const g = h < 5 ? 'شب بخیر' : h < 12 ? 'صبح بخیر' : h < 17 ? 'ظهر بخیر' : h < 20 ? 'عصر بخیر' : 'شب بخیر';
  const st = statusLines();
  say(g + '! من دستیار دفترم.\nبگویید چه اتفاقی افتاد تا ثبتش کنم، یا هر چه می‌خواهید دربارهٔ حساب‌هایتان بپرسید؛ همه‌چیز روی همین گوشی می‌ماند.' + (st.length ? '\n\n' + st.join('\n') : ''), { hello: true });
  setChips([chip('چسباندن پیامک', 'paste'), chip('۵۰۰ هزار از علی گرفتم', 'send', '۵۰۰ هزار از علی گرفتم'), chip('موجودی', 'send', 'موجودی'), chip('گزارش این ماه', 'send', 'گزارش این ماه'), chip('راهنما', 'help')]);
}
function showHelp() {
  chatSay({ kind: 'help', groups: NLU_EXAMPLES.map((g) => ({ title: g.title, items: g.items.map((x) => x.t) })) });
  setChips([chip('چسباندن پیامک', 'paste'), chip('موجودی', 'send', 'موجودی')]);
}
function unknownMsg(raw) {
  const sg = nluSuggest(raw, 3);
  say('منظورتان را نفهمیدم.' + (sg.length ? ' شاید این را می‌خواستید:' : ' مثلاً بنویسید «۵۰۰ هزار از علی گرفتم» یا «این ماه چقدر خرج کردم؟».'));
  setChips(sg.map((x) => chip(x.t, 'send', x.t)).concat([chip('راهنما', 'help')]));
}
function handleSms(raw) {
  const drafts = [];
  let err = '';
  smsSplit(raw).forEach((t) => { const r = smsToDraft(t); if (r.draft) drafts.push(r.draft); else err = r.err; });
  if (!drafts.length) { say(err || 'در این متن پیامک بانکی پیدا نکردم.'); setChips(idleChips()); return; }
  const list = drafts.map((sd) => newDraft({
    type: sd.typeGuessed ? null : sd.type, amount: sd.amount, accountId: sd.accountId, jy: sd.jy, jm: sd.jm, jd: sd.jd, dateSet: true, note: sd.note || '',
    src: 'sms', fromSms: sd.id, smsDraft: sd, smsAt: sd.at, bankBal: sd.bankBal, suggest: sd.suggest, seenBefore: sd.seenBefore
  }));
  const guessed = drafts.some((sd) => sd.cardGuessed);
  flowStart(list, (list.length === 1 ? 'پیامک را خواندم.' : faDigits(list.length) + ' پیامک را خواندم؛ یکی‌یکی تأیید می‌کنیم.') + (guessed ? ' کارت را حدس زدم؛ اگر اشتباه است روی «کارت» بزنید.' : ''));
}
function handleRecord(p, raw, ctx, opt) {
  const S = state.smart;
  let items = p.items;
  // a card named outright: work on that card (its parties are not the same)
  const withCard = items.find((it) => it.card && it.card.id !== activeAccId() && cardOf(it.card.id));
  if (withCard) {
    setActiveCard(withCard.card.id); recalc();
    const p2 = nluParse(raw, assistCtx());
    if (p2.items && p2.items.length) { items = p2.items; p = p2; }
  }
  const useful = items.filter((it) => it.hasNumber || it.party || it.newParty || it.category || it.type);
  if (!useful.length) {
    if (S.flow) { flowReask(); return; }
    say('این را برای کدام تراکنش بگذارم؟ اول بگویید چه اتفاقی افتاد؛ مثلاً «۵۰۰ هزار از علی گرفتم».');
    setChips(idleChips()); return;
  }
  const drafts = useful.map((it) => draftFromRec(it, { src: (opt && opt.src) || 'text' }));
  const replacing = !!(S.flow && curDraft());
  const lead = drafts.length > 1 ? faDigits(drafts.length) + ' تراکنش فهمیدم؛ یکی‌یکی تأیید می‌کنیم.' : replacing ? 'باشه، این را جای پیش‌نویس قبلی گذاشتم.' : '';
  flowStart(drafts, lead || null);
}
function doNav(p) {
  const S = state.smart;
  const to = p.to;
  const names = { home: 'صفحهٔ اصلی', tx: 'تراکنش‌ها', report: 'گزارش‌ها', people: 'طرف حساب‌ها', person: 'صفحهٔ ' + (p.party ? p.party.name : ''), profit: 'صندوق سود', settings: 'تنظیمات', profile: 'پروفایل', notifications: 'اعلان‌ها', accounts: 'کارت‌ها' };
  say(names[to] + ' را باز می‌کنم.');
  setChips(idleChips());
  if (state.route !== 'smart') return;
  if (to === 'home' || to === 'tx' || to === 'people' || to === 'settings') go(to);
  else if (to === 'person' && p.party) push('person', { personId: p.party.id });
  else if (to === 'profile') openProfile();
  else if (to === 'report' || to === 'profit' || to === 'notifications' || to === 'accounts') push(to);
  void S;
}
function doCard(p) {
  const c = cardOf(p.card.id);
  if (!c) return;
  if (c.id === activeAccId()) { say('«' + c.bank + '» همین الان فعال است. مانده: ' + money(c.balance)); setChips(idleChips()); return; }
  setActiveCard(c.id); recalc();
  say('کارت «' + c.bank + '» فعال شد. مانده: ' + money(c.balance));
  setChips(idleChips());
}
function doDebtNote(p) {
  const rec = p.rec || {};
  const name = rec.party ? rec.party.name : rec.newParty || '';
  state.smart.ask = { kind: 'debt', rec };
  say('دفتر، بدهی را از روی جابه‌جایی پول حساب می‌کند؛ «فقط بدهی» ثبت نمی‌شود. اگر' + (name ? ' با «' + name + '»' : '') + ' پولی رد و بدل شده، بگویید کدام است:');
  setChips([chip('قرض دادم', 'debt', 'out'), chip('قرض گرفتم', 'debt', 'in'), chip('فروش نسیه', 'debt', 'sale'), chip('هیچ‌کدام', 'cancel')]);
}
function debtStart(kind) {
  const S = state.smart, a = S.ask;
  const rec = a && a.kind === 'debt' ? a.rec : {};
  S.ask = null;
  const d = draftFromRec(rec, {});
  d.type = kind === 'out' ? 'برداشت' : kind === 'in' ? 'واریز' : 'فروش';
  d.typeGuessed = false;
  if (kind === 'sale') d.paid = false; else if (!d.note) d.note = 'قرض';
  flowStart([d], null);
}
function startBlank(type) { flowStart([newDraft({ type: type || null })], null); }
function setThemeTo(v) {
  const want = v === 'toggle' ? (state.theme === 'dark' ? 'light' : 'dark') : v;
  if (state.theme === want) { say('همین الان حالت ' + (want === 'dark' ? 'شب' : 'روز') + ' است.'); return; }
  state.theme = want; applyTheme(); save();
  say('حالت ' + (want === 'dark' ? 'شب' : 'روز') + ' فعال شد.');
}
function route(p, raw, ctx, opt) {
  const S = state.smart;
  const aside = () => { if (S.flow) flowReask(); else setChips(state.smart.chips || idleChips()); };
  switch (p.intent) {
    case 'sms': handleSms(raw); return;
    case 'record': case 'patch': handleRecord(p, raw, ctx, opt); return;
    case 'new': startBlank(p.type); return;
    case 'query': answerQuery(p); if (S.flow) flowReask(); return;
    case 'yes':
      if (S.flow) { flowReask(); return; }
      say('بله! چه کاری انجام بدهم؟'); setChips(idleChips()); return;
    case 'no':
      if (S.flow) { flowCancel(); return; }
      say('باشه.'); setChips(idleChips()); return;
    case 'greet': {
      const t = { tired: 'سلامت باشید!', howareyou: 'ممنون، آمادهٔ کارم!' }[p.variant] || (p.night ? 'شب بخیر!' : 'سلام!');
      say(t + ' چه کاری از دستم برمی‌آید؟'); if (S.flow) flowReask(); else setChips(idleChips()); return;
    }
    case 'thanks': say('خواهش می‌کنم 🙂'); if (S.flow) flowReask(); else setChips(idleChips()); return;
    case 'bye': say('به امید دیدار!'); return;
    case 'help': showHelp(); if (S.flow) flowReask(); return;
    case 'smalltalk': {
      if (p.kind === 'who') say('من «دستیار دفتر» هستم؛ ثبت تراکنش، حساب‌وکتاب و گزارش را برایتان انجام می‌دهم و همه‌چیز فقط روی همین گوشی می‌ماند. «راهنما» را بزنید تا کارهایم را ببینید.');
      else if (p.kind === 'date') { const t = jToday(); say('امروز ' + WEEKDAY_NAMES[jWeekday(t.jy, t.jm, t.jd)] + ' ' + dateLabel(t.jy, t.jm, t.jd) + ' است.'); }
      else say('بفرمایید، بپرسید.');
      aside(); return;
    }
    case 'undo': if (S.flow) { flowCancel(); return; } doUndo(); return;
    case 'delete':
      if (S.flow && p.last) { flowCancel(); return; }
      doDelete(p); return;
    case 'edit': doEdit(p, ctx); return;
    case 'repeat': doRepeat(p); return;
    case 'settle': doSettle(p); return;
    case 'nav': doNav(p); return;
    case 'card': doCard(p); aside(); return;
    case 'theme': setThemeTo(p.value); aside(); return;
    case 'currency': {
      const c = p.value === 'toggle' ? (cur() === 'ریال' ? 'تومان' : 'ریال') : p.value;
      if (cur() === c) say('مبالغ همین الان به ' + c + ' نمایش داده می‌شود.'); else { setCurrency(c); say('از این پس مبالغ به ' + c + ' نمایش داده می‌شود.'); }
      aside(); return;
    }
    case 'backup': say('فایل پشتیبان را آماده می‌کنم…'); exportBackup(); aside(); return;
    case 'debtnote': doDebtNote(p); return;
    case 'transfer': doTransfer(p); return;
    default: unknownMsg(raw); if (S.flow) setChips((S.chips || []).concat([chip('لغو', 'cancel')]));
  }
}
// A message (typed, spoken or pasted) → the assistant's replies. Synchronous: the screen adds the typing pause.
function assistantHandle(text, opt) {
  const S = state.smart;
  const raw = String(text == null ? '' : text).trim();
  if (!raw) return;
  S.chips = null;
  const ctx = assistCtx();
  if (S.ask && askAnswer(raw, ctx)) return;
  if (S.flow && S.flow.step && flowAnswer(raw, ctx)) return;
  const p = nluParse(raw, ctx);
  if (S.flow && S.flow.step && curDraft() && (p.intent === 'patch' || p.intent === 'edit') && flowPatch(p)) return;
  route(p, raw, ctx, opt || {});
}
const pidOf = (v) => (/^\d+$/.test(String(v)) ? +v : v);
function openSheetFromDraft(d) {
  if (d.accountId !== activeAccId()) setActiveCard(d.accountId);
  openSheet(d.type || 'برداشت', d.accountId);
  Object.assign(state.sheet, {
    amount: d.amount ? showAmt(d.amount) : '', costPrice: d.costPrice ? showAmt(d.costPrice) : '', paid: d.paid !== false,
    personId: d.personId != null && d.personId !== 0 ? d.personId : null, note: d.note || '', jy: d.jy, jm: d.jm, jd: d.jd,
    category: d.category || '', scope: d.scope || null, fromProfit: !!d.fromProfit, query: d.newParty || ''
  });
  closeCard('replaced');
  state.smart.flow = null;
  say('فرم کامل را باز کردم؛ هر چه فهمیده بودم در آن گذاشتم.');
  setChips(idleChips());
  render();
}
const PERIOD_PHRASE = { today: 'امروز', yesterday: 'دیروز', week: 'این هفته', month: 'این ماه', lastmonth: 'ماه قبل', year: 'امسال', all: 'همه' };
// What a tap on a chip or a button inside a card does. (The screen echoes the chip's label as the user's message first.)
function assistantAct(act, arg) {
  const S = state.smart, f = S.flow, d = curDraft();
  const step = () => { if (f) f.step = null; flowNext(); };
  switch (act) {
    case 'send': assistantHandle(arg, {}); return;
    case 'type': if (d) { d.type = arg; d.typeGuessed = false; step(); } return;
    case 'amt': if (d && d.amountOptions) { pickAmount(d, +arg); step(); } return;
    case 'amtval': if (d) { d.amount = +arg; d.amountOptions = null; step(); } return;
    case 'party': {
      const per = partyOf(pidOf(arg));
      if (d && per) { pickPartyAnswer(d, { id: per.id, name: per.name, otherCard: per.accountId !== d.accountId && !!per.accountId }); step(); }
      return;
    }
    case 'party0': if (d && d.type !== 'فروش') { d.noParty = true; d.personId = 0; d.newParty = ''; step(); } return;
    case 'other': if (d && d.partyOther) { if (arg === 'yes') switchToOther(d); else { d.newParty = d.partyOther.name; d.partyOther = null; } step(); } return;
    case 'paid': if (d) { d.paid = arg === '1'; step(); } return;
    case 'confirm': flowSave(); return;
    case 'all': flowSaveAll(); return;
    case 'cancel': if (S.ask) S.ask = null; flowCancel(); if (!f) { say('باشه.'); setChips(idleChips()); } return;
    case 'form': if (d) openSheetFromDraft(d); return;
    case 'field': if (d) askField(arg); return;
    case 'date': {
      if (!d) return;
      const t = jToday(); const off = { today: 0, yesterday: -1, before: -2 }[arg] || 0; const x = addDays(t.jy, t.jm, t.jd, off);
      d.jy = x.jy; d.jm = x.jm; d.jd = x.jd; d.dateSet = true; step(); return;
    }
    case 'note0': if (d) { d.note = ''; d.noteGuessed = false; step(); } return;
    case 'cat': if (d) { d.category = +arg >= 0 ? CAT_LIST[+arg] : ''; d.categoryGuessed = false; step(); } return;
    case 'card': if (d) { d.accountId = arg; d.personId = null; setActiveCard(arg); recalc(); step(); } return;
    case 'back': if (f) step(); return;
    case 'undo': doUndo(); return;
    case 'del': {
      const a = S.ask;
      if (a && a.kind === 'delete') { if (arg === 'yes') confirmDelete(a.id); else { S.ask = null; say('باشه، دست نزدم.'); setChips(idleChips()); } }
      else { say('باشه.'); setChips(idleChips()); }
      return;
    }
    case 'delpick': {
      const t = state.txs.find((x) => x.id === arg);
      if (!t) return;
      S.ask = { kind: 'delete', id: t.id };
      chatSay({ kind: 'txone', title: 'این تراکنش را حذف کنم؟', tx: txBrief(t) });
      setChips([chip('بله، حذف کن', 'del', 'yes', { p: 1 }), chip('نه', 'del', 'no')]);
      return;
    }
    case 'open': {
      const [k, v] = String(arg).split(':');
      if (k === 'person') push('person', { personId: pidOf(arg.slice(7)) });
      else if (k === 'tx') openDetail(arg.slice(3));
      else if (k === 'report') { const m = /^(\d+)-(\d+)$/.exec(arg.slice(7)); if (m) state.reportMonth = { jy: +m[1], jm: +m[2] }; push('report'); }
      else if (k === 'profit') push('profit');
      void v; return;
    }
    case 'settle': doSettle({ party: { id: pidOf(arg) } }); return;
    case 'statement': shareStatement(pidOf(arg)); return;
    case 'per': if (S.lastQuery) { const ph = PERIOD_PHRASE[arg] || 'این ماه'; const per = nluPeriod(ph, jToday()); answerQuery(Object.assign({}, S.lastQuery, { period: per })); } return;
    case 'more': if (S.lastQuery) qList(S.lastQuery, true); return;
    case 'help': showHelp(); return;
    case 'drawpot': drawFromProfit(); return;
    case 'debt': debtStart(arg); return;
    case 'editamt': {
      const a = S.ask;
      if (a && a.kind === 'editfield' && a.options) { const t = state.txs.find((x) => x.id === a.id); if (t) { const fl = fieldsOfTx(t); fl.editingId = t.id; fl.allowInternal = true; fl[a.field === 'cost' ? 'costPrice' : 'amount'] = a.options[+arg]; learnSlang([1, 1000, 1000000][+arg] || 1); applyTxEdit(t, fl, [a.field === 'cost' ? 'قیمت خرید' : 'مبلغ']); } }
      return;
    }
    case 'editcat': case 'editdate': {
      const a = S.ask;
      if (a && a.kind === 'editfield') {
        const t = state.txs.find((x) => x.id === a.id);
        if (!t) return;
        const fl = fieldsOfTx(t); fl.editingId = t.id; fl.allowInternal = true;
        if (act === 'editcat') { fl.category = CAT_LIST[+arg] || ''; applyTxEdit(t, fl, ['دسته']); }
        else { const tt = jToday(); const x = addDays(tt.jy, tt.jm, tt.jd, arg === 'yesterday' ? -1 : 0); fl.jy = x.jy; fl.jm = x.jm; fl.jd = x.jd; applyTxEdit(t, fl, ['تاریخ']); }
      }
      return;
    }
    default: return;
  }
}
// Test and voice helper: the person says something, the assistant answers
function assistantSay(text, opt) { said(String(text)); assistantHandle(text, opt || {}); }
