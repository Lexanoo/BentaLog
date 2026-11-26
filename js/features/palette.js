/* Command palette: Ctrl+K (⌘K on a Mac), "/" or the search button opens one box for everything:
   go to a screen, run an action, add a product to the sale, open a receipt. ↑ ↓ choose, Enter runs, Esc closes. */

let palHits = [];
const openPalette = () => { state.modal = {type:'palette', q:'', i:0}; };
const goView = v => { state.view = v; state.openId = null; state.modal = null; };

/* screens, actions, then (when typing) products and receipts. Screens and actions match their name and keywords;
   whichever group has the best match (a name starting with what was typed) comes first. */
function palItems(q){
  const owner = isOwner(), words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const hit = (...texts) => { const t = texts.join(' ').toLowerCase(); return words.every(w => t.includes(w)); };
  const starts = s => (s || '').toLowerCase().split(/[\s(]+/).some(w => w.startsWith(words[0]));
  const go = navTabs().map(([k, label]) => ({group:'Go to', ic:k, label, sub:TAB_HINTS[k][0], kw:TAB_HINTS[k][1], run:() => goView(k)}));
  const acts = [
    owner && {ic:'truck', label:'Receive stock', sub:'Enter a delivery', kw:'restock delivery supplier', run:() => openRestock()},
    owner && {ic:'plus', label:'Add a product', sub:'Inventory', kw:'new item', run:() => { goView('inventory'); state.modal = {type:'product', id:null}; }},
    canScan() && {ic:'scan', label:'Scan a barcode', sub:'Add products to the sale with the camera', kw:'camera', run:() => { goView('sell'); openScan('sell'); }},
    {ic:'reports', label:'Sales report', sub:'Totals, products, profit, busiest times', kw:'profit revenue export csv print', run:() => { goView('reports'); state.repTab = 'sales'; }},
    {ic:'inventory', label:'Inventory report', sub:'Stock value, reorder list, slow sellers', kw:'stock value reorder export csv print', run:() => { goView('reports'); state.repTab = 'stock'; }},
    {ic:'close', label:'Unpaid pay-later sales', sub:'Who still has to pay', kw:'utang credit collect', run:() => showUnpaid()},
    {ic:isDark() ? 'sun' : 'moon', label:isDark() ? 'Switch to light mode' : 'Switch to dark mode', sub:'Appearance', kw:'theme', run:() => setTheme(isDark() ? 'light' : 'dark')},
    ...db.stores.filter(s => s.id!==state.store).map(s => ({ic:'store', label:'Switch to ' + s.name, sub:'Business', kw:'business store', run:() => switchStore(s.id)})),
    {ic:'user', label:'My account', sub:me.email, kw:'password name profile', run:() => { state.modal = {type:'account'}; }},
    {ic:'logout', label:'Sign out', sub:'', kw:'log out', run:() => logout()},
  ].filter(Boolean).map(a => ({group:'Actions', ...a}));
  if (!words.length) return [...acts.slice(0, 6), ...go];
  const found = [...acts, ...go].filter(x => hit(x.label, x.kw)).sort((a, b) => starts(b.label) - starts(a.label)).slice(0, 6);
  const prods = products().filter(p => hit(p.name, p.sku, p.category)).sort((a, b) => starts(b.name) - starts(a.name)).slice(0, 6).map(p => ({group:'Products', ic:'sell', label:p.name,
    sub:[money(p.price), p.stock==null ? '' : stockState(p)==='out' ? 'out of stock' : fmtQty(p.stock, p.unit) + ' left', p.sku && 'SKU ' + p.sku].filter(Boolean).join(' · '),
    hint:p.active===false ? 'Hidden' : 'Add to sale', pic:p.photo ? p : null, run:() => sellFromPalette(p)}));
  const qq = q.trim().toLowerCase();
  const receipts = qq.length >= 2 ? storeSales().filter(s => s.id.toLowerCase().includes(qq) || (s.customer || '').toLowerCase().includes(qq)).slice(-5).reverse()
    .map(s => ({group:'Receipts', ic:'history', label:s.id + (s.customer ? ' · ' + s.customer : ''), sub:money(s.total) + ' · ' + fmtWhen(s.ts) + (s.voided ? ' · voided' : ''), run:() => { state.openId = s.id; state.voidMode = false; }})) : [];
  const actsFirst = found.some(x => starts(x.label)) || !prods.some(p => starts(p.label));
  return actsFirst ? [...found, ...prods, ...receipts] : [...prods, ...found, ...receipts];
}
const TAB_HINTS = {sell:['Record a sale', 'pos cashier checkout cart'], dash:['Today at a glance', 'home overview today'], history:['Receipts and stock log', 'transactions receipts void'],
  inventory:['Stock levels and value', 'stock products'], reports:['Sales and inventory reports', 'analytics'], close:['Count the cash drawer', 'cash drawer count'],
  users:['Staff and invite code', 'staff team invite'], settings:['Business, payments, data', 'payment methods backup currency']};

function paletteModal(){
  return `<div class="card sheet palette" data-stop role="dialog" aria-label="Search everything">
    <div class="pal-in">${icon('search')}<input id="palQ" type="search" placeholder="Search screens, actions, products, receipts…" autocomplete="off" spellcheck="false"
      value="${esc(state.modal.q)}" data-autofocus="always" role="combobox" aria-expanded="true" aria-controls="palList" aria-activedescendant="pal${state.modal.i}"><kbd class="pal-esc" data-act="closeModal">Esc</kbd></div>
    <div class="pal-list" id="palList" role="listbox">${paletteList()}</div>
    <div class="pal-foot"><span><kbd>↑</kbd><kbd>↓</kbd> choose</span><span><kbd>Enter</kbd> open</span><span><kbd>${/Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl'}</kbd><kbd>K</kbd> anywhere</span></div>
  </div>`;
}
function paletteList(){
  palHits = palItems(state.modal.q);
  if (!palHits.length) return `<div class="empty">Nothing matches “${esc(state.modal.q)}”.</div>`;
  state.modal.i = Math.max(0, Math.min(state.modal.i, palHits.length - 1));
  let group = '';
  return palHits.map((h, k) => `${h.group!==group ? `<div class="pal-group">${esc(group = h.group)}</div>` : ''}
    <button class="pal-item" role="option" id="pal${k}" aria-selected="${k===state.modal.i}" data-act="palGo" data-i="${k}" tabindex="-1">
      ${h.pic ? pimg(h.pic, 'pal') : `<span class="pal-ic">${icon(h.ic)}</span>`}<span class="pal-t"><b>${esc(h.label)}</b>${h.sub ? `<small>${esc(h.sub)}</small>` : ''}</span>${h.hint ? `<span class="pal-hint">${esc(h.hint)}</span>` : ''}</button>`).join('');
}
/* typing and arrows redraw only the list, so the box keeps focus */
function palUpdate(){
  $('#palList').innerHTML = paletteList();
  $('#palQ').setAttribute('aria-activedescendant', 'pal' + state.modal.i);
  const el = $('#pal' + state.modal.i); if (el) el.scrollIntoView({block:'nearest'});
}
function palMove(d){ state.modal.i = Math.max(0, Math.min(palHits.length - 1, state.modal.i + d)); palUpdate(); }
function palRun(i){ const h = palHits[i]; if (!h) return false; state.modal = null; return h.run(); }

function sellFromPalette(p){
  goView('sell');
  const why = addProductToCart(p.id);
  toast(why || p.name + ' added · ' + money(cartTotal()));
}
const showUnpaid = () => { goView('history'); Object.assign(state, {histTab:'sales', histM:'unpaid', histQ:''}); };
