/* Draws the whole screen from `state` and `db`. Every change calls rerender(). */

const VIEWS = {sell:viewSell, dash:viewDash, history:viewHistory, inventory:viewInventory, reports:viewReports, close:viewClose, users:viewUsers, settings:viewSettings};
const MODALS = {product:productModal, user:userModal, account:accountModal, store:storeModal, method:methodModal, qr:qrModal,
  restock:restockModal, adjust:adjustModal, stockcard:stockCardModal, move:moveModal, palette:paletteModal, scan:scanModal, more:moreModal, pay:payModal};

function render(){
  const app = $('#app');
  charts.clear();
  switch (state.phase) {
    case 'setup':   app.innerHTML = viewSetup(); return;
    case 'auth':    app.innerHTML = viewAuth(); return;
    case 'verify':  app.innerHTML = viewVerify(); return;
    case 'setpw':   app.innerHTML = viewSetPassword(); return;
    case 'onboard': app.innerHTML = viewOnboard(); return;
    case 'error':   app.innerHTML = viewError(); return;
    case 'app':     app.innerHTML = viewShell(); formatAll(); showActiveTabs(); if (state.view==='sell') watchCartBar(); return;
    default:        app.innerHTML = viewLoading();
  }
}

/* on phones the tab rows scroll sideways; keep the selected tab and business in view */
function showActiveTabs(){
  document.querySelectorAll('nav [aria-current="page"], .top .seg [aria-pressed="true"]').forEach(b => {
    const row = b.parentElement;
    if (row.scrollWidth > row.clientWidth) row.scrollLeft = b.offsetLeft - (row.clientWidth - b.offsetWidth) / 2;
  });
}

function rerender(){
  const before = motionBefore();
  hideTip();
  if (scanStream && !(state.modal && state.modal.type==='scan')) stopScan();   // the camera turns off with its dialog
  render();
  motionAfter(before);
  state.stale = false;
  if (state.phase==='app' && state.view==='sell') updateCheckout();
  // a handler can ask for a field to be focused once the screen is redrawn
  if (state.focus) { const f = document.querySelector(state.focus); state.focus = null; if (f) f.focus(); }
}

/* Redraw after background changes (live updates) without wiping what someone is typing */
function softRender(){
  const a = document.activeElement;
  if (state.modal || state.openId || (a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) && a.closest('#app'))) { state.stale = true; return; }
  rerender();
}

const viewLoading = () => `<div class="screen"><div><div class="spinner"></div><p class="muted">${state.phase==='boot' ? 'Starting…' : 'Loading your shop…'}</p>
  ${state.user ? '<button class="btn ghost sm" data-act="logout">Sign out</button>' : ''}</div></div>`;
const viewError = () => `<div class="screen"><div class="card">
    <h2 style="font-size:20px">Something went wrong</h2><p class="err" style="margin:0">${esc(state.error)}</p>
    <div class="actions"><button class="btn primary" data-act="retry">Try again</button><button class="btn" data-act="logout">Sign out</button></div>
  </div></div>`;

/* [view, label, shorter label for phones]; owners also get Users and Settings */
function navTabs(){
  const tabs = [['sell','Sell'],['dash','Dashboard'],['history','History'],['inventory','Inventory'],['reports','Reports'],['close','Close the day','Close day']];
  if (isOwner()) tabs.push(['users','Users'],['settings','Settings']);
  return tabs;
}
/* phones: the four busiest screens sit in a bar at the bottom, the rest under More */
const TABBAR = ['sell','dash','history','inventory'];
const isMac = () => /Mac|iPhone|iPad/.test(navigator.platform);

function viewShell(){
  normalize();
  const pend = pendingMembers().length, badge = n => n ? `<span class="badge" aria-label="${n} waiting">${n}</span>` : '';
  const tab = ([k, l, sh]) => `<button data-act="view" data-v="${k}" ${state.view===k ? 'aria-current="page"' : ''}>${icon(k)}${sh ? `<span class="t-long">${l}</span><span class="t-short">${sh}</span>` : `<span>${l}</span>`}${k==='users' ? badge(pend) : ''}</button>`;
  return `
  <header><div class="wrap">
    <div class="top">
      <div class="brand"><h1>Benta<b>Log</b></h1><span>${esc(cfg().business)}</span></div>
      ${db.stores.length > 1 || isOwner() ? `<div class="seg" role="group" aria-label="Business">
        ${db.stores.map(s=>`<button data-act="store" data-v="${s.id}" aria-pressed="${state.store===s.id}">${esc(s.name)}</button>`).join('')}
        ${isOwner() ? `<button class="seg-add" data-act="newStore" title="Add another business with its own products">+ Add</button>` : ''}
      </div>` : ''}
      <div class="me">
        <button class="search-btn" data-act="palette" aria-label="Search everything" title="Search screens, actions, products and receipts">${icon('search')}<span>Search</span><kbd>${isMac() ? '⌘' : 'Ctrl'} K</kbd></button>
        <button class="me-btn" data-act="account" aria-label="My account: ${esc(me.name)}">${avatarHtml(me.name, me.avatar)}<span class="me-txt"><b>${esc(me.name)}</b><small>${ROLES[me.role]}</small></span></button>
        <button class="btn ghost sm signout" data-act="logout">Sign out</button>
      </div>
    </div>
    <nav class="tabs" aria-label="Screens">${navTabs().map(tab).join('')}</nav>
  </div></header>
  <main class="wrap">${VIEWS[state.view]()}
    <footer>
      <span class="sync ${state.online?'':'off'}">${state.online ? 'Saved online · live updates on' : 'Offline. Changes can’t be saved until you reconnect.'}</span>
      <span>· ${esc(me.email || '')}</span>
    </footer>
  </main>
  <nav class="tabbar" aria-label="Screens">${navTabs().filter(([k]) => TABBAR.includes(k)).map(tab).join('')}
    <button data-act="more" ${TABBAR.includes(state.view) ? '' : 'aria-current="page"'}>${icon('more')}<span>More</span>${badge(pend)}</button></nav>
  ${state.openId ? sheet() : ''}${state.modal ? modal() : ''}`;
}

function modal(){
  return `<div class="overlay${state.modal.type==='palette' ? ' top' : ''}" data-act="closeModal">${MODALS[state.modal.type]()}</div>`;
}

/* phones: everything that isn't in the bottom bar */
function moreModal(){
  const pend = pendingMembers().length, dark = isDark();
  const item = (act, ic, label, v, on) => `<button class="more-item" data-act="${act}" ${v ? `data-v="${v}"` : ''} ${on ? 'aria-current="page"' : ''}>${icon(ic)}<span>${label}</span>${ic==='users' && pend ? `<span class="badge">${pend}</span>` : ''}</button>`;
  return `<div class="card sheet" data-stop role="dialog" aria-label="More">
    <div class="cart-head"><h2>More</h2><button type="button" class="btn ghost" data-act="closeModal">Close</button></div>
    <div class="more-grid">
      ${navTabs().filter(([k]) => !TABBAR.includes(k)).map(([k, l]) => item('view', k, l, k, state.view===k)).join('')}
      ${item('palette', 'search', 'Search')}${item('account', 'user', 'My account')}
      ${item('theme', dark ? 'sun' : 'moon', dark ? 'Light mode' : 'Dark mode', dark ? 'light' : 'dark')}${item('logout', 'logout', 'Sign out')}
    </div>
  </div>`;
}
