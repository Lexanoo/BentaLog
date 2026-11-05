/* Motion: iOS-style animations on top of the redraw-everything renderer.
   rerender() rebuilds the page on every tap, so plain CSS animations would replay each time.
   Instead motionBefore() notes what was on screen, and motionAfter() animates only what changed:
   a new tab or business, a dialog opening or closing, a cart line, the total, the sliding tab indicators. */

const TAB_ORDER = ['sell','dash','history','inventory','reports','close','users','settings'];
/* a different period, report or list on the same tab counts as a new screen (its numbers and charts animate in again) */
const screenKey = () => [state.view, state.store, state.dashP, state.dashDate, state.histTab, state.histR, state.repTab, state.repR, state.repFrom, state.repTo].join('|');
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
let shown = {};   // what the last redraw showed

/* runs just before the page is rebuilt: keep the old dialog and where the tab indicators sat */
function motionBefore(){
  const ind = {};
  document.querySelectorAll('nav, .seg').forEach(row => {
    const on = row.querySelector('[aria-current="page"], [aria-pressed="true"]');
    if (on) ind[indKey(row)] = {x: on.offsetLeft, w: on.offsetWidth};
  });
  return {overlay: document.querySelector('#app .overlay'), ind};
}

function motionAfter(before){
  const now = {phase: state.phase, view: state.view, store: state.store, dialog: dialogKey(), screen: screenKey(),
    lines: state.cart.length, total: state.phase==='app' ? cartTotal() : 0, lastId: state.lastId};
  const was = shown; shown = now;
  placeIndicators(before.ind);
  // a dialog that just opened puts the cursor where typing starts; on touch screens only where typing is the point
  if (now.dialog && now.dialog!==was.dialog) {
    const f = $('#app .overlay [data-autofocus]');
    if (f && (f.dataset.autofocus==='always' || !matchMedia('(pointer: coarse)').matches)) f.focus({preventScroll:true});
  }
  if (calm()) { state.bump = null; return; }

  // new screen: content slides in from the side of the new tab, like an iOS push; stat numbers count up
  if (now.phase!==was.phase || now.screen!==was.screen) {
    if (now.phase==='app') countUp();
    const host = $('main.wrap') || $('#app > *');
    if (host) {
      const dir = now.phase===was.phase && now.view!==was.view ? Math.sign(TAB_ORDER.indexOf(now.view) - TAB_ORDER.indexOf(was.view)) : 0;
      host.style.setProperty('--from-x', dir * 18 + 'px');
      host.classList.add('view-enter');
    }
  }

  // dialogs: slide up when opened; the old one stays on screen just long enough to slide away
  const overlay = $('#app .overlay');
  if (now.dialog && now.dialog!==was.dialog && overlay) overlay.classList.add('in');
  if (was.dialog && now.dialog!==was.dialog && before.overlay) dismissOld(before.overlay);

  // sell: the changed cart line pops, the total ticks, the checkout bar springs up
  if (state.view==='sell' && now.phase==='app') {
    if (state.bump!=null) { const l = document.querySelectorAll('.lines .line')[state.bump]; if (l) restart(l, 'pop'); }
    if (now.total!==was.total && was.phase==='app') document.querySelectorAll('.total strong, .cartbar b').forEach(el => restart(el, 'tick'));
    if (now.lines && !was.lines) { const b = $('.cartbar'); if (b) b.classList.add('rise'); }
    if (now.lastId && now.lastId!==was.lastId) { const l = $('.last'); if (l) l.classList.add('pop'); }
  }
  state.bump = null;
}

const dialogKey = () => state.modal ? 'm:' + state.modal.type + ':' + (state.modal.id || '') : state.openId ? 's:' + state.openId : '';
const indKey = row => row.dataset.ind || (row.tagName==='NAV' ? (row.classList.contains('tabbar') ? 'tabbar' : 'nav') : row.classList.contains('auth-tabs') ? 'auth' : 'seg');
function restart(el, cls){ el.classList.remove(cls); void el.offsetWidth; el.classList.add(cls); }

/* stat tiles count up from zero to their value */
function countUp(){
  document.querySelectorAll('.kpi .v[data-count]').forEach(el => {
    const to = +el.dataset.count, fmt = el.dataset.fmt, t0 = performance.now(), dur = 750;
    if (!(to > 0)) return;
    const show = v => { el.textContent = fmt==='money' ? money(v) : fmtNum(fmt==='int' ? Math.round(v) : r2(v)); };
    const step = t => {
      const k = Math.min(1, (t - t0) / dur);
      show(k < 1 ? to * (1 - Math.pow(1 - k, 3)) : to);
      if (k < 1 && el.isConnected) requestAnimationFrame(step);
    };
    show(0); requestAnimationFrame(step);
  });
}

/* the old dialog (no longer in the page) is put back on top, slides away, then is removed */
function dismissOld(old){
  old.classList.remove('in'); old.classList.add('out');
  old.removeAttribute('data-act'); old.querySelectorAll('[id]').forEach(el => el.removeAttribute('id'));
  document.body.appendChild(old);
  const done = () => old.remove();
  old.addEventListener('animationend', e => { if (e.target===old) done(); });
  setTimeout(done, 600);
}

/* one pill (business switch) or underline (tabs) that glides to the selected button */
function placeIndicators(prev){
  document.querySelectorAll('nav, .seg').forEach(row => {
    const on = row.querySelector('[aria-current="page"], [aria-pressed="true"]');
    if (!on) return;
    const ind = document.createElement('span');
    ind.className = row.tagName==='NAV' ? 'nav-ind' : 'seg-ind'; ind.setAttribute('aria-hidden', 'true');
    row.classList.add('has-ind'); row.prepend(ind);
    const to = {x: on.offsetLeft, w: on.offsetWidth}, from = prev[indKey(row)];
    const put = p => { ind.style.transform = `translateX(${p.x}px)`; ind.style.width = p.w + 'px'; };
    if (from && !calm() && (from.x!==to.x || from.w!==to.w)) {
      put(from); void ind.offsetWidth;
      ind.classList.add('glide'); put(to);
    } else put(to);
  });
}

/* phones: drag a sheet down to close it, like iOS */
(function swipeToClose(){
  let s = null;
  document.addEventListener('touchstart', e => {
    const sheet = e.target.closest('.overlay.in .sheet, .overlay:not(.out) .sheet');
    if (!sheet || sheet.scrollTop > 0 || e.target.closest('input, select, textarea, .tbl-wrap, .chips')) return;
    s = {sheet, y: e.touches[0].clientY, t: Date.now(), dy: 0};
  }, {passive: true});
  document.addEventListener('touchmove', e => {
    if (!s) return;
    s.dy = Math.max(0, e.touches[0].clientY - s.y);
    if (s.dy > 4) { s.sheet.style.transition = 'none'; s.sheet.style.transform = `translateY(${s.dy}px)`;
      s.sheet.parentElement.style.setProperty('--dim', String(Math.max(0, 1 - s.dy / 400))); }
  }, {passive: true});
  document.addEventListener('touchend', () => {
    if (!s) return;
    const {sheet, dy, t} = s; s = null;
    const fast = dy / Math.max(1, Date.now() - t) > .6;
    if (dy > 120 || (fast && dy > 30)) {
      sheet.style.setProperty('--from-y', dy + 'px');
      const close = sheet.querySelector('[data-act="closeModal"], [data-act="closeSheet"]');
      if (close) close.click();
    } else {
      sheet.style.transition = ''; sheet.style.transform = '';
      sheet.parentElement.style.removeProperty('--dim');
    }
  });
})();
