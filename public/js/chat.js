/* دفتر حساب — The chat screen: drawing the conversation, the composer, the keyboard, sending.
   The composer is never redrawn (the keyboard would close on iOS): only the header, the message list and the quick replies are patched.
   Classic script sharing one global scope with the other files in js/ (loaded in order by index.html). */
'use strict';

/* ============================== message cards (HTML strings) ============================== */
const toneVar = (t) => (t === 'neg' ? 'var(--neg)' : t === 'pos' ? 'var(--pos)' : 'var(--ink)');
const signedFmt = (n) => (n < 0 ? '−' : '') + fmt(n);
function mcRow(k, v, o) {
  o = o || {};
  return `<div class="mc-row${o.strong ? ' strong' : ''}"><span>${esc(k)}</span><b${o.tone ? ` style="color:${toneVar(o.tone)}"` : ''}>${v}</b></div>`;
}
function cardBtn(label, a, g, o) {
  o = o || {};
  return `<button class="${o.cls || 'chip sm'}" data-action="chat" data-act="card" data-a="${esc(a)}" data-g="${esc(g == null ? '' : g)}" data-l="${esc(o.echo == null ? label : o.echo)}">${esc(label)}</button>`;
}
function entryRow(label, value, field, live) {
  const inner = `<span>${label}</span><b>${value}</b>${live ? icon('back', 12) : ''}`;
  return live ? `<button class="cd-row tap" data-action="chat" data-act="card" data-a="field" data-g="${field}" data-l="${esc(label)}">${inner}</button>` : `<div class="cd-row">${inner}</div>`;
}
function entryHtml(m) {
  const d = m.snap;
  const live = d.state === 'live';
  const col = tone(d.type);
  if (!live) {
    const label = { cancelled: 'لغو شد', replaced: 'جایگزین شد', saved: 'ثبت شد' }[d.state] || '';
    return `<div class="chat-draft mini ${d.state}"><span class="tbadge" style="color:${col}">${esc(d.type || '—')}</span><b>${fmt(d.amount)}</b><span class="cd-party">${esc(d.party || 'بدون طرف حساب')}</span><small>${label}</small></div>`;
  }
  const src = d.sms ? 'از پیامک' : d.src === 'voice' ? 'از صدا' : '';
  let out = `<div class="chat-draft">
    <div class="cd-top"><span class="tbadge" style="color:${col}">${esc(d.type)}${d.guessed ? ' (حدس)' : ''}</span>${src ? `<span class="cd-src">${src}</span>` : ''}${d.total > 1 ? `<span class="cd-src">${faDigits(d.idx)} از ${faDigits(d.total)}</span>` : ''}</div>
    <div class="cd-amt" style="color:${col}">${fmt(d.amount)} <small>${esc(cur())}</small></div>`;
  if (d.qty) out += `<div class="cd-row"><span>محاسبه</span><b>${faDigits(d.qty.count)} × ${fmt(d.qty.each)} ${esc(cur())}</b></div>`;
  out += entryRow('کارت', esc(d.card || '—'), 'card', true);
  if (d.type !== 'سود') out += entryRow(d.type === 'فروش' ? 'مشتری' : 'طرف حساب', d.party ? esc(d.party) + (d.partyNew ? ' <em class="newtag">جدید</em>' : '') : '<i>بدون طرف حساب</i>', 'party', true);
  out += entryRow('تاریخ', esc(d.date) + (d.date !== d.dateFull ? ' <small>' + esc(d.dateFull) + '</small>' : ''), 'date', true);
  if (d.type === 'فروش') {
    out += entryRow('قیمت خرید', fmt(d.cost) + ' ' + esc(cur()), 'cost', true);
    out += `<div class="cd-row"><span>سود</span><b style="color:var(--pos)">${fmt(d.profit || 0)} ${esc(cur())}</b></div>`;
    out += `<div class="cd-row"><span>پرداخت</span><b>${d.paid === false ? 'نسیه' : 'نقد'}</b></div>`;
  }
  out += entryRow('یادداشت', d.note ? esc(d.note) + (d.noteGuessed ? ' <small>پیش‌فرض</small>' : '') : '<i>ندارد</i>', 'note', true);
  if (d.type === 'برداشت') out += entryRow('دسته', d.category ? esc(d.category) + (d.categoryGuessed ? ' <small>حدس</small>' : '') : '<i>ندارد</i>', 'category', true);
  if (d.fromProfit) out += '<div class="cd-row"><span>منبع</span><b>صندوق سود</b></div>';
  if (d.seen) out += '<div class="cd-warn info">این پیامک قبلاً هم ثبت شده بود؛ اشکالی ندارد، دوباره ثبت می‌شود.</div>';
  d.warns.forEach((w) => { out += `<div class="cd-warn">${icon('spark', 12)} ${esc(w)}</div>`; });
  out += `<div class="cd-act">
      <button class="big-btn" data-action="chat" data-act="card" data-a="confirm" data-g="" data-l="ثبت">${icon('check', 16)} ثبت</button>
      <button class="ghost-btn" data-action="chat" data-act="card" data-a="form" data-g="" data-l="فرم کامل">فرم کامل</button>
      <button class="ghost-btn cd-x" data-action="chat" data-act="card" data-a="cancel" data-g="" data-l="لغو" aria-label="لغو">${icon('close', 15)}</button>
    </div></div>`;
  return out;
}
function savedHtml(m) {
  const d = m.snap;
  const col = tone(d.type);
  let out = `<div class="chat-draft saved">
    <div class="cd-top"><span class="cd-ok">${icon('check', 13)} ثبت شد</span><span class="tbadge" style="color:${col}">${esc(d.type)}</span>${d.total > 1 ? `<span class="cd-src">${faDigits(d.idx)} از ${faDigits(d.total)}</span>` : ''}</div>
    <div class="cd-amt" style="color:${col}">${fmt(d.amount)} <small>${esc(cur())}</small></div>
    <div class="cd-line">${esc(d.party || 'بدون طرف حساب')} · ${esc(d.date)}${d.note ? ' · ' + esc(d.note) : ''}${d.category ? ' · ' + esc(d.category) : ''}</div>`;
  (m.info || []).forEach((x) => { out += `<div class="cd-info">${esc(x)}</div>`; });
  out += `<div class="mc-btns">${cardBtn('مشاهده', 'open', 'tx:' + m.txId, { echo: 'مشاهده' })}</div></div>`;
  return out;
}
function balanceHtml(m) {
  let out = '<div class="mc"><div class="mc-t">موجودی کارت‌ها</div>';
  m.cards.forEach((c) => { out += `<div class="mc-row${c.active ? ' on' : ''}"><span><i class="sw" style="background:${c.brand}"></i>${esc(c.name)}</span><b style="color:${c.bal < 0 ? 'var(--neg)' : 'var(--ink)'}">${signedFmt(c.bal)}</b></div>`; });
  if (m.total !== null) out += mcRow('مجموع', signedFmt(m.total) + ' ' + esc(cur()), { strong: true });
  else out += `<div class="mc-foot">${esc(cur())}</div>`;
  return out + '</div>';
}
function partyHtml(m) {
  const owes = m.bal > 0 ? m.name + ' به شما بدهکار است' : m.bal < 0 ? 'شما به ' + m.name + ' بدهکارید' : 'حساب صاف است';
  let out = `<div class="mc"><div class="mc-t">${esc(m.name)}${m.role && m.role !== 'دیگر' ? ' · ' + esc(m.role) : ''}${m.card ? ' · ' + esc(m.card) : ''}</div>
    <div class="mc-big" style="color:${m.bal > 0 ? 'var(--neg)' : m.bal < 0 ? 'var(--pos)' : 'var(--ink)'}">${fmt(m.bal)} <small>${esc(cur())}</small></div>
    <div class="mc-sub">${esc(owes)}</div>`;
  if (m.rows.length) {
    out += '<div class="mc-list">';
    m.rows.forEach((r) => { out += `<button class="mc-tx" data-action="chat" data-act="card" data-a="open" data-g="tx:${esc(r.id)}" data-l="${esc(r.date + ' · ' + r.amt)}"><span class="main"><b>${esc(r.type)}</b><small>${esc(r.meta)}</small></span><span class="amt"><b style="color:${r.color}">${esc(r.amt)}</b><small>${esc(r.date)}</small></span></button>`; });
    out += '</div>';
    if (m.count > m.rows.length) out += `<div class="mc-foot">${faDigits(m.count)} تراکنش در کل</div>`;
  } else out += '<div class="mc-foot">هنوز تراکنشی ندارد.</div>';
  return out + '</div>';
}
function sumHtml(m) {
  let out = `<div class="mc"><div class="mc-t">${esc(m.title)} · ${esc(m.period)}</div>
    <div class="mc-big" style="color:${toneVar(m.tone)}">${fmt(m.total)} <small>${esc(cur())}</small></div>
    <div class="mc-sub">${faDigits(m.count)} تراکنش</div>`;
  m.rows.forEach((r) => { out += mcRow(r.k, fmt(r.v) + ' ' + esc(cur())); });
  if (m.foot) out += `<div class="mc-foot">${esc(m.foot)}</div>`;
  return out + '</div>';
}
function barsInner(rows) {
  return rows.map((r) => `<div class="mc-bar"><div class="mc-bar-h"><span>${esc(r.k)}</span><b>${fmt(r.v)}</b></div><div class="mc-bar-t"><i style="width:${r.pct}%"></i></div></div>`).join('');
}
function reportHtml(m) {
  let out = `<div class="mc"><div class="mc-t">گزارش · ${esc(m.period)}</div>`;
  m.rows.forEach((r) => { out += mcRow(r.k, (r.v < 0 ? '−' : '') + fmt(r.v) + ' ' + esc(cur()), { tone: r.tone, strong: r.strong }); });
  if (m.bars.length) out += '<div class="mc-t" style="margin-top:12px">بیشترین هزینه‌ها</div>' + barsInner(m.bars);
  out += `<div class="mc-foot">${faDigits(m.count)} تراکنش</div>`;
  return out + '</div>';
}
function txlistHtml(m) {
  let out = `<div class="mc"><div class="mc-t">${esc(m.title)}</div><div class="mc-list">`;
  m.rows.forEach((r) => {
    const a = m.pick === 'del' ? 'delpick' : 'open', g = m.pick === 'del' ? r.id : 'tx:' + r.id;
    out += `<button class="mc-tx" data-action="chat" data-act="card" data-a="${a}" data-g="${esc(g)}" data-l="${esc((r.party || r.type) + ' · ' + r.amt)}"><span class="glyph" style="color:${r.color}">${esc(r.glyph || '')}</span><span class="main"><b>${esc(r.party || r.type)}</b><small>${esc(r.type)}${r.meta ? ' · ' + esc(r.meta) : ''}</small></span><span class="amt"><b style="color:${r.color}">${esc(r.amt)}</b><small>${esc(r.date)}</small></span></button>`;
  });
  out += '</div>';
  if (m.more) out += `<div class="mc-foot">و ${faDigits(m.more)} مورد دیگر</div>`;
  return out + '</div>';
}
function peopleHtml(m) {
  let out = `<div class="mc"><div class="mc-t">${esc(m.title)}</div><div class="mc-big" style="color:${toneVar(m.tone)}">${fmt(m.total)} <small>${esc(cur())}</small></div><div class="mc-list">`;
  m.rows.forEach((r) => { out += `<button class="mc-tx" data-action="chat" data-act="card" data-a="open" data-g="person:${esc(r.id)}" data-l="${esc(r.name)}"><span class="main"><b>${esc(r.name)}</b></span><span class="amt"><b style="color:${toneVar(m.tone)}">${fmt(r.bal)}</b></span></button>`; });
  out += '</div>';
  if (m.more) out += `<div class="mc-foot">و ${faDigits(m.more)} نفر دیگر</div>`;
  return out + '</div>';
}
function barsHtml(m) {
  return `<div class="mc"><div class="mc-t">${esc(m.title)}${m.period ? ' · ' + esc(m.period) : ''}</div>${barsInner(m.rows)}<div class="mc-foot">جمع: ${fmt(m.total)} ${esc(cur())}</div></div>`;
}
function compareHtml(m) {
  let out = `<div class="mc"><div class="mc-t">${esc(m.a)} در برابر ${esc(m.b)}</div>`;
  m.rows.forEach((r) => {
    const arrow = r.d === 0 ? '' : r.d > 0 ? '▲' : '▼';
    const good = r.d === 0 ? '' : r.good ? 'pos' : 'neg';
    out += `<div class="mc-cmp"><span>${esc(r.k)}</span><b>${fmt(r.a)}</b><small>${fmt(r.b)}</small><em class="${good}">${arrow}${r.pct === null ? '' : ' ' + faDigits(Math.abs(r.pct)) + '٪'}</em></div>`;
  });
  return out + `<div class="mc-foot">ستون اول ${esc(m.a)}، ستون دوم ${esc(m.b)}؛ همه به ${esc(cur())}</div></div>`;
}
function potHtml(m) {
  return `<div class="mc"><div class="mc-t">صندوق سود</div><div class="mc-big" style="color:var(--pos)">${fmt(m.remaining)} <small>${esc(cur())}</small></div><div class="mc-sub">قابل برداشت</div>
    ${mcRow('سود وصول‌شده', fmt(m.realized))}${mcRow('در انتظار وصول (نسیه)', fmt(m.pending))}${mcRow('تا الان برداشته‌اید', fmt(m.withdrawn))}</div>`;
}
function txoneHtml(m) {
  const t = m.tx;
  return `<div class="mc${m.quiet ? ' quiet' : ''}"><div class="mc-t">${esc(m.title)}</div><div class="mc-tx static"><span class="main"><b>${esc(t.party)}</b><small>${esc(t.type)}${t.meta ? ' · ' + esc(t.meta) : ''}</small></span><span class="amt"><b style="color:${t.color}">${esc(t.amt)}</b><small>${esc(t.date)}</small></span></div></div>`;
}
function editedHtml(m) {
  const row = (t) => `<div class="mc-tx static"><span class="main"><b>${esc(t.party)}</b><small>${esc(t.date)}${t.meta ? ' · ' + esc(t.meta) : ''}</small></span><span class="amt"><b style="color:${t.color}">${esc(t.amt)}</b></span></div>`;
  return `<div class="mc"><div class="mc-t">ویرایش شد · ${esc(m.changed)}</div><div class="mc-list"><div class="mc-was">قبلاً</div>${row(m.before)}<div class="mc-was">حالا</div>${row(m.after)}</div></div>`;
}
function helpHtml(m) {
  let out = '<div class="mc"><div class="mc-t">هر کدام را بزنید تا امتحان کنید</div>';
  m.groups.forEach((g) => {
    out += `<div class="mc-g">${esc(g.title)}</div><div class="mc-ex">` + g.items.map((t) => `<button class="chip sm" data-action="chat" data-act="card" data-a="send" data-g="${esc(t)}" data-l="${esc(t)}">${esc(t)}</button>`).join('') + '</div>';
  });
  out += '<div class="mc-foot">می‌توانید پیامک بانک را هم بچسبانید (چند پیامک با هم هم مشکلی ندارد) یا با دکمهٔ میکروفن بگویید. من چیزهایی را که می‌گویید یاد می‌گیرم: دستهٔ هر طرف حساب، مبلغ و یادداشت معمولش، «تومن» یعنی چه، و…</div></div>';
  return out;
}
function chatMsgHtml(m) {
  if (m.from === 'me') return `<div class="msg me"><button class="bub me${m.text.length > 200 ? ' long' : ''}${m.src === 'voice' ? ' voice' : ''}" data-action="chat" data-act="reuse" data-id="${m.id}" title="ویرایش و ارسال دوباره">${m.src === 'voice' ? icon('mic', 12) + ' ' : ''}${esc(m.text)}</button></div>`;
  switch (m.kind) {
    case 'entry': return `<div class="msg ai">${entryHtml(m)}</div>`;
    case 'saved': return `<div class="msg ai">${savedHtml(m)}</div>`;
    case 'balance': return `<div class="msg ai">${balanceHtml(m)}</div>`;
    case 'party': return `<div class="msg ai">${partyHtml(m)}</div>`;
    case 'sum': return `<div class="msg ai">${sumHtml(m)}</div>`;
    case 'report': return `<div class="msg ai">${reportHtml(m)}</div>`;
    case 'txlist': return `<div class="msg ai">${txlistHtml(m)}</div>`;
    case 'people': return `<div class="msg ai">${peopleHtml(m)}</div>`;
    case 'bars': return `<div class="msg ai">${barsHtml(m)}</div>`;
    case 'compare': return `<div class="msg ai">${compareHtml(m)}</div>`;
    case 'pot': return `<div class="msg ai">${potHtml(m)}</div>`;
    case 'txone': return `<div class="msg ai">${txoneHtml(m)}</div>`;
    case 'edited': return `<div class="msg ai">${editedHtml(m)}</div>`;
    case 'help': return `<div class="msg ai">${helpHtml(m)}</div>`;
    default: return `<div class="msg ai"><div class="bub ai">${esc(m.text)}</div></div>`;
  }
}

/* ============================== the screen ============================== */
function chatHeadHtml() {
  const S = state.smart;
  const v = S.voice || {};
  const sub = S.typing ? 'در حال نوشتن…'
    : v.state === 'listening' ? (v.engine === 'cloud' ? 'در حال شنیدن… (هوش مصنوعی)' : v.engine === 'sr' ? 'در حال شنیدن… (آنلاین)' : 'در حال شنیدن…')
    : v.state === 'preparing' ? 'آماده‌سازی صدا…'
    : v.state === 'processing' ? (v.engine === 'cloud' ? 'در حال پردازش با هوش مصنوعی…' : 'در حال تشخیص…')
    : 'دستیار هوشمند · روی همین گوشی';
  return `${backBtn()}
    <span class="chat-av">${icon('spark', 18)}</span>
    <span class="chat-ti"><b>دستیار دفتر</b><small>${esc(sub)}</small></span>
    <button class="chip sm" data-action="openSheet" data-type="برداشت">ثبت دستی</button>
    <button class="icon-btn" data-action="chat" data-act="clear" aria-label="گفت‌وگوی تازه">${icon('history', 17)}</button>`;
}
function chatCardBarHtml() {
  const acc = cardOf(activeAccId());
  return cardBarHtml() || `<div class="chat-card">کارت: ${esc(acc ? acc.bank : '—')}</div>`;
}
function chatChipsHtml() {
  const S = state.smart;
  if (S.typing || !S.chips || (S.voice && S.voice.state !== 'idle') || (typeof VOICE !== 'undefined' && VOICE.dl.active)) return '';
  return S.chips.map((c, i) => `<button class="chip${c.p ? ' on' : ''}" data-action="chat" data-act="chip" data-i="${i}">${esc(c.l)}</button>`).join('');
}
function chatPlaceholder() {
  const f = state.smart.flow;
  const step = f && f.step;
  if (step === 'amount' || step === 'cost' || step === 'field:amount' || step === 'field:cost') return 'مبلغ…';
  if (step === 'party' || step === 'field:party' || step === 'partypick') return 'نام طرف حساب…';
  if (step === 'field:note') return 'یادداشت…';
  if (step === 'field:date') return 'تاریخ؛ مثلاً دیروز…';
  return window.innerWidth < 350 ? 'بنویسید…' : 'بنویسید یا بگویید…';
}
// The shell is drawn once per visit; after that only chatPatch() touches it
function renderSmart() {
  if (!state.smart || !state.smart.msgs) state.smart = chatDefaults();
  assistantOpen();
  const S = state.smart;
  let log = '';
  S.msgs.forEach((m) => { log += `<div data-mid="${m.id}" data-key="${m.id}:${m.rev}" class="mwrap">${chatMsgHtml(m)}</div>`; });
  const chips = chatChipsHtml();
  return `<div class="screen chat" id="chat-screen">
    <div class="chat-head" id="chat-head">${chatHeadHtml()}</div>
    <div id="chat-card">${chatCardBarHtml()}</div>
    <div class="chat-log" id="chat-log" role="log" aria-live="polite">${log}<div class="bub ai typing" id="chat-typing" aria-label="در حال نوشتن" style="display:none"><i></i><i></i><i></i></div></div>
    <div class="chat-chips-row" id="chat-chips"${chips ? '' : ' style="display:none"'}>${chips}</div>
    <div class="chat-voice" id="chat-voice" role="status" aria-live="polite" hidden></div>
    <div class="chat-compose" id="chat-compose">
      <button class="cc-btn" data-action="chat" data-act="paste" aria-label="چسباندن پیامک">${icon('paste', 19)}</button>
      <textarea id="chat-input" class="autogrow" rows="1" data-field="smart.input" aria-label="پیام" placeholder="${esc(chatPlaceholder())}" enterkeyhint="send" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false">${esc(S.input)}</textarea>
      <button class="cc-btn${typeof voiceMicStopMode === 'function' && voiceMicStopMode() === 'hold' ? ' hold-mode' : ''}" id="chat-mic" data-action="chat" data-act="mic" aria-label="گفتن با صدا">${icon('mic', 19)}</button>
      <button class="cc-send" data-action="chat" data-act="send" aria-label="ارسال">${icon('send', 19)}</button>
    </div>
  </div>`;
}
const chatMounted = () => !!document.getElementById('chat-log') && !!document.getElementById('chat-input');
function htmlToEl(html) {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content.firstElementChild;
}
function chatScrollBottom() {
  const log = document.getElementById('chat-log');
  if (log) log.scrollTop = log.scrollHeight;
}
// New and changed messages only: nothing that is already on screen is redrawn, so nothing flickers or replays
function chatPatchLog() {
  const log = document.getElementById('chat-log');
  const S = state.smart;
  if (!log) return;
  const nearBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 90;
  const keep = {};
  let prev = null;
  S.msgs.forEach((m) => {
    const key = m.id + ':' + m.rev;
    keep[m.id] = 1;
    let el = log.querySelector('[data-mid="' + m.id + '"]');
    if (!el) {
      el = htmlToEl(`<div data-mid="${m.id}" data-key="${key}" class="mwrap enter">${chatMsgHtml(m)}</div>`);
      if (prev) prev.after(el); else log.insertBefore(el, log.firstChild);
    } else if (el.dataset.key !== key) {
      el.innerHTML = chatMsgHtml(m);
      el.dataset.key = key;
      el.classList.remove('enter');
    }
    prev = el;
  });
  Array.prototype.slice.call(log.children).forEach((ch) => { if (ch.dataset && ch.dataset.mid && !keep[ch.dataset.mid]) ch.remove(); });
  const typing = document.getElementById('chat-typing');
  if (typing) { typing.style.display = S.typing ? '' : 'none'; log.appendChild(typing); }
  if (S.scroll || nearBottom) { S.scroll = false; chatScrollBottom(); requestAnimationFrame(chatScrollBottom); }
}
function chatPatchHead() {
  const head = document.getElementById('chat-head');
  if (head) { const h = chatHeadHtml(); if (head.dataset.h !== h) { head.innerHTML = h; head.dataset.h = h; } }
}
function chatPatchChips() {
  const chips = document.getElementById('chat-chips');
  if (chips) { const c = chatChipsHtml(); if (chips.dataset.h !== c) { chips.innerHTML = c; chips.dataset.h = c; } chips.style.display = c ? '' : 'none'; }
}
function chatPatch() {
  chatPatchHead();
  const card = document.getElementById('chat-card');
  if (card) { const c = chatCardBarHtml(); if (card.dataset.h !== c) { card.innerHTML = c; card.dataset.h = c; } }
  chatPatchLog();
  chatPatchChips();
  const ta = document.getElementById('chat-input');
  if (ta) { const ph = chatPlaceholder(); if (ta.placeholder !== ph) ta.placeholder = ph; }
  if (typeof chatPatchVoice === 'function') chatPatchVoice();
}

/* ============================== sending, tapping, pasting ============================== */
function goSmart() {
  if (!state.smart || !state.smart.msgs) state.smart = chatDefaults();
  state.smart.scroll = true;
  push('smart');
}
let _turnTimer = null, _turnFn = null, _chatGen = 0;
function chatFlush() {
  if (!_turnFn) return;
  clearTimeout(_turnTimer);
  _turnTimer = null;
  const fn = _turnFn;
  fn();
}
function chatAbortTurn() {
  if (!_turnFn && !(state.smart && state.smart.typing)) return;
  clearTimeout(_turnTimer);
  _turnTimer = null;
  _turnFn = null;
  if (state.smart) state.smart.typing = false;
}
// The person's message appears at once; the answer comes after a short «typing…» pause, like a conversation
function chatTurn(echo, fn, opt) {
  const S = state.smart;
  chatFlush();
  const gen = _chatGen;
  if (echo !== null && echo !== undefined) said(String(echo), opt && opt.src ? { src: opt.src } : undefined);
  S.chips = null;
  S.typing = true;
  render();
  const wait = reducedMotion() ? 0 : Math.min(650, 260 + String(echo || '').length * 4);
  _turnFn = () => {
    _turnFn = null;
    _turnTimer = null;
    if (gen !== _chatGen) return;
    S.typing = false;
    try { fn(); } catch (e) { console.error(e); say('یک مشکل پیش آمد؛ دوباره امتحان کنید.'); setChips(idleChips()); }
    S.scroll = true;
    if (state.route === 'smart') render();
  };
  _turnTimer = setTimeout(_turnFn, wait);
}
function chatSend(text, src) {
  const S = state.smart;
  const ta = document.getElementById('chat-input');
  const raw = String(text == null ? (ta ? ta.value : S.input) : text).trim();
  if (!raw) return;
  if (text == null && ta) { ta.value = ''; S.input = ''; autosize(ta); }
  chatTurn(raw, () => assistantHandle(raw, { src: src || 'text' }), { src });
}
function chatPasteFallback() {
  const ta = document.getElementById('chat-input');
  say('اجازهٔ چسباندن داده نشد. انگشت را روی کادر پایین نگه دارید، «Paste» را بزنید و بعد ارسال کنید.');
  setChips(idleChips());
  render();
  if (ta) ta.focus();
}
function chatPaste() {
  if (!(navigator.clipboard && navigator.clipboard.readText)) { chatPasteFallback(); return; }
  navigator.clipboard.readText().then((t) => {
    if (!t || !t.trim()) { fail('حافظهٔ کپی خالی است — اول پیامک را کپی کنید'); return; }
    chatSend(t);
  }, chatPasteFallback);
}
function chatMic() {
  if (typeof voiceToggle === 'function') voiceToggle();
  else fail('میکروفن در این دستگاه در دسترس نیست');
}
// Tapping one of the person's own bubbles puts it back in the box to fix and send again (useful after a mishearing)
function chatReuse(id) {
  const m = state.smart.msgs.find((x) => x.id === id);
  const ta = document.getElementById('chat-input');
  if (!m || !ta) return;
  ta.value = m.text; state.smart.input = m.text; autosize(ta);
  ta.focus();
  try { ta.setSelectionRange(ta.value.length, ta.value.length); } catch (e) { /* ignore */ }
}
function chatClear() {
  chatAbortTurn();
  _chatGen++;
  if (typeof voiceStop === 'function') voiceStop();
  const input = state.smart.input;
  state.smart = chatDefaults();
  state.smart.input = input;
  assistantOpen();
  render();
}
// A tap on a chip or on a button inside a card
function chatDoAct(label, a, g) {
  // the sound chips act at once, inside the tap (the microphone and audio need that on iPhone)
  if (a === 'voicedl') { state.smart.chips = null; voicePackDownload({ mirror: g === 'mirror' }); render(); return; }
  if (a === 'voiceoff') { state.smart.chips = null; render(); voiceUseOffline(); return; }
  if (a === 'open' || a === 'statement' || a === 'form' || a === 'drawpot') { assistantAct(a, g); return; }
  if (a === 'paste') { chatPaste(); return; }
  chatTurn(a === 'send' ? g : label, () => assistantAct(a, g));
}
function chatClick(el) {
  const d = el.dataset;
  switch (d.act) {
    case 'send': chatSend(); break;
    case 'paste': chatPaste(); break;
    case 'mic': case 'micstop': chatMic(); break;
    case 'voiceok': if (state.smart.voice) state.smart.voice.error = ''; voicePaint(true); break;
    case 'dlcancel': VOICE.dl.cancel = true; break;
    case 'clear': chatClear(); break;
    case 'reuse': chatReuse(+d.id); break;
    case 'chip': { const c = (state.smart.chips || [])[+d.i]; if (c) chatDoAct(c.l, c.a, c.g); break; }
    case 'card': chatDoAct(d.l, d.a, d.g); break;
    default: break;
  }
}

/* ============================== keyboard and viewport (iPhone) ============================== */
// On iOS the keyboard does not resize the page: the visual viewport shrinks instead. The shell follows it, so the composer
// sits right above the keys and the page can never stay scrolled after the keyboard goes away.
let _vvBound = false, _lastKb = false;
function chatViewportSync() {
  const root = document.documentElement;
  const vv = window.visualViewport;
  const inSmart = typeof state !== 'undefined' && state && state.route === 'smart' && state.authScreen === 'app';
  const hasOverlay = !!document.querySelector('#overlays .overlay:not(.leaving)');
  if (vv && (inSmart || hasOverlay)) {
    root.style.setProperty('--vvh', Math.round(vv.height) + 'px');
    root.style.setProperty('--vvt', Math.round(vv.offsetTop) + 'px');
    const kb = window.innerHeight - vv.height > 120;
    root.classList.toggle('kb-open', kb);
    if (inSmart && kb !== _lastKb) requestAnimationFrame(chatScrollBottom);
    _lastKb = kb;
  } else {
    root.style.removeProperty('--vvh'); root.style.removeProperty('--vvt'); root.classList.remove('kb-open');
    _lastKb = false;
  }
}
function chatBind() {
  if (_vvBound) return;
  _vvBound = true;
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', chatViewportSync);
    window.visualViewport.addEventListener('scroll', chatViewportSync);
  }
  window.addEventListener('orientationchange', () => setTimeout(chatViewportSync, 300));
  document.addEventListener('focusin', (e) => {
    const t = e.target;
    if (!t) return;
    if (t.id === 'chat-input') {
      [0, 120, 320, 650].forEach((ms) => setTimeout(() => { chatViewportSync(); window.scrollTo(0, 0); }, ms));
    } else if (t.closest && t.closest('.sheet, #content') && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) {
      [80, 320].forEach((ms) => setTimeout(() => {
        chatViewportSync();
        try { t.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); } catch (err) { /* ignore */ }
      }, ms));
    }
  });
  document.addEventListener('focusout', (e) => {
    const t = e.target;
    if (t && (t.id === 'chat-input' || (t.closest && t.closest('.sheet')))) {
      [0, 220, 520].forEach((ms) => setTimeout(chatViewportSync, ms));
    }
  });
  // buttons around the composer and on the cards must not steal focus while typing
  const keep = (e) => {
    if (document.activeElement && document.activeElement.id === 'chat-input' &&
        e.target.closest && e.target.closest('#chat-compose button, #chat-chips .chip, #chat-voice button, #chat-log button')) {
      e.preventDefault();
    }
  };
  document.addEventListener('mousedown', keep);
}
chatBind();
