/* دفتر حساب — Main render loop, event delegation, install (PWA) and startup
   Classic script sharing one global scope with the other files in js/ (loaded in order by index.html). */
'use strict';

/* ============================== main render ============================== */
function renderContent() {
  switch (state.route) {
    case 'home': return renderHome();
    case 'tx': return renderTxList();
    case 'accounts': return renderAccounts();
    case 'people': return renderPeople();
    case 'person': return renderPersonDetail();
    case 'report': return renderReport();
    case 'profit': return renderProfit();
    case 'profile': return renderProfilePage();
    case 'notifications': return renderNotifications();
    case 'smart': return renderSmart();
    case 'voiceSettings': return renderVoiceSettings();
    case 'settings': return renderSettings();
    default: return renderHome();
  }
}
function renderAuth() {
  switch (state.authScreen) {
    case 'signup': return renderSignup();
    case 'recover': return renderRecover();
    case 'welcome': return renderWelcome();
    default: return renderLogin();
  }
}

// A rendering bug or bad data must never leave a blank screen with no way out
function render() {
  try { renderApp(); } catch (err) {
    console.error(err);
    renderCrash();
  }
}
function renderCrash() {
  const c = document.getElementById('content');
  if (!c) return;
  document.body.classList.remove('chat-mode');
  ['nav-wrap', 'overlays'].forEach((id) => { const e = document.getElementById(id); if (e) e.innerHTML = ''; });
  a11yOverlays(false);
  const snaps = loadSnaps();
  c.innerHTML = `<div class="screen" style="padding-top:40px;text-align:center">
    <div style="font-size:18px;font-weight:700">مشکلی در نمایش پیش آمد</div>
    <div class="subtle" style="margin-top:8px;line-height:21px">داده‌های شما پاک نشده. می‌توانید یک فایل پشتیبان بگیرید، آخرین نسخهٔ خودکار را برگردانید یا دوباره امتحان کنید.</div>
    <div style="display:flex;flex-direction:column;gap:9px;margin-top:20px">
      <button class="big-btn" data-action="exportBackup">ذخیرهٔ فایل پشتیبان</button>
      ${snaps.length ? `<button class="ghost-btn" data-action="crashRestore">بازگردانی نسخهٔ خودکار ${snapWhen(snaps[0].at)}</button>` : ''}
      <button class="ghost-btn" data-action="reloadApp">بارگذاری دوباره</button>
    </div></div>`;
}
function renderApp() {
  const active = document.activeElement;
  let restore = null;
  if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA') && active.dataset && active.dataset.field) {
    restore = { field: active.dataset.field, start: active.selectionStart, end: active.selectionEnd, caretEnd: active.dataset.format === 'amount' };
  }
  CUR_FACTOR = cur() === 'ریال' ? 10 : 1;

  const contentEl = document.getElementById('content');
  const navEl = document.getElementById('nav-wrap');
  const overlaysEl = document.getElementById('overlays');
  const topbarEl = document.getElementById('topbar');
  const isAuth = state.authScreen !== 'app';

  // topbar: hide on auth screens; on app show bell (with unread badge) + theme toggle
  topbarEl.style.display = isAuth ? 'none' : 'flex';
  if (!isAuth) {
    const unread = unreadCount();
    const badge = unread ? `<span class="pop" data-once="bell-${unread}" style="position:absolute;top:-3px;right:-3px;min-width:17px;height:17px;padding:0 4px;border-radius:999px;background:#ff5a2b;border:2px solid var(--bg);display:flex;align-items:center;justify-content:center;font-size:9.5px;font-weight:700;color:#fff">${faDigits(unread > 9 ? '9+' : unread)}</span>` : '';
    document.querySelector('#topbar .actions').innerHTML =
      (state.demo ? `<button class="demo-badge" data-action="goSettings">نمونه</button>` : '') +
      `<button class="icon-btn${unread && !_bellRung ? ' ring' : ''}" style="position:relative" data-action="goNotifications" title="اعلان‌ها">${icon('bell', 18)}${badge}</button>` +
      `<button class="icon-btn" data-action="toggleTheme" title="تغییر تم">${icon(state.theme === 'dark' ? 'sun' : 'moon', 18)}</button>`;
  }

  if (isAuth) {
    document.body.classList.remove('chat-mode');
    const authKey = 'auth:' + state.authScreen;
    const authChanged = authKey !== _lastScreenKey;
    const oldAuth = authChanged ? contentEl.querySelector('.screen') : null;
    const authScroll = contentEl.scrollTop;
    contentEl.innerHTML = renderAuth();
    const scr = contentEl.querySelector('.screen');
    if (scr && authChanged) enterScreen(scr, oldAuth, authScroll);
    _lastScreenKey = authKey;
    _navDir = null;
    navEl.innerHTML = '';
    overlaysEl.innerHTML = '';
    _prevOverlays = [];
    a11yOverlays(false);
    const toastEl0 = document.getElementById('toast-wrap');
    toastEl0.innerHTML = toastHtml();
    document.documentElement.setAttribute('data-theme', state.theme);
    if (restore) { const el0 = document.querySelector('[data-field="' + cssEscape(restore.field) + '"]'); if (el0) { el0.focus(); try { el0.setSelectionRange(restore.start, restore.end); } catch (e) {} } }
    afterRender();
    voiceRoute();
    return;
  }

  const prevScroll = contentEl.scrollTop;
  const screenKey = state.route;
  const screenChanged = screenKey !== _lastScreenKey;
  const oldScreen = screenChanged ? contentEl.querySelector('.screen') : null;
  const oldNavInd = navEl.querySelector('.nav-ind');
  const navIndFrom = oldNavInd ? oldNavInd.style.transform : '';

  // The chat is patched in place while it is open: its composer is never redrawn, so the iPhone keyboard stays up
  const chatPatchOnly = state.route === 'smart' && !screenChanged && chatMounted();
  if (chatPatchOnly) {
    chatPatch();
  } else {
    const html = renderContent();
    // renderContent already appends nav html for the main routes; separate content/nav containers:
    const navMarkerIdx = html.lastIndexOf('<div id="nav">');
    if (navMarkerIdx > -1) {
      contentEl.innerHTML = html.slice(0, navMarkerIdx);
      navEl.innerHTML = html.slice(navMarkerIdx);
    } else {
      contentEl.innerHTML = html;
      // the chat is full-screen with its own composer, like a messaging app
      if (state.route === 'smart') navEl.innerHTML = '';
    }
  }
  document.body.classList.toggle('chat-mode', state.route === 'smart');

  // Entrance animation only when the screen (route) actually changes — never on
  // in-place re-renders (typing, chip toggles), so the page doesn't flash/jump.
  const screenEl = chatPatchOnly ? null : contentEl.querySelector('.screen');
  if (screenEl && state.storageFull) {
    screenEl.insertAdjacentHTML('afterbegin', `<div class="storage-alert" role="alert"><span style="flex:1 1 auto"><b>حافظهٔ دستگاه پر است</b>تغییرات تازه ذخیره نمی‌شوند. همین حالا فایل پشتیبان بگیرید.</span>
      <button class="chip sm on" data-action="exportBackup">پشتیبان</button></div>`);
  }
  if (screenEl && (['tx', 'report', 'people', 'profit'].indexOf(state.route) > -1 || (state.route === 'person' && state.currentPersonId === 0))) {
    screenEl.insertAdjacentHTML('afterbegin', cardBarHtml());
  }
  if (screenEl) {
    if (screenChanged) { contentEl.scrollTop = 0; enterScreen(screenEl, oldScreen, prevScroll); }
    else { contentEl.scrollTop = prevScroll; }
    // a freshly opened chat starts at its latest message
    if (state.route === 'smart') { state.smart.scroll = false; chatScrollBottom(); }
  }
  _lastScreenKey = screenKey;
  placeNavInd(navIndFrom, screenChanged && _navDir === 'tab');
  _navDir = null;

  const prevSheet = overlaysEl.querySelector('.sheet');
  const prevSheetScroll = prevSheet ? prevSheet.scrollTop : 0;
  const oldOverlays = {};
  overlaysEl.querySelectorAll('.overlay').forEach((o) => { oldOverlays[o.dataset.ov] = o; });
  overlaysEl.innerHTML = renderTxSheetOverlay() + renderTxFilterSheet() + renderPeopleFilterSheet() + renderAccSheetOverlay() + renderPersonSheetOverlay() + renderDetailOverlay() + renderRecoveryOverlay() + renderSmsPasteOverlay() + renderSmsBatchOverlay() + renderStatementOverlay();
  const ovKeys = [];
  let opened = null;
  overlaysEl.querySelectorAll('.overlay').forEach((o) => { ovKeys.push(o.dataset.ov); if (_prevOverlays.indexOf(o.dataset.ov) < 0) { o.classList.add('enter'); opened = o; } });
  // Overlays that just closed get a ghost copy that slides away instead of vanishing
  Object.keys(oldOverlays).forEach((k) => { if (ovKeys.indexOf(k) < 0) leaveOverlay(oldOverlays[k]); });
  const closedAll = _prevOverlays.length && !ovKeys.length;
  _prevOverlays = ovKeys;
  a11yOverlays(ovKeys.length > 0);
  if (opened && !restore) focusSheet(opened);
  if (closedAll && !restore) returnFocus();
  const newSheet = overlaysEl.querySelector('.sheet');
  if (newSheet && prevSheetScroll) newSheet.scrollTop = prevSheetScroll;

  const toastEl = document.getElementById('toast-wrap');
  toastEl.innerHTML = toastHtml();

  if (restore) {
    const sel = '[data-field="' + cssEscape(restore.field) + '"]';
    const el = document.querySelector(sel);
    if (el) {
      el.focus();
      try {
        if (restore.caretEnd) { const len = el.value.length; el.setSelectionRange(len, len); }
        else el.setSelectionRange(restore.start, restore.end);
      } catch (e) { /* ignore */ }
    }
  }

  document.querySelectorAll('textarea.autogrow').forEach((t) => { if (t.value) autosize(t); });
  if (state.route === 'home') bindHomeCarousel();
  chatViewportSync();
  document.documentElement.setAttribute('data-theme', state.theme);
  afterRender();
  voiceRoute();
}

/* ============================== state field setter (for data-field inputs) ============================== */
function setPath(path, value) {
  const parts = path.split('.');
  let obj = state;
  for (let i = 0; i < parts.length - 1; i++) obj = obj[parts[i]];
  obj[parts[parts.length - 1]] = value;
}
function getPath(path) {
  const parts = path.split('.');
  let obj = state;
  for (let i = 0; i < parts.length; i++) obj = obj[parts[i]];
  return obj;
}

/* ============================== event delegation ============================== */
function copyText(text, msg) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(() => toast(msg), () => toast('کپی نشد'));
  } else toast('کپی در این مرورگر پشتیبانی نمی‌شود');
}

function handleAction(action, el) {
  const id = el.dataset.id;
  switch (action) {
    case 'toggleTheme': toggleTheme(el); break;
    case 'nav': go(el.dataset.route); break;
    case 'back': back(); break;
    case 'goAccounts': push('accounts'); break;
    case 'goAccount': openAccSheet(id); break;
    case 'pullSms': pullSms(); break;
    case 'smsPasteImport': {
      const prev = state.smsPaste;
      state.smsPaste = { open: false, text: '' };
      if (!smsStart(prev.text)) { state.smsPaste = prev; render(); }
      break;
    }
    case 'closeSmsPaste': state.smsPaste = { open: false, text: '' }; render(); break;
    case 'dropSms': smsSkip(); break;
    case 'smsPickCard': smsPickCard(id); break;
    case 'pickSmsUnit': state.accSheet.smsUnit = el.dataset.value; render(); break;
    case 'pickCard': if (setActiveCard(id)) { recalc(); render(); } break;
    case 'deleteAccount': deleteAccount(id); break;
    case 'goReport': push('report'); break;
    case 'goProfit': push('profit'); break;
    case 'goProfile': openProfile(); break;
    case 'goNotifications': push('notifications'); break;
    // auth
    case 'goSignup': goAuth('signup'); break;
    case 'goRecover': goAuth('recover'); break;
    case 'backToLogin': goAuth(state.user ? 'login' : 'welcome'); break;
    case 'startDemo': startDemo(); break;
    case 'startReal': startReal(); break;
    case 'goSettings': go('settings'); break;
    case 'reloadApp': location.reload(); break;
    case 'crashRestore': { const sn = loadSnaps()[0]; if (sn) { takeSnapshot('restore'); applyBooks(sn.data); } break; }
    case 'toggleLoginPw': toggleLoginPw(); break;
    case 'toggleRemember': toggleRemember(); break;
    case 'doLogin': doLogin(); break;
    case 'toggleSignupPw': toggleSignupPw(); break;
    case 'doSignup': doSignup(); break;
    case 'recoverWipe': recoverWipe(); break;
    case 'recoverVerify': recoverVerify(); break;
    case 'newRecoveryCode': rotateRecoveryCode(); break;
    case 'copyRecoveryCode': copyText(state.rcode.code, 'کد بازیابی کپی شد'); break;
    case 'closeRecoveryCode': state.rcode = { open: false, code: '' }; render(); break;
    case 'recoverBack': recoverBack(); break;
    case 'recoverReset': recoverReset(); break;
    case 'logout': logout(); break;
    // profile
    case 'toggleProfilePw': toggleProfilePw(); break;
    case 'pickAvatarColor': pickAvatarColor(decodeURIComponent(el.dataset.value)); break;
    case 'saveProfile': saveProfile(); break;
    // notifications
    case 'notifAct': notifAct(id); break;
    case 'removeNotif': removeNotif(id); break;
    case 'markAllRead': markAllRead(); break;
    // smart entry (the chat)
    case 'goSmart': goSmart(); break;
    case 'chat': chatClick(el); break;
    case 'pickReportMonth': pickReportMonth(+el.dataset.jy, +el.dataset.jm); break;
    case 'exportReportCsv': exportReportCsv(); break;
    case 'copyReportSummary': copyReportSummary(); break;
    case 'toggleSheetFromProfit': toggleSheetFromProfit(); break;
    case 'drawFromProfit': drawFromProfit(); break;
    case 'goPerson': push('person', { personId: /^\d+$/.test(id) ? +id : id }); break;
    case 'goSlide': { const a = liveAccounts()[+el.dataset.idx]; if (a && setActiveCard(a.id)) { recalc(); render(); } break; }
    case 'copyPan': { const a = state.accounts.find((x) => x.id === id); if (a) copyText(a.pan.replace(/\s/g, ''), 'شماره کارت ' + a.bank + ' کپی شد'); break; }
    case 'copyIban': { const a = state.accounts.find((x) => x.id === id); if (a) copyText(a.iban.replace(/\s/g, ''), 'شماره شبای ' + a.bank + ' کپی شد'); break; }
    case 'openSheet': openSheet(el.dataset.type, el.dataset.account || null); break;
    case 'closeSheet': closeSheet(); break;
    case 'pickType': pickType(el.dataset.value); break;
    case 'pickAccount': pickAccount(id); break;
    case 'pickTarget': pickTarget(id); break;
    case 'clearSheetPerson': clearSheetPerson(); break;
    case 'pickSheetPerson': pickSheetPerson(/^\d+$/.test(id) ? +id : id); break;
    case 'createSheetPerson': createSheetPerson(); break;
    case 'pickDateToday': pickDateToday(); break;
    case 'pickDateYesterday': pickDateYesterday(); break;
    case 'toggleCal': toggleCal(); break;
    case 'calPrev': calPrev(); break;
    case 'calNext': calNext(); break;
    case 'pickCalDay': pickCalDay(+el.dataset.day); break;
    case 'pickScope': pickScope(el.dataset.value); break;
    case 'pickCategory': pickCategory(el.dataset.value); break;
    case 'setPaid': setPaid(el.dataset.value === '1'); break;
    case 'submitTx': submitTx(); break;
    case 'openDetail': openDetail(id); break;
    case 'closeDetail': closeDetail(); break;
    case 'openEditSheet': openEditSheet(id); break;
    case 'deleteDetailTx': deleteDetailTx(); break;
    case 'undoDelete': undoDelete(); break;
    case 'newAccount': openAccSheet(null); break;
    case 'editAccount': openAccSheet(id); break;
    case 'closeAccSheet': closeAccSheet(); break;
    case 'pickAccKind': pickAccKind(el.dataset.value); break;
    case 'pickAccBrand': pickAccBrand(decodeURIComponent(el.dataset.value)); break;
    case 'saveAccount': saveAccount(); break;
    case 'newPerson': openPersonSheet(null); break;
    case 'editPerson': openPersonSheet(/^\d+$/.test(id) ? +id : id); break;
    case 'closePersonSheet': closePersonSheet(); break;
    case 'pickPersonRole': pickPersonRole(el.dataset.value); break;
    case 'pickPersonDir': state.personSheet.dir = el.dataset.value; render(); break;
    case 'savePerson': savePerson(); break;
    case 'settleParty': settleParty(/^\d+$/.test(id) ? +id : id); break;
    case 'shareStatement': shareStatement(/^\d+$/.test(id) ? +id : id); break;
    case 'closeStatement': closeStatement(); break;
    case 'printStatementPdf': printStatementPdf(/^\d+$/.test(id) ? +id : id); break;
    case 'copyStatementText': copyStatementText(/^\d+$/.test(id) ? +id : id); break;
    case 'txFilter': state.tx.filter = el.dataset.value; render(); break;
    case 'txSortSet': state.tx.sort = el.dataset.value; render(); break;
    case 'pickPartyFilter': { const v = el.dataset.id; state.tx.partyFilter = v === '' ? null : (/^\d+$/.test(v) ? +v : v); render(); break; }
    case 'deletePerson': deletePerson(/^\d+$/.test(id) ? +id : id); break;
    case 'archivePerson': archivePerson(/^\d+$/.test(id) ? +id : id); break;
    // People filters
    case 'openPeopleFilters': if (state.peopleUi) state.peopleUi.filterSheet = true; render(); break;
    case 'closePeopleFilters': if (state.peopleUi) state.peopleUi.filterSheet = false; render(); break;
    case 'peopleStatusSet': if (state.peopleUi) state.peopleUi.status = el.dataset.value; render(); break;
    case 'peopleRoleSet': if (state.peopleUi) state.peopleUi.role = el.dataset.value; render(); break;
    case 'peopleSortSet': if (state.peopleUi) state.peopleUi.sort = el.dataset.value; render(); break;
    case 'peopleToggleArchived': if (state.peopleUi) state.peopleUi.archived = !state.peopleUi.archived; render(); break;
    case 'resetPeopleFilterOnly': if (state.peopleUi) state.peopleUi = { ...peopleFilterDefaults(), q: state.peopleUi.q, filterSheet: state.peopleUi.filterSheet }; render(); break;
    case 'clearPeopleFilter': if (state.peopleUi) state.peopleUi = peopleFilterDefaults(); render(); break;
    case 'clearPeopleChip': {
      const k = el.dataset.value;
      if (state.peopleUi) {
        if (k === 'status') state.peopleUi.status = 'همه';
        else if (k === 'role') state.peopleUi.role = 'همه';
        else if (k === 'sort') state.peopleUi.sort = 'recent';
        else if (k === 'archived') state.peopleUi.archived = false;
        else if (k === 'q') state.peopleUi.q = '';
      }
      render(); break;
    }
    // SMS Batch
    case 'smsBatchClose': smsBatchClose(); break;
    case 'smsBatchToggle': smsBatchToggle(el.dataset.key); break;
    case 'smsBatchToggleAll': smsBatchToggleAll(); break;
    case 'smsBatchExpand': smsBatchExpand(el.dataset.key); break;
    case 'smsBatchSetType': smsBatchSetType(el.dataset.key, el.dataset.value); break;
    case 'smsBatchSetCard': smsBatchSetCard(el.dataset.key, el.dataset.id); break;
    case 'smsBatchSetPerson': smsBatchSetPerson(el.dataset.key, /^\d+$/.test(id) ? +id : id); break;
    case 'smsBatchCreatePerson': smsBatchCreatePerson(el.dataset.key); break;
    case 'smsCommitBatch': smsCommitBatch(); break;
    case 'smsToggleExtra': state.smsBatch.extraOpen = !state.smsBatch.extraOpen; render(); break;
    case 'smsAppendExtra': smsAppendBatch(state.smsBatch.extraText); break;
    // Tips
    case 'showTip': showTip(el); break;
    case 'hideTip': hideTip(); break;
    case 'profitMore': state.profitLimit = (state.profitLimit || 30) + 90; render(); break;
    case 'txMore': state.tx.limit += TX_PAGE * 3; setHTML('tx-results', txResultsHtml()); afterRender(); break;
    case 'clearTxFilters': state.tx = txDefaults(); render(); break;
    case 'resetTxFilterOnly': state.tx = { ...txDefaults(), q: state.tx.q, filterSheet: state.tx.filterSheet }; render(); break;
    case 'openTxFilters': state.tx.filterSheet = true; render(); break;
    case 'closeTxFilters': state.tx.filterSheet = false; render(); break;
    case 'clearTxChip': {
      const k = el.dataset.value;
      if (k === 'type') state.tx.filter = 'همه';
      else if (k === 'party') state.tx.partyFilter = null;
      else if (k === 'sort') state.tx.sort = 'date';
      else if (k === 'q') state.tx.q = '';
      render(); break;
    }
    case 'setCurrency': setCurrency(el.dataset.value); break;
    case 'exportBackup': exportBackup(); break;
    case 'restoreSnapshot': restoreSnapshot(+el.dataset.at); break;
    case 'installApp': installApp(); break;
    case 'wipeTransactions': wipeTransactions(); break;
    // voice and assistant settings
    case 'goVoiceSettings': push('voiceSettings'); break;
    case 'voiceSet': { const v = el.dataset.value; if (['auto', 'offline', 'online'].indexOf(v) > -1) { hintsOf().engine = v; VOICE.preferOffline = false; try { localStorage.removeItem('daftar-voice-nolang'); } catch (e) { /* ignore */ } save(); render(); } break; }
    case 'micSensSet': { const v = el.dataset.value; if (['low', 'normal', 'high'].indexOf(v) > -1) { hintsOf().micSens = v; save(); render(); } break; }
    case 'micPauseSet': { const v = el.dataset.value; if (['fast', 'normal', 'long'].indexOf(v) > -1) { hintsOf().micPause = v; save(); render(); } break; }
    case 'micAccSet': { const v = el.dataset.value; if (['fast', 'balanced', 'strict'].indexOf(v) > -1) { hintsOf().micAcc = v; save(); render(); } break; }
    case 'micStopModeSet': { const v = el.dataset.value; if (['auto', 'manual', 'hold'].indexOf(v) > -1) { hintsOf().micStopMode = v; save(); render(); } break; }
    case 'micReset': { const H = hintsOf(); H.micSens = 'normal'; H.micPause = 'normal'; H.micAcc = 'balanced'; H.micStopMode = 'auto'; save(); toast('تنظیمات میکروفن به پیش‌فرض برگشت'); render(); break; }
    case 'toggleSettingsSnaps': state.settingsUi.snapsOpen = !state.settingsUi.snapsOpen; render(); break;
    case 'toggleSmsGuide': state.settingsUi.smsTipOpen = !state.settingsUi.smsTipOpen; render(); break;
    case 'voiceDownload': voicePackDownload({ mirror: el.dataset.value === 'mirror' }); break;
    case 'voiceCancelDl': VOICE.dl.cancel = true; break;
    case 'voiceRemove': voicePackRemove().then(() => render()); break;
    case 'voiceTest': voiceSelfTest(); break;
    case 'voiceDiag': VOICE.showDiag = !VOICE.showDiag; voicePaint(true); break;
    case 'slangSet': { const H = hintsOf(); const v = +el.dataset.value; H.slang = [1, 1000, 1000000].indexOf(v) > -1 ? v : null; H.sv = {}; save(); render(); break; }
    case 'assistForget': {
      const H = hintsOf();
      const kept = { engine: H.engine, micSens: H.micSens, micPause: H.micPause, micAcc: H.micAcc, micStopMode: H.micStopMode };
      state.hints = Object.assign(cleanHints(null), kept);
      save(); toast('یادگیری دستیار پاک شد'); render(); break;
    }
    default: break;
  }
}

let _tipTimer = null;
let _tipOwner = null;
function showTip(btn) {
  const text = btn && btn.dataset && btn.dataset.tip;
  if (!text) return;
  if (_tipOwner === btn && document.getElementById('floating-tip')) {
    hideTip();
    return;
  }
  hideTip();
  _tipOwner = btn;
  const bubble = document.createElement('div');
  bubble.id = 'floating-tip';
  bubble.className = 'floating-tip pop';
  bubble.style.visibility = 'hidden';
  bubble.innerHTML = `<span>${esc(text)}</span><button class="tip-close" data-action="hideTip" aria-label="بستن">✕</button>`;
  const tipW = Math.min(280, window.innerWidth - 32);
  bubble.style.width = tipW + 'px';
  document.body.appendChild(bubble);

  const rect = btn.getBoundingClientRect();
  const h = bubble.offsetHeight || 64;
  let top = rect.bottom + 8;
  let left = rect.left + rect.width / 2 - tipW / 2;
  left = Math.max(16, Math.min(window.innerWidth - tipW - 16, left));
  if (top + h > window.innerHeight - 16) top = rect.top - h - 8;
  top = Math.max(16, Math.min(window.innerHeight - h - 16, top));
  bubble.style.top = top + 'px';
  bubble.style.left = left + 'px';
  bubble.style.visibility = 'visible';

  _tipTimer = setTimeout(hideTip, 5500);
}
function hideTip() {
  clearTimeout(_tipTimer);
  _tipOwner = null;
  const t = document.getElementById('floating-tip');
  if (t) t.remove();
}

document.addEventListener('click', (e) => {
  if (!e.target.closest('.tip-btn, #floating-tip')) hideTip();
  const el = e.target.closest('[data-action]');
  if (!el) return;
  e.preventDefault();
  if (!el.closest('.overlay')) _lastTrigger = { action: el.dataset.action, id: el.dataset.id, type: el.dataset.type };
  handleAction(el.dataset.action, el);
});

function autosize(el) { el.style.height = 'auto'; el.style.height = Math.min(el.scrollHeight, 88) + 'px'; }
function setHTML(id, html) { const e = document.getElementById(id); if (e) e.innerHTML = html; }
// Live, targeted updates while typing: never rebuild the page (no jumps, keyboard stays put)
function patchSheetLive() {
  const s = state.sheet; if (!s.open) return;
  const val = storeAmt(s.amount);
  const acc = state.accounts.find((a) => a.id === s.accountId);
  const ov = document.getElementById('sh-over');
  if (ov) {
    const isSale = s.type === 'فروش';
    const cost = isSale ? storeAmt(s.costPrice) : 0;
    const over = acc && ((TYPES[s.type].sign < 0 && val > acc.balance) || (isSale && cost > acc.balance));
    ov.style.display = over ? '' : 'none';
  }
  const pr = document.getElementById('sh-profit');
  if (pr) {
    const cost = storeAmt(s.costPrice);
    const profit = val && cost ? val - cost : null;
    pr.style.color = profit == null ? 'var(--mut)' : profit > 0 ? 'var(--pos)' : 'var(--neg)';
    pr.textContent = profit == null ? 'سود پس از وارد کردن هر دو قیمت محاسبه می‌شود' : 'سود ' + fmt(profit) + ' ' + cur();
  }
  const er = document.querySelector('[data-field="sheet.expectedReturn"]');
  if (er) er.placeholder = s.amount ? fmtIn(parseInt(toEn(s.amount), 10)) + ' (اختیاری)' : 'اختیاری';
  const btn = document.querySelector('[data-action="submitTx"]');
  if (btn) btn.disabled = !val || s.personId === null;
}
// Enter sends a chat message; Shift+Enter keeps a new line
document.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.target.dataset && e.target.dataset.field === 'smart.input') { e.preventDefault(); chatSend(); }
});
document.addEventListener('input', (e) => {
  const el = e.target;
  if (!el.dataset || !el.dataset.field) return;
  const f = el.dataset.field;
  let val = el.value;
  if (el.dataset.format === 'amount') {
    val = toEn(val).replace(/^0+/, '').slice(0, 15); // beyond 15 digits JS numbers lose precision
    const shown = val ? fmtIn(parseInt(val, 10)) : '';
    if (el.value !== shown) { el.value = shown; try { el.setSelectionRange(shown.length, shown.length); } catch (err) { /* ignore */ } }
  }
  else if (el.dataset.format === 'pan') {
    const d = toEn(val).replace(/\D/g, '').slice(0, 16);
    val = d.replace(/(\d{4})(?=\d)/g, '$1 ');
    if (el.value !== val) { el.value = val; try { el.setSelectionRange(val.length, val.length); } catch (err) { /* ignore */ } }
  } else if (el.dataset.format === 'iban') {
    val = latinDigits(val).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 26).replace(/(.{4})(?=.)/g, '$1 ');
    if (el.value !== val) { el.value = val; try { el.setSelectionRange(val.length, val.length); } catch (err) { /* ignore */ } }
  }
  setPath(f, val);
  if (el.classList.contains('autogrow')) autosize(el);
  if (f === 'accSheet.bank') { const n = document.getElementById('acc-pv-name'); if (n) n.textContent = val.trim() || 'نام حساب'; }
  if (f === 'accSheet.pan') { const n = document.getElementById('acc-pv-pan'); if (n) n.textContent = val ? faDigits(val) : state.accSheet.kind; }
  if (f.indexOf('sheet.') === 0 && el.dataset.format === 'amount') patchSheetLive();
  else if (f === 'sheet.query') setHTML('sh-party', sheetPartyResults(state.sheet));
  else if (f === 'tx.q') { setHTML('tx-results', txResultsHtml()); const c = document.getElementById('tx-count'); if (c) c.textContent = faDigits(filteredTxs().length) + ' مورد'; }
  else if (f === 'peopleUi.q' || f === 'peopleQuery') { setHTML('people-results', peopleResultsHtml()); const c = document.getElementById('people-count'); if (c) c.textContent = faDigits(filteredPeople().length) + ' مورد'; }
  else if (f === 'sheet.category') render();
});

document.addEventListener('input', (e) => {
  const el = e.target;
  if (!el || !el.dataset) return;
  if (el.dataset.actionInput === 'smsBatchSetNote') {
    smsBatchSetField(el.dataset.key, 'note', el.value);
  } else if (el.dataset.actionInput === 'smsBatchQuery') {
    smsBatchSetField(el.dataset.key, 'query', el.value);
    const it = (state.smsBatch.items || []).find((x) => x.key === el.dataset.key);
    const box = document.querySelector('.sms-batch-party-results[data-batch-party="' + cssEscape(el.dataset.key) + '"]');
    if (it && box) box.innerHTML = smsBatchPartyHtml(it);
  }
});

document.addEventListener('change', (e) => {
  const el = e.target;
  if (!el || !el.dataset) return;
  if (el.dataset.actionChange === 'smsBatchSetCat') {
    smsBatchSetField(el.dataset.key, 'category', el.value);
    render();
  }
});

// Drag a sheet down by its handle/title to dismiss it (iOS sheets / Apple Maps) & Hold-to-Talk mic binding
let _drag = null;
let _holdMicId = null;
document.addEventListener('pointerdown', (e) => {
  const micBtn = e.target.closest('#chat-mic');
  if (micBtn && typeof voiceMicStopMode === 'function' && voiceMicStopMode() === 'hold' && typeof voiceHoldStart === 'function') {
    e.preventDefault();
    _holdMicId = e.pointerId;
    try { micBtn.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    voiceHoldStart();
    return;
  }
  const grip = e.target.closest('.overlay:not(.leaving) .sheet > .handle, .overlay:not(.leaving) .sheet > .sheet-title');
  if (!grip || e.target.closest('button, input, textarea, select')) return;
  const sheet = grip.parentElement;
  if (sheet.scrollTop > 0) return;
  _drag = { sheet, scrim: sheet.parentElement.querySelector('.scrim'), y0: e.clientY, t0: performance.now(), dy: 0, id: e.pointerId };
  sheet.style.transition = 'none';
  sheet.style.animation = 'none';
});
document.addEventListener('pointermove', (e) => {
  if (!_drag || e.pointerId !== _drag.id) return;
  const dy = e.clientY - _drag.y0;
  _drag.dy = dy > 0 ? dy : dy / 6; // rubber-band when pulled up
  _drag.sheet.style.transform = 'translateY(' + _drag.dy + 'px)';
  if (_drag.scrim) _drag.scrim.style.opacity = String(Math.max(0.2, 1 - Math.max(0, _drag.dy) / 400));
});
function endDrag(e) {
  if (_holdMicId != null && e && e.pointerId === _holdMicId) {
    _holdMicId = null;
    if (typeof voiceHoldEnd === 'function') voiceHoldEnd(e.type === 'pointercancel');
  }
  if (!_drag || (e && e.pointerId !== _drag.id)) return;
  const d = _drag; _drag = null;
  const v = d.dy / Math.max(1, performance.now() - d.t0);
  d.sheet.style.transition = '';
  d.sheet.style.animation = '';
  if (d.dy > 90 || (d.dy > 24 && v > 0.55)) {
    const closer = d.scrim && d.scrim.dataset.action;
    if (closer) { buzz(8); handleAction(closer, d.scrim); return; }
  }
  d.sheet.classList.add('snap');
  d.sheet.style.transform = '';
  if (d.scrim) d.scrim.style.opacity = '';
  setTimeout(() => d.sheet.classList.remove('snap'), 420);
}
document.addEventListener('pointerup', endDrag);
document.addEventListener('pointercancel', endDrag);
document.addEventListener('contextmenu', (e) => {
  if (e.target && e.target.closest && e.target.closest('#chat-mic.hold-mode')) e.preventDefault();
});

document.addEventListener('change', (e) => {
  const el = e.target.closest('[data-action-change]');
  if (!el) return;
  if (el.getAttribute('data-action-change') === 'restoreBackup') {
    const file = el.files && el.files[0];
    restoreBackupFile(file);
    el.value = '';
  }
});

/* ============================== install (PWA) ============================== */
let _installEvt = null;
let _persisted = false;
const isStandalone = () => !!((window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone);
const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
function setupPwa() {
  if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
    navigator.serviceWorker.register('./sw.js').catch(() => { /* offline support is best-effort */ });
  }
  // Ask the browser not to evict our data under storage pressure
  if (navigator.storage && navigator.storage.persist) {
    navigator.storage.persisted().then((p) => p || navigator.storage.persist()).then((p) => {
      _persisted = !!p; if (state.route === 'settings') render();
    }).catch(() => {});
  }
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); _installEvt = e; if (state.route === 'settings') render(); });
  window.addEventListener('appinstalled', () => { _installEvt = null; toast('برنامه نصب شد'); });
}
function installApp() {
  if (!_installEvt) return;
  _installEvt.prompt();
  _installEvt.userChoice.finally(() => { _installEvt = null; render(); });
}

/* ============================== init ============================== */
let _droppedOnLoad = 0;
function init() {
  const saved = load();
  const ui = uiDefaults();
  if (saved) {
    const seed = seedData();
    let txs = saved.txs || [];
    // One-time cleanup: remove the leftover demo/sample transactions that older
    // builds seeded (fixed ids). The user's own entries use random ids and are kept.
    if (!saved.purgedDemo) {
      const demoIds = new Set(seed.txs.map((t) => t.id));
      txs = txs.filter((t) => !demoIds.has(t.id));
    }
    const b = sanitizeBooks({ ...saved, txs });
    _droppedOnLoad = b.dropped;
    state = Object.assign(ui, {
      theme: saved.theme || 'dark', currency: b.currency,
      accounts: b.accounts, people: b.people, txs: b.txs,
      user: sanitizeUser(saved.user), notifs: sanitizeNotifs(saved.notifs),
      authed: !!saved.user && saved.authed !== false, purgedDemo: true, lastExportAt: saved.lastExportAt || 0,
      smsSeen: Array.isArray(saved.smsSeen) ? saved.smsSeen.filter((x) => typeof x === 'string').slice(-500) : [],
      hints: cleanHints(saved.hints),
      demo: !!saved.demo, activeAccId: saved.activeAccId || null
    });
    if (!saved.purgedDemo || b.dropped) { recalc(); save(); }
  } else {
    // First run: nothing is invented — the welcome screen offers a real empty ledger or a labelled demo
    state = Object.assign(ui, { theme: 'dark', currency: 'تومان', ...emptyBooks(), user: null, notifs: [], authed: false, purgedDemo: true, demo: false });
  }
  // Older builds kept the password in plain text — hash it once and forget the original
  if (state.user && state.user.password != null) { setPassword(state.user, state.user.password); save(); }
  state.authScreen = !state.user ? 'welcome' : state.authed ? 'app' : 'login';
  recalc();
  if (_droppedOnLoad) setTimeout(() => toast(faDigits(_droppedOnLoad) + ' ردیف خراب کنار گذاشته شد', 'err'), 600);
  // Another tab/window saved: take its data instead of overwriting it later
  window.addEventListener('storage', (e) => { if (e.key === STORE_KEY) syncFromStorage(true); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') syncFromStorage(false); });
  dailySnapshot();
  backupReminder();
  setupPwa();
  voiceCrashCheck();
  voicePackCheck();
  if (typeof voiceCloudCheck === 'function') voiceCloudCheck();
  applyTheme();
  // iOS nav-bar feel: the top bar picks up a hairline + blur once content scrolls under it
  const contentEl = document.getElementById('content');
  const topbar = document.getElementById('topbar');
  let lastY = 0;
  contentEl.addEventListener('scroll', () => {
    hideTip();
    const y = contentEl.scrollTop;
    topbar.classList.toggle('scrolled', y > 6);
    // Hide the bottom bar while reading downwards; any upward scroll, the top, or the very end brings it back
    const nav = document.getElementById('nav-wrap');
    const atEnd = y + contentEl.clientHeight >= contentEl.scrollHeight - 4;
    if (Math.abs(y - lastY) > 6) { nav.classList.toggle('nav-hidden', y > lastY && y > 80 && !atEnd); lastY = y; }
    if (y < 80 || atEnd) nav.classList.remove('nav-hidden');
  }, { passive: true });
  render();
}

// Keep this copy in step with what is on disk; open sheets keep their drafts
function syncFromStorage(notify) {
  let raw = null;
  try { raw = localStorage.getItem(STORE_KEY); } catch (e) { return; }
  if (!raw || raw === _lastSavedRaw) return;
  let saved;
  try { saved = JSON.parse(raw); } catch (e) { return; }
  _lastSavedRaw = raw;
  const b = sanitizeBooks(saved);
  state.accounts = b.accounts; state.people = b.people; state.txs = b.txs;
  state.currency = b.currency;
  state.theme = saved.theme || state.theme;
  state.user = sanitizeUser(saved.user) || state.user;
  state.notifs = sanitizeNotifs(saved.notifs);
  state.lastExportAt = saved.lastExportAt || 0;
  state.demo = !!saved.demo;
  if (saved.activeAccId) state.activeAccId = saved.activeAccId;
  if (saved.authed === false && state.authScreen === 'app') { state.authed = false; state.authScreen = 'login'; }
  recalc();
  applyTheme();
  render();
  if (notify) toast('داده‌ها در پنجرهٔ دیگری به‌روز شد');
}

init();
