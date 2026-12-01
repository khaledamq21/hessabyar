/* دفتر حساب — Bank SMS: parsing (many Iranian bank formats), splitting, card matching,
   party suggestions and the paste queue. A copied SMS can be recorded any number of times.
   Classic script sharing one global scope with the other files in js/ (loaded in order by index.html).
   Safari 15 safe: no regex lookbehind, no replaceAll, no .at(). */
'use strict';

/* ============================== banks ============================== */
// Most specific first («توسعه صادرات» before «صادرات»). \b does not work next to Persian letters.
const SMS_BANKS = [
  ['توسعه صادرات', /توسعه\s*صادرات/], ['ملت', /ملت|mellat/], ['ملی', /بانک\s*ملی|ملی\s*ایران|bmi\b|melli/], ['سپه', /سپه|sepah/],
  ['صادرات', /صادرات|saderat/], ['تجارت', /تجارت|tejarat/], ['پارسیان', /پارسیان|parsian/], ['پاسارگاد', /پاسارگاد|pasargad/],
  ['سامان', /سامان|saman/], ['کشاورزی', /کشاورزی|keshavarzi/], ['رفاه', /رفاه|refah/], ['مسکن', /بانک\s*مسکن|maskan/],
  ['شهر', /بانک\s*شهر|shahr\s*bank/], ['دی', /بانک\s*دی(?![؀-ۿ])|day\s*bank/], ['آینده', /آینده|ayandeh/], ['اقتصاد نوین', /اقتصاد\s*نوین/],
  ['ایران زمین', /ایران\s*زمین/], ['سینا', /سینا|sina\s*bank/], ['قوامین', /قوامین/], ['کارآفرین', /کار\s*آفرین|karafarin/],
  ['سرمایه', /بانک\s*سرمایه/], ['گردشگری', /گردشگری/], ['پست بانک', /پست\s*بانک/], ['مهر ایران', /مهر\s*ایران/],
  ['رسالت', /رسالت/], ['ملل', /اعتباری\s*ملل/], ['بلو', /بلو|\bblu\b/]
];
function smsBankOf(t) {
  for (let i = 0; i < SMS_BANKS.length; i++) if (SMS_BANKS[i][1].test(t)) return SMS_BANKS[i][0];
  return null;
}

/* ============================== parser ============================== */
const SMS_WD = nluWordRe('برداشت(?:ی)?|پرداخت(?:ی)?|خرید|کسر(?:\\s*شد)?|پرید|بدهکار|شارژ|قبض|انتقال\\s*به\\s*(?:کارت|حساب)|debit|withdraw(?:al)?|purchase');
const SMS_DP = nluWordRe('واریز(?:ی)?|دریافت|نشست|افزایش|بستانکار|سود\\s*سپرده|بازگشت\\s*وجه|برگشت\\s*وجه|استرداد|credit|deposit');
const SMS_REFUND = nluWordRe('بازگشت\\s*(?:وجه|خرید)|برگشت\\s*(?:وجه|خرید)|استرداد');
const SMS_TO_ME = /به\s*حساب\s*(?:جاری\s*)?شما/;
const SMS_UNIT = /^\s*(ریال|تومان|تومن|irr|rial|toman)/;

// One SMS text → everything the app can read from it (amounts are in the SMS's own unit)
function smsParse(raw) {
  const text = String(raw || '');
  let t = nluNorm(text).replace(/[−–—]/g, '-').replace(/＋/g, '+');
  const out = { type: null, amount: null, balance: null, fee: null, jy: null, jm: null, jd: null, hh: null, mi: null, accNo: null, cardLast4: null, cards: [], bank: smsBankOf(t), counterpart: null, note: '', unit: null, dateFound: false, signed: false, otp: false, confidence: 0, text };
  const mask = (i, len) => { t = t.slice(0, i) + ' '.repeat(len) + t.slice(i + len); };
  const nowJ = jToday();

  // ---- dates and times: read, then blank out so they never look like amounts ----
  const dre = /(^|[^\d])(\d{2,4})[\/.\-](\d{1,2})[\/.\-](\d{1,2})(?!\d)/g;
  let dm;
  while ((dm = dre.exec(t))) {
    const a = +dm[2], b = +dm[3], c = +dm[4];
    let y = null, m = null, d = null;
    if (dm[2].length === 4) {
      if (a >= 1300 && a <= 1500) { y = a; m = b; d = c; }
      else if (a >= 1900 && a <= 2100) { const j = jalaliOf(new Date(a, b - 1, c, 12)); y = j.jy; m = j.jm; d = j.jd; }
    } else {
      // Mellat writes yy/mm/dd, some banks dd/mm/yy: of the readings that make sense, take the one closest to today
      const dn = (yy, mm2, dd) => yy * 372 + (mm2 - 1) * 31 + dd;
      const today = dn(nowJ.jy, nowJ.jm, nowJ.jd);
      const cand = [];
      if (b >= 1 && b <= 12 && c >= 1 && c <= 31) cand.push([1400 + a, b, c]);
      if (b >= 1 && b <= 12 && a >= 1 && a <= 31) cand.push([1400 + c, b, a]);
      const usable = cand.filter((x) => dn(x[0], x[1], x[2]) <= today + 2 && dn(x[0], x[1], x[2]) >= today - 372 * 20);
      usable.sort((p1, p2) => (today - dn(p1[0], p1[1], p1[2])) - (today - dn(p2[0], p2[1], p2[2])));
      if (usable.length) { y = usable[0][0]; m = usable[0][1]; d = usable[0][2]; }
    }
    if (y && m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      out.jy = y; out.jm = m; out.jd = d; out.dateFound = true;
      mask(dm.index + dm[1].length, dm[0].length - dm[1].length);
      break;
    }
  }
  const tre = /(\d{1,2}):(\d{2})(?::\d{2})?/g;
  let tm;
  while ((tm = tre.exec(t))) {
    const h = +tm[1], mi = +tm[2];
    if (h <= 23 && mi <= 59) { out.hh = h; out.mi = mi; mask(tm.index, tm[0].length); break; }
  }
  if (!out.dateFound) { out.jy = nowJ.jy; out.jm = nowJ.jm; out.jd = nowJ.jd; }

  // ---- account, card and reference numbers (also blanked; done before thousands separators go away) ----
  const am = /(مانده|موجودی)?\s*(?:شماره\s*)?حساب\s*(?:شما)?\s*[:：]?\s*(\d[\d\-]{5,24}\d)/.exec(t);
  if (am && !am[1]) { out.accNo = am[2].replace(/\D/g, ''); mask(am.index, am[0].length); }
  const cardRe = /((?:(?:\d{4}|[*x•٭]{3,4})[\s\-]?){3}\d{4})/g;
  let cm;
  while ((cm = cardRe.exec(t))) {
    const digits = cm[1].replace(/\D/g, '');
    if (/[*x•٭]/.test(cm[1]) || digits.length === 16) {
      const l4 = digits.slice(-4);
      if (out.cards.indexOf(l4) < 0) out.cards.push(l4);
      mask(cm.index, cm[0].length);
    }
  }
  const mk = /(^|[^\d])(?:[*•٭x]{2,}\s*(\d{4})|(\d{4})\s*[*•٭]{2,})(?!\d)/g;
  let mm;
  while ((mm = mk.exec(t))) {
    const l4 = mm[2] || mm[3];
    if (out.cards.indexOf(l4) < 0) out.cards.push(l4);
    mask(mm.index + mm[1].length, mm[0].length - mm[1].length);
  }
  const ib = /ir\s*\d{20,26}/.exec(t);
  if (ib) mask(ib.index, ib[0].length);
  const rf = /(?:پیگیری|رهگیری|مرجع|شماره\s*تراکنش|ref(?:erence)?)[^\d\n]{0,8}\d{4,}/g;
  let rm;
  while ((rm = rf.exec(t))) mask(rm.index, rm[0].length);
  out.cardLast4 = out.cards[0] || null;

  // 1,800,070 → 1800070
  t = t.replace(/(\d),(?=\d{3}(?!\d))/g, '$1');

  // ---- numbers with their context ----
  const toks = [];
  const nre = /\d+(?:\.\d+)?/g;
  let nm;
  while ((nm = nre.exec(t))) {
    const i = nm.index, j = i + nm[0].length;
    const before = t.slice(Math.max(0, i - 24), i);
    const after = t.slice(j, j + 16);
    let sign = 0;
    const pc = t.charAt(i - 1), pc2 = t.charAt(i - 2), nc = t.charAt(j), nc2 = t.charAt(j + 1);
    if ((pc === '+' || pc === '-') && !/[\d؀-ۿ]/.test(pc2)) sign = pc === '+' ? 1 : -1;
    else if ((nc === '+' || nc === '-') && !/\d/.test(nc2)) sign = nc === '+' ? 1 : -1;
    toks.push({
      i, j, val: parseFloat(nm[0]), digits: nm[0].replace(/\D/g, '').length, sign, before, after,
      isBal: /(?:مانده|موجودی|باقی\s*مانده|balance)(?:\s*(?:حساب|قابل\s*برداشت|شما))?\s*(?:\(?ریال\)?)?\s*[:：]?\s*[+\-]?\s*$/.test(before),
      isFee: /(?:کارمزد|fee)[^\d\n]{0,10}$/.test(before),
      labelled: /(?:واریز(?:ی)?|برداشت(?:ی)?|خرید|پرداخت|انتقال|مبلغ(?:\s*تراکنش)?|مقدار|کسر|debit|credit)\s*(?:پول|وجه|مبلغ)?\s*[:：]?\s*[+\-]?\s*(?:\(?ریال\)?)?\s*$/.test(before),
      unitAfter: SMS_UNIT.test(after)
    });
  }
  // one-time passwords and verification codes are not transactions, whatever numbers they contain
  out.otp = /رمز\s*(?:پویا|دوم|یک\s*بار\s*مصرف)|کد\s*(?:تایید|فعال\s*سازی|امنیتی|ورود)|(?:^|[^a-z])(?:otp|cvv2?)(?![a-z])/.test(t);
  const hasMoneyWords = /مانده|موجودی|واریز|برداشت|ریال|تومان|کارمزد|خرید|پرداخت|مبلغ|انتقال|نشست|پرید|debit|credit|balance|irr/.test(t);
  const bal = toks.filter((k) => k.isBal)[0];
  if (bal) out.balance = Math.round(bal.val) * (bal.sign < 0 ? -1 : 1);
  const fee = toks.filter((k) => k.isFee)[0];
  if (fee) out.fee = Math.round(fee.val);
  const cands = out.otp || !hasMoneyWords ? [] : toks.filter((k) => !k.isBal && !k.isFee && (k.digits >= 3 || k.unitAfter) && k.digits <= 13);
  let best = null, bestScore = -1;
  cands.forEach((k, idx) => {
    let sc = 0;
    if (k.labelled) sc += 5;
    if (k.unitAfter) sc += 3;
    if (k.sign) sc += 2;
    if (k.digits >= 4) sc += 1;
    sc += (cands.length - idx) * 0.1;
    if (sc > bestScore) { bestScore = sc; best = k; }
  });
  if (best) {
    out.amount = Math.round(best.val);
    out.signed = !!best.sign;
    const um = SMS_UNIT.exec(best.after);
    if (um) out.unit = /تومان|تومن|toman/.test(um[1]) ? 'تومان' : 'ریال';
  }
  if (!out.unit && /ریال|irr/.test(t)) out.unit = 'ریال';

  // ---- direction ----
  let type = null;
  if (best && best.sign) type = best.sign > 0 ? 'واریز' : 'برداشت';
  if (!type && best) {
    const near = best.before.slice(-26);
    if (SMS_REFUND.test(near) || SMS_REFUND.test(t)) type = 'واریز';
    else if (SMS_DP.test(near) && !SMS_WD.test(near)) type = 'واریز';
    else if (SMS_WD.test(near) && !SMS_DP.test(near)) type = 'برداشت';
  }
  if (!type) {
    const w = SMS_WD.test(t), d = SMS_DP.test(t) || SMS_TO_ME.test(t);
    if (SMS_REFUND.test(t)) type = 'واریز';
    else if (w && !d) type = 'برداشت';
    else if (d && !w) type = 'واریز';
    else if (w && d) type = t.search(SMS_WD) <= t.search(SMS_DP) ? 'برداشت' : 'واریز'; // whichever word comes first
  }
  if (!type && out.fee && !out.amount) { type = 'برداشت'; out.amount = out.fee; out.note = 'کارمزد'; }
  out.type = type;

  // ---- who / what for (only when the SMS says so explicitly) ----
  const cp = /(خرید\s*از|پرداخت\s*به|انتقال\s*به|واریز\s*به|از\s*طرف|به\s*نام|فرستنده|گیرنده|پذیرنده|فروشنده|فروشگاه|مرکز\s*خرید)\s*[:：]?\s*([^\n\d:;,]{2,40})/.exec(t);
  if (cp) {
    const name = cp[2].split(/\s+(?:مبلغ|ریال|تومان|مانده|موجودی|کارت|حساب|ساعت|تاریخ|به\s*حساب|از\s*حساب|شماره)(?![؀-ۿ])/)[0].replace(/[.\s]+$/, '').trim();
    if (name.length >= 2 && !/^(?:شما|حساب|کارت|بانک)/.test(name) && name.split(/\s+/).length <= 5) {
      out.counterpart = name;
      if (out.type === 'برداشت' && /خرید|فروشگاه|پذیرنده/.test(cp[1])) out.note = 'خرید از ' + name;
    }
  }
  if (!out.note && out.fee && out.amount === out.fee) out.note = 'کارمزد';

  let c = 0;
  if (out.amount) c += 0.4;
  if (out.type) c += 0.25;
  if (out.balance != null) c += 0.15;
  if (out.dateFound) c += 0.1;
  if (best && (best.labelled || best.unitAfter || best.sign)) c += 0.1;
  out.confidence = Math.min(1, +c.toFixed(2));
  return out;
}
// Old name, still used around the app

/* ============================== several SMS in one paste ============================== */
const SMS_START = /^(?:بانک\s*\S+|[؀-ۿ]*بانک|بلو|blu|ملت|ملی|سپه|صادرات|تجارت|پارسیان|پاسارگاد|سامان|کشاورزی|رفاه|مسکن|شهر|آینده|سینا|حساب\s*[:：]?\s*\d|کارت\s*[:：]?\s*[\d*•٭]|واریز|برداشت|خرید|انتقال|مبلغ)/;
function smsSplit(text) {
  const src = String(text || '').replace(/\r/g, '').trim();
  if (!src) return [];
  const hasMoney = (x) => /مانده|موجودی|واریز|برداشت|ریال|تومان|کارمزد|خرید|پرداخت|مبلغ|debit|credit|balance/i.test(x);
  const allRead = (arr) => arr.length > 1 && arr.every((x) => smsParse(x).amount);
  // 1) separated by blank lines
  const blocks = src.split(/\n\s*\n+/).map((x) => x.trim()).filter(Boolean).filter(hasMoney);
  if (allRead(blocks)) return blocks;
  // 2) no blank lines: cut where a new header line starts after a finished message
  const segs = [];
  let cur = [];
  const finished = (arr) => arr.some((l) => /مانده|موجودی|balance/i.test(l));
  src.split('\n').forEach((l) => {
    if (cur.length && SMS_START.test(nluNorm(l)) && finished(cur)) { segs.push(cur.join('\n')); cur = []; }
    cur.push(l);
  });
  if (cur.length) segs.push(cur.join('\n'));
  if (allRead(segs)) return segs;
  // 3) one message (a message may itself contain blank lines)
  return [src];
}

/* ============================== card + drafts ============================== */
function smsCardFor(p, raw) {
  const live = liveAccounts();
  const t = nluNorm(raw);
  if (p.accNo) {
    const a = live.find((x) => x.accNo && (x.accNo === p.accNo || p.accNo.endsWith(x.accNo) || x.accNo.endsWith(p.accNo)));
    if (a) return a;
  }
  // the first card number in an SMS is the card it is about
  for (let i = 0; i < (p.cards || []).length; i++) {
    const a = live.find((x) => (x.pan || '').replace(/\D/g, '').slice(-4) === p.cards[i]);
    if (a) return a;
  }
  return live.find((x) => {
    const n = nluNorm(x.bank).replace('بانک', '').trim();
    const keys = [n, n.split(' ')[0]];
    if (/بلو|blu/i.test(x.bank)) keys.push('بلو', 'blu');
    return keys.some((k) => k && k.length > 1 && t.indexOf(k) > -1);
  }) || null;
}
const smsUnitDiv = (card, p) => ((p && p.unit) || (card && card.smsUnit) || 'ریال') === 'تومان' ? 1 : 10;
function smsId(text) { return sha256(nluNorm(text)).slice(0, 40); }
function smsHintKey(p) { return p && p.counterpart ? 'n:' + nluFold(p.counterpart) : null; }
// Everything the sheet or the chat needs, converted to the books' unit (Toman)
function smsToDraft(raw, forceCardId) {
  const p = smsParse(raw);
  if (p.otp) return { err: 'این پیامک رمز یک‌بارمصرف است، نه تراکنش' };
  if (!p.amount) return { err: 'پیامک بانکی در حافظهٔ کپی نیست — اول پیامک را کپی کنید' };
  const forced = forceCardId ? liveAccounts().find((a) => a.id === forceCardId) : null;
  const matched = forced || smsCardFor(p, raw);
  const card = matched || liveAccounts().find((a) => a.id === activeAccId()) || liveAccounts()[0];
  if (!card) return { err: 'کارتی برای ثبت وجود ندارد' };
  const div = smsUnitDiv(card, p);
  const at = jalaliToDate(p.jy, p.jm, p.jd).getTime() + ((p.hh == null ? 12 : p.hh) * 60 + (p.mi || 0)) * 60000;
  const id = smsId(raw);
  const d = {
    id, raw: String(raw).trim(), parsed: p, type: p.type || 'برداشت', typeGuessed: !p.type, amount: Math.max(1, Math.round(p.amount / div)),
    accountId: card.id, cardMatched: !!matched, cardGuessed: !matched && liveAccounts().length > 1, jy: p.jy, jm: p.jm, jd: p.jd, at,
    bankBal: p.balance != null ? Math.round(p.balance / div) : null, note: p.note || '', counterpart: p.counterpart,
    seenBefore: (state.smsSeen || []).indexOf(id) > -1, personId: null
  };
  d.suggest = smsSuggest(d);
  return { draft: d };
}
// Parties worth offering for this SMS, best first
function smsSuggest(d) {
  const out = [];
  const seen = {};
  const people = state.people.filter((p) => !p.internal && !p.archived && p.accountId === d.accountId);
  const byId = (id) => people.find((p) => p.id === id);
  const add = (p, why) => { if (p && !seen[p.id]) { seen[p.id] = 1; out.push({ id: p.id, name: p.name, why }); } };
  const key = smsHintKey(d.parsed || d);
  const hints = (state.hints && state.hints.cp) || {};
  if (key && hints[key]) add(byId(hints[key]), 'پیش‌تر برای همین طرف انتخاب شد');
  if (d.counterpart) {
    const f = nluFold(d.counterpart);
    let bp = null, bs = 0;
    people.forEach((p) => { const s = nluSim(nluFold(p.name), f); if (s > bs) { bs = s; bp = p; } });
    if (bp && bs >= 0.75) add(bp, 'نام در پیامک');
  }
  const same = {};
  state.txs.forEach((t) => { if (t.accountId === d.accountId && t.type === d.type && t.amount === d.amount && t.personId) same[t.personId] = (same[t.personId] || 0) + 1; });
  Object.keys(same).sort((a, b) => same[b] - same[a]).forEach((pid) => add(byId(pid), 'همین مبلغ را قبلاً داشته'));
  recentPartiesOf(d.accountId, 8).forEach((p) => add(p, ''));
  return out.slice(0, 6);
}
// Remember which party a sender or merchant was, for next time
function smsRemember(d, personId) {
  const key = smsHintKey(d.parsed || d);
  if (!key || !personId) return;
  if (!state.hints || !state.hints.cp) state.hints = cleanHints(state.hints);
  state.hints.cp[key] = personId;
  const keys = Object.keys(state.hints.cp);
  if (keys.length > 200) delete state.hints.cp[keys[0]];
}

/* ============================== paste → queue / batch → sheets ============================== */
function smsBuildBatchItem(d, idx) {
  const top = d.suggest && d.suggest[0];
  const strong = top && (top.why === 'پیش‌تر برای همین طرف انتخاب شد' || top.why === 'نام در پیامک');
  const personId = strong ? top.id : 0;
  const catHit = d.type === 'برداشت' && typeof nluCategory === 'function' ? nluCategory(d.raw) : null;
  const catGuess = catHit && catHit.cat ? catHit.cat : '';
  return {
    key: d.id + '-' + idx + '-' + uid(),
    id: d.id,
    raw: d.raw,
    parsed: d.parsed,
    selected: true,
    type: d.type,
    typeGuessed: d.typeGuessed,
    amount: d.amount,
    amountStr: showAmt(d.amount),
    accountId: d.accountId,
    cardMatched: d.cardMatched,
    cardGuessed: d.cardGuessed,
    jy: d.jy, jm: d.jm, jd: d.jd, at: d.at,
    bankBal: d.bankBal,
    note: d.note || '',
    counterpart: d.counterpart || '',
    seenBefore: d.seenBefore,
    suggest: d.suggest || [],
    personId: personId,
    category: catGuess,
    scope: guessScope(d.type, catGuess),
    query: '',
    expanded: false
  };
}
function smsOpenBatch(drafts) {
  state.sheet.open = false;
  state.smsBatch = {
    open: true,
    items: drafts.map(smsBuildBatchItem),
    extraOpen: false,
    extraText: ''
  };
  render();
}
function smsAppendBatch(text) {
  const drafts = [];
  let err = '';
  smsSplit(text).forEach((s) => { const r = smsToDraft(s); if (r.draft) drafts.push(r.draft); else err = r.err; });
  if (!drafts.length) { fail(err || 'پیامک بانکی معتبری پیدا نشد'); return false; }
  const b = state.smsBatch;
  const start = b.items.length;
  b.items = b.items.concat(drafts.map((d, i) => smsBuildBatchItem(d, start + i)));
  b.extraOpen = false;
  b.extraText = '';
  render();
  toast(faDigits(drafts.length) + ' پیامک به فهرست اضافه شد');
  return true;
}
function smsBatchClose() {
  state.smsBatch = { open: false, items: [], extraOpen: false, extraText: '' };
  render();
}
function smsBatchToggle(key) {
  const item = (state.smsBatch.items || []).find((x) => x.key === key);
  if (item) { item.selected = !item.selected; render(); }
}
function smsBatchToggleAll() {
  const items = state.smsBatch.items || [];
  const allOn = items.length && items.every((x) => x.selected);
  items.forEach((x) => { x.selected = !allOn; });
  render();
}
function smsBatchExpand(key) {
  const items = state.smsBatch.items || [];
  items.forEach((x) => { x.expanded = x.key === key ? !x.expanded : false; });
  render();
}
function smsBatchSetType(key, type) {
  const item = (state.smsBatch.items || []).find((x) => x.key === key);
  if (!item) return;
  item.type = type;
  item.typeGuessed = false;
  if (type === 'سود') item.personId = 0;
  if (type !== 'برداشت') item.category = '';
  item.scope = guessScope(type, item.category);
  render();
}
function smsBatchSetCard(key, accId) {
  const items = state.smsBatch.items || [];
  const idx = items.findIndex((x) => x.key === key);
  if (idx < 0 || items[idx].accountId === accId) return;
  const prev = items[idx];
  const r = smsToDraft(prev.raw, accId);
  if (!r.draft) return;
  const next = smsBuildBatchItem(r.draft, idx);
  next.key = key;
  next.selected = prev.selected;
  next.expanded = prev.expanded;
  next.note = prev.note;
  if (!prev.typeGuessed) {
    next.type = prev.type;
    next.typeGuessed = false;
  }
  if (next.type === 'برداشت' && prev.category) next.category = prev.category;
  if (prev.scope) next.scope = prev.scope;
  items[idx] = next;
  render();
}
function smsBatchSetPerson(key, pid) {
  const item = (state.smsBatch.items || []).find((x) => x.key === key);
  if (!item) return;
  item.personId = pid;
  item.query = '';
  render();
}
function smsBatchCreatePerson(key) {
  const item = (state.smsBatch.items || []).find((x) => x.key === key);
  if (!item) return;
  const name = (item.query || '').trim();
  if (!name) return;
  const nq = typeof normPeopleText === 'function' ? normPeopleText(name) : name;
  const existing = state.people.find((p) => !p.internal && !p.archived && p.accountId === item.accountId && (typeof normPeopleText === 'function' ? normPeopleText(p.name) : p.name) === nq);
  if (existing) {
    item.personId = existing.id;
    item.query = '';
    render();
    return;
  }
  const p = { id: uid(), name, role: 'دیگر', opening: 0, balance: 0, internal: false, accountId: item.accountId };
  state.people.push(p);
  recalc();
  item.personId = p.id;
  item.query = '';
  save();
  render();
}
function smsBatchSetField(key, field, value) {
  const item = (state.smsBatch.items || []).find((x) => x.key === key);
  if (!item) return;
  item[field] = value;
  if (field === 'category') item.scope = guessScope(item.type, value);
}
function smsCommitBatch() {
  const b = state.smsBatch;
  const chosen = (b.items || []).filter((x) => x.selected);
  if (!chosen.length) { fail('حداقل یک پیامک را انتخاب کنید'); return; }
  const ordered = chosen.slice().sort((a, b2) => (dateKeyOf(a) - dateKeyOf(b2)) || (a.at - b2.at));
  const recon = {};
  let savedCount = 0;
  let lastAccId = null;
  for (let i = 0; i < ordered.length; i++) {
    const it = ordered[i];
    const amt = it.amountStr ? storeAmt(it.amountStr) : it.amount;
    if (!amt) { fail('مبلغ یکی از پیامک‌ها نامعتبر است'); return; }
    const pid = it.personId != null ? it.personId : 0;
    const r = buildTx({
      type: it.type,
      amount: amt,
      personId: pid,
      accountId: it.accountId,
      jy: it.jy, jm: it.jm, jd: it.jd,
      note: it.note,
      category: it.type === 'برداشت' ? it.category : '',
      scope: it.scope,
      allowInternal: true
    });
    if (r.err) { fail(r.err); return; }
    const tx = r.tx;
    tx.fromSms = it.id;
    commitTx(tx, null);
    assistLearn(tx);
    smsRemember(it, pid);
    state.smsSeen = (state.smsSeen || []).concat(it.id).slice(-500);
    if (it.bankBal != null) {
      const prev = recon[it.accountId];
      if (!prev || prev.at <= it.at) recon[it.accountId] = { at: it.at, bal: it.bankBal };
    }
    lastAccId = it.accountId;
    savedCount++;
  }
  if (lastAccId && lastAccId !== activeAccId()) setActiveCard(lastAccId);
  let rcNote = '';
  let rcBad = false;
  Object.keys(recon).forEach((accId) => {
    const rc = smsReconcile(accId, recon[accId].bal);
    if (!rc) return;
    if (rc.ok) rcNote = ' · مانده با بانک هم‌خوان است ✓';
    else { rcBad = true; rcNote = ' · اختلاف موجودی ' + fmt(Math.abs(rc.diff)); }
  });
  state.smsBatch = { open: false, items: [], extraOpen: false, extraText: '' };
  save();
  buzz(14);
  toast(faDigits(savedCount) + ' پیامک هم‌زمان ثبت شد' + rcNote, rcBad ? 'err' : undefined);
}

// state.smsQueue lives in memory only: it walks single-SMS sheets one at a time
function smsStart(text) {
  const drafts = [];
  let err = '';
  smsSplit(text).forEach((s) => { const r = smsToDraft(s); if (r.draft) drafts.push(r.draft); else err = r.err; });
  if (!drafts.length) { fail(err || 'پیامک بانکی در حافظهٔ کپی نیست — اول پیامک را کپی کنید'); return false; }
  if (drafts.length > 1) {
    smsOpenBatch(drafts);
    return true;
  }
  state.smsQueue = drafts;
  state.smsQueueTotal = drafts.length;
  state.smsRecon = {};
  smsOpenNext();
  return true;
}
function smsOpenNext() {
  const d = (state.smsQueue || [])[0];
  if (!d) { smsFinish(); return; }
  if (d.accountId !== activeAccId()) setActiveCard(d.accountId);
  openSheet(d.type, d.accountId);
  Object.assign(state.sheet, {
    amount: showAmt(d.amount), jy: d.jy, jm: d.jm, jd: d.jd, note: d.note || '', fromSms: d.id, smsIndex: state.smsQueueTotal - state.smsQueue.length + 1,
    smsTotal: state.smsQueueTotal, smsSeenBefore: d.seenBefore, smsCardGuessed: d.cardGuessed, smsTypeGuessed: d.typeGuessed, suggest: d.suggest, personId: null
  });
  state.smsCurrent = d;
  render();
  // everything else came from the SMS: land on the party field
  setTimeout(() => { const q = document.querySelector('[data-field="sheet.query"]'); if (q) q.focus(); }, 380);
}
// Ends the paste; returns how the bank's balance compares with the ledger (for the toast)
function smsFinish() {
  state.smsQueue = []; state.smsCurrent = null;
  const rc = state.smsRecon || {};
  let last = null;
  Object.keys(rc).forEach((id) => { const r = smsReconcile(id, rc[id].bal); if (r) last = Object.assign({ bankBal: rc[id].bal }, r); });
  state.smsRecon = {};
  return last;
}
// The card was guessed wrong: redo the draft on the chosen card (its unit and its parties differ)
function smsPickCard(id) {
  const d = state.smsCurrent;
  if (!d || d.accountId === id) return;
  const r = smsToDraft(d.raw, id);
  if (!r.draft) return;
  const q = state.smsQueue;
  q[0] = r.draft;
  state.smsCurrent = r.draft;
  setActiveCard(id);
  Object.assign(state.sheet, { accountId: id, amount: showAmt(r.draft.amount), suggest: r.draft.suggest, smsCardGuessed: true, personId: null, query: '' });
  render();
}
// The sheet just saved this SMS' transaction; returns the balance comparison once the whole paste is done
function smsAfterSave(personId) {
  const d = state.smsCurrent;
  if (!d) return null;
  smsRemember(d, personId);
  state.smsSeen = (state.smsSeen || []).concat(d.id).slice(-500);
  if (d.bankBal != null) {
    const prev = state.smsRecon[d.accountId];
    if (!prev || prev.at <= d.at) state.smsRecon[d.accountId] = { at: d.at, bal: d.bankBal };
  }
  state.smsQueue.shift();
  state.smsCurrent = null;
  save();
  if (state.smsQueue.length) { setTimeout(smsOpenNext, 450); return null; }
  return smsFinish();
}
function smsSkip() {
  if (!state.smsQueue || !state.smsQueue.length) return;
  state.smsQueue.shift();
  state.sheet.open = false;
  state.smsCurrent = null;
  if (state.smsQueue.length) { render(); setTimeout(smsOpenNext, 350); }
  else { smsFinish(); render(); toast('پیامک کنار گذاشته شد'); }
}
// The bank's own balance is the truth: flag any difference with the ledger (±1 is Rial→Toman rounding)
function smsReconcile(accId, bankBal) {
  const a = state.accounts.find((x) => x.id === accId);
  if (!a || bankBal == null) return null;
  const diff = bankBal - a.balance;
  if (Math.abs(diff) <= 1) return { ok: true, diff: 0 };
  state.notifs.unshift({ id: 'rc-' + Date.now() + accId, type: 'recon', read: false, ...dOf(0), time: 'اکنون', title: 'مغایرت موجودی ' + a.bank, body: 'بانک ' + fmt(bankBal) + ' · دفتر ' + fmt(a.balance) + ' · اختلاف ' + (diff < 0 ? '−' : '+') + fmt(diff) });
  save();
  return { ok: false, diff };
}
function pullSms() {
  if (navigator.clipboard && navigator.clipboard.readText) {
    navigator.clipboard.readText().then((t) => {
      const drafts = smsSplit(t || '').map((s) => smsToDraft(s).draft).filter(Boolean);
      if (drafts.length) smsStart(t);
      else { state.smsPaste = { open: true, text: '' }; render(); }
    }, () => { state.smsPaste = { open: true, text: '' }; render(); });
  } else { state.smsPaste = { open: true, text: '' }; render(); }
}
