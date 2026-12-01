/* دفتر حساب — Accessibility: dialog semantics, focus management, keyboard
   Classic script sharing one global scope with the other files in js/ (loaded in order by index.html). */
'use strict';

/* ============================== accessibility ==============================
   Sheets are real modal dialogs: labelled, background made inert (so Tab and screen
   readers stay inside), Esc closes, focus moves in on open and back to the trigger on close. */
const OV_LABEL = { detail: 'جزئیات تراکنش', rcode: 'کد بازیابی' };
let _lastTrigger = null;
let _returnTo = null;
function a11yOverlays(anyOpen) {
  ['content', 'nav-wrap', 'topbar'].forEach((id) => {
    const el = document.getElementById(id);
    if (!el) return;
    if (anyOpen) el.setAttribute('inert', ''); else el.removeAttribute('inert');
  });
  document.querySelectorAll('#overlays .overlay').forEach((ov) => {
    const sheet = ov.querySelector('.sheet');
    if (!sheet) return;
    sheet.setAttribute('role', 'dialog');
    sheet.setAttribute('aria-modal', 'true');
    sheet.tabIndex = -1;
    const t = sheet.querySelector('.sheet-title .t');
    if (t) { t.id = 'ovt-' + ov.dataset.ov; sheet.setAttribute('aria-labelledby', t.id); }
    else sheet.setAttribute('aria-label', OV_LABEL[ov.dataset.ov] || 'پنجره');
    const sc = ov.querySelector('.scrim');
    if (sc) sc.setAttribute('aria-hidden', 'true');
  });
}
function focusSheet(ov) {
  _returnTo = _lastTrigger;
  const sheet = ov.querySelector('.sheet');
  if (!sheet) return;
  // Only jump into a text field with a mouse/keyboard — on phones that would pop the keyboard
  const field = window.matchMedia && matchMedia('(pointer: fine)').matches ? sheet.querySelector('input:not([type=hidden]), textarea') : null;
  try { (field || sheet).focus({ preventScroll: true }); } catch (e) { /* ignore */ }
}
function returnFocus() {
  const r = _returnTo; _returnTo = null;
  if (!r) return;
  let sel = '[data-action="' + cssEscape(r.action) + '"]';
  if (r.id) sel += '[data-id="' + cssEscape(r.id) + '"]';
  if (r.type) sel += '[data-type="' + cssEscape(r.type) + '"]';
  const el = document.querySelector(sel);
  if (el) try { el.focus({ preventScroll: true }); } catch (e) { /* ignore */ }
}
// State semantics for assistive tech, derived from the same classes the visuals use
function a11yStates() {
  document.querySelectorAll('button[title]:not([aria-label])').forEach((b) => b.setAttribute('aria-label', b.title));
  document.querySelectorAll('.switch').forEach((sw) => { sw.setAttribute('role', 'switch'); sw.setAttribute('aria-checked', String(sw.classList.contains('on'))); });
  document.querySelectorAll('.seg button, .form-row .chip, .chips-wrap .chip, .chip-row .chip').forEach((b) => b.setAttribute('aria-pressed', String(b.classList.contains('on'))));
  document.querySelectorAll('#nav .nav-btn').forEach((b) => { if (b.classList.contains('on')) b.setAttribute('aria-current', 'page'); });
  document.querySelectorAll('.dots button').forEach((b, i) => b.setAttribute('aria-label', 'کارت ' + faDigits(i + 1)));
}
function topOverlay() { const o = document.querySelectorAll('#overlays .overlay'); return o.length ? o[o.length - 1] : null; }
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    const ov = topOverlay();
    const sc = ov && ov.querySelector('.scrim[data-action]');
    if (sc) { e.preventDefault(); handleAction(sc.dataset.action, sc); }
  } else if (e.key === 'Tab') {
    // fallback focus trap for browsers without `inert`
    const ov = topOverlay();
    if (!ov) return;
    const f = Array.prototype.filter.call(ov.querySelectorAll('.sheet button:not([disabled]), .sheet input, .sheet textarea, .sheet select'), (x) => x.offsetParent !== null);
    if (!f.length) return;
    const first = f[0], last = f[f.length - 1];
    if (!ov.contains(document.activeElement)) { e.preventDefault(); first.focus(); }
    else if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  } else if (e.key === 'Enter' && e.target.tagName === 'INPUT') {
    // Enter in a login / signup / recovery field submits the form
    const form = e.target.closest('.auth-form');
    const btn = form && form.parentElement.querySelector('.big-btn[data-action]');
    if (btn) { e.preventDefault(); handleAction(btn.dataset.action, btn); }
  }
});
