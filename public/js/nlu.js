/* دفتر حساب — Persian language understanding (offline, rule-based).
   Pure functions: no DOM, no global state; the caller passes in what it knows (parties, cards, today).
   Classic script sharing one global scope with the other files in js/ (loaded in order by index.html).
   Safari 15 safe: no regex lookbehind, no replaceAll, no .at(). */
'use strict';

/* ============================== normalisation ============================== */
// Letters that differ between Arabic and Persian keyboards / speech engines
const NLU_LETTER_MAP = { 'ي': 'ی', 'ى': 'ی', 'ك': 'ک', 'ة': 'ه', 'ۀ': 'ه', 'ؤ': 'و', 'أ': 'ا', 'إ': 'ا', 'ٱ': 'ا' };
// Everything a user or a recogniser may send → one canonical spelling, ASCII digits, single spaces
function nluNorm(s) {
  return latinDigits(String(s == null ? '' : s))
    .replace(/[يىكةۀؤأإٱ]/g, (c) => NLU_LETTER_MAP[c])
    .replace(/[ً-ٰٟـ]/g, '')            // harakat, dagger alef, tatweel
    .replace(/[‎‏‪-‮⁦-⁩﻿]/g, '') // bidi marks
    .replace(/[‌‍   ]/g, ' ')      // half-space and odd spaces
    .replace(/٬/g, ',').replace(/،/g, ',').replace(/٫/g, '.') // Arabic thousands / comma / decimal
    .replace(/؟/g, '?').replace(/؛/g, ';')
    .toLowerCase()
    .replace(/[ \t]+/g, ' ')
    .trim();
}
// Phonetic fold for name matching: letters that sound alike collapse, spaces and marks disappear
const NLU_FOLD_MAP = { 'ث': 'س', 'ص': 'س', 'ح': 'ه', 'ذ': 'ز', 'ض': 'ز', 'ظ': 'ز', 'ط': 'ت', 'ق': 'غ', 'ع': 'ا', 'آ': 'ا', 'ء': '', 'ئ': 'ی' };
function nluFold(s) {
  return nluNorm(s)
    .replace(/[ثصحذضظطقعآءئ]/g, (c) => NLU_FOLD_MAP[c])
    .replace(/[^a-z0-9؀-ۿ]/g, '')
    .replace(/(.)\1+/g, '$1');
}
function nluLev(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = [];
  for (let j = 0; j <= b.length; j++) prev.push(j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur.push(Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)));
    prev = cur;
  }
  return prev[b.length];
}
// 0..1 similarity of two already-folded strings
function nluSim(a, b) {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const m = Math.max(a.length, b.length);
  return 1 - nluLev(a, b) / m;
}
// Word that stands alone (Persian letters are not \w, so \b can't be used)
function nluWordRe(alternatives, flags) {
  return new RegExp('(^|[^\\u0600-\\u06ff])(?:' + alternatives + ')(?![\\u0600-\\u06ff])', flags || '');
}

/* ============================== preparation and tokens ============================== */
const NLU_MONTHS = { 'فروردین': 1, 'اردیبهشت': 2, 'اردیبهست': 2, 'خرداد': 3, 'تیر': 4, 'مرداد': 5, 'شهریور': 6, 'مهر': 7, 'آبان': 8, 'ابان': 8, 'آذر': 9, 'اذر': 9, 'دی': 10, 'بهمن': 11, 'اسفند': 12 };
// Spoken and colloquial spellings → the standard word
const NLU_COLLOQUIAL = { 'پونصد': 'پانصد', 'پانسد': 'پانصد', 'شیشصد': 'ششصد', 'شیش': 'شش', 'چار': 'چهار', 'چارصد': 'چهارصد', 'پونزده': 'پانزده', 'شونزده': 'شانزده', 'ملیون': 'میلیون', 'ملیارد': 'میلیارد', 'بیلیون': 'میلیارد', 'یه': 'یک', 'تومن': 'تومان', 'تومنی': 'تومان', 'تومانی': 'تومان', 'ریالی': 'ریال', 'هزارتومن': 'هزار تومان', 'هزارتومان': 'هزار تومان', 'اردیبهست': 'اردیبهشت', 'ابان': 'آبان', 'اذر': 'آذر' };
function nluPrep(text) {
  // «رنگ‌کاری», «ساختمان‌سازی»: a half-space glues a suffix on, it is not a separate word
  let s = nluNorm(String(text == null ? '' : text).replace(/\u200c(?=(?:کاری|سازی|بندی|گذاری|فروشی|کار)(?![\u0600-\u06ff]))/g, ''));
  s = s.replace(/(\d),(?=\d{3}(?!\d))/g, '$1');                                              // 1,500,000
  s = s.replace(/(\d+)\/(\d{1,2})(?=\s*(?:هزار|میلیون|ملیون|میلیارد|ملیارد))/g, '$1.$2');     // ۲/۵ میلیون
  s = s.replace(/(^|[^\u0600-\u06ff])(می|نمی)\s+(?=[\u0600-\u06ff])/g, '$1$2');                    // می‌دم → میدم
  s = s.replace(/(\d)([؀-ۿ])/g, '$1 $2').replace(/([؀-ۿ])(\d)/g, '$1 $2'); // ۵۰۰هزار
  s = s.replace(/(^|[^؀-ۿ])(یک|دو|سه|چهار|پنج)\s*شنبه(?![؀-ۿ])/g, '$1$2شنبه'); // سه‌شنبه
  return s;
}
// Words, numbers (with decimals) and single punctuation marks, each with its place in the prepared string
function nluTokens(s) {
  const out = [];
  const re = /\d+(?:\.\d+)?|[؀-ۿ]+|[a-z]+|[^\s\d؀-ۿa-z]/g;
  let m;
  while ((m = re.exec(s))) {
    const t = m[0];
    const k = /^\d/.test(t) ? 'd' : /^[؀-ۿ]/.test(t) ? 'w' : /^[a-z]/.test(t) ? 'l' : 'p';
    out.push({ t: k === 'w' && NLU_COLLOQUIAL[t] ? NLU_COLLOQUIAL[t] : t, raw: t, k, i: m.index, j: m.index + t.length });
  }
  // «هزار تومان» came from one colloquial token: split it so numbers and units stay separate
  const flat = [];
  out.forEach((o) => { if (o.t.indexOf(' ') > 0) o.t.split(' ').forEach((p) => flat.push({ t: p, raw: o.raw, k: o.k, i: o.i, j: o.j })); else flat.push(o); });
  return flat;
}

/* ============================== numbers ============================== */
const NLU_UNITS = { 'صفر': 0, 'یک': 1, 'دو': 2, 'سه': 3, 'چهار': 4, 'پنج': 5, 'شش': 6, 'هفت': 7, 'هشت': 8, 'نه': 9, 'ده': 10, 'یازده': 11, 'دوازده': 12, 'سیزده': 13, 'چهارده': 14, 'پانزده': 15, 'شانزده': 16, 'هفده': 17, 'هجده': 18, 'نوزده': 19, 'بیست': 20, 'سی': 30, 'چهل': 40, 'پنجاه': 50, 'شصت': 60, 'هفتاد': 70, 'هشتاد': 80, 'نود': 90, 'صد': 100, 'یکصد': 100, 'دویست': 200, 'سیصد': 300, 'چهارصد': 400, 'پانصد': 500, 'ششصد': 600, 'هفتصد': 700, 'هشتصد': 800, 'نهصد': 900 };
const NLU_SCALES = { 'هزار': 1e3, 'میلیون': 1e6, 'میلیارد': 1e9 };
// Class of token n inside a number expression: D digits · W number word · S scale · H «نیم» · A «و» · U currency word
function nluNumCls(toks, n) {
  const o = toks[n];
  if (!o) return null;
  if (o.k === 'd') return { k: 'D', v: parseFloat(o.t) };
  if (o.k !== 'w') return null;
  if (o.t === 'و') return { k: 'A' };
  if (o.t === 'نیم') return { k: 'H' };
  if (NLU_SCALES[o.t]) return { k: 'S', v: NLU_SCALES[o.t] };
  if (o.t === 'تومان') return { k: 'U', unit: 'تومان' };
  if (o.t === 'ریال') return { k: 'U', unit: 'ریال' };
  if (o.t === 'نه') {
    // «نه» is «no» unless it clearly is nine: after a tens word («بیست و نه») or before a scale («نه هزار»)
    const p = toks[n - 1] && toks[n - 1].t === 'و' ? toks[n - 2] : toks[n - 1];
    const nx = toks[n + 1];
    const tens = p && NLU_UNITS[p.t] >= 20 && NLU_UNITS[p.t] <= 90;
    return tens || (nx && NLU_SCALES[nx.t]) ? { k: 'W', v: 9 } : null;
  }
  if (NLU_UNITS[o.t] !== undefined) return { k: 'W', v: NLU_UNITS[o.t] };
  return null;
}
function nluEvalNum(seq) {
  let total = 0, group = 0, lastScale = 0;
  seq.forEach((c) => {
    if (c.k === 'D' || c.k === 'W') group += c.v;
    else if (c.k === 'H') { if (lastScale && group === 0) total += 0.5 * lastScale; else group += 0.5; }
    else if (c.k === 'S') { total += (group || 1) * c.v; group = 0; lastScale = c.v; }
  });
  // «یک میلیون و دویست» means 1,200,000: a bare group after millions or billions is thousands or millions
  if (group) total += (lastScale >= 1e6 && group < 1000 && group === Math.floor(group)) ? group * (lastScale / 1000) : group;
  return Math.round(total);
}
// Every number expression of the sentence: «سه میلیون و دویست هزار تومان», «۵۰۰ هزار», «2.5 میلیون», «۱۵۰۰۰»
function nluNumbers(s, toksIn) {
  const toks = toksIn || nluTokens(s);
  const out = [];
  let i = 0;
  const isNum = (c) => c && (c.k === 'D' || c.k === 'W' || c.k === 'S' || c.k === 'H');
  while (i < toks.length) {
    const c = nluNumCls(toks, i);
    if (!isNum(c)) { i++; continue; }
    if (c.k === 'H') { const nx0 = nluNumCls(toks, i + 1); if (!(nx0 && nx0.k === 'S')) { i++; continue; } }   // «نیم میلیون»
    let j = i + 1;
    while (j < toks.length) {
      const cj = nluNumCls(toks, j);
      const prev = nluNumCls(toks, j - 1);
      if (!cj) break;
      if (cj.k === 'A') {
        const nx = nluNumCls(toks, j + 1);
        if (!isNum(nx)) break;
        // «و» joins only what really belongs together: 20+5, 200+50, scale+anything, N+«نیم»
        const ok = prev.k === 'S' || nx.k === 'H' || (prev.k === 'W' && nx.k === 'W' && nx.v < prev.v && !(prev.v < 20)) || (prev.k === 'W' && nx.k === 'S') || (prev.k === 'D' && nx.k === 'S');
        if (!ok) break;
        j++; continue;
      }
      if (cj.k === 'U') break;
      if (prev.k === 'D' && cj.k === 'D') break;
      if (prev.k === 'W' && cj.k === 'W' && !(cj.v < prev.v)) break;
      if (prev.k === 'A' || prev.k === 'S' || prev.k === 'H' || prev.k === 'W' || prev.k === 'D') { j++; continue; }
      break;
    }
    while (j > i + 1 && (nluNumCls(toks, j - 1).k === 'A')) j--;   // never end on «و»
    const seq = [];
    for (let n = i; n < j; n++) seq.push(nluNumCls(toks, n));
    let unit = null, end = j;
    const cu = nluNumCls(toks, j);
    if (cu && cu.k === 'U') { unit = cu.unit; end = j + 1; }
    const value = nluEvalNum(seq);
    const hasScale = seq.some((x) => x.k === 'S');
    const digitsOnly = seq.length === 1 && seq[0].k === 'D';
    out.push({
      bareWord: seq.length === 1 && seq[0].k === 'W' && value < 20 && !unit, value, unit, hasScale, digits: digitsOnly ? toks[i].t.replace(/\D/g, '').length : 0, a: i, b: end, start: toks[i].i, end: toks[end - 1].j,
      text: s.slice(toks[i].i, toks[end - 1].j), ambiguous: !hasScale && value > 0 && value < 1000 && unit !== 'ریال'
    });
    i = end;
  }
  return out;
}
const NLU_NOT_MONEY_AFTER = nluWordRe('روز|ماه|هفته|سال|ساعت|دقیقه|بار|نفر|عدد|درصد|درجه|سالگی|ام|اُم|تا|شب|صبح|عصر|روزه|ماهه|ساله|شنبه|یکشنبه|دوشنبه|سهشنبه|چهارشنبه|پنجشنبه|جمعه');
const NLU_NOT_MONEY_BEFORE = nluWordRe('ساعت|سال|روز|ماه|هفته|شماره|کد|پلاک|سری|صفحه|ردیف');
// Which numbers of a sentence are money: prefer ones with a currency word, a scale word or many digits
function nluAmounts(s, toksIn, skipRanges) {
  const toks = toksIn || nluTokens(s);
  const monthRe = new RegExp('^(?:' + Object.keys(NLU_MONTHS).join('|') + ')$');
  const list = nluNumbers(s, toks).filter((n) => !(skipRanges || []).some((r) => n.start < r[1] && n.end > r[0]));
  list.forEach((n) => {
    const next = toks[n.b], prev = toks[n.a - 1];
    let sc = 0;
    if (n.unit) sc += 3;
    if (n.hasScale) sc += 3;
    if (n.digits >= 4) sc += 2;
    if (n.value >= 1000) sc += 1;
    if (n.value < 100 && !n.unit && !n.hasScale) sc -= 2;
    if (n.bareWord) sc -= 5;                       // «یه فایل», «دو تا»: a count, not money
    if (next && next.k === 'w' && (NLU_NOT_MONEY_AFTER.test(' ' + next.t + ' ') || monthRe.test(next.t))) sc -= 4;
    if (prev && prev.k === 'w' && NLU_NOT_MONEY_BEFORE.test(' ' + prev.t + ' ')) sc -= 4;
    n.score = sc;
  });
  return list;
}
function nluAmount(s, toksIn, skipRanges) {
  const list = nluAmounts(s, toksIn, skipRanges).filter((n) => n.value > 0);
  if (!list.length) return null;
  let best = null;
  list.forEach((n) => { if (!best || n.score > best.score) best = n; });
  return best.score >= -3 ? best : null;
}

/* ============================== dates and periods ============================== */
const NLU_WEEKDAYS = { 'شنبه': 0, 'یکشنبه': 1, 'دوشنبه': 2, 'سهشنبه': 3, 'چهارشنبه': 4, 'پنجشنبه': 5, 'جمعه': 6 };
const NLU_MONTH_RX = Object.keys(NLU_MONTHS).join('|');
const NLU_WEEKDAY_RX = 'شنبه|یکشنبه|دوشنبه|سهشنبه|چهارشنبه|پنجشنبه|جمعه';
const nluEnd = '(?![\\u0600-\\u06ff])';
// «سه» / «۳» / «دو و نیم» in front of a unit word
function nluCount(str) {
  const n = nluNumbers(str.trim());
  return n.length ? n[0].value : null;
}
function nluValidDate(jy, jm, jd) { return jy >= 1300 && jy <= 1500 && jm >= 1 && jm <= 12 && jd >= 1 && jd <= jDaysInMonth(jy, jm); }
function nluMonthLast(jy, jm) { return jDaysInMonth(jy, jm); }
// A single calendar date in the sentence; a := start, b := end of the words that spelled it
function nluDate(s, today) {
  const T = today || jToday();
  let m;
  const out = (o, a, b, kind) => Object.assign({ a, b, kind }, o);
  const rel = (n, a, b, kind) => { const d = addDays(T.jy, T.jm, T.jd, n); return out({ jy: d.jy, jm: d.jm, jd: d.jd }, a, b, kind); };
  let hh = null;
  if (/(?:^|[^؀-ۿ])(?:صبح|بامداد)/.test(s)) hh = 8;
  else if (/(?:^|[^؀-ۿ])ظهر/.test(s)) hh = 12;
  else if (/(?:^|[^؀-ۿ])(?:عصر)/.test(s)) hh = 17;
  else if (/(?:^|[^؀-ۿ])(?:شب|دیشب|امشب)/.test(s)) hh = 21;
  const fin = (d) => { if (d && hh != null) d.hh = hh; return d; };
  // 1405/7/15
  if ((m = /(\d{4})[\/\-.](\d{1,2})[\/\-.](\d{1,2})/.exec(s)) && nluValidDate(+m[1], +m[2], +m[3])) return fin(out({ jy: +m[1], jm: +m[2], jd: +m[3] }, m.index, m.index + m[0].length, 'full'));
  // ۱۵ مهر [ماه] [۱۴۰۵]
  const r1 = new RegExp('(\\d{1,2})\\s*(?:ام)?\\s*(?:ماه\\s*)?(' + NLU_MONTH_RX + ')(?:\\s*ماه)?' + nluEnd + '(?:\\s*(\\d{4}))?');
  if ((m = r1.exec(s))) {
    const jm = NLU_MONTHS[m[2]], jy = m[3] ? +m[3] : (jm > T.jm ? T.jy - 1 : T.jy); // a later month than this one means last year
    if (nluValidDate(jy, jm, +m[1])) return fin(out({ jy, jm, jd: +m[1] }, m.index, m.index + m[0].length, 'dm'));
  }
  // اول / آخر مهر · اول / آخر ماه
  const r2 = new RegExp('(اول|آخر|اواخر|اوایل)\\s*(?:ماه\\s*)?(' + NLU_MONTH_RX + '|ماه)' + nluEnd + '(?:\\s*(\\d{4}))?');
  if ((m = r2.exec(s))) {
    const jm = m[2] === 'ماه' ? T.jm : NLU_MONTHS[m[2]];
    const jy = m[3] ? +m[3] : (jm > T.jm ? T.jy - 1 : T.jy);
    const jd = /اول|اوایل/.test(m[1]) ? 1 : nluMonthLast(jy, jm);
    return fin(out({ jy, jm, jd }, m.index, m.index + m[0].length, 'edge'));
  }
  // 7/15 or 15/7 (month/day, unless the first is clearly a day)
  if ((m = /(?:^|[^\d/])(\d{1,2})[\/\-](\d{1,2})(?![\d/])/.exec(s))) {
    let a1 = +m[1], b1 = +m[2];
    const jm = a1 > 12 ? b1 : a1, jd = a1 > 12 ? a1 : b1;
    if (nluValidDate(T.jy, jm, jd)) return fin(out({ jy: T.jy, jm, jd }, m.index + m[0].indexOf(m[1]), m.index + m[0].length, 'short'));
  }
  // «۳ روز پیش» · «دو هفته پیش» · «هفته پیش» · «ماه پیش»
  if ((m = /((?:\d+|[؀-ۿ]+(?:\s*و\s*[؀-ۿ]+)?))\s*روز\s*(?:پیش|قبل)/.exec(s))) { const n = nluCount(m[1]); if (n) return fin(rel(-n, m.index, m.index + m[0].length, 'ago')); }
  if ((m = /((?:\d+|[؀-ۿ]+))\s*هفته\s*(?:پیش|قبل)/.exec(s))) { const n = nluCount(m[1]); if (n) return fin(rel(-7 * n, m.index, m.index + m[0].length, 'ago')); }
  if ((m = /هفته\s*(?:ی\s*)?(?:پیش|قبل|گذشته)/.exec(s))) return fin(rel(-7, m.index, m.index + m[0].length, 'ago'));
  if ((m = /ماه\s*(?:ی\s*)?(?:پیش|قبل|گذشته)/.exec(s))) {
    const pm = T.jm > 1 ? { jy: T.jy, jm: T.jm - 1 } : { jy: T.jy - 1, jm: 12 };
    return fin(out({ jy: pm.jy, jm: pm.jm, jd: Math.min(T.jd, nluMonthLast(pm.jy, pm.jm)) }, m.index, m.index + m[0].length, 'ago'));
  }
  if ((m = /پس\s*فردا/.exec(s))) return fin(rel(2, m.index, m.index + m[0].length, 'rel'));
  if ((m = new RegExp('(?:^|[^\\u0600-\\u06ff])(پریروز|دیروز|دیشب|امروز|امشب|همین\\s*الان|الان|فردا)' + nluEnd).exec(s))) {
    const w = m[1].replace(/\s+/g, ' ');
    const off = { 'پریروز': -2, 'دیروز': -1, 'دیشب': -1, 'امروز': 0, 'امشب': 0, 'همین الان': 0, 'الان': 0, 'فردا': 1 }[w];
    const a = m.index + m[0].length - m[1].length;
    return fin(rel(off, a, m.index + m[0].length, 'rel'));
  }
  // شنبه · دوشنبه گذشته: the latest such weekday (today counts)
  if ((m = new RegExp('(?:^|[^\\u0600-\\u06ff])(' + NLU_WEEKDAY_RX + ')' + nluEnd + '(\\s*(?:گذشته|پیش|قبل))?').exec(s))) {
    const want = NLU_WEEKDAYS[m[1]];
    const tw = jWeekday(T.jy, T.jm, T.jd);
    let back = (tw - want + 7) % 7;
    if (m[2] && back === 0) back = 7;
    const a = m.index + m[0].length - m[1].length - (m[2] ? m[2].length : 0);
    return fin(rel(-back, a, m.index + m[0].length, 'weekday'));
  }
  return null;
}
function nluAddMonths(jy, jm, n) { const t = jy * 12 + (jm - 1) + n; return { jy: Math.floor(t / 12), jm: (t % 12) + 1 }; }
// The time window a question is about
function nluPeriod(s, today) {
  const T = today || jToday();
  let m;
  const mk = (kind, from, to, label) => ({ kind, from, to, label });
  const D = (jy, jm, jd) => ({ jy, jm, jd });
  const monthRange = (jy, jm, label, kind) => mk(kind || 'month', D(jy, jm, 1), D(jy, jm, nluMonthLast(jy, jm)), label);
  // last N days / weeks / months
  if ((m = /((?:\d+|[؀-ۿ]+(?:\s*و\s*[؀-ۿ]+)?))\s*(روز|هفته|ماه)\s*(?:اخیر|گذشته|قبل|اخر)/.exec(s))) {
    const n = nluCount(m[1]);
    if (n) {
      const unit = m[2];
      if (unit === 'روز') { const f = addDays(T.jy, T.jm, T.jd, -(n - 1)); return mk('days', D(f.jy, f.jm, f.jd), D(T.jy, T.jm, T.jd), faDigits(n) + ' روز اخیر'); }
      if (unit === 'هفته') { const f = addDays(T.jy, T.jm, T.jd, -(7 * n - 1)); return mk('days', D(f.jy, f.jm, f.jd), D(T.jy, T.jm, T.jd), faDigits(n) + ' هفتهٔ اخیر'); }
      const f = nluAddMonths(T.jy, T.jm, -(n - 1));
      return mk('months', D(f.jy, f.jm, 1), D(T.jy, T.jm, nluMonthLast(T.jy, T.jm)), faDigits(n) + ' ماه اخیر');
    }
  }
  if (/(?:^|[^؀-ۿ])(?:این\s*هفته|هفته\s*جاری|هفته\s*ی\s*جاری)/.test(s)) {
    const back = jWeekday(T.jy, T.jm, T.jd);
    const f = addDays(T.jy, T.jm, T.jd, -back);
    return mk('week', D(f.jy, f.jm, f.jd), D(T.jy, T.jm, T.jd), 'این هفته');
  }
  if (/هفته\s*(?:ی\s*)?(?:پیش|قبل|گذشته)/.test(s)) {
    const back = jWeekday(T.jy, T.jm, T.jd) + 7;
    const f = addDays(T.jy, T.jm, T.jd, -back), e = addDays(T.jy, T.jm, T.jd, -back + 6);
    return mk('lastweek', D(f.jy, f.jm, f.jd), D(e.jy, e.jm, e.jd), 'هفتهٔ گذشته');
  }
  if (/(?:^|[^؀-ۿ])(?:این\s*ماه|ماه\s*جاری|ماه\s*ی\s*جاری)/.test(s)) return monthRange(T.jy, T.jm, 'این ماه');
  if (/ماه\s*(?:ی\s*)?(?:پیش|قبل|گذشته)/.test(s)) { const p = nluAddMonths(T.jy, T.jm, -1); return monthRange(p.jy, p.jm, 'ماه گذشته', 'lastmonth'); }
  if (/(?:^|[^؀-ۿ])(?:امسال|این\s*سال|سال\s*جاری)/.test(s)) return mk('year', D(T.jy, 1, 1), D(T.jy, 12, nluMonthLast(T.jy, 12)), 'امسال');
  if (/(?:^|[^؀-ۿ])(?:پارسال|سال\s*(?:پیش|قبل|گذشته))/.test(s)) return mk('lastyear', D(T.jy - 1, 1, 1), D(T.jy - 1, 12, nluMonthLast(T.jy - 1, 12)), 'سال گذشته');
  if ((m = new RegExp('(?:ماه\\s*)?(' + NLU_MONTH_RX + ')(?:\\s*ماه)?' + nluEnd + '(?:\\s*(\\d{4}))?').exec(s)) && !/(\d)\s*(?:ام)?\s*$/.test(s.slice(0, m.index))) {
    const jm = NLU_MONTHS[m[1]];
    // «دی» alone is too common a word: it needs «ماه» beside it
    if (m[1] !== 'دی' || /ماه/.test(m[0])) {
      const jy = m[2] ? +m[2] : (jm > T.jm ? T.jy - 1 : T.jy);
      return monthRange(jy, jm, JMONTHS[jm - 1] + (m[2] || jm > T.jm ? ' ' + faDigits(jy) : ''), 'named');
    }
  }
  if (/(?:^|[^؀-ۿ])پریروز/.test(s)) { const d = addDays(T.jy, T.jm, T.jd, -2); return mk('day', D(d.jy, d.jm, d.jd), D(d.jy, d.jm, d.jd), 'پریروز'); }
  if (/(?:^|[^؀-ۿ])(?:دیروز|دیشب)/.test(s)) { const d = addDays(T.jy, T.jm, T.jd, -1); return mk('day', D(d.jy, d.jm, d.jd), D(d.jy, d.jm, d.jd), 'دیروز'); }
  if (/(?:^|[^؀-ۿ])(?:امروز|امشب|الان)/.test(s)) return mk('day', D(T.jy, T.jm, T.jd), D(T.jy, T.jm, T.jd), 'امروز');
  if (/(?:^|[^؀-ۿ])(?:همه|کل|تاکنون|تا\s*حالا|از\s*اول|از\s*ابتدا|همیشه)/.test(s)) return mk('all', D(1300, 1, 1), D(1500, 12, 29), 'کل دوره');
  return null;
}

/* ============================== lexicon helpers ============================== */
// Lexicon words are written with a plain space where a half-space belongs; a space matches any whitespace or nothing.
// Longest alternatives first, so «پرداخت کردم» wins over «پرداخت».
const nluAlt = (list) => (Array.isArray(list) ? list : String(list).split('|'))
  .map((w) => w.trim()).filter(Boolean).sort((x, y) => y.length - x.length)
  .map((w) => w.replace(/\s+/g, '\\s*')).join('|');
const nluRx = (list, flags) => nluWordRe(nluAlt(list), flags);
// A raw pattern (may contain groups and «|»): spaces match any whitespace or nothing
const nluPat = (src) => nluWordRe(src.replace(/ /g, '\\s*'), 'g');
// Every whole-word hit of a global regex made by nluRx / nluWordRe: [{a, b, t}]
function nluHits(rx, s) {
  const out = [];
  rx.lastIndex = 0;
  let m;
  while ((m = rx.exec(s))) {
    const a = m.index + m[1].length, b = m.index + m[0].length;
    out.push({ a, b, t: s.slice(a, b) });
    if (b <= m.index) rx.lastIndex++;
  }
  return out;
}
const nluTest = (rx, s) => { rx.lastIndex = 0; const r = rx.test(s); rx.lastIndex = 0; return r; };
const nluOverlaps = (a, b, ranges) => ranges.some((r) => a < r[1] && b > r[0]);
const nluFree = (hits, used) => hits.filter((h) => !nluOverlaps(h.a, h.b, used));

/* ============================== what moved the money ============================== */
// «I paid…» / «I got…»
const NLU_OUT1 = nluRx('دادم|دادیم|میدم|می دم|می دهم|پرداختم|پرداخت کردم|پرداخت کردیم|پرداخت میکنم|میپردازم|می پردازم|خریدم|خریدیم|خرید کردم|خرید کردیم|می خرم|میخرم|خرج کردم|خرج کردیم|هزینه کردم|هزینه کردیم|مصرف کردم|برداشت کردم|برداشتم|برداشت کردیم|ریختم|ریختیم|فرستادم|فرستادیم|حواله کردم|حواله دادم|ارسال کردم|انتقال دادم|منتقل کردم|کارت به کارت کردم|کارت به کارت زدم|واریز کردم|واریز کردیم|واریز زدم|واریز میکنم|پس دادم|پس دادیم|پس میدم|پس می دم|تسویه کردم|قرض دادم|وام دادم|قسط دادم|قسط زدم|شارژ کردم|بخشیدم|هدیه دادم|کمک کردم|صدقه دادم|بدم|بدهم', 'g');
const NLU_IN1 = nluRx('گرفتم|گرفتیم|دریافت کردم|دریافت کردیم|دریافت داشتم|وصول کردم|وصول کردیم|میگیرم|می گیرم|پس گرفتم|پس گرفتیم|قرض گرفتم|وام گرفتم|قرض کردم|درآوردم|در آوردم|بهم رسید|به دستم رسید|دستم رسید|دستم اومد|برام اومد|برام آمد', 'g');
// «X paid me» / «X took from me»: the subject is a third person
const NLU_GIVE3 = nluRx('میده|میدن|می دهد|می دهند|میریزه|میفرسته|میفرستن|واریز میکنه|پرداخت میکنه|میپردازه|میزنه|داد|دادند|دادن|داده|پرداخت کرد|پرداخت کردند|پرداخت کردن|واریز کرد|واریز کردند|واریز کردن|ریخت|ریختند|ریختن|فرستاد|فرستادند|فرستادن|حواله کرد|حواله کردند|زد|پس داد|پس دادند|پس دادن|انتقال داد|منتقل کرد|کارت به کارت کرد|کارت به کارت کردن', 'g');
const NLU_GET3 = nluRx('میگیره|میگیرن|می گیرد|می گیرند|برمیداره|گرفت|گرفتند|گرفتن|گرفته|برداشت کرد|برداشت کردند|برداشت کردن|دریافت کرد|دریافت کردند|وصول کرد|کسر کرد|برداشته', 'g');
// Passives: the direction comes from the verb («واریز شد» = money arrived) or from the preposition
const NLU_PASS_IN = nluRx('واریز شد|واریز شده|دریافت شد|وصول شد|نشست', 'g');
const NLU_PASS_IN_WEAK = nluRx('رسید|اومد|آمد|برگشت خورد|برگشت', 'g');
const NLU_PASS_OUT = nluRx('پرداخت شد|برداشت شد|کسر شد|کم شد|پرید|خرج شد|هزینه شد|خرید شد', 'g');
const NLU_PASS_OUT_WEAK = nluRx('رفت', 'g');
// «به من / برام / به حسابم» + a giving verb  ⇒  money came to me
const NLU_TOME_PREFIX = nluAlt('بهم|به من|برام|برای من|به حسابم|به کارتم|توی حسابم|تو حسابم|توی کارتم|تو کارتم|به حساب من|به کارت من|بهمون|به ما');
const NLU_GIVE_VERBS = nluAlt('داد|دادند|دادن|پس داد|پس دادند|پس دادن|ریخت|ریختند|ریختن|فرستاد|فرستادند|فرستادن|واریز کرد|واریز کردند|واریز کردن|واریز شد|واریز شده|اومد|آمد|رسید|نشست|زد|کارت به کارت کرد|کارت به کارت کردن|منتقل کرد|پرداخت کرد|پرداخت کردند|پرداخت کردن|پرداخت شد');
// prefix … verb with a few words in between («به حسابم ۵۰۰ هزار از رضا واریز شد»): the two ends are what count
const nluPair = (prefixAlt, verbAlt) => new RegExp('(^|[^\\u0600-\\u06ff])(' + prefixAlt + ')([^.,;\\n]{0,30}?)(?:^|[^\\u0600-\\u06ff])?(' + verbAlt + ')(?![\\u0600-\\u06ff])', 'g');
function nluPairHits(rx, s) {
  const out = [];
  rx.lastIndex = 0;
  let m;
  while ((m = rx.exec(s))) {
    const pa = m.index + m[1].length, pb = pa + m[2].length;
    const b = m.index + m[0].length, va = b - m[4].length;
    out.push({ a: pa, b, pa, pb, va, vb: b, t: s.slice(pa, b) });
  }
  return out;
}
const NLU_TOME = nluPair(NLU_TOME_PREFIX, NLU_GIVE_VERBS);
// «ازم گرفت / از حسابم کسر شد»  ⇒  money left me
const NLU_FROMME_PREFIX = nluAlt('ازم|از من|از حسابم|از کارتم|از حساب من|از کارت من|ازمون|از ما');
const NLU_GET_VERBS = nluAlt('گرفت|گرفتند|گرفتن|برداشت کرد|برداشت کردند|برداشت کردن|دریافت کرد|کسر کرد|کسر شد|برداشت شد|رفت|پرید|کم شد|خرج شد|پس گرفت|برد|زد');
const NLU_FROMME = nluPair(NLU_FROMME_PREFIX, NLU_GET_VERBS);
// Nouns that head a note like «خرید ۳۰۰ هزار» or «اجاره ۵ میلیون»
const NLU_NOUN_OUT = nluRx('خرید|هزینه|هزینه ها|خرج|پرداخت|پرداختی|برداشت|قسط|اقساط|کارمزد|جریمه|اجاره|قبض|عوارض|مالیات|بیمه|کرایه|شهریه|مخارج', 'g');
const NLU_NOUN_OUT_WEAK = nluRx('رهن|شارژ|حقوق|دستمزد|هدیه|صدقه|کمک|تسویه', 'g');
const NLU_NOUN_IN = nluRx('دریافت|دریافتی|واریز|واریزی|ورودی|درآمد|وصول|وصولی|بازگشت|برگشت|مرجوعی', 'g');
const NLU_NOUN_IN_WEAK = nluRx('عیدی|پاداش', 'g');
const NLU_SALE = nluRx('فروختم|فروختیم|فروخت|فروختن|فروخته|فروش رفت|فروش|فروشی|به فروش رساندم', 'g');
const NLU_SALE_VERB = nluRx('فروختم|فروختیم|فروخت|فروختن|فروخته|فروش رفت|به فروش رساندم', 'g');
const NLU_BUY = nluRx('خریدم|خریدیم|خرید کردم|خرید کردیم|می خرم|میخرم|خرید کرد|خرید', 'g');
const NLU_PROFIT = nluRx('سود', 'g');
// The verb/noun words together: never part of a name or a note
const NLU_VERBISH = /^(?!بدهی$|بدهکار)(?:می|نمی|ب|ن)?(?:داد|ده|دهد|گرفت|گیر|کرد|کن|خرید|خر|ریخت|ریز|فرستاد|فرست|زد|رفت|آمد|اومد|آید|رسید|شد|شو|بود|باش|فروخت|برد|آورد|آور|پرداخت|پرداز|کشید|خورد|داشت|دار|گفت)(?:م|ی|یم|ید|ند|ن|ه|ست|د)?$/;

/* ============================== categories ============================== */
// Most specific first: the first rule that hits wins. Names must match CAT_LIST (core.js).
const NLU_CAT_RULES = [
  ['اجاره و هزینه دفتر', ['اجاره دفتر', 'اجاره مغازه', 'اجاره محل کار', 'اجاره انبار', 'اجاره کارگاه', 'اجاره مطب', 'اجاره شرکت', 'اجاره فروشگاه', 'رهن دفتر', 'رهن مغازه', 'هزینه دفتر', 'هزینه های دفتر', 'شارژ دفتر', 'قبض دفتر', 'قبوض دفتر', 'اجاره محل', 'اجاره ی دفتر', 'اجاره ی مغازه']],
  ['حقوق و دستمزد', ['حقوق', 'دستمزد', 'مزد', 'پاداش', 'عیدی', 'اضافه کاری', 'بیمه تامین اجتماعی', 'تامین اجتماعی', 'بیمه کارکنان', 'پرسنل', 'کارگر', 'کارمند', 'کارمندان', 'حق بیمه']],
  ['خرید کالا برای فروش', ['خرید کالا', 'کالا', 'مواد اولیه', 'خرید جنس', 'جنس', 'عمده', 'خرید عمده', 'موجودی انبار', 'پارچه', 'مصالح', 'تهیه کالا', 'مواد اولیه ی', 'بار']],
  ['حمل و بسته‌بندی', ['حمل', 'ارسال', 'پست', 'باربری', 'بسته بندی', 'کارتن', 'پیک', 'تیپاکس', 'چاپار', 'کرایه بار', 'هزینه ارسال', 'چاپ', 'چاپخانه', 'بسته بندی', 'کاتالوگ', 'بنر', 'لیبل']],
  ['اجاره و قبوض', ['اجاره', 'رهن', 'قبض', 'قبوض', 'برق', 'گاز', 'آب', 'تلفن', 'اینترنت', 'شارژ', 'شارژ ساختمان', 'همراه اول', 'ایرانسل', 'رایتل', 'مخابرات', 'عوارض شهرداری', 'مالیات', 'اجاره خانه', 'اجاره منزل', 'اجاره ی خونه', 'اجاره خونه', 'اجاره ماهانه', 'قسط خونه', 'ودیعه', 'اینترنت خونه']],
  ['حمل‌ونقل و خودرو', ['بنزین', 'سوخت', 'گازوئیل', 'تاکسی', 'اسنپ', 'snapp', 'تپسی', 'tapsi', 'مترو', 'اتوبوس', 'کرایه', 'پارکینگ', 'تعمیر', 'تعمیرگاه', 'لاستیک', 'روغن موتور', 'ماشین', 'خودرو', 'موتور', 'کارواش', 'جریمه', 'بیمه بدنه', 'بیمه ماشین', 'بیمه شخص ثالث', 'شخص ثالث', 'عوارض', 'عوارض آزادراه', 'آزادراه', 'اتوبان', 'سرویس ماشین', 'باتری', 'کمک فنر']],
  ['سلامت و درمان', ['دارو', 'داروخانه', 'دکتر', 'پزشک', 'ویزیت', 'درمان', 'بیمارستان', 'آزمایش', 'دندان پزشک', 'دندانپزشک', 'دندان', 'عینک', 'فیزیوتراپی', 'کلینیک', 'سونوگرافی', 'عمل', 'بیمه درمانی', 'بیمه تکمیلی', 'سلامت', 'ویتامین', 'مکمل', 'رادیولوژی', 'ام آر آی', 'ازمایش']],
  ['خانواده و آموزش', ['شهریه', 'دانشگاه', 'مدرسه', 'کلاس', 'کتاب', 'لوازم تحریر', 'کلاس زبان', 'آموزش', 'دوره', 'کودک', 'بچه', 'بچه ها', 'مهد کودک', 'مهد', 'پول توجیبی', 'پول توجیبی بچه', 'خانواده', 'مادر', 'پدر', 'همسر', 'زن', 'کمک هزینه', 'کنکور', 'آموزشگاه', 'ثبت نام', 'دفتر و کتاب']],
  ['تفریح و سفر', ['سینما', 'تئاتر', 'کنسرت', 'سفر', 'هتل', 'بلیط', 'پرواز', 'مسافرت', 'تفریح', 'بازی', 'گیم', 'باشگاه', 'استخر', 'ورزش', 'نتفلیکس', 'فیلیمو', 'اسپاتیفای', 'پارک', 'تور', 'پیک نیک', 'مهمانی', 'کافی شاپ', 'کافی‌شاپ', 'ویلا', 'اقامتگاه', 'ماشین اجاره', 'شهربازی']],
  ['پوشاک', ['لباس', 'کفش', 'کت', 'شلوار', 'پیراهن', 'مانتو', 'پوشاک', 'کیف', 'کوله', 'جوراب', 'لباس زیر', 'پالتو', 'کاپشن', 'شال', 'روسری', 'تی شرت', 'کت و شلوار', 'کفش ورزشی', 'ست لباس']],
  ['خوراک و سوپرمارکت', ['خوراک', 'غذا', 'ناهار', 'شام', 'صبحانه', 'نهار', 'رستوران', 'کافه', 'قهوه', 'سوپر', 'سوپرمارکت', 'میوه', 'نان', 'نانوایی', 'گوشت', 'مرغ', 'برنج', 'لبنیات', 'سبزی', 'تره بار', 'بقالی', 'اسنپ فود', 'snappfood', 'فست فود', 'پیتزا', 'ساندویچ', 'شیرینی', 'آجیل', 'خرید خانه', 'خرید روزانه', 'میوه فروشی', 'قصابی', 'ماهی', 'تخم مرغ', 'روغن', 'چای', 'خرید منزل', 'خرید خونه', 'خرید از سوپر', 'کباب', 'ساندویچی', 'دسر', 'بستنی', 'نوشیدنی', 'آبمیوه', 'شکلات', 'کالباس', 'ماست', 'شیر', 'پنیر', 'حبوبات', 'خشکبار', 'خواربار', 'مواد غذایی', 'نون', 'پنیر', 'کوکتل', 'ناهارخوری']]
];
NLU_CAT_RULES.push(['متفرقه', ['هدیه', 'کادو', 'صدقه', 'خیریه', 'نذری', 'کمک مالی', 'کارمزد', 'کارمزد بانک', 'کارمزد کارت', 'کارمزد انتقال', 'جریمه بانکی']]);
const NLU_CAT_RX = NLU_CAT_RULES.map((r) => ({ cat: r[0], rx: nluRx(r[1], 'g') }));
// Single words that only ever mean a kind of expense, so «از سوپر» names no person
const NLU_CAT_SET = (() => {
  const set = new Set();
  NLU_CAT_RULES.forEach((r) => r[1].forEach((w) => w.split(' ').forEach((x) => { if (x.length > 1) set.add(x); })));
  ['مادر', 'پدر', 'همسر', 'زن', 'بچه', 'خانواده', 'دکتر', 'کیف', 'ساعت', 'عمل', 'دوره', 'مهد'].forEach((x) => set.delete(x));
  return set;
})();
// Words that say «work» or «personal» outright
const NLU_SCOPE_WORK = nluRx('کاری|کسب و کار|تجاری|مربوط به کار|برای کار|برای مغازه|برای شرکت|برای کسب و کار|کاسبی', 'g');
const NLU_SCOPE_HOME = nluRx('شخصی|خانگی|خانوادگی|برای خودم|برای خونه|برای خانه|برای منزل', 'g');
// The category a sentence points to: {cat, a, b, word}. A category only matters for expenses, but the words also make a good note.
function nluCategory(s, used, learned) {
  for (let i = 0; i < NLU_CAT_RX.length; i++) {
    const hits = nluFree(nluHits(NLU_CAT_RX[i].rx, s), used || []);
    if (hits.length) return { cat: NLU_CAT_RX[i].cat, a: hits[0].a, b: hits[0].b, word: hits[0].t, guessed: false };
  }
  // what the user taught: first content word of an earlier note → its category
  if (learned && learned.cat) {
    const words = nluTokens(s).filter((w) => w.k === 'w' && !nluOverlaps(w.i, w.j, used || []));
    for (let i = 0; i < words.length; i++) {
      const c = learned.cat[nluFold(words[i].t)];
      if (c) return { cat: c, a: words[i].i, b: words[i].j, word: words[i].t, guessed: true, learned: true };
    }
  }
  return null;
}

/* ============================== parties and cards ============================== */
// Words that belong to no name and no note (function words, pronouns, money and bookkeeping words, dates)
const NLU_NONNAME = new Set(('بیشتر بیشترین کمتر کمترین بدهکاره بدهکارم بدهکارن بدهکارند بدهی طلبکاره باید بده بدم بدی بدهید و از به با برای واسه بابت جهت در تو توی روی پیش نزد توسط بر تا طبق مثل که اگر اگه یا ولی اما پس بعد قبل همراه ' +
  'من ما شما او اون این آن ایشان خودم خودش خودمون خودت آنها اونا اینا همین همون هم همه هر یه یک را رو نیز فقط حتی دیگه هنوز الان حالا امروز دیروز پریروز فردا امشب دیشب پس فردا ' +
  'است هست بود شد شده کرد کرده کنم کن کنی کنید بکن نکن باشد باشه بشه بشود میشه بشم ' +
  'پول مبلغ تومان ریال تومن هزار میلیون میلیارد مقدار مقداری حدود حدودا تقریبا جمعا کلا مجموعا ' +
  'حساب حسابم حسابمه کارت کارتم بانک صندوق کیف جیب موجودی مانده سود فروش خرید واریز برداشت پرداخت دریافت هزینه خرج قرض وام قسط اجاره قبض ' +
  'لطفا ببین ببینید راستی یعنی خب خوب ثبت بنویس بزن اضافه وارد یادداشت توضیح چقدر چند کی چی چه کدام کدوم ' +
  'صبح ظهر عصر شب ساعت روز ماه سال هفته پیش قبل گذشته اخیر بابتش ' +
  'نقد نقدی نسیه قیمت تمام اصل جنس کالا بدهی طلب بدهکار طلبکار تسویه کامل ' +
  'ببخشید عزیز جان دستیار آقا').split(' '));
// Words that only decorate a name; matching them alone never picks a party
const NLU_NAME_GENERIC = new Set(['شرکت', 'فروشگاه', 'مغازه', 'موسسه', 'مؤسسه', 'کارخانه', 'گروه', 'آقای', 'آقا', 'خانم', 'دکتر', 'مهندس', 'حاج', 'حاجی', 'سید', 'استاد', 'بانو', 'کافه', 'رستوران', 'چاپ', 'چاپخانه', 'آژانس', 'بازرگانی', 'تجارت', 'صنعت', 'پخش', 'تولیدی', 'صنایع', 'همکار', 'مشتری', 'برادر', 'خواهر', 'و', 'کارگاه', 'بنگاه', 'داروخانه', 'نانوایی', 'سوپر', 'سوپرمارکت'].map(nluFold));
const NLU_TITLES = new Set(['آقای', 'آقا', 'خانم', 'دکتر', 'مهندس', 'حاج', 'حاجی', 'سید', 'استاد', 'بانو', 'شرکت', 'فروشگاه', 'مغازه', 'کافه', 'رستوران', 'آقاجون', 'خاله', 'عمو', 'دایی', 'داداش']);
const NLU_HONORIFICS = new Set(['آقای', 'آقا', 'خانم', 'دکتر', 'مهندس', 'حاج', 'حاجی', 'سید', 'استاد', 'بانو']);
const NLU_PARTY_PREPS = new Set(['از', 'به', 'با', 'برای', 'واسه', 'پیش', 'نزد', 'توسط', 'بهش', 'ازش']);
const NLU_SUFFIXES = ['ها', 'های', 'رو', 'را', 'ش', 'م', 'ت', 'شو', 'تو', 'مو', 'مون', 'تون', 'شون', 'ه', 'ی', 'ام', 'ات', 'اش'];
// Spellings a word may take once clitics («رضارو», «علیه», «حسینم») are peeled off — folded, deduplicated
function nluVariants(w) {
  const out = { [nluFold(w)]: 1 };
  NLU_SUFFIXES.forEach((sx) => {
    if (w.length - sx.length >= 3 && w.slice(-sx.length) === sx) {
      const w1 = w.slice(0, -sx.length);
      out[nluFold(w1)] = 1;
      NLU_SUFFIXES.forEach((s2) => { if (w1.length - s2.length >= 3 && w1.slice(-s2.length) === s2) out[nluFold(w1.slice(0, -s2.length))] = 1; });
    }
  });
  return Object.keys(out).filter(Boolean);
}
function nluPartyWords(name) {
  return nluNorm(name).split(/\s+/).map((w) => ({ w, f: nluFold(w) })).filter((x) => x.f.length > 1)
    .map((x) => ({ w: x.w, f: x.f, weight: NLU_NAME_GENERIC.has(x.f) ? 0.4 : 1 }));
}
// 1 exact, ~0.8+ for a slip of a letter, 0 otherwise. Short words must match exactly.
function nluWordMatch(pf, vf) {
  if (pf === vf) return 1;
  const len = Math.min(pf.length, vf.length);
  if (len < 4 || Math.abs(pf.length - vf.length) > 2) return 0;
  const sim = nluSim(pf, vf);
  return sim >= (Math.max(pf.length, vf.length) >= 6 ? 0.74 : 0.8) ? sim : 0;
}
// Which of the given parties does the sentence talk about? Word by word, tolerant of spelling and clitics.
// Returns {best, cands, ambiguous, ranges} — ranges are the sentence tokens that spelled the name.
function nluMatchParties(toks, parties, used, opts) {
  opts = opts || {};
  const words = toks.filter((t) => t.k === 'w' && !nluOverlaps(t.i, t.j, used || []) && t.t !== 'و');
  const vars = words.map((t) => ({ t, v: nluVariants(t.raw || t.t) }));
  const cands = [];
  const unique = {};   // per matched sentence token: how many parties carry that word
  parties.forEach((p) => {
    const pw = nluPartyWords(p.name);
    if (!pw.length) return;
    let got = 0, total = 0, nonGeneric = 0;
    const hitTok = [];
    const taken = {};
    pw.forEach((x) => {
      total += x.weight;
      let bestI = -1, bestS = 0;
      vars.forEach((o, i) => {
        if (taken[i]) return;
        o.v.forEach((vf) => { const m = nluWordMatch(x.f, vf); if (m > bestS) { bestS = m; bestI = i; } });
      });
      if (bestI >= 0) {
        taken[bestI] = 1;
        got += x.weight * bestS;
        if (x.weight >= 1) nonGeneric++;
        hitTok.push(bestI);
        unique[x.f] = (unique[x.f] || 0) + 1;
      }
    });
    if (!got) return;
    // a single distinctive word is enough when no other party has it («رضایی», «آریا»)
    const frac = got / total;
    cands.push({ p, frac, got, nonGeneric, hitTok, wordsN: pw.length, generic: nonGeneric === 0, exact: got === total });
  });
  if (!cands.length) return { best: null, cands: [], ambiguous: [], ranges: [] };
  // how many parties share the tokens each candidate matched
  cands.forEach((c) => {
    c.shared = cands.filter((o) => o !== c && o.hitTok.some((i) => c.hitTok.indexOf(i) >= 0)).length;
    let sc = c.frac;
    if (c.nonGeneric && c.shared === 0) sc = Math.max(sc, 0.62);
    if (c.generic) sc = Math.min(sc, 0.45);
    c.score = Math.round(sc * 1000) / 1000;
  });
  cands.sort((x, y) => (y.score - x.score) || (y.nonGeneric - x.nonGeneric) || (y.wordsN - x.wordsN));
  const top = cands[0];
  if (top.score < 0.5) return { best: null, weak: top, cands, ambiguous: [], ranges: [] };
  const ties = cands.filter((c) => Math.abs(c.score - top.score) < 0.001 && c.hitTok.join() === top.hitTok.join());
  const ranges = top.hitTok.map((i) => [vars[i].t.i, vars[i].t.j]);
  return { best: top, cands, ambiguous: ties.length > 1 ? ties.map((c) => c.p) : [], ranges };
}
// Full party lookup: this card's parties first, then parties of other cards, then «a name nobody has heard of»
function nluFindParty(s, toks, ctx, used) {
  used = used || [];
  const res = { party: null, score: 0, otherCard: false, ambiguous: [], weak: false, unknown: null, pronoun: false, prep: null, ranges: [] };
  const mine = nluMatchParties(toks, ctx.parties || [], used);
  let m = mine;
  if (!mine.best && (ctx.others || []).length) {
    const other = nluMatchParties(toks, ctx.others, used);
    if (other.best) { m = other; res.otherCard = true; }
  }
  if (m.best) {
    res.party = m.best.p; res.score = m.best.score; res.ambiguous = m.ambiguous; res.ranges = m.ranges;
    res.weak = m.best.score < 0.7;
  }
  // «ازش گرفتم», «بهش دادم»: the person mentioned last
  if (!res.party && ctx.lastParty && nluRx('ازش|ازشون|بهش|بهشون|براش|باهاش|باهاشون|ازشون|بهشون', 'g').test(s)) {
    res.party = ctx.lastParty; res.pronoun = true; res.score = 0.6; res.ranges = [];
  }
  // the word that stands in front of the name says which way the money went
  let firstRange = res.ranges.length ? res.ranges.reduce((x, y) => (x[0] <= y[0] ? x : y)) : null;
  if (firstRange && res.party) {
    // «آقای رضایی»: the title belongs to the name
    const at = toks.findIndex((t) => t.i >= firstRange[0]);
    for (let k = at - 1; k >= 0 && NLU_TITLES.has(toks[k].t); k--) { res.ranges.push([toks[k].i, toks[k].j]); firstRange = [toks[k].i, toks[k].j]; }
  }
  if (firstRange) res.prep = nluPrepBefore(toks, firstRange[0]);
  if (!res.party) {
    const u = nluUnknownName(s, toks, ctx, used);
    if (u) { res.unknown = u; res.prep = u.prep; res.ranges = [[u.a, u.b]]; }
  }
  return res;
}
// The preposition right before position i, looking through titles («از آقای …»)
function nluPrepBefore(toks, pos) {
  let k = -1;
  for (let n = 0; n < toks.length; n++) if (toks[n].i >= pos) { k = n; break; }
  if (k < 0) k = toks.length;
  for (let n = k - 1; n >= 0 && n >= k - 4; n--) {
    const t = toks[n];
    if (t.k !== 'w') return null;
    if (NLU_PARTY_PREPS.has(t.t)) return t.t === 'بهش' ? 'به' : t.t === 'ازش' ? 'از' : t.t;
    if (NLU_TITLES.has(t.t) || NLU_NAME_GENERIC.has(nluFold(t.t))) continue;
    return null;
  }
  return null;
}
// «از حمید ۵۰۰ هزار گرفتم»: nobody matches, but the word after «از/به/با …» reads like a name
function nluUnknownName(s, toks, ctx, used) {
  const catWords = ctx.catWords;
  for (let n = 0; n < toks.length; n++) {
    const t = toks[n];
    const isPrep = t.k === 'w' && (t.t === 'از' || t.t === 'به' || t.t === 'با' || t.t === 'پیش' || t.t === 'نزد' || t.t === 'برای' || t.t === 'واسه' || t.t === 'توسط');
    const isLabel = t.k === 'w' && /^(?:طرف|اسمش|اسم|نامش|نام|مشتری|فروشنده|خریدار|همکار)$/.test(t.t);
    if (!isPrep && !isLabel) continue;
    if (nluOverlaps(t.i, t.j, used)) continue;
    let k = n + 1;
    if (isLabel) { while (toks[k] && toks[k].k === 'w' && /^(?:حساب|حسابش|حسابم|طرف|اش|ش)$/.test(toks[k].t)) k++; }
    const parts = [];
    while (toks[k] && toks[k].k === 'w' && parts.length < 3) {
      const w = toks[k];
      if (nluOverlaps(w.i, w.j, used)) break;
      const bare = w.t;
      if (w.t === 'و' && parts.length && toks[k + 1] && toks[k + 1].k === 'w' && !NLU_NONNAME.has(toks[k + 1].t) && !NLU_VERBISH.test(toks[k + 1].t) && parts.length < 2) { parts.push(w); k++; continue; }
      if (NLU_NONNAME.has(bare) && !NLU_TITLES.has(bare)) break;
      if (NLU_VERBISH.test(bare) || NLU_MONTHS[bare] || NLU_WEEKDAYS[bare] || NLU_UNITS[bare] !== undefined || NLU_SCALES[bare]) break;
      if (catWords && catWords.has(bare)) break;
      if (NLU_CARD_WORDS_RX.test(' ' + bare + ' ')) break;
      parts.push(w); k++;
    }
    while (parts.length && parts[parts.length - 1].t === 'و') parts.pop();
    // titles alone are no name
    const real = parts.filter((w) => !NLU_TITLES.has(w.t) && w.t !== 'و');
    if (!real.length) continue;
    if (real.every((w) => NLU_CAT_SET.has(w.t))) continue;
    // «از دیروز», «به حسابم»: skip when the phrase is really a date or an account word
    const name = parts.map((w) => w.raw || w.t).join(' ');
    if (name.length < 2 || name.length > 40) continue;
    return { name: name.replace(/\s+و\s*$/, ''), a: parts[0].i, b: parts[parts.length - 1].j, prep: isPrep ? t.t : null, label: isLabel };
  }
  // «حمید ۵۰۰ هزار داد» / «۵۰۰ هزار حمید گرفت»: a name that is the subject of a verb of giving or taking
  const isNameWord = (w) => w && w.k === 'w' && !nluOverlaps(w.i, w.j, used) && !NLU_NONNAME.has(w.t) && !NLU_VERBISH.test(w.t) && !NLU_MONTHS[w.t] && !NLU_WEEKDAYS[w.t] &&
    NLU_UNITS[w.t] === undefined && !NLU_SCALES[w.t] && !NLU_CAT_SET.has(w.t) && w.t !== 'نیم' && !NLU_CARD_WORDS_RX.test(' ' + w.t + ' ');
  const verbs = nluHits(NLU_GIVE3, s).concat(nluHits(NLU_GET3, s)).sort((x, y) => x.a - y.a);
  if (verbs.length) {
    const v = verbs[0];
    const before = toks.filter((w) => w.j <= v.a);
    const lead = [];
    for (let k = 0; k < before.length && lead.length < 3 && isNameWord(before[k]); k++) lead.push(before[k]);
    const near = [];
    for (let k = before.length - 1; k >= 0 && near.length < 2 && isNameWord(before[k]); k--) near.unshift(before[k]);
    const pick = lead.length ? lead : near;
    if (pick.length) return { name: pick.map((w) => w.raw || w.t).join(' '), a: pick[0].i, b: pick[pick.length - 1].j, prep: null, label: false, subject: true };
  }
  return null;
}
const NLU_CARD_WORDS_RX = nluRx('کارت|کارتم|کارتی|حساب|حسابم|بانک|کیف|جیب|صندوق|سپرده|جاری');
// Which of the user's cards does the sentence name? «از کارت ملت», «توی سامان», «کیف نقد»
function nluFindCard(s, toks, ctx, used, partyRanges) {
  const cards = ctx.cards || [];
  if (!cards.length) return null;
  const words = toks.filter((t) => t.k === 'w' && !nluOverlaps(t.i, t.j, used || []) && !nluOverlaps(t.i, t.j, partyRanges || []));
  const introducer = /^(?:کارت|حساب|بانک|کیف|کارتم|حسابم|از|با|توی|تو|روی|به|در)$/;
  let best = null;
  cards.forEach((c) => {
    const cash0 = c.kind === 'نقدی';
    const bankWords = nluNorm(c.bank || '').split(/\s+/).filter((w) => w && !/^(?:بانک|موسسه|مؤسسه|کیف|کارت|حساب|شعبه)$/.test(w) && !(cash0 && /^(?:نقد|نقدی)$/.test(w))).map(nluFold).filter((f) => f.length > 1);
    if (c.short && !(cash0 && /^(?:نقد|نقدی)$/.test(c.short))) bankWords.push(nluFold(c.short));
    const cash = c.kind === 'نقدی';
    words.forEach((w, wi) => {
      const f = nluFold(w.t);
      let hit = bankWords.some((b) => b && nluWordMatch(b, f) >= 0.85 && (b.length >= 3));
      let why = 'bank';
      const prevW = words[wi - 1] || toks[toks.indexOf(w) - 1];
      if (!hit && cash && /^(?:نقد|نقدی)$/.test(w.t) && prevW && /^(?:کارت|حساب|کیف|بانک|جیب)$/.test(prevW.t)) hit = true;
      if (!hit && cash && /^(?:کیف|جیب)$/.test(w.t)) { hit = true; why = 'cash'; }
      if (!hit) return;
      const prevT = words[wi - 1] || toks[toks.indexOf(w) - 1];
      const explicit = !!(prevT && prevT.k === 'w' && /^(?:کارت|حساب|بانک|کیف|کارتم|حسابم)$/.test(prevT.t));
      const introduced = explicit || !!(prevT && prevT.k === 'w' && introducer.test(prevT.t));
      const exact = why === 'cash' || bankWords.some((b) => b === f);
      const sc = (explicit ? 3 : introduced ? 2 : 1) + (why === 'cash' ? 1 : 0) - (exact ? 0 : 0.5);
      if (!best || sc > best.sc) best = { card: c, sc, explicit, a: w.i, b: w.j, prev: explicit ? prevT : null };
    });
  });
  if (best && best.prev) { best.a = Math.min(best.a, best.prev.i); }
  return best;
}

/* ============================== direction: money in or out? ============================== */
// party = result of nluFindParty (its .prep tells «از» from «به»). Returns the transaction type and how sure we are.
function nluDirection(s, party) {
  const used = [];
  const sc = { in: 0, out: 0 };
  const cues = [];
  const add = (dir, w, h, why) => { sc[dir] += w; cues.push({ dir, w, why, a: h.a, b: h.b }); used.push([h.a, h.b]); };
  const saleVerb = nluHits(NLU_SALE_VERB, s).length > 0;
  const saleNoun = nluHits(NLU_SALE, s).length > 0;
  const buyHits = nluHits(NLU_BUY, s);
  const buyVerbs = buyHits.filter((h) => /خریدم|خریدیم|کردم|کردیم|میخرم|می\s*خرم|کرد$/.test(h.t));
  const isSale = saleVerb || (saleNoun && !buyVerbs.length);
  const addPair = (dir, w, h, why) => { sc[dir] += w; cues.push({ dir, w, why, a: h.pa, b: h.pb }, { dir, w: 0, why, a: h.va, b: h.vb }); used.push([h.pa, h.pb], [h.va, h.vb]); };
  nluPairHits(NLU_TOME, s).forEach((h) => addPair('in', 4, h, 'tome'));
  nluPairHits(NLU_FROMME, s).filter((h) => !nluOverlaps(h.pa, h.pb, used) && !nluOverlaps(h.va, h.vb, used)).forEach((h) => addPair('out', 4, h, 'fromme'));
  nluFree(nluHits(NLU_OUT1, s), used).forEach((h) => add('out', 3, h, 'out1'));
  nluFree(nluHits(NLU_IN1, s), used).forEach((h) => add('in', 3, h, 'in1'));
  // «واریز شد» says money arrived — unless a name with «به» / «از» in front says where it went or came from
  const named = !!(party && (party.party || party.unknown));
  const byPrep = named && (party.prep === 'از' || party.prep === 'به');
  nluFree(nluHits(NLU_PASS_IN, s), used).forEach((h) => add('in', byPrep ? 0 : 2.5, h, 'passin'));
  nluFree(nluHits(NLU_PASS_OUT, s), used).forEach((h) => add('out', byPrep ? 0 : 2.5, h, 'passout'));
  nluFree(nluHits(NLU_PASS_IN_WEAK, s), used).forEach((h) => add('in', byPrep ? 0 : 1.5, h, 'passin'));
  nluFree(nluHits(NLU_PASS_OUT_WEAK, s), used).forEach((h) => add('out', byPrep ? 0 : 1, h, 'passout'));
  const subject = named && !party.prep;   // «رضا ۵۰۰ هزار داد»: the name is who did it
  nluFree(nluHits(NLU_GIVE3, s), used).forEach((h) => add('in', subject ? 3 : 1, h, 'give3'));
  nluFree(nluHits(NLU_GET3, s), used).forEach((h) => add('out', subject ? 3 : 1, h, 'get3'));
  // nouns are cues too, but they stay free to be the note or the category («بابت اجاره»)
  const soft = (dir, w, h, why) => { sc[dir] += w; cues.push({ dir, w, why, a: h.a, b: h.b, noun: true }); };
  nluFree(nluHits(NLU_NOUN_OUT, s), used).forEach((h) => soft('out', 1.5, h, 'nounout'));
  nluFree(nluHits(NLU_NOUN_IN, s), used).forEach((h) => soft('in', 1.5, h, 'nounin'));
  nluFree(nluHits(NLU_NOUN_OUT_WEAK, s), used).forEach((h) => soft('out', 0.5, h, 'nounout'));
  nluFree(nluHits(NLU_NOUN_IN_WEAK, s), used).forEach((h) => soft('in', 0.5, h, 'nounin'));
  // the word in front of the name: «از رضا» money comes from him, «به رضا» it goes to him
  if (named && party.prep) {
    const buying = buyHits.length > 0;
    if (party.prep === 'از') { if (buying) sc.out += 3; else sc.in += 3; }
    else if (party.prep === 'به') { if (!isSale) sc.out += 3; }
    else if (party.prep === 'برای' || party.prep === 'واسه') sc.out += 1;
  }
  const profitWord = nluHits(NLU_PROFIT, s).length > 0;
  let type = null;
  if (isSale) type = 'فروش';
  else if (profitWord && sc.out === 0) type = 'سود';
  else if (sc.in > sc.out) type = 'واریز';
  else if (sc.out > sc.in) type = 'برداشت';
  let strength = isSale ? 5 : Math.abs(sc.in - sc.out);
  if (!isSale && type !== 'سود' && strength < 1) { type = null; strength = 0; }   // a lone «حقوق» could go either way
  return { type, sc, strength, cues, used, isSale, profitWord, buy: buyHits.length > 0 };
}

/* ============================== sales: cost, profit, cash or credit ============================== */
const NLU_COST_LABEL = nluRx('قیمت خرید|قیمت تمام شده|قیمت تمام شد|قیمت اصلی|بهای تمام شده|تمام شده|تمام شد|خریدش|خریدمش|خریده بودم|خریدم|خرید|اصل|سرمایه|هزینه|جنس', 'g');
const NLU_PROFIT_LABEL = nluRx('سود|منفعت|فایده', 'g');
const NLU_PAID_CASH = nluRx('نقد|نقدی|نقدا|نقداً|پول نقد|کارتخوان|کارت خوان', 'g');
const NLU_PAID_CREDIT = nluRx('نسیه|نسیه ای|اعتباری|قسطی|بعدا میده|بعدا پرداخت میکنه|بعدا میپردازه|بعدا|بعداً|بعد میده|بدهکار موند|بدهکار شد|چکی|چک داد|پرداخت نکرد|نپرداخت|نداد|هنوز نداده|هنوز پرداخت نکرده|مونده|باقی مونده', 'g');
// Two or three amounts in a sale sentence: which is the price, which the purchase cost
function nluSaleParts(s, list, used) {
  const am = list.filter((n) => n.value > 0 && n.score >= -3);
  const out = { price: null, cost: null, profit: null };
  if (!am.length) return out;
  const nearest = (labels, n, after, before) => {
    let best = null;
    labels.forEach((h) => {
      let d = null;
      if (n.start >= h.b) d = n.start - h.b;                       // label, then amount
      else if (n.end <= h.a) d = h.a - n.end + 4;                  // amount, then label
      if (d !== null && d <= (n.start >= h.b ? after : before) && (best === null || d < best)) best = d;
    });
    return best;
  };
  const costL = nluFree(nluHits(NLU_COST_LABEL, s), used);
  const profL = nluFree(nluHits(NLU_PROFIT_LABEL, s), used);
  const scored = am.map((n) => ({ n, c: nearest(costL, n, 16, 14), p: nearest(profL, n, 14, 14) }));
  let costN = null, profN = null;
  scored.forEach((x) => { if (x.c !== null && (!costN || x.c < costN.c) && (x.p === null || x.c <= x.p)) costN = x; });
  scored.forEach((x) => { if (x.p !== null && x !== costN && (!profN || x.p < profN.p)) profN = x; });
  const rest = scored.filter((x) => x !== costN && x !== profN);
  if (rest.length) out.price = rest.reduce((b, x) => (!b || x.n.value > b.n.value ? x : b), null).n;
  else if (!costN && !profN) out.price = am[0];
  if (costN) out.cost = costN.n;
  if (profN) out.profit = profN.n;
  // no labels, two amounts: the bigger one is the price
  if (!costN && !profN && am.length >= 2) {
    const sorted = am.slice().sort((x, y) => y.value - x.value);
    out.price = sorted[0]; out.cost = sorted[1];
  }
  if (!out.price && out.cost && out.profit) out.price = { value: out.cost.value + out.profit.value, derived: true };
  return out;
}
function nluPaid(s, used) {
  const cash = nluFree(nluHits(NLU_PAID_CASH, s), used);
  const credit = nluFree(nluHits(NLU_PAID_CREDIT, s), used);
  if (credit.length) return { paid: false, a: credit[0].a, b: credit[0].b };
  if (cash.length) return { paid: true, a: cash[0].a, b: cash[0].b };
  return null;
}

/* ============================== amount in Toman ============================== */
// The number a user said, as Toman. Without a currency word the display currency of the app decides.
function nluToman(n, ctx) {
  const rial = n.unit === 'ریال' || (!n.unit && ctx && ctx.currency === 'ریال');
  return Math.round(rial ? n.value / 10 : n.value);
}
// «۵۰۰ تومن» could be 500, 500 thousand or 500 million: what the app should ask, or what the user taught it
function nluAmountSlot(n, ctx) {
  ctx = ctx || {};
  const slot = { value: nluToman(n, ctx), raw: n.value, unit: n.unit, text: n.text, ambiguous: false, options: null, assumed: null, start: n.start, end: n.end };
  if (n.ambiguous && n.unit !== 'ریال' && !(ctx.currency === 'ریال' && !n.unit)) {
    if (ctx.slang) { slot.value = Math.round(n.value * ctx.slang); slot.assumed = ctx.slang; }
    else { slot.ambiguous = true; slot.options = [n.value, n.value * 1000, n.value * 1000000]; }
  }
  return slot;
}

/* ============================== notes ============================== */
// «بابت اجاره», «برای خرید نان»: what the money was for
const NLU_FOR_RX = /(^|[^\u0600-\u06ff])(بابت|جهت|به\s*خاطر|بخاطر|برای|واسه|یادداشت|توضیحات|توضیح|عنوان|شرح)(?![\u0600-\u06ff])\s*[:：]?\s*/g;
const NLU_SELF = /^(?:خودم|من|خودمون|ما|او|اون|ایشون|خانم|آقا|بچه|بچه ها|همه|همش)$/;
function nluNoteWords(toks, from, used, stopFn, max) {
  const words = [];
  for (let k = from; k < toks.length && words.length < (max || 6); k++) {
    const t = toks[k];
    if (t.k === 'p') { if (t.t === ',' || t.t === '.' || t.t === ';' || t.t === '؟' || t.t === '?' || t.t === '!') break; continue; }
    if (nluOverlaps(t.i, t.j, used)) { if (words.length) break; continue; }
    if (t.k === 'd') { words.push(t); continue; }
    if (t.k !== 'w') { words.push(t); continue; }
    if (stopFn && words.length && stopFn(t)) break;
    words.push(t);
  }
  return words;
}
function nluCleanNote(words) {
  const w = words.slice();
  while (w.length && /^(?:و|را|رو|هم|که|از|به|با|تا|در)$/.test(w[0].t)) w.shift();
  while (w.length && /^(?:و|را|رو|هم|که|از|به|با|تا|در)$/.test(w[w.length - 1].t)) w.pop();
  return w.map((x) => x.raw && x.k === 'w' ? x.raw : x.t).join(' ');
}
// used: ranges that the other extractors already claimed. Returns {text, a, b, explicit}
function nluNote(s, toks, used, partyInfo) {
  const stopExplicit = (t) => NLU_PARTY_PREPS.has(t.t) || NLU_VERBISH.test(t.t) || NLU_SCALES[t.t] || t.t === 'تومان' || t.t === 'ریال';
  let m;
  NLU_FOR_RX.lastIndex = 0;
  while ((m = NLU_FOR_RX.exec(s))) {
    const a = m.index + m[1].length;
    const end = m.index + m[0].length;
    const marker = m[2];
    if (nluOverlaps(a, end, used)) continue;
    // «برای رضا» names the party, «برای خودم» is no note
    const firstTok = toks.find((t) => t.i >= end);
    if ((marker === 'برای' || marker === 'واسه') && firstTok) {
      if (NLU_SELF.test(firstTok.t)) continue;
      if (partyInfo && partyInfo.ranges && nluOverlaps(firstTok.i, firstTok.j, partyInfo.ranges)) continue;
      if (partyInfo && partyInfo.unknown && firstTok.i >= partyInfo.unknown.a && firstTok.i < partyInfo.unknown.b) continue;
    }
    const startIdx = toks.findIndex((t) => t.i >= end);
    if (startIdx < 0) continue;
    const words = nluNoteWords(toks, startIdx, used, stopExplicit, 6);
    const text = nluCleanNote(words);
    if (text) return { text, a, b: words.length ? words[words.length - 1].j : end, explicit: true };
  }
  return null;
}
// The words nobody else claimed: «۳۰۰ هزار نهار» → «نهار»
// Words that never make a note: function words, money words, and the bare names of what happened («خرید», «واریز»)
const NLU_NOTE_SKIP = new Set(('و از به با برای واسه بابت جهت در تو توی روی پیش نزد توسط بر تا طبق مثل که اگر اگه یا ولی اما پس بعد قبل همراه طرف ام اوم هوم آها اهان اِم ' +
  'من ما شما او اون این آن ایشان خودم خودش همین همون هم همه هر یه یک را رو نیز فقط حتی دیگه هنوز الان حالا امروز دیروز پریروز فردا امشب دیشب ' +
  'است هست بود شد شده کرد کرده کنم کن کنی کنید بکن نکن باشد باشه بشه بشود ' +
  'پول مبلغ تومان ریال تومن هزار میلیون میلیارد مقدار مقداری حدود حدودا تقریبا جمعا کلا مجموعا ' +
  'حساب حسابم کارت کارتم بانک موجودی مانده سود فروش خرید واریز برداشت پرداخت دریافت هزینه خرج درآمد ' +
  'لطفا ببین ببینید راستی یعنی خب خوب ثبت بنویس بزن اضافه وارد یادداشت توضیح چقدر چند کی چی چه ' +
  'نقد نقدی نسیه قیمت تمام اصل کامل ببخشید عزیز جان دستیار آقا سلام ممنون مرسی بله نه نخیر آره اره خیر اشتباه اشتباهه درسته صبح ظهر عصر شب بامداد میخوام میخواستم مبلغش مبلغ قیمتش تاریخش اسمش نامش یادداشتش توضیحش عنوانش دستهاش کارتش نوعش عوض تغییر بذار بزار بگذار بنویس آخری آخرین قبلی تراکنش تراکنشها لیست فهرست همه ها های نشان نشون نشونم نمایش ببینم بگو بیار واریزها برداشتها خریدها فروشها خرجها').split(' '));
function nluLeftover(s, toks, used) {
  const nums = nluNumbers(s, toks);
  const inMoney = (t) => nums.some((n) => t.i >= n.start && t.j <= n.end && (n.hasScale || n.unit));
  const keep = (t) => {
    if (t.k === 'p' || t.k === 'l') return false;
    if (nluOverlaps(t.i, t.j, used)) return false;
    if (t.k === 'd') return !inMoney(t);
    if (NLU_NOTE_SKIP.has(t.t) || NLU_HONORIFICS.has(t.t) || NLU_VERBISH.test(t.t) || NLU_MONTHS[t.t] || NLU_WEEKDAYS[t.t]) return false;
    if (t.t === 'ی' || t.t.length < 2) return false;
    if (NLU_UNITS[t.t] !== undefined && t.t !== 'نه') return false;
    if (NLU_SCALES[t.t] || t.t === 'نیم') return false;
    return true;
  };
  const words = toks.filter(keep);
  // a lone number is no note; a number next to a word is («فاکتور ۱۲۰»)
  const hasWord = words.some((t) => t.k === 'w');
  return hasWord ? words : [];
}

/* ============================== one clause → one entry ============================== */
const NLU_FROM_PROFIT = nluRx('از سودم|از سود|از صندوق سود|از توی سود|از تو سود|از سود فروش|از سود حساب', 'g');
// Everything a sentence says about one transaction. ctx: {today, parties, others, cards, currency, slang, learned, lastParty, catWords}
function nluRecord(s, toks, ctx) {
  const T = ctx.today || jToday();
  const used = [];
  const r = {
    type: null, typeGuessed: false, dirAsk: false, sale: false, amount: null, cost: null, profit: null, paid: null,
    party: null, newParty: null, card: null, date: null, note: '', noteExplicit: false, category: null, categoryGuessed: false,
    scope: null, fromProfit: false, strong: false, strength: 0, amounts: 0, spans: { party: [], card: null }
  };
  // 1. date
  const d = nluDate(s, T);
  if (d) { used.push([d.a, d.b]); r.date = { jy: d.jy, jm: d.jm, jd: d.jd, kind: d.kind, hh: d.hh == null ? null : d.hh }; }
  // 2. a card named outright («از کارت ملت»)
  let cardM = nluFindCard(s, toks, ctx, used, []);
  if (cardM && !(cardM.explicit || cardM.sc >= 4)) cardM = null;
  if (cardM) used.push([cardM.a, cardM.b]);
  // 3. the party
  const pf = nluFindParty(s, toks, ctx, used);
  pf.ranges.forEach((x) => used.push(x));
  // 4. a card named in passing («توی سامان») when no party claimed the word
  if (!cardM && !pf.party) {
    const c2 = nluFindCard(s, toks, ctx, used, pf.ranges);
    if (c2 && c2.sc >= 1) { cardM = c2; used.push([c2.a, c2.b]); }
  }
  // 5. direction. «از سامان ۲۰۰ هزار خرج کردم»: a name nobody has, that is a bank word, is the card when money went out
  let unknown = pf.unknown;
  let dirParty = pf;
  if (unknown && !cardM && (ctx.cards || []).length) {
    const c3 = nluFindCard(s, toks, ctx, used.filter((x) => !(x[0] === unknown.a && x[1] === unknown.b)), []);
    if (c3 && c3.a === unknown.a && nluDirection(s, { party: null, unknown: null, prep: null }).type === 'برداشت') {
      cardM = c3; unknown = null; dirParty = { party: null, unknown: null, prep: null };
    }
  }
  const dir = nluDirection(s, dirParty);
  dir.cues.forEach((c) => { if (!c.noun) used.push([c.a, c.b]); });
  // 6. amounts
  const skip = used.slice();
  const list = nluAmounts(s, toks, skip);
  let amtN = null, costN = null, profN = null;
  if (dir.isSale) {
    const parts = nluSaleParts(s, list, dir.used);
    amtN = parts.price; costN = parts.cost; profN = parts.profit;
    if (amtN && amtN.derived) { r.amount = { value: amtN.value, raw: amtN.value, unit: null, text: '', ambiguous: false, options: null, assumed: null, derived: true }; amtN = null; }
  } else {
    amtN = nluAmount(s, toks, skip);
  }
  if (amtN) {
    r.amount = nluAmountSlot(amtN, ctx); used.push([amtN.start, amtN.end]);
    // «دو تا پیراهن فروختم، هر کدوم ۱۲۰ هزار»: a price per piece → the total is pieces × price
    const each = /(?:^|[^\u0600-\u06ff])هر\s*(?:کدوم|کدام|عدد|دونه|تا|یک)(?:\s*شون|\s*ش)?(?![\u0600-\u06ff])/.exec(s);
    if (each && amtN.start > each.index) {
      const cnt = nluNumbers(s, toks).find((n) => n.end <= each.index && !n.unit && !n.hasScale && n.value >= 2 && n.value <= 1000 && toks[n.b] && toks[n.b].k === 'w' && /^(?:تا|عدد|دونه|عددی|قطعه)$/.test(toks[n.b].t));
      if (cnt) {
        r.quantity = { count: cnt.value, each: r.amount.value };
        r.amount.value *= cnt.value; r.amount.raw *= cnt.value;
        if (r.amount.options) r.amount.options = r.amount.options.map((v) => v * cnt.value);
        used.push([cnt.start, toks[cnt.b].j]);
      }
    }
  }
  if (costN) { r.cost = nluAmountSlot(costN, ctx); used.push([costN.start, costN.end]); }
  if (profN) { r.profit = nluAmountSlot(profN, ctx); used.push([profN.start, profN.end]); }
  r.amounts = list.filter((n) => n.value > 0).length;
  if (dir.isSale && r.profit && !r.cost && r.amount && r.amount.value > r.profit.value) r.cost = { value: r.amount.value - r.profit.value, raw: r.amount.value - r.profit.value, unit: null, text: '', ambiguous: false, options: null, assumed: null, derived: true };
  // 7. type (finished after the category is known)
  r.type = dir.type;
  r.strength = dir.strength;
  r.sale = dir.isSale;
  // 8. profit-pot withdrawal, cash or credit
  const fp = nluFree(nluHits(NLU_FROM_PROFIT, s), []);
  if (fp.length && r.type === 'برداشت') { r.fromProfit = true; used.push([fp[0].a, fp[0].b]); }
  const pd = nluPaid(s, used);
  if (pd) { r.paid = pd.paid; used.push([pd.a, pd.b]); }
  if (r.type === 'فروش') {
    nluFree(nluHits(NLU_COST_LABEL, s), dir.used).forEach((h) => used.push([h.a, h.b]));
    nluFree(nluHits(NLU_PROFIT_LABEL, s), dir.used).forEach((h) => used.push([h.a, h.b]));
  }
  // 9. category and scope
  const cat = nluCategory(s, used, ctx.learned);
  if (cat) { r.category = cat.cat; r.categoryGuessed = !!cat.guessed; }
  // «بنزین ۲۰۰ هزار»: every category is an expense (a salary can go either way, so it stays open)
  if (!r.type && cat && (!cat.guessed || cat.learned) && cat.cat !== 'حقوق و دستمزد') { r.type = 'برداشت'; r.strength = 1.5; }
  r.dirAsk = !r.type;
  // «۵۰۰ هزار خرج کردم»: money spent in general, on no one in particular
  r.spend = r.type === 'برداشت' && !pf.party && !unknown && /(?:^|[^\u0600-\u06ff])(?:خرج|هزینه|مصرف|کارمزد|برداشتم|برداشت کردم|کشیدم|برداشت)(?![\u0600-\u06ff])/.test(s);
  r.typeGuessed = !!r.type && r.type !== 'فروش' && r.strength < 2;
  const w = nluHits(NLU_SCOPE_WORK, s), h2 = nluHits(NLU_SCOPE_HOME, s);
  if (w.length && !h2.length) { r.scope = 'کاری'; w.forEach((x) => used.push([x.a, x.b])); }
  else if (h2.length && !w.length) { r.scope = 'شخصی'; h2.forEach((x) => used.push([x.a, x.b])); }
  // 10. note: «بابت …» first, then whatever words are left
  const partyInfo = { ranges: pf.ranges, unknown };
  const ex = nluNote(s, toks, used, partyInfo);
  if (ex) { r.note = ex.text; r.noteExplicit = true; used.push([ex.a, ex.b]); }
  else {
    const left = nluLeftover(s, toks, used.concat(cat && !cat.guessed ? [] : []));
    if (left.length && left.length <= 5) r.note = nluCleanNote(left);
  }
  if (r.type === 'سود' && r.note && /^(?:بانکی|سپرده|بانک|سپرده بانکی|حساب)$/.test(r.note.trim())) r.note = '';
  // 11. fill in what we found
  if (pf.party) {
    r.party = { id: pf.party.id, name: pf.party.name, score: pf.score, weak: pf.weak, otherCard: pf.otherCard, accountId: pf.party.accountId || null, ambiguous: pf.ambiguous.map((p) => ({ id: p.id, name: p.name })), pronoun: pf.pronoun, prep: pf.prep };
  } else if (unknown) r.newParty = unknown.name;
  if (cardM) r.card = { id: cardM.card.id, explicit: !!cardM.explicit };
  r.spans.party = pf.ranges;
  // 12. how much of a «record» is this?
  r.strong = !!(dir.strength >= 2 || dir.isSale);
  r.hasNumber = !!(r.amount || r.cost || r.profit);
  return r;
}

/* ============================== short answers and small talk ============================== */
const nluSet = (str) => new Set(str.split(' '));
const NLU_YES_S = nluSet('بله بلی آره اره آری اوهوم اهوم اوکی اوکیه ok okay باشه درسته درست صحیح صحیحه تایید ثبت ثبتش بزن بزنش حتما همینه همین دقیقا انجام انجامش بریم بفرما قبول موافقم عالیه خوبه تمام');
const NLU_YES_T = nluSet('کن کنم میکنم می کنم بده لطفا ممنون مرسی دیگه هم شد شود عزیزم عزیز رو را ش شو دستت درد نکنه');
const NLU_NO_S = nluSet('نه نخیر خیر لغو انصراف بیخیال بیخیالش ولش ول نمیخوام نمیخواد منصرف کنسل cancel اشتباهه غلطه نکن');
const NLU_NO_T = nluSet('کن رو را ش شو شد شدم بی خیال نمی می خوام خواد خواهم ثبت ممنون مرسی دیگه لطفا نیست درست ای هم اشتباه');
const NLU_CANCEL_W = nluSet('لغو انصراف بیخیال بیخیالش ولش ول کنسل cancel منصرف نکن نمیخوام نمیخواد');
const NLU_GREET_S = nluSet('سلام درود های hi hello هی خوبی خوبید چطوری چطورید بخیر علیکم');
const NLU_GREET_T = nluSet('دستیار دفتر عزیز جان حالت چطوره شما احوال صبح ظهر عصر شب وقت خوبه ممنون دوست من تو');
const NLU_THANKS_S = nluSet('ممنون ممنونم ممنونتم ممنونیم مرسی مرسیی مرسیم مچکر مچکرم متشکر متشکرم سپاس سپاسگزارم تشکر thanks thx ایول آفرین قربانت دمت دستت دستتون خدا');
const NLU_THANKS_T = nluSet('خیلی عالی بود گرم درد نکنه عزیز جان لطف داری دم دست شما رو دردنکنه ازت از کمکت کمکتون کمک زحمتت زحماتت زحمات لطفت لطفتون بابت همه چیز چی این راهنمایی راهنماییت جواب جوابت خوب خوبه بده قوت عالیه دوست دستیار');
const NLU_BYE_S = nluSet('خداحافظ فعلا بای bye خدانگهدار');
const NLU_HELP = nluRx('کمک|راهنما|راهنمایی|help|چی کار میتونی بکنی|چی کار می تونی بکنی|چه کار میتونی بکنی|چه کارهایی میتونی بکنی|چه کارایی میتونی بکنی|چی کارا میتونی بکنی|چی کار میکنی|چه کار میکنی|چه کاری میتونی|چی کار بلدی|چه کاری بلدی|چیکار میتونی بکنی|چه کارهایی بلدی|چه کارایی بلدی|چه کاری از تو برمیاد|قابلیت ها|قابلیتها|امکانات|چی بلدی|چیا بلدی|چطور کار میکنی|چطوری کار میکنی|تو کی هستی|تو چیکاره ای|دستورات|چه دستوراتی|چی میتونم بگم|چی بپرسم|چی بنویسم', 'g');
const NLU_WHO = nluPat('اسمت چیه|اسم تو چیه|اسمت رو بگو|اسمتون چیه|کی ساختت|کی تو رو ساخته|کی تو رو ساخت|تو رباتی|تو آدمی|تو کی ای|شما کی هستید|چی هستی|تو چی هستی');
const NLU_TIRED = nluRx('خسته نباشی|خسته نباشید|خسته نباشین', 'g');
const NLU_HOWRU = nluPat('حالت چطوره|حال شما چطوره|حالتون چطوره|احوالت|احوال شما|چه خبر');
const NLU_ASK = nluPat('ببخشید|سوال دارم|یه سوال داشتم|یک سوال داشتم|میخوام بپرسم|یه چیزی بپرسم|یه چیزی میخوام بپرسم|میشه بپرسم|چیزی بپرسم');
function nluOnly(toks, strong, tail) {
  const w = toks.filter((t) => t.k === 'w' || t.k === 'l');
  if (!w.length || w.length > 5 || toks.some((t) => t.k === 'd')) return false;
  return w.every((t) => strong.has(t.t) || tail.has(t.t)) && w.some((t) => strong.has(t.t));
}
// The whole message is «yes», «no», «hello», «thanks», «help»…
function nluSocial(s, toks) {
  const words = toks.filter((t) => t.k === 'w' || t.k === 'l');
  if (nluOnly(toks, NLU_YES_S, NLU_YES_T)) return { intent: 'yes' };
  if (nluOnly(toks, NLU_NO_S, NLU_NO_T) || (words.length === 2 && words[0].t === 'بی' && words[1].t === 'خیال')) return { intent: 'no', cancel: words.some((t) => NLU_CANCEL_W.has(t.t)) };
  if (nluOnly(toks, NLU_GREET_S, NLU_GREET_T) || (words.length <= 3 && /^(?:صبح|ظهر|عصر|شب|وقت)$/.test((words[0] || {}).t || '') && words.some((t) => t.t === 'بخیر'))) return { intent: 'greet', night: /شب/.test(s) };
  if (nluOnly(toks, NLU_THANKS_S, NLU_THANKS_T)) return { intent: 'thanks' };
  if (words.length <= 5 && nluTest(NLU_TIRED, s)) return { intent: 'greet', variant: 'tired' };
  if (words.length <= 6 && nluTest(NLU_HOWRU, s)) return { intent: 'greet', variant: 'howareyou' };
  if (words.length <= 6 && nluTest(NLU_WHO, s)) return { intent: 'smalltalk', kind: 'who' };
  if (words.length <= 6 && !toks.some((t) => t.k === 'd') && nluTest(NLU_ASK, s)) return { intent: 'smalltalk', kind: 'ask' };
  if (nluOnly(toks, NLU_BYE_S, NLU_GREET_T)) return { intent: 'bye' };
  if (words.length <= 8 && (nluTest(NLU_HELP, s) || /^[?؟]+$/.test(s.trim()))) return { intent: 'help' };
  return null;
}
// A pasted bank SMS (needs sms.js): an amount plus the balance, a bank or an account, or several lines
function nluIsSms(raw) {
  const t = String(raw || '');
  if (t.length < 25 || typeof smsParse !== 'function') return false;
  const p = smsParse(t);
  if (p.otp || !p.amount) return false;
  const lines = t.split(/\n/).filter((x) => x.trim()).length;
  // real bank messages carry a balance, an account or a card number; a single line that only names a bank («با کارت سامان ۳۰۰ هزار خرید کردم») is a sentence
  if (p.balance != null || !!p.accNo || !!p.cardLast4) return true;
  return lines >= 2 && (!!p.bank || p.confidence >= 0.5);
}

/* ============================== commands ============================== */
const NLU_UNDO = nluRx('برگردون|برگردان|برگردونش|برگردانش|بازگردانی|بازگردان|آنتو|undo|پشیمون شدم|پشیمان شدم|برش گردون|ثبتش رو برگردون', 'g');
const NLU_REPEAT = nluRx('همین رو دوباره|همینو دوباره|دوباره همین|دوباره|تکرارش کن|تکرار کن|تکرار|مثل قبل|مثل قبلی|مثل همون|مثل دفعه قبل|همونو|همون رو|همون قبلی|یه بار دیگه|یک بار دیگه|بازم|باز هم|باز همون|همین طور|همینطور', 'g');
const NLU_DELETE = nluRx('پاک کن|پاکش کن|پاک کنید|حذف کن|حذفش کن|حذف کنید|پاک شود|پاک بشه|حذف شود|حذف بشه|از بین ببر|بردار|حذف|پاک|پاکش|حذفش|دیلیت|delete', 'g');
const NLU_EDIT_VERB = nluRx('کن|بکن|بشه|بشود|باشه|باشد|بده|بذار|بزار|بگذار|بنویس|عوض کن|تغییر بده|درست کن|اصلاح کن|ویرایش کن|بزن|کنید|بکنید|بشید|بشو|بذارید|بگذارید|قرار بده|بنویسید|بگیر|بذاریم|بزنید', 'g');
const NLU_EDIT_FIELDS = [
  ['cost', nluRx('قیمت خرید|قیمت خریدش|قیمت تمام شده|خریدش|بهای تمام شده', 'g')],
  ['amount', nluRx('مبلغ|مبلغش|مبلغه|قیمت|قیمتش|عدد|عددش|مقدار|مقدارش|پولش|رقم|رقمش', 'g')],
  ['date', nluRx('تاریخ|تاریخش|تاریخه|روزش|روز', 'g')],
  ['party', nluRx('طرف حساب|طرف حسابش|طرف|اسم|اسمش|نام|نامش|مشتری|مشتریش|فروشنده|خریدار', 'g')],
  ['note', nluRx('یادداشت|یادداشتش|توضیح|توضیحات|توضیحش|شرح|عنوان|عنوانش|بابت', 'g')],
  ['category', nluRx('دسته|دسته اش|دسته بندی|دسته بندیش|کتگوری|گروه', 'g')],
  ['type', nluRx('نوع|نوعش', 'g')],
  ['card', nluRx('کارت|کارتش|حسابش', 'g')]
];
const NLU_CORRECT = nluRx('اشتباه شد|اشتباه کردم|اشتباه زدم|اشتباهی زدم|اشتباه بود|اشتباهه|اشتباه|غلطه|غلط شد|غلط|نه|نخیر|منظورم|منظور من|درستش|بجاش|به جاش|بجای|به جای|عوضش کن|درستش کن|یعنی', 'g');
const NLU_LAST_REF = nluRx('آخری|آخرین|قبلی|همین|این|اون|آخر|پیشین|اخیر|همینو|اونو|همون', 'g');
const NLU_SETTLE = nluRx('تسویه|صاف|صافه|صاف کن|صاف شد|صاف کردم|حساب رو صاف|حسابمون صاف|حساب کتاب', 'g');
const NLU_NAV_VERB = nluRx('نشونم بده|نشونم بدید|نشون بدید|نشان بدهید|نمایش بدید|ببر منو|منو ببر|برگرد به|برگرد|برو|برم|بریم|ببر|ببرم|باز کن|بازش کن|باز کنید|نشون بده|نشان بده|نمایش بده|بیار|صفحه|برو به|برو توی|برو تو|ببرمش|کن|بذار', 'g');
const NLU_NAV = [
  ['home', nluRx('صفحه اصلی|صفحه ی اصلی|صفحه اول|خانه|خونه|هوم|home', 'g')],
  ['tx', nluRx('تراکنشا|تراکنش ها|تراکنشها|لیست تراکنش|لیست تراکنش ها|تاریخچه|همه تراکنش ها|تراکنش', 'g')],
  ['report', nluRx('گزارشا|گزارش ها|گزارشها|صفحه گزارش|گزارش کامل|بخش گزارش|گزارش|نمودار', 'g')],
  ['people', nluRx('طرف حساب ها|طرف حسابها|اشخاص|مشتری ها|مشتریان|لیست طرف حساب|طرف حساب', 'g')],
  ['profit', nluRx('صندوق سود|صفحه سود|سود من|صندوق', 'g')],
  ['settings', nluRx('تنظیمات|ستینگ|تنظیم', 'g')],
  ['profile', nluRx('پروفایل|حساب کاربری|اطلاعات کاربری', 'g')],
  ['notifications', nluRx('اعلان ها|اعلانها|نوتیفیکیشن|اعلانات', 'g')],
  ['accounts', nluRx('کارتا|حسابا|کارت ها|کارتها|حساب های بانکی|حسابها|حساب ها|بانک ها', 'g')]
];
const NLU_NEW_VERB = nluPat('ثبت کن|ثبت کنم|ثبت کنیم|ثبت|اضافه کن|اضافه کنم|وارد کن|وارد کنم|بنویس|بزن|میخوام|می خوام|میخواستم|بذار|بزار|ایجاد کن');
const NLU_DEBTNOTE = nluPat('بدهکارم|بدهکار هستم|بدهکار شدم|بدهکار شدیم|طلبکارم|طلبکار شدم|بدهکاره|بدهکارن|بدهکارند|بدهی داره|بدهی دارم|طلب دارم|طلب داره|بهم بدهکار|به من بدهکار|ازم طلب داره');
const NLU_CARD_VERB = nluRx('برو|برو روی|برو رو|انتخاب کن|انتخابش کن|سوییچ کن|سوئیچ کن|عوض کن|تغییر بده|کار کنیم|باز کن|فعال کن|روی|بذار|بزن|بریم|انتخاب', 'g');
const NLU_THEME_KEY = nluRx('تم|حالت|مود|رنگ برنامه|رنگ|ظاهر|دارک|لایت|dark|light', 'g');
const NLU_THEME_DARK = nluRx('تاریک|دارک|dark|شبانه|شب|سیاه|مشکی', 'g');
const NLU_THEME_LIGHT = nluRx('روشن|لایت|light|روز|روزانه|سفید', 'g');
const NLU_THEME_TOGGLE = nluRx('عوض|تغییر|وارونه|سوییچ|سوئیچ|برعکس', 'g');
const NLU_CURRENCY = nluPat('(?:(?:به|با|بر حسب|بر اساس|واحد) )?(ریال|تومان|تومن) (?:نشون بده|نمایش بده|نمایش|کن|بزن|بشه|باشه|تبدیل کن|عوض کن|نشان بده|بشود)|واحد (?:پول|مبلغ)|(?:تبدیل|عوض) (?:کن )?به (ریال|تومان)');
const NLU_BACKUP = nluRx('پشتیبان|بکاپ|بک آپ|backup|ذخیره فایل|فایل پشتیبان|خروجی بگیر|بکاپ بگیر', 'g');
// What the user wants to change on an existing entry: {field, ...}
function nluEditField(s, rec) {
  const hits = [];
  NLU_EDIT_FIELDS.forEach((f) => nluHits(f[1], s).forEach((h) => hits.push({ field: f[0], a: h.a, b: h.b, t: h.t })));
  hits.sort((x, y) => (y.b - y.a) - (x.b - x.a) || x.a - y.a);
  const seen = [];
  const keep = hits.filter((h) => {
    // «از طرف مریم», «به نام علی»: a preposition in front means the word is part of a sentence about money, not a field to change
    if (h.field === 'party' && /^(?:طرف|اسم|نام|مشتری|فروشنده|خریدار)$/.test(h.t) && /(?:^|\s)(?:از|به|با|برای|توسط)\s+$/.test(s.slice(0, h.a))) return false;
    if (nluOverlaps(h.a, h.b, seen)) return false; seen.push([h.a, h.b]); return true;
  });
  return keep;
}
// Everything a command sentence can be. rec = nluRecord result of the same sentence.
function nluCommand(s, toks, ctx, rec, raw) {
  const words = toks.filter((t) => t.k === 'w' || t.k === 'l');
  const hasNum = rec.hasNumber;
  const short = words.length <= 7;
  // undo the last save
  if (!hasNum && short && nluHits(NLU_UNDO, s).length) return { intent: 'undo' };
  // delete
  const del = nluHits(NLU_DELETE, s);
  if (del.length && !(hasNum && rec.strong && !nluHits(NLU_LAST_REF, s).length)) {
    return { intent: 'delete', last: !rec.party && !rec.newParty && !hasNum && !rec.date, party: rec.party, amount: rec.amount, type: rec.type && !rec.typeGuessed ? rec.type : null, date: rec.date, category: rec.category, all: /همه|تمام/.test(s) };
  }
  // «تسویه»: settle up with a party
  if (!hasNum && nluHits(NLU_SETTLE, s).length) return { intent: 'settle', party: rec.party, newParty: rec.newParty };
  // change a field of the last entry: «مبلغش رو ۳ میلیون کن», «تاریخش دیروز باشه»
  const fields = nluEditField(s, rec);
  const editVerb = nluHits(NLU_EDIT_VERB, s).length > 0;
  const correct = nluHits(NLU_CORRECT, s).length > 0;
  const changeVerb = /(?:^|[^\u0600-\u06ff])(?:عوض|تغییر|اصلاح|ویرایش|درست)/.test(s);
  if (fields.length && editVerb && (rec.hasNumber || rec.date || rec.party || rec.newParty || rec.category || changeVerb || fields.some((f) => f.field === 'note' || f.field === 'type'))) {
    return { intent: 'edit', fields, rec };
  }
  // «آخری رو ۷۰۰ هزار کن»: the last entry, a new amount and an edit verb, no field named
  if (!fields.length && editVerb && rec.amount && !rec.party && !rec.newParty && !rec.strong && /(?:^|[^\u0600-\u06ff])(?:آخری|قبلی|آخرین|همین)(?![\u0600-\u06ff])/.test(s)) return { intent: 'edit', fields: [{ field: 'amount' }], rec };
  // «یه فروش ثبت کن»: start an entry with nothing said yet
  if (!hasNum) {
    const typeNoun = /(?:^|[^\u0600-\u06ff])(تراکنش|واریز|برداشت|فروش|هزینه|خرج|سود|دریافتی|پرداختی|دریافت|پرداخت)(?![\u0600-\u06ff])/.exec(s);
    const startVerb = nluTest(NLU_NEW_VERB, s);
    if (typeNoun && (startVerb || /جدید/.test(s)) && !nluHits(Q_REPORT, s).length && !nluHits(NLU_QWORD, s).length) {
      if (/چطور|چگونه|چجوری/.test(s)) return { intent: 'help', topic: 'record' };
      const map = { 'واریز': 'واریز', 'دریافتی': 'واریز', 'دریافت': 'واریز', 'برداشت': 'برداشت', 'هزینه': 'برداشت', 'خرج': 'برداشت', 'پرداختی': 'برداشت', 'پرداخت': 'برداشت', 'فروش': 'فروش', 'سود': 'سود' };
      return { intent: 'new', type: map[typeNoun[1]] || null };
    }
  }
  // «به علی ۲ میلیون بدهکارم»: a debt is not a movement of money
  if (hasNum && !nluHits(NLU_QWORD, s).length && !/[?؟]/.test(s) && nluTest(NLU_DEBTNOTE, s) && !nluHits(NLU_OUT1, s).length && !nluHits(NLU_IN1, s).length && !nluHits(NLU_GIVE3, s).length && !nluHits(NLU_GET3, s).length) return { intent: 'debtnote', rec };
  // navigation
  if (!hasNum && !nluPeriod(s, ctx.today || jToday())) {
    const navVerb = nluHits(NLU_NAV_VERB, s).length > 0;
    if (navVerb) {
      // a party's page: «حساب علی رو باز کن»
      if (rec.party && !rec.party.otherCard && /باز|نشون|نمایش|نشان|برو|ببر|صفحه/.test(s) && !/(چقدر|بدهکار|طلب|مانده|موجودی)/.test(s)) return { intent: 'nav', to: 'person', party: rec.party };
      for (let i = 0; i < NLU_NAV.length; i++) if (nluTest(NLU_NAV[i][1], s) && !/(چقدر|چند|مقایسه)/.test(s) && !(NLU_NAV[i][0] === 'tx' && /(?:آخرین|آخری|اخیر|جدیدترین|تای آخر)/.test(s))) return { intent: 'nav', to: NLU_NAV[i][0] };
    }
  }
  // switch card
  if (!hasNum && rec.card && !rec.party && !rec.newParty && !nluHits(Q_BAL, s).length && !nluHits(NLU_QWORD, s).length && !nluHits(Q_LIST, s).length && (nluHits(NLU_CARD_VERB, s).length || words.length <= 3)) return { intent: 'card', card: rec.card };
  // theme / currency / backup
  if (!hasNum) {
    const themeKey = nluHits(NLU_THEME_KEY, s).length > 0, dk = nluHits(NLU_THEME_DARK, s).length > 0, lt = nluHits(NLU_THEME_LIGHT, s).length > 0;
    if (themeKey && dk && !lt) return { intent: 'theme', value: 'dark' };
    if (themeKey && lt && !dk) return { intent: 'theme', value: 'light' };
    if (themeKey && nluHits(NLU_THEME_TOGGLE, s).length) return { intent: 'theme', value: 'toggle' };
    const cm = NLU_CURRENCY.exec(s); NLU_CURRENCY.lastIndex = 0;
    if (cm && !/(چقدر|بدهکار)/.test(s)) return { intent: 'currency', value: /ریال/.test(cm[0]) ? 'ریال' : /توم/.test(cm[0]) ? 'تومان' : 'toggle' };
    if (nluHits(NLU_BACKUP, s).length) return { intent: 'backup' };
  }
  // repeat the last entry (with a new date or party if given)
  if (!hasNum && nluHits(NLU_REPEAT, s).length) return { intent: 'repeat', rec };
  return null;
}

/* ============================== questions ============================== */
const NLU_QWORD = nluRx('چقدر|چقدره|چقدرم|چند|چنده|چندتا|چند تا|کی|کیا|کیه|کدوم|کدام|کجا|کجاست|چیه|چیست|چطوره|چطور|چجوریه|آیا|مگه|چه کسی|چه کسانی|چه کسایی|چه مقدار|چه قدر|چیا|چی', 'g');
const NLU_SHOW = nluRx('بگو|بگین|بگید|نشون بده|نشونم بده|نشان بده|نمایش بده|نمایش|ببینم|ببینیم|بیار|چک کن|بررسی کن|محاسبه کن|جمع بزن|لیست کن|لیست|فهرست', 'g');
const Q_PAYABLES = nluPat('بدهیا|به (?:کی|کیا|کدوم|چه کسی|چه کسانی|چه کسایی) بدهکار(?:م| هستم| ام)|به (?:کی|کیا|کدوم) بدهکار|بدهکارم|بدهی ها|بدهی هام|بدهی هایم|بدهیهام|بدهیام|بدهیم|بدهی|طلبکارها|طلبکارا|طلبکاران|طلبکارام|طلبکار|(?:کی )?(?:از من|ازم) طلب داره|کی طلب داره|چقدر بدهکارم|چقدر باید بدم|چقدر باید پرداخت کنم');
const Q_RECEIVABLES = nluPat('طلبا|بدهکارها|بدهکارا|بدهکاران|بدهکارام|بدهکارهام|بدهکار هام|کی(?:ا|ها| ها)? (?:به من |بهم |بمن )?بدهکار(?:ه|ن|ند)|چه کسانی بدهکارند|چه کسایی بدهکارن|طلب ها|طلب هام|طلب هایم|طلبها|طلبام|طلبم|از کی طلب دارم|چقدر طلب دارم|چقدر باید بگیرم|مطالبات|بدهکار|طلب');
const Q_BAL = nluPat('چقدر (?:پول |پولی )?(?:دارم|داره|دارد|مونده|مانده|موجوده|موجود دارم|موجود هست|توشه|توش هست|توش مونده|تو حسابمه|توی حسابمه|تو کارتمه|توی کارتمه|تو حساب دارم|توی حساب دارم|تو حسابه|توی حسابه|تو کارته|توی کارته)|(?:پولم|حسابم|کارتم|موجودی|مانده|بالانس|تراز) چقدره|موجودی|مانده|بالانس|تراز|مقدار پول');
const Q_REPORT = nluRx('گزارش|خلاصه|بیلان|صورت سود و زیان|وضعیت مالی|وضعیت ماه|عملکرد|آمار|وضعیت', 'g');
const Q_TOPCAT = nluPat('بیشترین (?:هزینه|خرج)|بیشتر(?: پولم| پول)?(?: رو| را)? کجا|کجا(?: بیشتر)? خرج|خرج ?هام بر اساس دسته|هزینه ها به تفکیک|به تفکیک دسته|دسته بندی هزینه|بیشترین دسته|توی چی بیشتر خرج|تو چی بیشتر خرج|چی بیشتر خرج|پولم کجا رفت|پول ?هام کجا رفت|کجا رفت');
const Q_TOPPARTY = nluPat('(?:کدوم|کدام|کی) (?:مشتری |طرف حساب |کس )?بیشتر (?:بدهکاره|بدهکارن|بدهکارند|بدهی داره|بدهکار)|بیشتر (?:از همه )?بدهکار(?:ه|ن|ند)|بیشتر(?:ین)? (?:به|از) کی|بهترین مشتری|بزرگترین مشتری|بیشترین مشتری|مشتری برتر|بیشترین فروش به|بیشترین بدهکار|بیشترین بدهی|بیشترین طلب|بیشترین طرف حساب|با کی بیشتر');
const Q_COMPARE = nluPat('مقایسه|نسبت به (?:ماه|هفته|سال) (?:قبل|پیش|گذشته)|با (?:ماه|هفته) (?:قبل|پیش|گذشته)|بیشتر شده|کمتر شده|فرق داره|تفاوت|چقدر تغییر');
const Q_LIST = nluPat('(?:واریز|برداشت|خرید|فروش|خرج|هزینه|پرداخت|سود|دریافت|تراکنش) (?:ها|های|هایی)|لیست|فهرست|تراکنش ها|تراکنشها|تراکنش|آخرین|آخری|اخیر|چند تای آخر|همه (?:واریز|برداشت|خرید|فروش|خرج)(?: ها)?|واریز ها|برداشت ها|خرید ها|فروش ها|خرج ها|واریزها|برداشتها|خریدها|فروشها|خرجها|سودها|سود ها');
const Q_COUNT = nluPat('چند (?:تا )?(?:تراکنش|فروش|واریز|برداشت|خرید)');
const Q_STATEMENT = nluPat('صورت ?حساب|ریز حساب|ریز تراکنش ها|ریز تراکنش|ریز ');
const Q_POT = nluPat('صندوق سود|سودم چقدره|سود من|چقدر سود دارم|سود قابل برداشت|چقدر میتونم از سود برداشت کنم|سود چقدر شد|سودم');
const Q_CARDS = nluPat('کارت ها|کارتها|حساب ها|حسابها|کارتام|کارت هام|چند تا کارت|کارت هایم|لیست کارت|چه کارتی دارم|کارتام چیه');
const Q_EXP = nluRx('خرج هام|خرجام|هزینه هام|خرج کردم|هزینه کردم|پرداخت کردم|برداشت کردم|هزینه ها|مخارج|پرداختی|خرجی|هزینه|خرج|پرداخت|برداشت|خریدم|خرید|دادم|بردم', 'g');
const Q_INC = nluRx('درآمدم|درآمد|دریافتی ها|دریافتی|واریزی ها|واریزی|دریافت کردم|وصولی|وصول|ورودی|گرفتم|واریز', 'g');
const Q_SALE = nluRx('فروش ها|فروشها|فروختم|فروش', 'g');
const Q_PROFIT = nluRx('سود کردم|سودم|منفعت|بازده|سود', 'g');
const NLU_LIST_WORD = nluRx('لیست|فهرست|تراکنش ها|تراکنشها|تراکنش|آخرین|آخری', 'g');
const NLU_LIST_TYPE = [['واریز', nluRx('واریز ها|واریز های|دریافت ها|دریافت های|واریزها|واریزی ها|دریافتی ها|دریافتی|واریز|دریافت', 'g')], ['برداشت', nluRx('برداشت های|خرید های|خرج های|هزینه های|پرداخت ها|پرداخت های|برداشت ها|برداشتها|خرید ها|خریدها|خرج ها|خرجها|هزینه ها|پرداختی ها|برداشت|خرید|خرج|هزینه|پرداخت', 'g')], ['فروش', nluRx('فروش های|فروش ها|فروشها|فروش', 'g')], ['سود', nluRx('سود های|سودها|سود ها|سود', 'g')]];
const NLU_MIN_RX = nluPat('بالای|بالاتر از|بیشتر از|بیش از|بزرگتر از|بزرگ تر از');
const NLU_MAX_RX = nluPat('زیر|پایین تر از|کمتر از|کم تر از|کوچکتر از|کوچک تر از');
const NLU_PAST1 = nluRx('دادم|گرفتم|خرج کردم|هزینه کردم|فروختم|پرداخت کردم|دریافت کردم|خریدم|برداشت کردم|واریز کردم|ریختم|فرستادم|بردم', 'g');
// A question about the books: {intent:'query', q, ...}. rec = nluRecord of the same sentence.
function nluQuery(s, toks, ctx, rec) {
  const T = ctx.today || jToday();
  const qmark = /[?؟]/.test(s);
  const has = (rx) => nluHits(rx, s).length > 0;
  const qword = has(NLU_QWORD);
  const show = has(NLU_SHOW);
  const questionish = qmark || qword || show;
  const words0 = toks.filter((t) => t.k === 'w').length;
  const kind0 = (() => (has(Q_PROFIT) || has(Q_SALE) || has(Q_INC) || has(Q_EXP)))();
  const periodNow = nluPeriod(s, T);
  // «سود ماه قبل», «درآمد امروز»: a kind of money and a time, nothing else
  if (!rec.hasNumber && periodNow && kind0 && words0 <= 6 && !has(Q_LIST) && !has(NLU_NEW_VERB)) return Object.assign({ intent: 'query', period: periodNow, rec }, { q: 'sum', kind: (has(Q_PROFIT) && !has(Q_SALE)) ? 'profit' : has(Q_SALE) ? 'sale' : has(Q_INC) ? 'income' : 'expense', category: rec.category });
  const qnoun = has(Q_BAL) || has(Q_PAYABLES) || has(Q_RECEIVABLES) || has(Q_REPORT) || has(Q_TOPCAT) || has(Q_TOPPARTY) || has(Q_COMPARE) || has(Q_POT) || has(Q_CARDS) || has(Q_LIST) || has(Q_COUNT) || has(Q_STATEMENT);
  // «۵۰۰ هزار از علی گرفتم» is an entry, even with a stray «کی» in it
  if (rec.hasNumber && rec.strong && !qmark && !show) return null;
  if (!questionish && !qnoun) return null;
  if (!questionish && rec.hasNumber && !has(Q_LIST)) return null;
  const period = nluPeriod(s, T);
  const base = { intent: 'query', period, rec };
  const party = rec.party;
  const kindOf = () => {
    if (has(Q_PROFIT) && !has(Q_SALE)) return 'profit';
    if (has(Q_SALE)) return 'sale';
    const e = nluHits(Q_EXP, s), i = nluHits(Q_INC, s);
    if (e.length && i.length) return e[0].a < i[0].a ? 'expense' : 'income';
    if (i.length) return 'income';
    return e.length ? 'expense' : null;
  };
  if (party && has(Q_STATEMENT)) return Object.assign(base, { q: 'statement', party });
  if (has(Q_PAYABLES) && !party) return Object.assign(base, { q: 'payables' });
  if (has(Q_RECEIVABLES) && !party && !has(Q_REPORT)) return Object.assign(base, { q: 'receivables' });
  if (has(Q_POT) && !has(Q_LIST)) return Object.assign(base, { q: 'pot' });
  if (has(Q_COMPARE)) return Object.assign(base, { q: 'compare', kind: kindOf() });
  if (has(Q_TOPPARTY)) return Object.assign(base, { q: 'top_party', kind: has(Q_SALE) ? 'sale' : /بدهکار|بدهی|طلب/.test(s) ? 'debt' : has(Q_INC) ? 'income' : 'expense' });
  if (has(Q_TOPCAT)) return Object.assign(base, { q: 'top_cat' });
  if (has(Q_CARDS) && !rec.card && !party && !has(Q_BAL)) return Object.assign(base, { q: 'cards' });
  if (party) {
    const past = has(NLU_PAST1) || (qword && (has(Q_EXP) || has(Q_INC) || has(Q_SALE)) && !/بدهکار|طلب|مانده|موجودی|حساب|وضعیت/.test(s));
    if (has(Q_LIST) && !/بدهکار|طلب|مانده|چقدر/.test(s)) return Object.assign(base, { q: 'list', party, limit: 8 });
    if (past) return Object.assign(base, { q: 'sum', kind: kindOf() || 'expense', party });
    return Object.assign(base, { q: 'party', party });
  }
  if (has(Q_REPORT) && !has(Q_LIST) && !has(Q_BAL)) return Object.assign(base, { q: 'report' });
  if (has(Q_BAL) || (qword && /پول|پولی|موجودی/.test(s) && /دارم|داره|دارد|دارین|مونده|مانده|موجوده|موجود|هست|توشه/.test(s)) || (rec.card && !rec.hasNumber && !has(NLU_PAST1) && !has(Q_LIST) && !has(Q_REPORT) && !has(Q_EXP) && !has(Q_INC) && !has(Q_SALE) && !has(Q_PROFIT) && /(?:چقدر|چقدره|چند|چنده|موجود|مانده)/.test(s))) return Object.assign(base, { q: 'balance', card: rec.card ? rec.card.id : /همه|مجموع|کل|جمع/.test(s) ? 'all' : null });
  if (has(Q_COUNT)) return Object.assign(base, { q: 'count', kind: kindOf() });
  if (kindOf() && /چقدر|چه مقدار|چه قدر/.test(s) && !has(NLU_LIST_WORD)) return Object.assign(base, { q: 'sum', kind: kindOf(), category: rec.category });
  if (has(Q_LIST) || (show && (rec.category || rec.note))) {
    let type = null;
    NLU_LIST_TYPE.forEach((x) => { if (!type && has(x[1])) type = x[0]; });
    const out = Object.assign(base, { q: 'list', type, category: rec.category, text: rec.category ? '' : rec.note });
    let limit = /آخری(?![؀-ۿ])/.test(s) ? 1 : null;
    const cnt = /([\d؀-ۿ]+)\s*تا(?![؀-ۿ])/.exec(s);
    if (cnt) { const n = nluCount(cnt[1]); if (n && n <= 50) limit = n; }
    out.limit = limit || 5;
    if (rec.amount && has(NLU_MIN_RX)) out.min = rec.amount.value;
    else if (rec.amount && has(NLU_MAX_RX)) out.max = rec.amount.value;
    if (rec.amount) out.rec = Object.assign({}, rec, { amount: null });
    NLU_MIN_RX.lastIndex = 0; NLU_MAX_RX.lastIndex = 0;
    return out;
  }
  const kind = kindOf();
  if (kind && (qword || show || qmark)) return Object.assign(base, { q: 'sum', kind, category: rec.category, text: rec.category ? '' : '' });
  if (has(Q_REPORT) || (period && (qword || qmark))) return Object.assign(base, { q: 'report' });
  if (period && show) return Object.assign(base, { q: 'report' });
  return null;
}

/* ============================== money moved between the person's own cards ============================== */
const NLU_TRANSFER_VERB = nluPat('منتقل|انتقال|جابجا|جابه جا|کارت به کارت|ریختم|ریختیم|واریز کردم|واریز کردیم|واریز زدم|فرستادم|حواله');
// «۲ میلیون از ملت به سامان منتقل کردم» → {intent:'transfer', from, to, amount}
function nluTransfer(s, toks, ctx, rec) {
  if ((ctx.cards || []).length < 2 || !rec.amount || rec.party) return null;
  const c1 = nluFindCard(s, toks, ctx, [], []);
  if (!c1) return null;
  const c2 = nluFindCard(s, toks, ctx, [[c1.a, c1.b]], []);
  if (!c2 || c2.card.id === c1.card.id) return null;
  const first = c1.a <= c2.a ? c1 : c2, second = first === c1 ? c2 : c1;
  // a name nobody has is fine only when it is just one of the two bank names (the record parser may take «ملت» for a person)
  if (rec.newParty) {
    const nf = nluFold(rec.newParty);
    if (![c1, c2].some((c) => { const w = nluFold(s.slice(c.a, c.b)); return w.indexOf(nf) >= 0 || nf.indexOf(w) >= 0; })) return null;
  }
  const prevWord = (c) => { const m = /(\S+)\s*$/.exec(s.slice(0, c.a)); return m ? m[1] : ''; };
  const isTo = (c) => /^(?:به|توی|تو|روی)$/.test(prevWord(c));
  const isFrom = (c) => prevWord(c) === 'از';
  const swap = (isTo(first) || isFrom(second)) && !(isFrom(first) || isTo(second));
  const from = swap ? second : first, to = swap ? first : second;
  if (!nluTest(NLU_TRANSFER_VERB, s) && !(isFrom(from) && isTo(to))) return null;
  return { intent: 'transfer', from: from.card.id, to: to.card.id, amount: rec.amount, date: rec.date, rec };
}

/* ============================== several entries in one message ============================== */
const NLU_SEP_WORDS = new Set(['و', 'بعد', 'بعدش', 'بعدشم', 'سپس', 'همچنین', 'ضمنا', 'ضمناً']);
// «۵۰۰ هزار از علی گرفتم و ۲ میلیون به رضا دادم» → two clauses. Cuts fall on commas, new lines and «و», never inside a number.
function nluSplitClauses(s, toks) {
  const nums = nluNumbers(s, toks);
  const inNum = (i) => nums.some((n) => i >= n.start && i < n.end);
  const cuts = [];
  for (let i = 0; i < s.length; i++) { const c = s[i]; if ((c === '\n' || c === ';' || c === ',') && !inNum(i)) cuts.push([i, i + 1]); }
  toks.forEach((t) => { if (t.k === 'w' && NLU_SEP_WORDS.has(t.t) && !inNum(t.i)) cuts.push([t.i, t.j]); });
  cuts.sort((x, y) => x[0] - y[0]);
  const segs = [];
  let from = 0;
  cuts.forEach((c) => { if (c[0] > from) segs.push([from, c[0]]); from = c[1]; });
  if (from < s.length) segs.push([from, s.length]);
  const hasAmt = (a, b) => {
    const part = s.slice(a, b);
    if (!part.trim()) return false;
    const d = nluDate(part, { jy: 1405, jm: 1, jd: 1 });
    const t2 = nluTokens(part);
    return !!nluAmount(part, t2, d ? [[d.a, d.b]] : []);
  };
  const clauses = [];
  segs.forEach((sg) => {
    const cur = clauses[clauses.length - 1];
    if (cur && !(hasAmt(cur[0], cur[1]) && hasAmt(sg[0], sg[1]))) cur[1] = sg[1];
    else clauses.push([sg[0], sg[1]]);
  });
  return clauses.map((c) => ({ a: c[0], b: c[1], text: s.slice(c[0], c[1]).trim() })).filter((c) => c.text);
}

/* ============================== the whole message ============================== */
// ctx: {today, parties, others, cards, currency, slang, learned, lastParty, hasLast, draft}
// Returns {intent, ...}: yes no greet thanks bye help sms undo repeat delete settle edit nav card theme currency backup query record patch unknown
function nluParse(text, ctx) {
  ctx = ctx || {};
  const raw = String(text == null ? '' : text);
  // anything longer than a few sentences is read from its first part only (a pasted bank SMS is checked whole)
  const s = nluPrep(raw.length > 1200 ? raw.slice(0, 1200) : raw);
  const toks = nluTokens(s);
  const out = { text: raw, s, intent: 'unknown', items: [] };
  if (!s) return out;
  const soc = nluSocial(s, toks);
  if (soc) return Object.assign(out, soc);
  if (nluIsSms(raw)) { out.intent = 'sms'; return out; }
  const rec = nluRecord(s, toks, ctx);
  const first = toks.find((t) => t.k === 'w');
  const neg = !!(first && /^(?:نه|نخیر|خیر|اشتباه|اشتباهه|غلط|غلطه|منظورم|یعنی)$/.test(first.t));
  const cmd = nluCommand(s, toks, ctx, rec, raw);
  if (cmd) return Object.assign(out, cmd, { neg });
  // date small talk («امروز چندمه؟») before the questions about the books
  if (!rec.hasNumber && toks.length <= 6 && nluTest(nluPat('امروز چندمه|امروز چند شنبه|تاریخ امروز|چه روزیه|چه تاریخیه|امروز چه روزیه|امروز چه تاریخیه|چه روزی|چندم ماهه'), s)) { out.intent = 'smalltalk'; out.kind = 'date'; return out; }
  const tr = nluTransfer(s, toks, ctx, rec);
  if (tr) return Object.assign(out, tr);
  const q = nluQuery(s, toks, ctx, rec);
  if (q) return Object.assign(out, q);
  const moneyish = rec.hasNumber && (!(rec.amount && rec.amount.ambiguous && !rec.cost) || rec.strong || rec.party || rec.newParty || rec.category || rec.card);
  const anySlot = moneyish || rec.party || rec.newParty || rec.category || rec.card || rec.paid !== null || rec.type || rec.noteExplicit || (rec.date && !rec.note);
  if (!anySlot) return out;
  // several entries in one sentence
  let items = [rec];
  const otherVerb = nluHits(NLU_OUT1, s).length + nluHits(NLU_IN1, s).length + nluHits(NLU_GIVE3, s).length + nluHits(NLU_GET3, s).length > 0;
  if (rec.amounts >= 2 && (!rec.sale || otherVerb)) {
    const parts = nluSplitClauses(s, toks);
    if (parts.length >= 2) {
      const recs = parts.map((p) => nluRecord(p.text, nluTokens(p.text), ctx));
      if (recs.filter((r) => r.hasNumber).length >= 2) {
        // a clause with no verb of its own takes the neighbour's («از علی ۵۰۰ هزار و از رضا ۲ میلیون گرفتم»)
        recs.forEach((r, i) => {
          if (r.type) return;
          let k = recs.findIndex((x, j) => j > i && x.type && !x.dirAsk);
          if (k < 0) for (let j = i - 1; j >= 0; j--) if (recs[j].type) { k = j; break; }
          if (k >= 0) { r.type = recs[k].type; r.dirAsk = false; r.typeGuessed = false; r.sale = r.sale || recs[k].sale; }
        });
        const dates = recs.map((r) => r.date).filter(Boolean);
        if (dates.length === 1) recs.forEach((r) => { if (!r.date) r.date = dates[0]; });
        const cards = recs.map((r) => r.card).filter(Boolean);
        if (cards.length === 1) recs.forEach((r) => { if (!r.card) r.card = cards[0]; });
        items = recs.filter((r) => r.hasNumber || r.party || r.newParty);
      }
    }
  }
  out.items = items;
  out.rec = items[0];
  out.multi = items.length > 1;
  out.neg = neg;
  out.correct = nluTest(NLU_CORRECT, s);
  out.complete = !!(rec.hasNumber && (rec.strong || rec.sale || rec.category || rec.party || rec.newParty || rec.noteExplicit));
  // a fragment with no verb («دیروز», «طرف حساب رضا باشه», «۳۰۰ هزار») patches a pending entry; a real sentence starts a new one
  out.intent = items.length === 1 && !rec.strong && !rec.sale ? 'patch' : 'record';
  if (out.intent === 'patch' && rec.hasNumber && (rec.party || rec.newParty) && rec.type) out.intent = 'record';
  return out;
}

/* ============================== answers to a question the assistant asked ============================== */
// expect: amount · cost · yesno · party · paid · note · card · date · category · type · choice (ctx.options = labels)
function nluAnswer(text, expect, ctx) {
  ctx = ctx || {};
  const raw = String(text == null ? '' : text);
  const s = nluPrep(raw);
  const toks = nluTokens(s);
  if (!s) return null;
  const yes = nluOnly(toks, NLU_YES_S, NLU_YES_T), no = nluOnly(toks, NLU_NO_S, NLU_NO_T);
  switch (expect) {
    case 'yesno': return yes ? { yes: true } : no ? { yes: false, cancel: toks.some((t) => NLU_CANCEL_W.has(t.t)) } : null;
    case 'amount': case 'cost': {
      if (no && !toks.some((t) => t.k === 'd')) return { no: true, cancel: toks.some((t) => NLU_CANCEL_W.has(t.t)) };
      const d = nluDate(s, ctx.today || jToday());
      const n = nluAmount(s, toks, d && !/\d{4}/.test(s) ? [[d.a, d.b]] : []) || nluAmount(s, toks, []);
      return n ? { amount: nluAmountSlot(n, ctx) } : null;
    }
    case 'paid': {
      const p = nluPaid(s, []);
      if (p) return { paid: p.paid };
      return yes ? { paid: true } : null;
    }
    case 'date': { const d = nluDate(s, ctx.today || jToday()); return d ? { date: { jy: d.jy, jm: d.jm, jd: d.jd, kind: d.kind } } : null; }
    case 'card': {
      const c = nluFindCard(s, toks, ctx, [], []);
      return c ? { card: { id: c.card.id } } : null;
    }
    case 'type': {
      const dir = nluDirection(s, { party: null, unknown: null, prep: null });
      if (dir.type) return { type: dir.type };
      if (/(?:^|[^؀-ۿ])(?:واریز|دریافت|ورودی|گرفتم|درآمد)/.test(s)) return { type: 'واریز' };
      if (/(?:^|[^؀-ۿ])(?:برداشت|پرداخت|خرج|هزینه|دادم|خرید)/.test(s)) return { type: 'برداشت' };
      return null;
    }
    case 'category': {
      const c = nluCategory(s, [], ctx.learned);
      if (c) return { category: c.cat };
      const f = nluFold(s);
      const hit = CAT_LIST.find((n) => nluFold(n) === f || (f.length > 3 && nluFold(n).indexOf(f) >= 0));
      return hit ? { category: hit } : null;
    }
    case 'note': {
      if (no || /^(?:بدون(?: یادداشت| توضیح)?|هیچی|هیچ|ندارم|نمیخوام|خالی|-|—|رد کن|رد|نیاز نیست|لازم نیست)$/.test(s.trim())) return { note: '' };
      return { note: nluCleanNote(toks.filter((t) => t.k !== 'p' || /[\-\/]/.test(t.t))) };
    }
    case 'party': {
      if (no) return toks.some((t) => NLU_CANCEL_W.has(t.t)) ? null : { none: true };
      if (yes) return null;                                                   // «ثبت», «آره»: not a name
      { const am = nluAmount(s, toks, []); if (am && am.score >= 0) return null; }   // an amount is a correction of the amount, not a name
      { const dt = nluDate(s, ctx.today || jToday()); if (dt && nluCleanNote(toks.filter((t) => t.k === 'w' && !(t.i >= dt.a && t.j <= dt.b))).length === 0) return null; }
      if (/^(?:بدون|هیچکس|هیچ کس|متفرقه|خودم|نامشخص|مهم نیست|فرقی نمیکنه)(?: طرف حساب)?$/.test(s.trim())) return { none: true };
      const pf = nluFindParty(s, toks, ctx, []);
      if (pf.party) return { party: { id: pf.party.id, name: pf.party.name, otherCard: pf.otherCard, weak: pf.weak, ambiguous: pf.ambiguous.map((p) => ({ id: p.id, name: p.name })) } };
      // whatever they typed is the new name, once labels and titles around it are removed
      const words = toks.filter((t) => t.k === 'w' && !/^(?:طرف|حساب|حسابش|اسمش|اسم|نامش|نام|آقای|خانم|از|به|با|برای|یه|یک|همین|هست|باشه|باشد|بذار|بنویس|کن|شو|رو|را|هم|بزن)$/.test(t.t));
      const nm = words.map((t) => t.raw || t.t).join(' ');
      return nm && nm.length <= 40 && words.length <= 4 && !toks.some((t) => t.k === 'd') ? { newParty: nm } : null;
    }
    case 'choice': {
      const opts = ctx.options || [];
      const num = nluNumbers(s, toks);
      if (num.length && num[0].value >= 1 && num[0].value <= opts.length && !num[0].unit && !num[0].hasScale) return { index: num[0].value - 1 };
      const ord = { 'اول': 0, 'اولی': 0, 'یکم': 0, 'دوم': 1, 'دومی': 1, 'سوم': 2, 'سومی': 2, 'چهارم': 3, 'چهارمی': 3, 'آخر': opts.length - 1, 'آخری': opts.length - 1 };
      const w = toks.find((t) => ord[t.t] !== undefined);
      if (w) return { index: ord[w.t] };
      let best = -1, bs = 0;
      opts.forEach((o, i) => { const sc = nluSim(nluFold(o), nluFold(s)); const has = nluFold(s).length > 1 && nluFold(o).indexOf(nluFold(s)) >= 0 ? 0.9 : 0; const v = Math.max(sc, has); if (v > bs) { bs = v; best = i; } });
      return bs >= 0.6 ? { index: best } : null;
    }
  }
  return null;
}

/* ============================== examples, suggestions, speech vocabularies ============================== */
// What the assistant can do — shown in «کمک» and used to guess what an unclear message meant. `k` adds hidden keywords.
const NLU_EXAMPLES = [
  { title: 'ثبت تراکنش', items: [
    { t: '۵۰۰ هزار از علی گرفتم', k: 'واریز دریافت' },
    { t: 'دیروز ۲ میلیون به رضا دادم بابت اجاره', k: 'برداشت پرداخت هزینه' },
    { t: 'ناهار ۳۰۰ هزار', k: 'خرج هزینه خوراک' },
    { t: 'به کافه ترنج ۸ میلیون فروختم، خریدش ۶ میلیون، نسیه', k: 'فروش سود قیمت خرید' },
    { t: '۲ میلیون از علی و ۳۰۰ هزار به مریم', k: 'چند تراکنش همزمان' },
    { t: 'سود سپرده ۱ میلیون گرفتم', k: 'سود' },
    { t: 'دو تا پیراهن فروختم هر کدوم ۱۲۰ هزار', k: 'تعداد فروش قیمت هر عدد' },
    { t: '۲ میلیون از ملت به سامان منتقل کردم', k: 'انتقال بین کارت‌ها جابجایی' },
    { t: 'کارمزد بانک ۵ هزار', k: 'هزینه بانکی' },
    { t: 'دوباره همین', k: 'تکرار مثل قبل' }
  ] },
  { title: 'پرسش', items: [
    { t: 'موجودی کارت', k: 'مانده پول' },
    { t: 'این ماه چقدر خرج کردم؟', k: 'هزینه مخارج' },
    { t: 'علی چقدر بدهکاره؟', k: 'طلب طرف حساب وضعیت' },
    { t: 'کی بهم بدهکاره؟', k: 'بدهکاران طلب' },
    { t: 'به کی بدهکارم؟', k: 'بدهی طلبکار' },
    { t: 'گزارش ماه قبل', k: 'خلاصه ماه' },
    { t: 'بیشتر پولم رو کجا خرج کردم؟', k: 'دسته هزینه' },
    { t: 'آخرین تراکنش‌ها', k: 'لیست' },
    { t: 'این ماه با ماه قبل مقایسه کن', k: 'تفاوت' },
    { t: 'صندوق سود', k: 'سود برداشت' }
  ] },
  { title: 'اصلاح', items: [
    { t: 'آخری رو پاک کن', k: 'حذف' },
    { t: 'مبلغش رو ۳ میلیون کن', k: 'ویرایش تغییر' },
    { t: 'تاریخش دیروز باشه', k: 'ویرایش' },
    { t: 'برگردان', k: 'بازگرداندن' }
  ] },
  { title: 'کارهای دیگر', items: [
    { t: 'حساب علی رو تسویه کن', k: 'تسویه' },
    { t: 'برو به گزارش‌ها', k: 'صفحه' },
    { t: 'کارت ملت', k: 'کارت' },
    { t: 'حالت شب', k: 'تم تاریک' },
    { t: 'پشتیبان بگیر', k: 'بکاپ' }
  ] }
];
// Which examples does an unclear message look like? [{t, score}], best first
function nluSuggest(text, n) {
  const s = nluPrep(text);
  const words = nluTokens(s).filter((t) => t.k === 'w' && !NLU_NONNAME.has(t.t)).map((t) => nluFold(t.t)).filter((f) => f.length > 1);
  const out = [];
  NLU_EXAMPLES.forEach((g) => g.items.forEach((it) => {
    const keys = nluTokens(nluPrep(it.t + ' ' + (it.k || ''))).filter((t) => t.k === 'w').map((t) => nluFold(t.t)).filter((f) => f.length > 1);
    if (!words.length || !keys.length) return;
    let hit = 0;
    words.forEach((w) => { if (keys.some((k) => nluWordMatch(k, w) >= 0.8)) hit++; });
    const sc = hit / Math.max(2, words.length);
    if (hit) out.push({ t: it.t, score: sc });
  }));
  out.sort((x, y) => y.score - x.score);
  return out.slice(0, n || 3);
}
// Words the offline recogniser should listen for at this moment of the conversation
const NLU_VOCAB_NUMBERS = 'صفر یک یه دو سه چهار چار پنج شش شیش هفت هشت نه ده یازده دوازده سیزده چهارده پانزده پونزده شانزده شونزده هفده هجده نوزده بیست سی چهل پنجاه شصت هفتاد هشتاد نود صد یکصد دویست سیصد چهارصد چارصد پانصد پونصد ششصد شیشصد هفتصد هشتصد نهصد هزار میلیون ملیون میلیارد ملیارد و نیم تومان ریال تومن تومنی تومانی';
const NLU_VOCAB_FREE = 'از به برای بابت با روی توی در رو را تا هر کدوم دونه عدد جفت بسته گرفتم دادم خریدم فروختم پرداخت دریافت واریز برداشت انتقال منتقل کردم شد زدم فرستادم فروش سود سپرده بانک وام قسط نقد نقدی نسیه اعتباری چکی قیمت خرید تمام شده امروز دیروز پریروز فردا هفته ماه پیش قبل سال موجودی کارت مانده حساب گزارش بدهکار بدهکاره بدهکارم طلبکار طلبکاره تسویه صاف پاک حذف ویرایش تغییر مبلغ مبلغش تاریخش یادداشت دسته ثبت کن تایید لغو انصراف بیخیال بله نه خیر آره چقدر خرج چند آخرین تراکنش تراکنش ها صندوق این کی بهم کجا بیشتر بقیه متفرقه خودم بدون طرف حساب دوباره همین';

function nluVocab(kind, ctx) {
  ctx = ctx || {};
  const uniq = (arr) => {
    const seen = {};
    const out = [];
    for (let i = 0; i < arr.length; i++) {
      const w = arr[i];
      if (w && !seen[w]) { seen[w] = 1; out.push(w); }
    }
    return out;
  };
  const splitWords = (s) => nluNorm(s || '').split(/\s+/).filter(Boolean);
  switch (kind) {
    case 'amount': case 'cost': return uniq(NLU_VOCAB_NUMBERS.split(' ').concat(['نه', 'لغو', 'انصراف']));
    case 'yesno': return ['بله', 'بلی', 'آره', 'اره', 'نه', 'نخیر', 'خیر', 'باشه', 'درسته', 'درست', 'تایید', 'ثبت', 'کن', 'لغو', 'انصراف', 'بیخیال', 'اوکی', 'حتما', 'ثبت کن', 'تایید کن'];
    case 'paid': return ['نقد', 'نقدی', 'نسیه', 'اعتباری', 'قسطی', 'بعدا', 'چکی', 'بله', 'نه'];
    case 'party': {
      const names = [];
      (ctx.parties || []).concat(ctx.others || []).forEach((p) => splitWords(p.name).forEach((w) => names.push(w)));
      return uniq(names.concat(['بدون', 'طرف', 'حساب', 'متفرقه', 'خودم', 'آقای', 'خانم', 'شرکت', 'فروشگاه', 'نه', 'لغو']));
    }
    case 'free': {
      const words = NLU_VOCAB_NUMBERS.split(' ').concat(NLU_VOCAB_FREE.split(' '));
      (ctx.parties || []).concat(ctx.others || []).forEach((p) => splitWords(p.name).forEach((w) => words.push(w)));
      (ctx.cards || []).forEach((c) => {
        splitWords(c.bank).forEach((w) => words.push(w));
        splitWords(c.short).forEach((w) => words.push(w));
      });
      if (typeof CAT_LIST !== 'undefined' && Array.isArray(CAT_LIST)) {
        CAT_LIST.forEach((c) => splitWords(c).forEach((w) => words.push(w)));
      }
      if (typeof JMONTHS !== 'undefined' && Array.isArray(JMONTHS)) {
        JMONTHS.forEach((m) => splitWords(m).forEach((w) => words.push(w)));
      }
      ['شنبه', 'یکشنبه', 'دوشنبه', 'سه‌شنبه', 'سهشنبه', 'چهارشنبه', 'پنجشنبه', 'جمعه'].forEach((d) => words.push(d));
      words.push('[unk]');
      return uniq(words);
    }
    default: return null;
  }
}

// Common phonetic misrecognitions by lightweight offline Persian ASR (Safari 15 safe, no lookbehind)
const NLU_VOICE_FIXES = [
  [/پایان\s+سد/g, 'پانصد'],
  [/پان\s+سد/g, 'پانصد'],
  [/پون\s+سد/g, 'پانصد'],
  [/بانصد/g, 'پانصد'],
  [/پانز\s+ده/g, 'پانزده'],
  [/شانز\s+ده/g, 'شانزده'],
  [/دی\s+روز/g, 'دیروز'],
  [/پری\s+روز/g, 'پریروز'],
  [/ام\s+روز/g, 'امروز'],
  [/بده\s+کار(ه|م)?/g, 'بدهکار$1'],
  [/طلب\s+کار(ه|م)?/g, 'طلبکار$1'],
  [/می\s+لیون/g, 'میلیون'],
  [/ملیون/g, 'میلیون'],
  [/ملین/g, 'میلیون'],
  [/میلیوم/g, 'میلیون'],
  [/ملیارد/g, 'میلیارد'],
  [/هیزار/g, 'هزار'],
  [/هذار/g, 'هزار'],
  [/واریس/g, 'واریز'],
  [/برداش(?![ت])/g, 'برداشت'],
  [/بر\s+داشت/g, 'برداشت'],
  [/تصفیه/g, 'تسویه'],
  [/حزف/g, 'حذف'],
  [/نسیع|نصیه/g, 'نسیه'],
  [/طومان|تمن/g, 'تومان'],
  [/هزارتومن|هزارتومان/g, 'هزار تومان']
];

function nluRepairVoice(text, ctx) {
  let s = nluNorm(text || '');
  if (!s) return '';
  for (let i = 0; i < NLU_VOICE_FIXES.length; i++) {
    s = s.replace(NLU_VOICE_FIXES[i][0], NLU_VOICE_FIXES[i][1]);
  }
  s = s.replace(/\s+/g, ' ').trim();
  if (!ctx || !s) return s;

  // Recover slightly misheard party/card names from the user's known ledger list
  const known = [];
  (ctx.parties || []).forEach((p) => { if (p && p.name && !p.internal) known.push({ name: p.name, fold: nluFold(p.name) }); });
  (ctx.cards || []).forEach((c) => {
    if (c && c.bank) known.push({ name: c.bank, fold: nluFold(c.bank) });
    if (c && c.short && c.short.length >= 2) known.push({ name: c.short, fold: nluFold(c.short) });
  });
  if (!known.length) return s;

  const toks = s.split(' ');
  const skipWords = {};
  NLU_VOCAB_NUMBERS.split(' ').concat(['از', 'به', 'برای', 'بابت', 'با', 'روی', 'در', 'رو', 'را', 'گرفتم', 'دادم', 'خریدم', 'فروختم', 'واریز', 'برداشت', 'انتقال', 'فروش', 'سود', 'نقد', 'نقدی', 'نسیه', 'امروز', 'دیروز', 'پریروز', 'ثبت', 'کن', 'لغو', 'بله', 'نه']).forEach((w) => { skipWords[nluFold(w)] = 1; });

  // Try 2-word then 1-word spans for phonetic recovery (>= 0.78 similarity, min length 3)
  for (let i = 0; i < toks.length; i++) {
    if (skipWords[nluFold(toks[i])]) continue;
    let bestHit = null;
    for (let span = 2; span >= 1; span--) {
      if (i + span > toks.length) continue;
      const phrase = toks.slice(i, i + span).join(' ');
      const pf = nluFold(phrase);
      if (pf.length < 3) continue;
      if (span === 2 && skipWords[nluFold(toks[i + 1])]) continue;
      for (let k = 0; k < known.length; k++) {
        const kn = known[k];
        if (!kn.fold || kn.fold.length < 3) continue;
        if (pf === kn.fold) { bestHit = { span, name: kn.name, sim: 1 }; break; }
        const sim = nluSim(pf, kn.fold);
        if (sim >= 0.78 && (!bestHit || sim > bestHit.sim)) bestHit = { span, name: kn.name, sim };
      }
      if (bestHit) {
        toks.splice(i, bestHit.span, bestHit.name);
        break;
      }
    }
  }
  return toks.join(' ').replace(/\s+/g, ' ').trim();
}

function nluVoiceScore(rawText, info, ctx) {
  const repaired = nluRepairVoice(rawText, ctx);
  if (!repaired) return { text: '', score: -10, valid: false, exactParty: false };
  let score = 0;
  let valid = false;
  let exactParty = false;
  try {
    if (info && info.expect) {
      const ans = nluAnswer(repaired, info.expect, ctx);
      if (ans) {
        valid = true;
        score += 2.2;
        if (info.expect === 'party' && ans.party && !ans.party.weak) {
          score += 1.4;
          exactParty = true;
        }
        if (info.expect === 'amount' && ans.amount && !ans.amount.ambiguous) score += 0.6;
      }
    } else {
      const p = nluParse(repaired, ctx);
      if (p.intent && p.intent !== 'unknown') { valid = true; score += 1.2; }
      if (p.complete) score += 1.5;
      if (p.rec) {
        if (p.rec.amount && p.rec.amount.value > 0) score += 0.9;
        if (p.rec.party && p.rec.party.id != null) {
          score += p.rec.party.weak ? 0.35 : 0.85;
          if (!p.rec.party.weak) exactParty = true;
        }
        if (p.rec.card && p.rec.card.id != null) score += 0.4;
        if (p.rec.type) score += 0.35;
      }
      if (p.many && p.many.length > 1) score += 0.5;
    }
  } catch (e) { /* keep heuristic score */ }
  return { text: repaired, score, valid, exactParty };
}
