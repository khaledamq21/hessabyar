/* دفتر حساب — Bottom-sheet renderers (transaction, filters, account, person, recovery code, detail)
   Classic script sharing one global scope with the other files in js/ (loaded in order by index.html). */
'use strict';

/* ============================== render: tx sheet ============================== */
// Parties worth offering for a bank SMS (same sender before, same amount before, recent), shown until the user types
function sheetSuggestHtml(s) {
  const items = (s.suggest || []).map((x) => ({ x, p: state.people.find((p) => p.id === x.id) })).filter((r) => r.p);
  if (!items.length) return '';
  let out = '<div class="form-sub sh-suggest"><div class="sh-sg-row">';
  items.forEach((r, i) => { out += `<button class="chip sm${i === 0 && r.x.why ? ' hint' : ''}" data-action="pickSheetPerson" data-id="${r.p.id}">${esc(r.p.name)}</button>`; });
  out += '</div>';
  if (items[0].x.why) out += `<div class="sh-sg-why">${icon('spark', 12)} ${esc(items[0].p.name)}: ${esc(items[0].x.why)}</div>`;
  return out + '</div>';
}
function sheetPartyResults(s) {
  const q = (s.query || '').trim();
  if (!q) return sheetSuggestHtml(s);
  const accId = s.accountId || activeAccId();
  const nq = typeof normPeopleText === 'function' ? normPeopleText(q) : q;
  const pool = state.people.filter((p) => !p.internal && !p.archived && p.accountId === accId);
  const results = pool.filter((p) => (typeof normPeopleText === 'function' ? normPeopleText(p.name) : p.name).indexOf(nq) > -1).sort((a, b) => a.name.localeCompare(b.name, 'fa')).slice(0, 4);
  const exact = pool.some((p) => (typeof normPeopleText === 'function' ? normPeopleText(p.name) : p.name) === nq);
  let out = '<div class="form-sub">';
  results.forEach((p) => {
    out += `<button class="list-row" style="padding:8px 11px;border-radius:12px;background:var(--chip);border:0" data-action="pickSheetPerson" data-id="${p.id}">
      <span class="main"><span class="t1" style="font-size:13px">${esc(p.name)}</span></span>
      <span style="font-size:11px;font-weight:600;color:${p.balance > 0 ? 'var(--neg)' : p.balance < 0 ? 'var(--pos)' : 'var(--mut)'}">${fmt(p.balance)}</span></button>`;
  });
  if (!exact) out += `<button class="chip sm" style="width:100%;text-align:right;border:1px dashed var(--pri);color:var(--pri)" data-action="createSheetPerson">${icon('plus', 12)} افزودن «${esc(q)}» به‌عنوان طرف حساب جدید</button>`;
  return out + '</div>';
}

function renderTxSheetOverlay() {
  const s = state.sheet;
  if (!s.open) return '';
  const isSale = s.type === 'فروش';
  const isLoan = s.type === 'وام';
  const isTransfer = s.type === 'انتقال';
  const isWithdraw = s.type === 'برداشت';
  const val = storeAmt(s.amount);
  const acc = state.accounts.find((a) => a.id === s.accountId);
  const per = state.people.find((p) => p.id === s.personId);
  const costVal = isSale ? storeAmt(s.costPrice) : 0;
  const overdraft = acc && ((TYPES[s.type].sign < 0 && val > acc.balance) || (isSale && costVal > acc.balance));
  const color = tone(s.type);
  const accLabel = (a) => a.bank.replace('بانک ', '');
  const amt = (v) => (v ? fmtIn(parseInt(toEn(v), 10)) : '');
  const today = jToday();
  const yest = addDays(today.jy, today.jm, today.jd, -1);
  const isToday = s.jy === today.jy && s.jm === today.jm && s.jd === today.jd;
  const isYest = s.jy === yest.jy && s.jm === yest.jm && s.jd === yest.jd;

  let out = '<div class="overlay" data-ov="txsheet"><div class="scrim" data-action="closeSheet"></div><div class="sheet compact fixed">';
  out += '<div class="handle"></div>';
  out += `<div class="sheet-title"><div class="t">${s.fromSms ? 'تکمیل پیامک بانک' + (s.smsTotal > 1 ? ' · ' + faDigits(s.smsIndex) + ' از ' + faDigits(s.smsTotal) : '') : s.editingId ? 'ویرایش تراکنش' : 'ثبت تراکنش'}</div>
    <button class="icon-btn sm" data-action="closeSheet" title="بستن">${icon('close', 15)}</button></div>`;
  if (s.fromSms && (s.smsCardGuessed || s.smsTypeGuessed)) {
    out += '<div class="sms-hint">';
    if (s.smsCardGuessed) out += `<div>کارت را از پیامک نفهمیدم؛ ثبت روی کدام کارت باشد؟</div><div class="sh-sg-row" style="margin-top:6px">${liveAccounts().map((a) => `<button class="chip sm ${a.id === s.accountId ? 'on' : ''}" data-action="smsPickCard" data-id="${a.id}">${esc(a.bank.replace('بانک ', ''))}</button>`).join('')}</div>`;
    if (s.smsTypeGuessed) out += '<div>نوع (واریز یا برداشت) از پیامک معلوم نبود؛ بررسی کنید.</div>';
    out += '</div>';
  }

  out += '<div class="seg" data-seg="type" style="margin-bottom:10px">';
  TYPE_ORDER.forEach((t) => { out += `<button class="${s.type === t ? 'on' : ''}" data-action="pickType" data-value="${t}">${t}</button>`; });
  out += '</div>';

  if (isSale) {
    const cost = storeAmt(s.costPrice);
    const profit = val && cost ? val - cost : null;
    out += `<div class="amt-pair swap" data-once="amt-sale">
      <div class="amt-compact"><div class="cap">قیمت خرید</div>
        <input data-field="sheet.costPrice" data-format="amount" value="${amt(s.costPrice)}" inputmode="numeric" placeholder="۰" style="color:var(--neg)"></div>
      <div class="amt-compact"><div class="cap">قیمت فروش</div>
        <input data-field="sheet.amount" data-format="amount" value="${amt(s.amount)}" inputmode="numeric" placeholder="۰" style="color:var(--pos)"></div>
    </div>
    <div id="sh-profit" style="text-align:center;font-size:12px;font-weight:600;margin-top:6px;color:${profit == null ? 'var(--mut)' : profit > 0 ? 'var(--pos)' : 'var(--neg)'}">${profit == null ? 'سود پس از وارد کردن هر دو قیمت محاسبه می‌شود' : 'سود ' + fmt(profit) + ' ' + esc(cur())}</div>
    <div id="sh-over" style="text-align:center;font-size:11px;font-weight:600;color:var(--neg);margin-top:4px;${overdraft ? '' : 'display:none'}">قیمت خرید بیشتر از موجودی حساب است</div>`;
  } else {
    out += `<div class="amt-compact swap" data-once="amt-one">
      <div class="cap">مبلغ (${esc(cur())})</div>
      <input data-field="sheet.amount" data-format="amount" value="${amt(s.amount)}" inputmode="numeric" placeholder="۰" style="color:${color}">
      <div id="sh-over" style="font-size:11px;font-weight:600;color:var(--neg);${overdraft ? '' : 'display:none'}">بیشتر از موجودی حساب است</div>
    </div>`;
  }

  out += '<div class="form-group" style="margin-top:10px">';

  // The account is always the active card — every card is its own ledger
  out += `<div class="form-row"><span class="k">کارت</span><div class="v"><span class="card-lock">${acc ? `<span class="sw" style="background:${acc.brand}"></span>${esc(acc.bank)}` : '—'}</span></div></div>`;

  if (isLoan) {
    out += `<div class="form-row"><span class="k">بازگشت</span><div class="v" style="flex-wrap:nowrap">
      <input class="inl" data-field="sheet.expectedReturn" data-format="amount" value="${amt(s.expectedReturn)}" inputmode="numeric" placeholder="${s.amount ? amt(s.amount) + ' (اختیاری)' : 'اختیاری'}" style="font-weight:700;color:var(--pri)">
      <span style="font-size:11px;color:var(--mut)">${esc(cur())}</span></div></div>`;
  }

  out += `<div class="form-row" id="sh-party-row"><span class="k">طرف حساب</span><div class="v" style="flex-wrap:nowrap">`;
  if (per) {
    out += `<span style="flex:1 1 auto;min-width:0;display:flex;align-items:baseline;gap:7px;overflow:hidden">
        <b style="font-size:14px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(per.name)}</b>
        ${per.internal ? '' : `<span style="font-size:11px;white-space:nowrap;color:${per.balance > 0 ? 'var(--neg)' : per.balance < 0 ? 'var(--pos)' : 'var(--mut)'}">${fmt(per.balance)}</span>`}
      </span>
      <button class="chip sm" data-action="clearSheetPerson">تغییر</button>`;
  } else {
    out += `<input class="inl" data-field="sheet.query" value="${esc(s.query)}" placeholder="نام را بنویسید؛ اگر نبود، همین‌جا بسازید" autocomplete="off">`;
  }
  out += '</div></div>';
  out += `<div id="sh-party">${per ? '' : sheetPartyResults(s)}</div>`;
  // Everyday expenses, bank interest and profit-pot withdrawals have nobody to name
  if (!per && !isSale) out += `<div class="form-sub" style="padding-top:4px"><button class="chip sm" style="width:100%;text-align:right" data-action="pickSheetPerson" data-id="0">بدون طرف حساب</button></div>`;

  const other = !isToday && !isYest;
  out += `<div class="form-row"><span class="k">تاریخ</span><div class="v">
    <button class="chip sm ${isToday && !s.calOpen ? 'on' : ''}" data-action="pickDateToday">امروز</button>
    <button class="chip sm ${isYest && !s.calOpen ? 'on' : ''}" data-action="pickDateYesterday">دیروز</button>
    <button class="chip sm ${s.calOpen || other ? 'on' : ''}" data-action="toggleCal" style="display:inline-flex;align-items:center;gap:5px">${icon('calendar', 13)}${other ? (s.jy === today.jy ? shortDate(s.jy, s.jm, s.jd) : dateLabel(s.jy, s.jm, s.jd)) : 'تقویم'}</button>
  </div></div>`;
  if (s.calOpen) {
    out += `<div class="form-sub cal-box" data-once="cal" style="padding-top:6px">
      <div class="row-between" style="margin-bottom:8px">
        <button class="icon-btn sm" data-action="calNext" title="ماه بعد">${icon('back', 13)}</button>
        <span style="font-size:13px;font-weight:700">${JMONTHS[s.calM - 1]} ${faDigits(s.calY)}</span>
        <button class="icon-btn sm" style="transform:scaleX(-1)" data-action="calPrev" title="ماه قبل">${icon('back', 13)}</button>
      </div>
      <div class="cal-grid${_calDir ? ' cal-' + _calDir : ''}" style="display:grid;grid-template-columns:repeat(7,1fr);gap:3px">`;
    _calDir = null;
    WEEK.forEach((w) => { out += `<span style="text-align:center;font-size:10.5px;color:var(--mut);padding-bottom:2px">${w}</span>`; });
    const lead = jWeekday(s.calY, s.calM, 1);
    const days = jDaysInMonth(s.calY, s.calM);
    for (let i = 0; i < lead; i++) out += '<span></span>';
    for (let d = 1; d <= days; d++) {
      const isSel = s.calY === s.jy && s.calM === s.jm && d === s.jd;
      out += `<button style="height:36px;border-radius:10px;font-size:13px;font-weight:600;background:${isSel ? 'var(--pri)' : 'var(--chip)'};color:${isSel ? 'var(--bg)' : 'var(--ink)'}" data-action="pickCalDay" data-day="${d}">${faDigits(d)}</button>`;
    }
    out += '</div></div>';
  }

  const scope = s.scope || guessScope(s.type, s.category);
  out += `<div class="form-row"><span class="k">دفتر</span><div class="v"><div class="seg" data-seg="scope" style="flex:1 1 auto">
    <button class="${scope === 'شخصی' ? 'on' : ''}" data-action="pickScope" data-value="شخصی">شخصی</button>
    <button class="${scope === 'کاری' ? 'on' : ''}" data-action="pickScope" data-value="کاری">کاری</button>
  </div></div></div>`;

  let pb = null;
  if (isWithdraw) {
    out += `<div class="form-row"><span class="k">دسته</span><div class="v" style="flex-wrap:nowrap">
      <select class="inl" data-field="sheet.category" aria-label="دسته هزینه">
        <option value="">بدون دسته</option>
        ${CAT_LIST.map((c) => `<option value="${esc(c)}" ${s.category === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}
      </select>
      <span style="flex:0 0 auto;display:flex;color:var(--mut);pointer-events:none">${icon('chevronDown', 15)}</span>
    </div></div>`;
    pb = profitBook();
    out += `<div class="form-row"><span class="k" style="flex-basis:auto">از صندوق سود</span><div class="v" style="justify-content:flex-end;flex-wrap:nowrap">
      <span style="font-size:11px;color:var(--mut);white-space:nowrap">مانده ${fmt(pb.remaining)}</span>
      <button class="switch ${s.fromProfit ? 'on' : ''}" data-action="toggleSheetFromProfit" title="برداشت از صندوق سود"><span class="knob"></span></button>
    </div></div>`;
  }

  if (isSale) {
    out += `<div class="form-row"><span class="k">وضعیت</span><div class="v"><div class="seg" data-seg="paid" style="flex:1 1 auto">
      <button class="${s.paid ? 'on' : ''}" data-action="setPaid" data-value="1">پرداخت‌شده</button>
      <button class="${!s.paid ? 'on neg' : ''}" data-action="setPaid" data-value="0">نسیه</button>
    </div></div></div>`;
  }

  out += `<div class="form-row"><span class="k">یادداشت</span><div class="v" style="flex-wrap:nowrap">
    <textarea class="inl autogrow" data-field="sheet.note" rows="1" maxlength="200" placeholder="اختیاری">${esc(s.note)}</textarea>
  </div></div>`;
  out += '</div>';

  out += '<div class="submit-slot">';
  if (isSale && !s.paid) out += `<div style="font-size:11px;color:var(--neg);margin-top:7px;line-height:17px;text-align:center">قیمت خرید همین حالا از حساب کم می‌شود؛ مبلغ فروش تا وصول، بدهی مشتری است</div>`;
  else if (isSale) out += `<div style="font-size:11px;color:var(--mut);margin-top:7px;line-height:17px;text-align:center">خرید و فروش با هم ثبت می‌شود: قیمت خرید از حساب کم و مبلغ فروش به آن واریز می‌شود</div>`;
  if (isWithdraw && s.fromProfit && pb && val > pb.remaining) out += `<div style="font-size:11px;color:var(--neg);margin-top:7px;text-align:center">بیشتر از مانده صندوق سود — مابقی از سرمایه کم می‌شود</div>`;

  const disabled = !val || (s.personId === null) ? 'disabled' : '';
  if (s.fromSms) {
    if (s.smsSeenBefore) out += '<div style="font-size:11px;color:var(--mut);margin-top:7px;text-align:center">این پیامک قبلاً هم ثبت شده بود؛ ثبت دوباره مانعی ندارد.</div>';
    out += `<div style="font-size:11px;color:var(--mut);margin-top:7px;text-align:center">مبلغ و تاریخ از پیامک بانک خوانده شد · <button style="color:var(--neg);font-size:11px;font-weight:600" data-action="dropSms">کنار گذاشتن این پیامک</button></div>`;
  }
  out += `<button class="big-btn" style="margin-top:12px;height:50px" ${disabled} data-action="submitTx">${s.editingId ? 'ذخیره تغییرات' : 'ثبت ' + s.type}</button>`;
  out += '</div>';
  out += '</div></div>';
  return out;
}

/* ============================== render: tx filter sheet ============================== */
function renderTxFilterSheet() {
  const s = state.tx;
  if (!s.filterSheet || state.route !== 'tx') return '';
  const count = filteredTxs().length;
  let out = '<div class="overlay" data-ov="txfilter"><div class="scrim" data-action="closeTxFilters"></div><div class="sheet compact">';
  out += '<div class="handle"></div>';
  out += `<div class="sheet-title"><div class="t">فیلتر تراکنش‌ها</div>
    <button class="icon-btn sm" data-action="closeTxFilters" title="بستن">${icon('close', 15)}</button></div>`;

  out += `<div class="filter-section" style="margin-top:4px"><div class="h">نوع تراکنش</div><div class="chips-wrap">`;
  out += `<button class="chip sm ${s.filter === 'همه' ? 'on' : ''}" data-action="txFilter" data-value="همه">همه</button>`;
  TYPE_ORDER.forEach((t) => { out += `<button class="chip sm ${s.filter === t ? 'on' : ''}" data-action="txFilter" data-value="${t}">${t}</button>`; });
  out += '</div></div>';

  out += `<div class="filter-section"><div class="h">مرتب‌سازی</div>
    <div class="seg" data-seg="sort">
      <button class="${s.sort === 'date' ? 'on' : ''}" data-action="txSortSet" data-value="date">جدیدترین</button>
      <button class="${s.sort === 'amount' ? 'on' : ''}" data-action="txSortSet" data-value="amount">بیشترین مبلغ</button>
    </div></div>`;

  out += `<div class="filter-section"><div class="h">طرف حساب</div><div class="chips-wrap">`;
  out += `<button class="chip sm ${s.partyFilter === null ? 'on' : ''}" data-action="pickPartyFilter" data-id="">همه</button>`;
  out += `<button class="chip sm ${s.partyFilter === 0 ? 'on' : ''}" data-action="pickPartyFilter" data-id="0">خودم / متفرقه</button>`;
  cardPeople().forEach((p) => { out += `<button class="chip sm ${s.partyFilter === p.id ? 'on' : ''}" data-action="pickPartyFilter" data-id="${p.id}">${esc(p.name)}</button>`; });
  out += '</div></div>';

  out += `<div style="display:flex;gap:8px;margin-top:20px">
    <button class="ghost-btn" style="flex:0 0 112px;height:50px" data-action="resetTxFilterOnly">پاک‌کردن</button>
    <button class="big-btn" style="flex:1 1 auto;height:50px" data-action="closeTxFilters">نمایش ${faDigits(count)} نتیجه</button>
  </div>`;
  out += '</div></div>';
  return out;
}

/* ============================== render: people filter sheet ============================== */
function renderPeopleFilterSheet() {
  const s = state.peopleUi || peopleFilterDefaults();
  if (!s.filterSheet || state.route !== 'people') return '';
  const count = filteredPeople().length;
  let out = '<div class="overlay" data-ov="peoplefilter"><div class="scrim" data-action="closePeopleFilters"></div><div class="sheet compact">';
  out += '<div class="handle"></div>';
  out += `<div class="sheet-title"><div class="t">فیلتر طرف حساب‌ها</div>
    <button class="icon-btn sm" data-action="closePeopleFilters" title="بستن">${icon('close', 15)}</button></div>`;

  // 1. وضعیت حساب (بدهکار قرمز، طلبکار سبز)
  out += `<div class="filter-section" style="margin-top:4px"><div class="h">وضعیت مانده حساب</div><div class="chips-wrap">`;
  const statuses = [
    { id: 'همه', label: 'همه' },
    { id: 'بدهکار', label: 'به من بدهکارند' },
    { id: 'طلبکار', label: 'از من طلب دارند' },
    { id: 'تسویه', label: 'تسویه / بی‌حساب' }
  ];
  statuses.forEach((st) => {
    out += `<button class="chip sm ${s.status === st.id ? 'on' : ''}" data-action="peopleStatusSet" data-value="${st.id}">${esc(st.label)}</button>`;
  });
  out += '</div></div>';

  // 2. نقش طرف حساب
  out += `<div class="filter-section"><div class="h">نقش طرف حساب</div><div class="chips-wrap">`;
  out += `<button class="chip sm ${s.role === 'همه' ? 'on' : ''}" data-action="peopleRoleSet" data-value="همه">همه</button>`;
  PARTY_ROLES.forEach((r) => {
    out += `<button class="chip sm ${s.role === r ? 'on' : ''}" data-action="peopleRoleSet" data-value="${r}">${esc(r)}</button>`;
  });
  out += '</div></div>';

  // 3. مرتب‌سازی
  out += `<div class="filter-section"><div class="h">مرتب‌سازی</div>
    <div class="seg" data-seg="peopleSort">
      <button class="${s.sort === 'recent' ? 'on' : ''}" data-action="peopleSortSet" data-value="recent">جدیدترین</button>
      <button class="${s.sort === 'balance' ? 'on' : ''}" data-action="peopleSortSet" data-value="balance">بیشترین مانده</button>
      <button class="${s.sort === 'name' ? 'on' : ''}" data-action="peopleSortSet" data-value="name">حروف الفبا</button>
    </div></div>`;

  // 4. نمایش بایگانی‌شده‌ها
  out += `<div class="filter-section" style="padding-top:4px"><div class="row-between" style="padding:4px 2px">
    <span style="font-size:12.5px;font-weight:600">نمایش طرف حساب‌های بایگانی‌شده</span>
    <button class="switch ${s.archived ? 'on' : ''}" data-action="peopleToggleArchived" title="نمایش بایگانی"><span class="knob"></span></button>
  </div></div>`;

  out += `<div style="display:flex;gap:8px;margin-top:20px">
    <button class="ghost-btn" style="flex:0 0 112px;height:50px" data-action="resetPeopleFilterOnly">پاک‌کردن</button>
    <button class="big-btn" style="flex:1 1 auto;height:50px" data-action="closePeopleFilters">نمایش ${faDigits(count)} نتیجه</button>
  </div>`;
  out += '</div></div>';
  return out;
}

/* ============================== render: account sheet ============================== */
// Same compact form system as the transaction sheet: label beside value, one grouped card
function renderAccSheetOverlay() {
  const s = state.accSheet;
  if (!s.open) return '';
  let out = '<div class="overlay" data-ov="acc"><div class="scrim" data-action="closeAccSheet"></div><div class="sheet compact">';
  out += '<div class="handle"></div>';
  out += `<div class="sheet-title"><div class="t">${s.editingId ? 'ویرایش حساب' : 'حساب یا کارت جدید'}</div>
    <button class="icon-btn sm" data-action="closeAccSheet" title="بستن">${icon('close', 15)}</button></div>`;
  // live card preview
  out += `<div class="acc-preview" style="background:${s.brand}">
    <span class="chip-num">${esc(shortName((s.bank || '').trim() || 'حساب'))}</span>
    <span style="flex:1 1 auto;min-width:0"><span id="acc-pv-name" style="display:block;font-size:14px;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc((s.bank || '').trim() || 'نام حساب')}</span>
    <span id="acc-pv-pan" dir="ltr" style="display:block;font-size:11.5px;opacity:.85;margin-top:2px;text-align:right;letter-spacing:1px">${s.pan ? faDigits(s.pan) : esc(s.kind)}</span></span>
  </div>`;
  out += '<div class="form-group acc-form" style="margin-top:10px">';
  out += `<div class="form-row"><span class="k">نام حساب</span><div class="v"><input class="inl" data-field="accSheet.bank" value="${esc(s.bank)}" placeholder="مثلاً بانک ملت" autocomplete="off"></div></div>`;
  out += `<div class="form-row"><span class="k">نوع</span><div class="v"><div class="seg" data-seg="acckind" style="flex:1 1 auto">`;
  ACC_KINDS.forEach((k) => { out += `<button class="${s.kind === k ? 'on' : ''}" data-action="pickAccKind" data-value="${k}">${k}</button>`; });
  out += '</div></div></div>';
  out += `<div class="form-row"><span class="k">شماره کارت</span><div class="v"><input class="inl" data-field="accSheet.pan" data-format="pan" value="${esc(s.pan)}" inputmode="numeric" placeholder="۶۱۰۴ ۳۳۷۸ ۹۰۲۱ ۴۸۲۱" autocomplete="off" dir="ltr" style="text-align:right;letter-spacing:.5px"></div></div>`;
  out += `<div class="form-row"><span class="k">شماره شبا</span><div class="v"><input class="inl" data-field="accSheet.iban" data-format="iban" value="${esc(s.iban)}" placeholder="IR…" autocomplete="off" autocapitalize="characters" dir="ltr" style="text-align:right;font-size:13px"></div></div>`;
  // Used to route bank SMS to this card (Mellat SMS show the account number; Blu is matched by name)
  out += `<div class="form-row"><span class="k">شماره حساب</span><div class="v"><input class="inl" data-field="accSheet.accNo" value="${esc(s.accNo || '')}" inputmode="numeric" placeholder="برای تشخیص پیامک بانک (اختیاری)" autocomplete="off" dir="ltr" style="text-align:right"></div></div>`;
  out += `<div class="form-row"><span class="k">واحد پیامک</span><div class="v"><div class="seg" data-seg="smsunit" style="flex:1 1 auto">
    <button class="${(s.smsUnit || 'ریال') === 'ریال' ? 'on' : ''}" data-action="pickSmsUnit" data-value="ریال">ریال</button>
    <button class="${s.smsUnit === 'تومان' ? 'on' : ''}" data-action="pickSmsUnit" data-value="تومان">تومان</button>
  </div></div></div>`;
  out += `<div class="form-row"><span class="k">موجودی اولیه</span><div class="v" style="flex-wrap:nowrap"><input class="inl" data-field="accSheet.opening" data-format="amount" value="${s.opening ? fmtIn(parseInt(toEn(s.opening), 10)) : ''}" inputmode="numeric" placeholder="۰" style="font-weight:700"><span style="font-size:11px;color:var(--mut)">${esc(cur())}</span></div></div>`;
  out += `<div class="form-row"><span class="k">رنگ کارت</span><div class="v swatches">`;
  BRANDS.forEach((b) => { out += `<button class="swatch${s.brand === b ? ' on' : ''}" style="background:${b}" data-action="pickAccBrand" data-value="${encodeURIComponent(b)}" aria-label="رنگ کارت"></button>`; });
  out += '</div></div>';
  out += '</div>';
  out += `<div class="submit-slot"><button class="big-btn" style="margin-top:14px;height:50px" data-action="saveAccount">${s.editingId ? 'ذخیره تغییرات' : 'افزودن حساب'}</button>`;
  if (s.editingId) {
    const n = state.txs.filter((t) => t.accountId === s.editingId).length;
    out += `<button class="ghost-btn" style="margin-top:10px;height:44px;color:var(--neg)" data-action="deleteAccount" data-id="${s.editingId}">${s.delArmed ? 'برای حذف کارت و ' + faDigits(n) + ' تراکنشش دوباره بزنید' : 'حذف کارت'}</button>`;
  }
  out += '</div>';
  out += '</div></div>';
  return out;
}

/* ============================== render: person sheet ============================== */
function renderPersonSheetOverlay() {
  const s = state.personSheet;
  if (!s.open) return '';
  const val = parseInt(toEn(s.opening) || '0', 10);
  let out = '<div class="overlay" data-ov="person"><div class="scrim" data-action="closePersonSheet"></div><div class="sheet compact">';
  out += '<div class="handle"></div>';
  out += `<div class="sheet-title"><div class="t">${s.editingId ? 'ویرایش طرف حساب' : 'طرف حساب جدید'}</div>
    <button class="icon-btn sm" data-action="closePersonSheet" title="بستن">${icon('close', 15)}</button></div>`;
  out += '<div class="form-group person-form">';
  out += `<div class="form-row"><span class="k">نام</span><div class="v"><input class="inl" data-field="personSheet.name" value="${esc(s.name)}" placeholder="مثلاً علی رضایی" autocomplete="off"></div></div>`;
  out += `<div class="form-row"><span class="k">نقش</span><div class="v">`;
  PARTY_ROLES.forEach((r) => { out += `<button class="chip sm ${s.role === r ? 'on' : ''}" data-action="pickPersonRole" data-value="${r}">${r}</button>`; });
  out += '</div></div>';
  out += `<div class="form-row"><span class="k">مانده اولیه</span><div class="v" style="flex-wrap:nowrap"><input class="inl" data-field="personSheet.opening" data-format="amount" value="${val ? fmtIn(val) : ''}" inputmode="numeric" placeholder="۰ (بی‌حساب)" style="font-weight:700"><span style="font-size:11px;color:var(--mut)">${esc(cur())}</span></div></div>`;
  out += `<div class="form-row"><span class="k">جهت</span><div class="v"><div class="seg" data-seg="pdir" style="flex:1 1 auto">
    <button class="${s.dir !== 'me' ? 'on' : ''}" data-action="pickPersonDir" data-value="they">او بدهکار است</button>
    <button class="${s.dir === 'me' ? 'on neg' : ''}" data-action="pickPersonDir" data-value="me">من بدهکارم</button>
  </div></div></div>`;
  out += '</div>';
  if (s.editingId) {
    const p = state.people.find((x) => x.id === s.editingId);
    const used = state.txs.some((t) => t.personId === s.editingId);
    if (p && !used) {
      out += `<button class="ghost-btn" style="margin-top:10px;height:44px;color:var(--neg)" data-action="deletePerson" data-id="${p.id}">${s.delArmed ? 'برای حذف دوباره بزنید' : 'حذف این طرف حساب'}</button>`;
    } else if (p) {
      out += `<button class="ghost-btn" style="margin-top:10px;height:44px" data-action="archivePerson" data-id="${p.id}">${p.archived ? 'بازگردانی از بایگانی' : 'بایگانی (پنهان از فهرست‌ها، تاریخچه می‌ماند)'}</button>`;
    }
  }
  out += `<div class="subtle" style="margin:8px 4px 0;line-height:18px">اگر از قبل با این شخص حساب باز دارید، مبلغ و جهتش را وارد کنید؛ وگرنه خالی بگذارید.</div>`;
  out += `<div class="submit-slot"><button class="big-btn" style="margin-top:14px;height:50px" data-action="savePerson">${s.editingId ? 'ذخیره تغییرات' : 'افزودن طرف حساب'}</button></div>`;
  out += '</div></div>';
  return out;
}

/* ============================== render: SMS paste fallback ============================== */
function renderSmsPasteOverlay() {
  const s = state.smsPaste;
  if (!s || !s.open || state.authScreen !== 'app') return '';
  return `<div class="overlay" data-ov="smspaste"><div class="scrim" data-action="closeSmsPaste"></div><div class="sheet compact">
    <div class="handle"></div>
    <div class="sheet-title"><div class="t">چسباندن پیامک بانک</div><button class="icon-btn sm" data-action="closeSmsPaste" title="بستن">${icon('close', 15)}</button></div>
    <div class="subtle" style="line-height:20px;margin-bottom:10px">اجازهٔ خواندن حافظهٔ کپی داده نشد. داخل کادر انگشت نگه دارید و «Paste» را بزنید. چند پیامک را هم می‌توانید یک‌جا بچسبانید.</div>
    <div class="form-group"><div class="form-row"><div class="v"><textarea class="inl" data-field="smsPaste.text" rows="5" style="height:120px;max-height:200px" placeholder="متن پیامک بانک را اینجا بچسبانید">${esc(s.text)}</textarea></div></div></div>
    <div class="submit-slot"><button class="big-btn" style="margin-top:14px;height:50px" data-action="smsPasteImport">ثبت</button></div>
  </div></div>`;
}

/* ============================== render: recovery code sheet ============================== */
function renderRecoveryOverlay() {
  const r = state.rcode;
  if (!r || !r.open || state.authScreen !== 'app') return '';
  return `<div class="overlay" data-ov="rcode"><div class="scrim" data-action="closeRecoveryCode"></div><div class="sheet compact">
    <div class="handle"></div>
    <div class="sheet-title"><div class="t">کد بازیابی شما</div><button class="icon-btn sm" data-action="closeRecoveryCode" title="بستن">${icon('close', 15)}</button></div>
    <div style="display:flex;flex-direction:column;align-items:center;text-align:center;gap:10px;padding:4px 6px 0">
      <span style="width:52px;height:52px;border-radius:18px;background:rgba(74,225,131,.14);color:var(--pos);display:flex;align-items:center;justify-content:center">${icon('shield', 26)}</span>
      <div style="font-size:12.5px;color:var(--mut);line-height:21px">اگر رمز را فراموش کنید، فقط با این کد می‌توانید وارد شوید. آن را جای امنی یادداشت کنید — دوباره نمایش داده نمی‌شود.</div>
      <div class="rc-code" dir="ltr">${esc(r.code)}</div>
    </div>
    <div style="display:flex;gap:9px;margin-top:16px">
      <button class="ghost-btn" style="flex:0 0 120px;height:50px;display:flex;align-items:center;justify-content:center;gap:7px" data-action="copyRecoveryCode">${icon('copy', 15)} کپی</button>
      <button class="big-btn" style="flex:1 1 auto;height:50px" data-action="closeRecoveryCode">یادداشت کردم</button>
    </div>
  </div></div>`;
}

/* ============================== render: tx detail sheet ============================== */
function renderDetailOverlay() {
  const d = state.detail;
  if (!d.open) return '';
  const t = state.txs.find((x) => x.id === d.id);
  if (!t) return '';
  const v = txView(t);
  const acc = state.accounts.find((a) => a.id === t.accountId);
  const per = state.people.find((p) => p.id === t.personId);
  const isSale = t.type === 'فروش' && t.costPrice;
  const isLoan = t.type === 'وام';
  const isNesieh = t.type === 'فروش' && t.paid === false;

  let out = '<div class="overlay" data-ov="detail"><div class="scrim" data-action="closeDetail"></div><div class="sheet">';
  out += '<div class="handle"></div>';
  out += `<div style="display:flex;flex-direction:column;align-items:center;gap:10px">
    <span style="width:52px;height:52px;border-radius:18px;background:var(--chip);display:flex;align-items:center;justify-content:center;font-size:20px;font-weight:700;color:${v.color}">${esc(v.glyph)}</span>
    <span class="subtle">${esc(t.type)}${t.autoFor ? ' · وصول فروش' : ''}</span>
    <span style="display:flex;align-items:baseline;gap:6px"><span style="font-size:28px;font-weight:700;color:${v.color}">${v.amountText.charAt(0) === '+' || v.amountText.charAt(0) === '−' ? v.amountText.charAt(0) : ''}<span data-count="det-${t.id}" data-val="${t.amount}" data-intro="1">${fmt(t.amount)}</span></span><span class="subtle">${esc(cur())}</span></span>
  </div>`;

  if (isSale) {
    out += `<div style="display:flex;gap:10px;margin-top:14px">
      <div style="flex:1 1 0;border-radius:16px;background:var(--chip);border:1px solid var(--line);padding:10px;text-align:center"><div class="subtle">قیمت خرید</div><div style="font-size:15px;font-weight:700;color:var(--neg);margin-top:4px">${fmt(t.costPrice)}</div></div>
      <div style="flex:1 1 0;border-radius:16px;background:var(--chip);border:1px solid var(--line);padding:10px;text-align:center"><div class="subtle">سود خالص</div><div style="font-size:15px;font-weight:700;color:var(--pos);margin-top:4px">${fmt(t.amount - t.costPrice)}</div></div>
    </div>`;
  }
  if (isLoan) {
    out += `<div style="display:flex;gap:10px;margin-top:14px">
      <div style="flex:1 1 0;border-radius:16px;background:var(--chip);border:1px solid var(--line);padding:10px;text-align:center"><div class="subtle">بازگشت مورد انتظار</div><div style="font-size:15px;font-weight:700;color:var(--pri);margin-top:4px">${fmt(t.expectedReturn || t.amount)}</div></div>
      <div style="flex:1 1 0;border-radius:16px;background:var(--chip);border:1px solid var(--line);padding:10px;text-align:center"><div class="subtle">سود یا کارمزد</div><div style="font-size:15px;font-weight:700;color:var(--neg);margin-top:4px">${fmt(Math.max(0, (t.expectedReturn || t.amount) - t.amount))}</div></div>
    </div>`;
  }
  if (isNesieh) {
    out += `<div style="display:flex;justify-content:center;margin-top:12px"><span class="pill" style="background:rgba(220,70,50,.15);color:var(--neg);border:1px solid rgba(220,70,50,.3)">نسیه — هنوز وصول نشده</span></div>
    <div style="text-align:center;font-size:11px;color:var(--mut);margin-top:7px;line-height:17px">قیمت خرید ${fmt(t.costPrice)} ${esc(cur())} از حساب کم شد · بدهی مشتری ${fmt(t.amount)} ${esc(cur())}</div>`;
  }

  out += `<div class="plain-card" style="overflow:hidden;margin-top:18px">
    <div style="display:flex;align-items:center;gap:10px;padding:13px 16px;border-bottom:1px solid var(--line)"><span class="subtle" style="flex:0 0 78px">حساب</span><span style="flex:1 1 auto;font-size:13px;font-weight:500">${esc(acc ? acc.bank : '—')}${t.targetId ? ' ← ' + esc((state.accounts.find((a) => a.id === t.targetId) || {}).bank || '') : ''}</span></div>
    <div style="display:flex;align-items:center;gap:10px;padding:13px 16px;border-bottom:1px solid var(--line)"><span class="subtle" style="flex:0 0 78px">طرف حساب</span><span style="flex:1 1 auto;font-size:13px;font-weight:500">${esc(per ? per.name : '—')}</span></div>
    <div style="display:flex;align-items:center;gap:10px;padding:13px 16px;${t.note ? 'border-bottom:1px solid var(--line)' : ''}"><span class="subtle" style="flex:0 0 78px">تاریخ</span><span style="flex:1 1 auto;font-size:13px;font-weight:500">${v.date}</span></div>
    ${t.note ? `<div style="display:flex;align-items:flex-start;gap:10px;padding:13px 16px"><span class="subtle" style="flex:0 0 78px">یادداشت</span><span style="flex:1 1 auto;min-width:0;font-size:13px;font-weight:500;line-height:21px;word-break:break-word">${esc(t.note)}</span></div>` : ''}
  </div>`;

  const parentSale = t.autoFor ? state.txs.find((x) => x.id === t.autoFor) : null;
  if (parentSale) {
    out += `<div style="margin-top:12px;padding:9px 12px;border-radius:12px;background:var(--chip);font-size:11.5px;color:var(--mut);text-align:center;line-height:18px">این واریز به‌صورت خودکار همراه «${esc(parentSale.title)}» ثبت شده است.</div>`;
  }
  out += `<div style="display:flex;gap:10px;margin-top:16px">
    <button class="big-btn" style="flex:1 1 0" data-action="openEditSheet" data-id="${parentSale ? parentSale.id : t.id}">${parentSale ? 'ویرایش فروش اصلی' : 'ویرایش'}</button>
    <button class="ghost-btn" style="flex:0 0 118px;color:var(--neg)" data-action="deleteDetailTx">${d.confirmDelete ? 'مطمئنید؟' : 'حذف'}</button>
  </div>`;
  out += '</div></div>';
  return out;
}

/* ============================== render: SMS batch overlay ============================== */
function smsBatchPartyHtml(it) {
  const q = (it.query || '').trim();
  const pool = state.people.filter((p) => !p.internal && !p.archived && p.accountId === it.accountId);
  if (q) {
    const nq = typeof normPeopleText === 'function' ? normPeopleText(q) : q;
    const matches = pool.filter((p) => (typeof normPeopleText === 'function' ? normPeopleText(p.name) : p.name).indexOf(nq) > -1)
      .sort((a, b) => a.name.localeCompare(b.name, 'fa')).slice(0, 6);
    const exact = pool.some((p) => (typeof normPeopleText === 'function' ? normPeopleText(p.name) : p.name) === nq);
    let out = '<div class="chips-wrap">';
    matches.forEach((p) => {
      out += `<button class="chip sm ${it.personId === p.id ? 'on' : ''}" data-action="smsBatchSetPerson" data-key="${it.key}" data-id="${p.id}">${esc(p.name)}</button>`;
    });
    if (!exact) {
      out += `<button class="chip sm" style="border:1px dashed var(--pri);color:var(--pri)" data-action="smsBatchCreatePerson" data-key="${it.key}">${icon('plus', 12)} افزودن «${esc(q)}»</button>`;
    }
    return out + '</div>';
  }
  const seen = {};
  const list = [];
  (it.suggest || []).forEach((sug) => {
    const p = pool.find((x) => x.id === sug.id);
    if (p && !seen[p.id]) { seen[p.id] = 1; list.push(p); }
  });
  if (it.personId && it.personId !== 0 && !seen[it.personId]) {
    const curPer = pool.find((x) => x.id === it.personId);
    if (curPer) { seen[curPer.id] = 1; list.unshift(curPer); }
  }
  pool.forEach((p) => {
    if (!seen[p.id] && list.length < 8) { seen[p.id] = 1; list.push(p); }
  });
  let out = '<div class="chips-wrap">';
  out += `<button class="chip sm ${it.personId === 0 ? 'on' : ''}" data-action="smsBatchSetPerson" data-key="${it.key}" data-id="0">بدون طرف حساب</button>`;
  list.forEach((p) => {
    out += `<button class="chip sm ${it.personId === p.id ? 'on' : ''}" data-action="smsBatchSetPerson" data-key="${it.key}" data-id="${p.id}">${esc(p.name)}</button>`;
  });
  return out + '</div>';
}
function renderSmsBatchOverlay() {
  const b = state.smsBatch;
  if (!b || !b.open || state.authScreen !== 'app') return '';
  const items = b.items || [];
  const selectedCount = items.filter((x) => x.selected).length;
  const allSelected = items.length > 0 && selectedCount === items.length;
  const live = liveAccounts();
  const curName = esc(cur());

  let out = '<div class="overlay" data-ov="smsbatch"><div class="scrim" data-action="smsBatchClose"></div><div class="sheet" style="max-height:90dvh;max-height:calc(var(--vvh, 100dvh) - 16px);display:flex;flex-direction:column">';
  out += '<div class="handle"></div>';
  out += `<div class="sheet-title">
    <div>
      <div class="t">ثبت دسته‌ای پیامک‌های بانک</div>
      <div style="font-size:11.5px;color:var(--mut);margin-top:2px">${faDigits(selectedCount)} از ${faDigits(items.length)} پیامک انتخاب شده</div>
    </div>
    <button class="icon-btn sm" data-action="smsBatchClose" title="بستن">${icon('close', 15)}</button>
  </div>`;

  // Top action strip
  out += `<div class="row-between" style="padding:0 2px 10px;border-bottom:1px solid var(--line);margin-bottom:10px">
    <button class="chip sm" data-action="smsBatchToggleAll">${allSelected ? 'لغو انتخاب همه' : 'انتخاب همه'}</button>
    <button class="chip sm ${b.extraOpen ? 'on' : ''}" data-action="smsToggleExtra">${icon('plus', 12)} افزودن پیامک دیگر</button>
  </div>`;

  if (b.extraOpen) {
    out += `<div class="plain-card" style="padding:12px;margin-bottom:12px;background:var(--card2);border-color:var(--pri)">
      <div style="font-size:12px;font-weight:600;color:var(--pri);margin-bottom:6px">چسباندن پیامک‌های بانکی جدید</div>
      <textarea class="inl autogrow" data-field="smsBatch.extraText" rows="3" style="height:82px;font-size:16px" placeholder="متن پیامک‌های جدید را اینجا بچسبانید...">${esc(b.extraText || '')}</textarea>
      <div style="display:flex;gap:8px;margin-top:8px;justify-content:flex-end">
        <button class="chip sm" data-action="smsToggleExtra">انصراف</button>
        <button class="chip sm on" data-action="smsAppendExtra">افزودن به لیست</button>
      </div>
    </div>`;
  }

  out += '<div class="sms-batch-list" style="flex:1 1 auto;overflow-y:auto;display:flex;flex-direction:column;gap:10px;padding:2px">';
  items.forEach((it) => {
    const isWd = it.type === 'برداشت';
    const acc = live.find((a) => a.id === it.accountId) || live[0];
    const per = it.personId ? state.people.find((p) => p.id === it.personId) : null;
    const perName = it.personId === 0 ? 'بدون طرف حساب' : (per ? per.name : 'انتخاب طرف حساب');
    const color = it.type === 'برداشت' ? 'var(--neg)' : 'var(--pos)';

    out += `<div class="plain-card sms-batch-card${it.selected ? ' sel' : ''}" style="padding:12px 14px;border:${it.selected ? '1.5px solid var(--pri)' : '1px solid var(--line)'}">
      <div style="display:flex;align-items:center;gap:10px">
        <button class="check-box-btn${it.selected ? ' on' : ''}" data-action="smsBatchToggle" data-key="${it.key}" aria-label="انتخاب پیامک">
          ${it.selected ? icon('check', 14) : ''}
        </button>
        <div style="flex:1 1 auto;min-width:0;display:flex;align-items:baseline;justify-content:space-between;gap:8px">
          <div style="display:flex;align-items:center;gap:6px">
            <span class="tbadge" style="color:${color};font-weight:700">${esc(it.type)}</span>
            <span style="font-size:15px;font-weight:800;color:${color}">${fmt(it.amount)} <small style="font-size:11px;color:var(--mut)">${curName}</small></span>
          </div>
          <span style="font-size:11px;color:var(--mut)">${dateLabel(it.jy, it.jm, it.jd)}</span>
        </div>
        <button class="icon-btn sm" data-action="smsBatchExpand" data-key="${it.key}" title="تنظیمات این پیامک" style="transform:${it.expanded ? 'rotate(180deg)' : 'none'};transition:transform .2s">
          ${icon('chevronDown', 15)}
        </button>
      </div>

      <div style="display:flex;align-items:center;gap:7px;margin-top:8px;flex-wrap:wrap">
        <span class="chip-sm-tag" style="background:${acc ? acc.brand : 'var(--chip)'};color:#fff">${esc(acc ? acc.short : 'کارت')}</span>
        <span style="font-size:12px;color:var(--mut)">طرف حساب:</span>
        <button class="chip sm" data-action="smsBatchExpand" data-key="${it.key}" style="max-width:180px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(perName)}</button>
        ${it.category ? `<span class="tbadge" style="background:var(--chip);color:var(--ink)">${esc(it.category)}</span>` : ''}
        ${it.note ? `<span style="font-size:11px;color:var(--mut);max-width:130px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(it.note)}</span>` : ''}
      </div>`;

    if (it.expanded) {
      out += `<div class="sms-batch-exp" style="margin-top:12px;padding-top:10px;border-top:1px dashed var(--line);display:flex;flex-direction:column;gap:9px">
        <div style="display:flex;align-items:center;gap:8px">
          <span style="font-size:11.5px;color:var(--mut);flex:0 0 50px">نوع:</span>
          <div class="seg" style="flex:1 1 auto">
            <button class="${it.type === 'برداشت' ? 'on' : ''}" data-action="smsBatchSetType" data-key="${it.key}" data-value="برداشت">برداشت</button>
            <button class="${it.type === 'واریز' ? 'on' : ''}" data-action="smsBatchSetType" data-key="${it.key}" data-value="واریز">واریز</button>
            <button class="${it.type === 'سود' ? 'on' : ''}" data-action="smsBatchSetType" data-key="${it.key}" data-value="سود">سود</button>
          </div>
        </div>

        <div style="display:flex;align-items:center;gap:8px">
          <span style="font-size:11.5px;color:var(--mut);flex:0 0 50px">کارت:</span>
          <div class="chips-wrap" style="flex:1 1 auto">
            ${live.map((a) => `<button class="chip sm ${a.id === it.accountId ? 'on' : ''}" data-action="smsBatchSetCard" data-key="${it.key}" data-id="${a.id}">${esc(a.bank.replace('بانک ', ''))}</button>`).join('')}
          </div>
        </div>

        <div style="display:flex;align-items:flex-start;gap:8px">
          <span style="font-size:11.5px;color:var(--mut);flex:0 0 50px;padding-top:8px">طرف:</span>
          <div style="flex:1 1 auto;min-width:0;display:flex;flex-direction:column;gap:6px">
            <input class="inl" data-action-input="smsBatchQuery" data-key="${it.key}" value="${esc(it.query || '')}" placeholder="جستجو یا افزودن طرف حساب…" autocomplete="off" style="background:var(--chip);border:1px solid var(--line);border-radius:10px;padding:7px 10px;font-size:16px;color:var(--ink)">
            <div class="sms-batch-party-results" data-batch-party="${it.key}">${smsBatchPartyHtml(it)}</div>
          </div>
        </div>

        ${isWd ? `<div style="display:flex;align-items:center;gap:8px">
          <span style="font-size:11.5px;color:var(--mut);flex:0 0 50px">دسته:</span>
          <select class="inl" data-action-change="smsBatchSetCat" data-key="${it.key}" style="flex:1 1 auto;background:var(--chip);border:1px solid var(--line);border-radius:10px;padding:7px 10px;font-size:16px;color:var(--ink)">
            <option value="">بدون دسته</option>
            ${CAT_LIST.map((c) => `<option value="${esc(c)}" ${it.category === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}
          </select>
        </div>` : ''}

        <div style="display:flex;align-items:center;gap:8px">
          <span style="font-size:11.5px;color:var(--mut);flex:0 0 50px">یادداشت:</span>
          <input class="inl" data-action-input="smsBatchSetNote" data-key="${it.key}" value="${esc(it.note)}" placeholder="اختیاری..." style="flex:1 1 auto;background:var(--chip);border:1px solid var(--line);border-radius:10px;padding:7px 10px;font-size:16px;color:var(--ink)">
        </div>

        <div style="font-size:11px;color:var(--mut);direction:ltr;text-align:right;opacity:.7;padding-top:4px">
          ${esc(it.raw.replace(/\n/g, ' '))}
        </div>
      </div>`;
    }

    out += '</div>';
  });
  out += '</div>';

  out += `<div class="submit-slot" style="margin-top:14px;padding-top:10px;border-top:1px solid var(--line);display:flex;gap:10px">
    <button class="ghost-btn" style="flex:0 0 100px;height:48px" data-action="smsBatchClose">انصراف</button>
    <button class="big-btn" style="flex:1 1 auto;height:48px" ${selectedCount ? '' : 'disabled'} data-action="smsCommitBatch">
      ثبت ${faDigits(selectedCount)} پیامک بانکی
    </button>
  </div>`;

  out += '</div></div>';
  return out;
}

/* ============================== render: statement overlay ============================== */
function renderStatementOverlay() {
  const stState = state.statement;
  if (!stState || !stState.open || state.authScreen !== 'app') return '';
  const p = state.people.find((x) => x.id === stState.personId);
  if (!p) return '';
  const st = buildCounterpartyStatement(p.id);
  if (!st) return '';

  const isDebtor = st.finalBalance > 0;
  const isCreditor = st.finalBalance < 0;
  // Debtor = Red (--neg), Creditor = Green (--pos)
  const statusColor = st.finalBalance === 0 ? 'var(--mut)' : (isDebtor ? 'var(--neg)' : 'var(--pos)');

  let out = '<div class="overlay" data-ov="statement"><div class="scrim" data-action="closeStatement"></div><div class="sheet" style="max-height:90dvh;max-height:calc(var(--vvh, 100dvh) - 16px);display:flex;flex-direction:column">';
  out += '<div class="handle"></div>';
  out += `<div class="sheet-title">
    <div>
      <div class="t">صورت‌حساب ${esc(p.name)}</div>
      <div style="font-size:11.5px;color:var(--mut);margin-top:2px">${p.internal ? 'تراکنش‌های شخصی و متفرقه' : esc(p.role || '')}${st.accountName ? ' · ' + esc(st.accountName) : ''}</div>
    </div>
    <button class="icon-btn sm" data-action="closeStatement" title="بستن">${icon('close', 15)}</button>
  </div>`;

  // Balance status card
  out += `<div class="plain-card" style="padding:14px 16px;text-align:center;margin-bottom:12px;background:var(--card2)">
    <div style="font-size:12px;color:var(--mut)">${esc(st.statusLabel)}</div>
    <div style="font-size:24px;font-weight:800;color:${statusColor};margin-top:4px">
      ${fmt(Math.abs(st.finalBalance))} <span style="font-size:12px;color:var(--mut)">${esc(cur())}</span>
    </div>
    <div style="display:flex;gap:10px;margin-top:10px;padding-top:10px;border-top:1px solid var(--line)">
      <div style="flex:1 1 0;text-align:right">
        <span style="font-size:11px;color:var(--mut)">${st.internal ? 'جمع خروجی' : 'جمع بدهکاری'}: </span>
        <b style="font-size:12px;color:var(--neg)">${fmt(st.totalDebit)}</b>
      </div>
      <div style="flex:1 1 0;text-align:left">
        <span style="font-size:11px;color:var(--mut)">${st.internal ? 'جمع ورودی' : 'جمع پرداخت‌ها'}: </span>
        <b style="font-size:12px;color:var(--pos)">${fmt(st.totalCredit)}</b>
      </div>
    </div>
  </div>`;
  if (st.opening) {
    out += `<div style="display:flex;justify-content:space-between;align-items:center;padding:8px 12px;margin-bottom:10px;border-radius:12px;background:var(--chip);border:1px dashed var(--line);font-size:11.5px">
      <span style="color:var(--mut)">مانده اولیه پیش از شروع دفتر</span>
      <b style="color:${st.opening > 0 ? 'var(--neg)' : 'var(--pos)'}">${fmt(Math.abs(st.opening))} ${esc(cur())} (${st.opening > 0 ? 'بدهکار' : 'طلبکار'})</b>
    </div>`;
  }

  // Action buttons
  out += `<div style="display:flex;gap:8px;margin-bottom:12px">
    <button class="big-btn" style="flex:1 1 auto;height:42px;display:flex;align-items:center;justify-content:center;gap:6px" data-action="printStatementPdf" data-id="${p.id}">
      ${icon('share', 15)} خروجی PDF / چاپ
    </button>
    <button class="ghost-btn" style="flex:1 1 auto;height:42px;display:flex;align-items:center;justify-content:center;gap:6px" data-action="copyStatementText" data-id="${p.id}">
      ${icon('copy', 15)} کپی متن
    </button>
  </div>`;

  // Transaction table preview
  out += '<div style="flex:1 1 auto;overflow-y:auto;border-radius:14px;border:1px solid var(--line);background:var(--card);overflow-x:auto;-webkit-overflow-scrolling:touch">';
  out += `<table style="width:100%;min-width:400px;border-collapse:collapse;font-size:12px;text-align:right">
    <thead>
      <tr style="background:var(--chip);color:var(--mut);border-bottom:1px solid var(--line)">
        <th style="padding:8px 10px;font-weight:600">تاریخ</th>
        <th style="padding:8px 10px;font-weight:600">شرح</th>
        <th style="padding:8px 10px;font-weight:600;text-align:center">${st.internal ? 'خروجی' : 'بدهکار'}</th>
        <th style="padding:8px 10px;font-weight:600;text-align:center">${st.internal ? 'ورودی' : 'پرداخت'}</th>
        ${st.internal ? '' : '<th style="padding:8px 10px;font-weight:600;text-align:center">مانده</th>'}
      </tr>
    </thead>
    <tbody>`;

  if (st.rows && st.rows.length) {
    st.rows.forEach((r) => {
      out += `<tr style="border-bottom:1px solid var(--line)">
        <td style="padding:9px 10px;white-space:nowrap;font-size:11px;color:var(--mut)">${esc(r.date)}</td>
        <td style="padding:9px 10px"><div style="font-weight:600">${esc(r.typeLabel)}</div><div style="font-size:10.5px;color:var(--mut);max-width:140px;overflow:hidden;text-overflow:ellipsis">${esc(r.desc)}</div></td>
        <td style="padding:9px 10px;text-align:center;color:var(--neg);font-weight:600">${r.debit ? fmt(r.debit) : '—'}</td>
        <td style="padding:9px 10px;text-align:center;color:var(--pos);font-weight:600">${r.credit ? fmt(r.credit) : '—'}</td>
        ${st.internal ? '' : `<td style="padding:9px 10px;text-align:center;font-weight:600;color:${r.runTone === 'neg' ? 'var(--neg)' : r.runTone === 'pos' ? 'var(--pos)' : 'var(--mut)'}">${esc(r.runText)}</td>`}
      </tr>`;
    });
  } else {
    out += `<tr><td colspan="${st.internal ? 4 : 5}" style="padding:24px;text-align:center;color:var(--mut)">تراکنشی برای این طرف حساب ثبت نشده است</td></tr>`;
  }

  out += `</tbody></table></div>`;
  out += '</div></div>';
  return out;
}
