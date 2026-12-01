/* دفتر حساب — Motion layer: keyed animations that never replay on in-place re-renders
   Classic script sharing one global scope with the other files in js/ (loaded in order by index.html). */
'use strict';

/* ============================== motion layer ==============================
   render() rebuilds DOM with innerHTML, so CSS transitions can't fire on their own.
   Every effect below is keyed to a *real* state change (route, selected index,
   value, open/close) and replays nothing on in-place re-renders or while typing.
   State is always set immediately — never inside animationend. */
let _onceSeen = new Set();
let _segPrev = {};
let _swPrev = {};
let _countPrev = {};
const _countRaf = {};
let _bellRung = false;

function afterRender() {
  // 1) [data-once]: animate an element only the first render its key appears
  const now = new Set();
  document.querySelectorAll('[data-once]').forEach((el) => {
    const k = el.dataset.once; now.add(k);
    if (!_onceSeen.has(k)) el.classList.add('in');
  });
  _onceSeen = now;
  animateSegs();
  animateSwitches();
  animateCounts();
  a11yStates();
  // one-shot flash for a just-saved transaction
  if (state.lastAddedId && document.querySelector('.list-row.just-added')) state.lastAddedId = null;
  if (!_bellRung && document.querySelector('#topbar .icon-btn.ring')) _bellRung = true;
}
function justAdded(t) { return !!state.lastAddedId && (t.id === state.lastAddedId || t.autoFor === state.lastAddedId); }

// Screen transition. push/pop = shared-axis slide (iOS/Material navigation; RTL-aware),
// tab = fade-through. The previous screen is kept as a non-interactive ghost while it leaves.
function enterScreen(screenEl, oldScreen, oldScroll) {
  const dir = _navDir || 'tab';
  document.querySelectorAll('.screen-ghost').forEach((g) => g.remove());
  if (dir === 'tab' || !oldScreen) screenEl.classList.add('screen-enter');
  else screenEl.classList.add(dir === 'push' ? 'nav-push' : 'nav-pop');
  if (!oldScreen || reducedMotion()) return;
  const content = document.getElementById('content');
  const ghost = document.createElement('div');
  ghost.className = 'screen-ghost ' + (dir === 'push' ? 'out-push' : dir === 'pop' ? 'out-pop' : 'out-tab');
  ghost.style.top = content.offsetTop + 'px';
  ghost.style.height = content.clientHeight + 'px';
  oldScreen.classList.remove('screen-enter', 'nav-push', 'nav-pop');
  oldScreen.style.transform = 'translateY(' + (-oldScroll) + 'px)';
  ghost.appendChild(oldScreen);
  content.parentNode.insertBefore(ghost, content);
  const done = () => ghost.remove();
  ghost.addEventListener('animationend', done, { once: true });
  setTimeout(done, 450);
}

function leaveOverlay(ov) {
  if (reducedMotion()) return;
  const host = document.getElementById('overlay-ghosts');
  if (!host) return;
  ov.classList.remove('enter');
  ov.classList.add('leaving');
  ov.querySelectorAll('[data-action]').forEach((b) => b.removeAttribute('data-action'));
  ov.querySelectorAll('[data-field]').forEach((b) => b.removeAttribute('data-field'));
  host.appendChild(ov);
  const done = () => ov.remove();
  setTimeout(done, 320);
}

// Bottom-bar bubble slides between tabs (Telegram); active icon bounces on tab change.
function placeNavInd(fromTransform, bounce) {
  const nav = document.getElementById('nav');
  if (!nav) return;
  const ind = nav.querySelector('.nav-ind');
  const on = nav.querySelector('.nav-btn.on');
  if (!ind) return;
  if (!on) { ind.style.opacity = '0'; if (fromTransform) ind.style.transform = fromTransform; return; }
  const x = on.offsetLeft + on.offsetWidth / 2 - 28;
  const to = 'translateX(' + x + 'px)';
  if (fromTransform && fromTransform !== to && !reducedMotion()) {
    ind.style.transition = 'none';
    ind.style.transform = fromTransform;
    void ind.offsetWidth;
    ind.style.transition = '';
  }
  ind.style.transform = to;
  ind.style.opacity = '1';
  if (bounce) { const ic = on.querySelector('svg'); if (ic) ic.classList.add('bounce'); }
}

// iOS segmented control: a pill slides from the previous option to the new one
function animateSegs() {
  const seen = {};
  document.querySelectorAll('.seg[data-seg]').forEach((seg) => {
    const key = seg.dataset.seg;
    const btns = Array.prototype.filter.call(seg.children, (c) => c.tagName === 'BUTTON');
    const idx = btns.findIndex((b) => b.classList.contains('on'));
    seen[key] = idx;
    if (idx < 0) return;
    seg.classList.add('has-ind');
    const ind = document.createElement('span');
    ind.className = 'seg-ind' + (btns[idx].classList.contains('neg') ? ' neg' : btns[idx].classList.contains('pos') ? ' pos' : '');
    seg.insertBefore(ind, seg.firstChild);
    const place = (i) => {
      const b = btns[i];
      ind.style.width = b.offsetWidth + 'px';
      ind.style.transform = 'translateX(' + b.offsetLeft + 'px)';
    };
    const prev = _segPrev[key];
    if (prev !== undefined && prev !== idx && prev >= 0 && prev < btns.length && !reducedMotion()) {
      ind.style.transition = 'none';
      place(prev);
      void ind.offsetWidth;
      ind.style.transition = '';
    }
    place(idx);
  });
  _segPrev = seen;
}

// Switch knob slides (iOS toggle): briefly render the old state, then flip so CSS transitions run
function animateSwitches() {
  const seen = {};
  document.querySelectorAll('.switch[data-action]').forEach((sw) => {
    const key = sw.dataset.action;
    const on = sw.classList.contains('on');
    seen[key] = on;
    if (_swPrev[key] !== undefined && _swPrev[key] !== on && !reducedMotion()) {
      sw.classList.add('no-tr'); sw.classList.toggle('on');
      void sw.offsetWidth;
      sw.classList.remove('no-tr'); sw.classList.toggle('on');
    }
  });
  _swPrev = seen;
}

// Revolut-style number roll from the previous value to the new one
function animateCounts() {
  const els = document.querySelectorAll('[data-count]');
  const fresh = {};
  els.forEach((el) => {
    const key = el.dataset.count;
    const to = +el.dataset.val || 0;
    fresh[key] = to;
    let from = _countPrev[key];
    if (from === undefined) {
      if (!el.dataset.intro || !el.closest('.screen-enter, .nav-push, .nav-pop, .overlay.enter')) return;
      from = 0;
    }
    if (from === to || reducedMotion()) return;
    cancelAnimationFrame(_countRaf[key]);
    const t0 = performance.now();
    const dur = 750;
    const step = (t) => {
      const p = Math.min(1, (t - t0) / dur);
      const e = 1 - Math.pow(1 - p, 4);
      el.textContent = fmt(from + (to - from) * e);
      if (p < 1) _countRaf[key] = requestAnimationFrame(step);
    };
    el.textContent = fmt(from);
    _countRaf[key] = requestAnimationFrame(step);
  });
  Object.keys(fresh).forEach((k) => { _countPrev[k] = fresh[k]; });
  // receipt-style amounts roll every time their sheet opens
  Object.keys(_countPrev).forEach((k) => { if (k.indexOf('det-') === 0 && !(k in fresh)) delete _countPrev[k]; });
}
let _lastScreenKey = null;
let _prevOverlays = [];
let _lastToast = '';
function toastHtml() {
  if (!state.toast) { _lastToast = ''; return ''; }
  const err = state.toastKind === 'err';
  const cls = 'toast' + (err ? ' err' : '') + (state.toast === _lastToast ? ' noanim' : '');
  _lastToast = state.toast;
  const mark = err
    ? '<span class="ok bad"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"><path d="M12 6.5v7"></path><path d="M12 17.6v.1"></path></svg></span>'
    : '<span class="ok"><svg class="tick" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"></path></svg></span>';
  const act = state.toastAct ? `<button class="toast-act" data-action="${esc(state.toastAct.action)}">${esc(state.toastAct.label)}</button>` : '';
  return `<div class="${cls}" role="status">${mark}<span class="msg">${esc(state.toast)}</span>${act}</div>`;
}
function cssEscape(s) { return String(s).replace(/["\\]/g, '\\$&'); }

// Apple Wallet depth: cards away from the centre shrink and dim slightly while swiping
function railDepth(rail) {
  const mid = rail.getBoundingClientRect().left + rail.clientWidth / 2;
  Array.prototype.forEach.call(rail.children, (c) => {
    const r = c.getBoundingClientRect();
    const d = Math.min(1, Math.abs(r.left + r.width / 2 - mid) / r.width);
    c.style.transform = 'scale(' + (1 - d * 0.07).toFixed(3) + ')';
    c.style.opacity = (1 - d * 0.35).toFixed(3);
  });
}
function bindHomeCarousel() {
  const rail = document.getElementById('rail');
  if (!rail) return;
  if (!reducedMotion()) {
    railDepth(rail);
    let raf = 0;
    rail.addEventListener('scroll', () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => railDepth(rail)); }, { passive: true });
  }
  // Land on the active card (RTL scroll offsets differ per browser, so scroll the element into view)
  const live = liveAccounts();
  const startIdx = Math.max(0, live.findIndex((a) => a.id === activeAccId()));
  const startCard = rail.querySelector('.acc-card[data-acc="' + cssEscape(live[startIdx] ? live[startIdx].id : '') + '"]');
  if (startCard && startIdx > 0) {
    rail.scrollLeft += startCard.getBoundingClientRect().left + startCard.offsetWidth / 2 - (rail.getBoundingClientRect().left + rail.clientWidth / 2);
    if (!reducedMotion()) railDepth(rail);
  }
  // The card nearest the centre is the active ledger. Measured by position, not scrollLeft
  // (which is negative in RTL and used to pin everything to the first card).
  let settle = 0;
  // Ignore a rail that has left the page (e.g. kept as the exit-animation ghost) — its scroll
  // reset would otherwise switch the active card behind the user's back
  const alive = () => rail.isConnected && document.getElementById('content').contains(rail);
  rail.addEventListener('scroll', () => {
    if (!alive()) return;
    const mid = rail.getBoundingClientRect().left + rail.clientWidth / 2;
    let best = null, bestD = Infinity;
    rail.querySelectorAll('.acc-card[data-acc]').forEach((c) => {
      const r = c.getBoundingClientRect();
      const d = Math.abs(r.left + r.width / 2 - mid);
      if (d < bestD) { bestD = d; best = c; }
    });
    if (!best) return;
    const id = best.dataset.acc;
    const idx = live.findIndex((a) => a.id === id);
    const counter = document.getElementById('card-counter');
    if (counter) counter.textContent = faDigits(idx + 1) + ' از ' + faDigits(live.length) + ' · ' + live[idx].bank;
    document.querySelectorAll('.dots button').forEach((b, i) => { b.classList.toggle('on', i === idx); b.style.width = (i === idx ? 16 : 5) + 'px'; });
    clearTimeout(settle);
    settle = setTimeout(() => {
      if (alive() && setActiveCard(id)) {
        setHTML('home-recent', homeRecentHtml());
        afterRender();
      }
    }, 140);
  }, { passive: true });
}
