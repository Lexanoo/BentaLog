/* Sell screen: product grid, cart, payment and recording a sale.
   Online (HitPay) sales are recorded first, like any sale (receipt number, stock), then charged:
   the payment dialog shows a QR Ph code or a payment link and turns to "Paid" once HitPay confirms it (its notification, or the dialog asking HitPay every few seconds). */

function nudge(){
  const now = new Date(), h = now.getHours();
  if (h < 8 || h >= 20) return '';
  const last = daySales(todayKey(), true).at(-1);
  const since = last ? (Date.now() - last.ts)/60000 : (h-7)*60;
  if (since < 60) return '';
  return `<div class="nudge"><p><strong>${last?`No sale recorded since ${fmtTime(last.ts)}.`:'No sales recorded yet today.'}</strong> If you served a customer and forgot to log it, add it now as a late entry.</p>
    <button class="btn" data-act="lateOn">Add a late entry</button></div>`;
}

function sellGrid(){
  const q = state.sellQ.trim().toLowerCase();
  const list = products().filter(p => p.active!==false && (state.cat==='all' || p.category===state.cat) &&
    (!q || p.name.toLowerCase().includes(q) || (p.sku||'').toLowerCase().includes(q) || (p.category||'').toLowerCase().includes(q)));
  if (!list.length) return `<div class="empty card" style="grid-column:1/-1">${products().some(p=>p.active!==false) ? 'No products match.' : 'No products on sale in ' + esc(store().name) + ' yet.' + (isOwner()?'<div style="margin-top:10px"><button class="btn primary" data-act="goProducts">+ Add products</button></div>':' Ask the owner to add some.')}</div>`;
  // once any product has a photo, every tile gets a picture area (initials for the rest) so the grid lines up
  const pics = usesPhotos();
  return list.map(p=>{ const st = stockState(p); return `
    <div class="tag-wrap${isOwner()?' own':''}${pics?' pic':''}"><button class="tag" data-act="add" data-id="${p.id}" ${st==='out'?'disabled':''} aria-label="Add ${esc(p.name)}, ${esc(money(p.price))}">${pics ? `<span class="tag-pic">${pimg(p)}</span>` : ''}<span class="tag-price">${money0(p.price)}</span><span class="tag-name">${esc(p.name)}</span><span class="tag-unit">per ${esc(p.unit)}${st==='out'?' · <span class="low">Out of stock</span>':st?` · <span class="${st==='low'?'low':''}">${fmtQty(p.stock,p.unit)} left</span>`:''}</span></button>${isOwner()?`<button class="tag-edit" data-act="editProduct" data-id="${p.id}" aria-label="Edit ${esc(p.name)}" title="Edit product">${PENCIL}</button>`:''}</div>`}).join('');
}
function viewSell(){
  const total = cartTotal(), last = db.sales.find(s=>s.id===state.lastId), cats = categories(), m = method(state.method);
  return `<div class="sell">
  <section style="min-width:0">
    ${nudge()}
    <div class="sec-head"><h2>Tap an item to add it</h2><span class="muted" style="font-size:14px">${esc(store().name)}</span></div>
    ${products().length > 8 || canScan() || products().some(p => p.sku) ? `<div class="sell-find"><label class="field"><span class="sr">Find a product</span><input id="sellQ" type="search" placeholder="Search, or scan a barcode" value="${esc(state.sellQ)}" autocomplete="off"></label>
      ${canScan() ? `<button class="btn" data-act="scan" data-v="sell" aria-label="Scan a barcode with the camera">${icon('scan')}<span>Scan</span></button>` : ''}</div>` : ''}
    ${cats.length > 1 ? `<div class="chips" style="margin-bottom:12px">${['all',...cats].map(c=>`<button class="chip" data-act="cat" data-v="${esc(c)}" aria-pressed="${state.cat===c}">${c==='all'?'All':esc(c)}</button>`).join('')}</div>` : ''}
    <div class="grid" id="sellGrid">${sellGrid()}</div>
    <form id="customForm" class="custom card">
      <label class="field">Other item<input id="cName" placeholder="e.g. Special order" maxlength="40"></label>
      <label class="field">Price (${esc(cfg().currency)})<input id="cPrice" type="text" inputmode="decimal" data-num="2" autocomplete="off" placeholder="0.00"></label>
      <button class="btn" type="submit">Add item</button>
    </form>
  </section>
  ${state.cart.length?`<button class="cartbar" data-act="toCart"><span>${state.cart.length} item${state.cart.length>1?'s':''} · <b class="mono">${money(total)}</b></span><span>Checkout ↓</span></button>`:''}
  <aside class="cart card" id="cart" aria-label="Current sale">
    <div class="cart-head"><h2>Current sale</h2><span class="mono muted" style="font-size:13px">${nextId()}</span></div>
    <div class="lines">${state.cart.length ? state.cart.map((l,i)=>{ const p = l.pid && usesPhotos() && findProduct(l.pid); return `
      <div class="line">
        <div class="ln-main">${p ? pimg(p, 'sm') : ''}<div style="min-width:0"><div class="nm">${esc(l.name)}</div><div class="sub">${money(l.price)} per ${esc(l.unit)}</div></div></div>
        <div class="lt">${money(l.price*l.qty)}</div>
        <div class="step"><button data-act="dec" data-i="${i}" aria-label="Less">−</button><span>${fmtQty(l.qty,l.unit)}</span><button data-act="inc" data-i="${i}" aria-label="More">+</button></div>
        <button class="rm" data-act="rm" data-i="${i}">Remove</button>
      </div>`}).join('') : `<div class="empty">No items yet. Tap a product to start a sale.</div>`}
    </div>
    <div class="total"><span class="eyebrow">Total</span><strong>${money(total)}</strong></div>
    <div><div class="eyebrow" style="margin-bottom:6px">Payment</div>
      ${methodsOn().length ? `<div class="chips">${methodsOn().map(x=>`<button class="chip" data-act="method" data-v="${x.id}" aria-pressed="${state.method===x.id}">${esc(x.name)}</button>`).join('')}</div>`
        : `<p class="err">No payment methods are turned on.${isOwner()?' Add one under Settings.':''}</p>`}
    </div>
    ${m.kind==='cash'?`<label class="field">Cash received<input id="tendered" type="text" inputmode="decimal" data-num="2" autocomplete="off" placeholder="Exact amount" value="${esc(state.tendered)}"></label>
      <div class="change"><span>Change</span><span class="mono" id="changeOut"></span></div>`:''}
    ${m.kind==='credit'?`<label class="field">Customer name<input id="customer" placeholder="Who will pay later?" value="${esc(state.customer)}" maxlength="40"></label>`:''}
    ${m.kind==='digital' && (m.qr || m.account)?`<div class="qr-row"><span class="muted">${esc(m.account)}</span>${m.qr?`<button class="btn sm" data-act="showQr" data-id="${m.id}">Show QR code</button>`:''}</div>`:''}
    ${m.kind==='online'?onlineBox():''}
    ${m.kind==='digital'?`<label class="field">${esc(m.name)} reference no. (optional)<input id="gref" placeholder="Reference or approval no." maxlength="30"></label>`:''}
    <label class="check"><input type="checkbox" id="lateChk" ${state.late?'checked':''}><span>This sale happened earlier and I forgot to record it</span></label>
    ${state.late?`<label class="field">Time the sale happened<input id="lateTime" type="time" value="${esc(state.lateTime)}"></label>`:''}
    <p class="err" id="err"></p>
    <button class="btn primary record" id="recordBtn" data-act="record">Record sale</button>
    ${last?`<div class="last">Saved <span class="mono">${last.id}</span> · ${money(last.total)} · ${esc(method(last.method).name)} · ${fmtTime(last.ts)}${last.late?' (late entry)':''}</div>`:''}
  </aside></div>`;
}

/* phones: the cart sits below the products, so a bar at the bottom jumps to it; hidden while the cart is on screen */
let cartIO;
function watchCartBar(){
  if (cartIO) cartIO.disconnect();
  const bar = $('.cartbar'), cart = $('#cart');
  if (!bar || !cart || !window.IntersectionObserver) return;
  cartIO = new IntersectionObserver(([e]) => bar.classList.toggle('away', e.isIntersecting), {threshold:.1});
  cartIO.observe(cart);
}

/* the cart's options for an online (HitPay) method */
function onlineBox(){
  const pmg = db.workspace.hitpay;
  if (!pmg) return `<p class="err" style="margin:0">HitPay isn’t connected yet.${isOwner()?' Connect it under Settings → Online payments.':' Ask the owner to connect it.'}</p>`;
  return `<div class="chips">${[['qr','QR Ph on screen'],['link','Payment link']].map(([k,l])=>`<button class="chip" data-act="payMode" data-v="${k}" aria-pressed="${state.payMode===k}">${l}</button>`).join('')}</div>
    <p class="note">${state.payMode==='qr' ? 'The customer scans the code with GCash, Maya or any bank app.' : 'Send the link (Messenger, SMS). The customer picks GCash, Maya, card or QR Ph.'} The sale is marked paid by itself.${pmg.live?'':' <b>Test mode:</b> no real money moves.'}</p>`;
}

/* ---------- online payment dialog (HitPay) ---------- */
const payState = s => s.voided && !(s.pay && s.pay.status==='paid') ? 'cancelled' : (s.pay && s.pay.status) || 'none';
const payExpired = p => !!(p && p.status==='awaiting' && p.expiresAt && p.expiresAt < Date.now());
const channelName = c => CHANNELS[c] || (c ? String(c).replace(/_/g,' ') : 'HitPay');
/* While the dialog shows a sale waiting for payment, ask HitPay about it every few seconds (the server checks with HitPay
   and marks it paid), so the sale turns "Paid" even if HitPay's notification is late or doesn't arrive. */
let payPollT = null;
function pollPay(uuid){
  if (payPollT) return;
  payPollT = setTimeout(async () => {
    payPollT = null;
    const s = db.sales.find(x => x.uuid===uuid);
    if (!s || !state.modal || state.modal.type!=='pay' || state.modal.id!==uuid || payState(s)!=='awaiting' || !state.online) return;
    try { const pay = await api.online.check(uuid); if (pay) s.pay = pay; }
    catch (e) { console.warn('Payment check failed', e); }
    refreshPay();   // redraws and, while still waiting, asks again
  }, 4000);
}
function payModal(){
  return `<div class="card sheet" data-stop role="dialog" aria-label="Online payment" aria-live="polite" id="payBox">${payBody()}</div>`;
}
let payTimer;
function payBody(){
  const mo = state.modal, s = db.sales.find(x => x.uuid===mo.id);
  const head = t => `<div class="cart-head"><h2>${t}</h2><button type="button" class="btn ghost" data-act="closeModal">Close</button></div>`;
  clearTimeout(payTimer);
  if (!s) return head('Online payment') + '<p class="muted">This sale is no longer here.</p>';
  const p = s.pay || {}, st = payState(s), amt = `<div class="qr-amt"><span class="eyebrow">${esc(s.id)} · amount to pay</span><strong>${money(s.total)}</strong></div>`;
  const cancel = `<button type="button" class="btn" data-act="payCancel" data-confirm="Tap again: void ${esc(s.id)}">Customer didn’t pay</button>`;
  if (st==='paid') return head('Paid') + `<div class="verdict v-ok"><strong>${money(s.total)} received</strong> via ${esc(channelName(p.channel))}${p.paymentId?` · <span class="mono">${esc(p.paymentId)}</span>`:''}</div>
    ${p.afterVoid?'<p class="err">This sale was cancelled before the money arrived. The owner should refund it in HitPay or record the sale again.</p>':''}
    <div class="actions"><button type="button" class="btn primary" data-act="closeModal">Done</button></div>`;
  if (st==='cancelled') return head('Cancelled') + `<p class="muted" style="margin:0">${esc(s.id)} was voided and its items are back in stock.</p><div class="actions"><button type="button" class="btn primary" data-act="closeModal">Done</button></div>`;
  if (mo.busy) return head('Online payment') + amt + `<div class="empty"><div class="spinner"></div>${mo.busy==='link'?'Making a payment link…':'Getting a QR Ph code from HitPay…'}</div>`;
  const other = p.mode==='link' ? ['qr','Show a QR Ph code instead'] : ['link','Use a payment link instead'];
  const switcher = `<button type="button" class="btn" data-act="payAgain" data-v="${other[0]}">${other[1]}</button>`;
  if (mo.err || st==='none' || st==='failed') return head('Online payment') + amt +
    `<p class="err" style="margin:0">${esc(mo.err || (st==='failed' ? 'The payment didn’t go through' + (p.error ? ': ' + p.error : '.') : 'This sale hasn’t been charged yet.'))}</p>
    <div class="actions"><button type="button" class="btn primary" data-act="payAgain" data-v="${p.mode || state.payMode}">Try again</button>${cancel}</div>`;
  if (payExpired(p)) return head('QR code expired') + amt + `<p class="muted" style="margin:0">The code ran out before it was paid.</p>
    <div class="actions"><button type="button" class="btn primary" data-act="payAgain" data-v="qr">New QR code</button>${switcher}${cancel}</div>`;
  if (p.expiresAt) payTimer = setTimeout(refreshPay, Math.max(1000, p.expiresAt - Date.now() + 500));
  const wait = `<p class="pay-wait"><span class="dot" aria-hidden="true"></span>Waiting for payment. This updates by itself.</p>`;
  pollPay(s.uuid);
  if (p.mode==='link') return head('Send the payment link') + amt +
    `<label class="field">Payment link<input id="payUrl" value="${esc(p.url)}" readonly></label>
    <div class="actions" style="margin:0"><button type="button" class="btn primary" data-act="payCopy">Copy link</button>${navigator.share?'<button type="button" class="btn" data-act="payShare">Share…</button>':''}<a class="btn" href="${esc(p.url)}" target="_blank" rel="noopener">Open</a></div>
    ${wait}<div class="actions">${switcher}${cancel}</div>`;
  return head('Scan to pay') + amt + `<img class="qr-big" src="${esc(p.qr)}" alt="QR Ph code for ${esc(money(s.total))}">
    <p class="note">Any GCash, Maya or bank app can scan this QR Ph code.${p.expiresAt ? ' Valid until ' + fmtTime(p.expiresAt) + '.' : ''}</p>
    ${wait}<div class="actions">${switcher}${cancel}</div>`;
}
/* redraws only the dialog, so live updates don't flash the whole screen */
function refreshPay(){ const box = $('#payBox'); if (box && state.modal && state.modal.type==='pay') box.innerHTML = payBody(); }

/* asks the server for a QR Ph code or a payment link for a recorded sale */
async function startCharge(uuid, mode){
  const mo = state.modal = {type:'pay', id:uuid, busy:mode};
  refreshPay();
  try {
    const pay = await api.online.charge(uuid, mode);
    const s = db.sales.find(x => x.uuid===uuid); if (s) s.pay = pay;
  } catch (err) { console.error(err); mo.err = friendly(err); }
  mo.busy = false;
  if (state.modal===mo) refreshPay();
}
/* any member: the customer walked away, so void the sale (the server puts the items back in stock) */
async function cancelPayment(el){
  if (!arm(el)) return false;
  const s = db.sales.find(x => x.uuid===state.modal.id);
  if (!await attempt(() => api.online.cancel(s.uuid), {btn:el, label:'Cancelling…'})) return false;
  if (!s.voided && !(s.pay && s.pay.status==='paid')) {
    s.voided = {reason:'Online payment cancelled', ts:Date.now(), by:me.name};
    s.items.forEach(it => { const p = it.pid && (db.products[s.store]||[]).find(x => x.id===it.pid); if (p && p.stock!=null) p.stock = r2(p.stock + it.qty); });
  }
  toast(s.id + ' voided. Its items are back in stock.');
}
function sharePayLink(){
  const s = db.sales.find(x => x.uuid===state.modal.id);
  navigator.share({title:'Pay ' + money(s.total), text:`${cfg().business}: payment for ${s.id}`, url:s.pay.url}).catch(() => {});
  return false;
}

/* big QR for the customer to scan, with the amount to send */
function qrModal(){
  const m = method(state.modal.id);
  return `<div class="card sheet" data-stop role="dialog" aria-label="Pay with ${esc(m.name)}">
    <div class="cart-head"><h2>Pay with ${esc(m.name)}</h2><button type="button" class="btn ghost" data-act="closeModal">Close</button></div>
    ${state.cart.length?`<div class="qr-amt"><span class="eyebrow">Amount to send</span><strong>${money(cartTotal())}</strong></div>`:''}
    ${m.qr?`<img class="qr-big" src="${esc(m.qr)}" alt="${esc(m.name)} QR code">`:''}
    ${m.account?`<p class="qr-acct">${esc(m.account)}</p>`:''}
    <p class="note">Ask the customer to scan, send the exact amount and show you the confirmation. Then type its reference no. and record the sale.</p>
    <div class="actions"><button type="button" class="btn primary" data-act="closeModal">Done</button></div>
  </div>`;
}

function checkoutErr(){
  const t = cartTotal(), k = kindOf(state.method);
  if (!state.cart.length || !state.method) return {msg:'', block:true};
  for (const l of state.cart) { const p = findProduct(l.pid);
    if (p && p.stock!=null && l.qty > p.stock) return {msg:`Only ${fmtQty(p.stock,p.unit)} of ${p.name} left in stock.`, block:true}; }
  if (k==='cash' && state.tendered!=='' && num(state.tendered) < t) return {msg:'Cash received is less than the total.', block:true};
  if (k==='credit' && !state.customer.trim()) return {msg:'Enter the customer’s name so this can be collected later.', block:true};
  if (k==='online') {
    if (!db.workspace.hitpay) return {msg:'', block:true};
    if (state.late) return {msg:'A late entry was already paid. Pick the method the customer actually used.', block:true};
    if (!state.online) return {msg:'Online payments need an internet connection.', block:true};
    if (t < ONLINE_MIN) return {msg:'Online payments need ' + money(ONLINE_MIN) + ' or more.', block:true};
  }
  if (state.late) {
    if (!state.lateTime) return {msg:'Enter the time the sale happened.', block:true};
    const ts = new Date(todayKey()+'T'+state.lateTime).getTime();
    if (ts > Date.now()) return {msg:'A late entry must be earlier than the current time.', block:true};
  }
  return {msg:'', block:false};
}
function updateCheckout(){
  const t = cartTotal(), c = $('#changeOut');
  if (c) c.textContent = state.tendered==='' ? '—' : money(Math.max(0, (num(state.tendered)||0) - t));
  const e = checkoutErr(); $('#err').textContent = e.msg;
  const b = $('#recordBtn'); b.disabled = e.block; b.textContent = (kindOf(state.method)==='online' ? 'Charge' : 'Record sale') + (state.cart.length ? ' · ' + money(t) : '');
}

/* ---------- actions ---------- */
function addToCart(el){ addProductToCart(el.dataset.id); }
/* from a tap, a scan or the search palette; returns why it couldn't be added, if it couldn't */
function addProductToCart(id){
  const p = findProduct(id); if (!p) return 'That product no longer exists.';
  if (p.active===false) return p.name + ' is hidden from the Sell screen.';
  if (stockState(p)==='out') return p.name + ' is out of stock.';
  const l = state.cart.find(x=>x.pid===p.id);
  if (l) l.qty = r2(l.qty + Math.max(1, p.step)); else state.cart.push({pid:p.id, name:p.name, price:p.price, unit:p.unit, step:p.step, qty:1});
  state.bump = state.cart.indexOf(l || state.cart.at(-1));
  return '';
}
/* Enter in the search box: an exact SKU (what a scanner gun types) or the only match goes into the sale */
function sellEnter(){
  const q = state.sellQ.trim(); if (!q) return false;
  const exact = findBySku(q), list = exact ? [exact] : products().filter(p => p.active!==false && [p.name, p.sku, p.category].some(x => (x||'').toLowerCase().includes(q.toLowerCase())));
  if (list.length!==1) { if (!list.length) toast('Nothing matches “' + q + '”'); return false; }
  const why = addProductToCart(list[0].id);
  if (why) { toast(why); return false; }
  state.sellQ = ''; state.focus = '#sellQ';
  rerender();
}
function changeQty(el, dir){
  const i = +el.dataset.i, l = state.cart[i];
  l.qty = r2(l.qty + dir*l.step);
  if (l.qty <= 0) state.cart.splice(i, 1); else state.bump = i;
}
function addCustomItem(){
  const n = $('#cName').value.trim(), p = num($('#cPrice').value);
  if (!n || !(p>0)) { toast('Enter an item name and a price above ' + money0(0)); return false; }
  state.cart.push({pid:null, name:n, price:r2(p), unit:'pc', step:1, qty:1});
}

/* Saves the sale in Firestore. One transaction assigns the receipt number and takes the items out of stock. */
async function recordSale(btn){
  const e = checkoutErr(); if (e.block) { updateCheckout(); return false; }
  const total = cartTotal(), k = kindOf(state.method), cart = state.cart;
  const args = {
    store: state.store, method: state.method, byName: me.name,
    // the cost price at the time of sale is kept on each line, so profit stays right after costs change
    items: cart.map(({pid,name,price,qty,unit}) => { const p = pid && findProduct(pid); return {pid, name, price, qty, unit, ...(p && p.cost!=null ? {cost:p.cost} : {})}; }),
    tendered: k==='cash' ? (state.tendered==='' ? total : num(state.tendered)) : null,
    customer: k==='credit' ? state.customer.trim() : null,
    ref: k==='digital' && $('#gref') ? $('#gref').value.trim() : null,
    ts: state.late ? new Date(todayKey()+'T'+state.lateTime).getTime() : null, late: state.late,
  };
  let sale;
  const ok = await attempt(async () => { sale = await api.recordSale(args); }, {btn, errEl:$('#err')});
  if (!ok) return false;
  db.sales.push(sale); db.sales.sort((a,b) => a.ts-b.ts);
  cart.forEach(l => { const p = findProduct(l.pid); if (p && p.stock!=null) p.stock = r2(p.stock - l.qty); });
  const st = store(), n = +sale.id.split('-').pop(); if (n > (st.seq||0)) st.seq = n;
  Object.assign(state, {cart:[], tendered:'', customer:'', late:false, lateTime:'', method:(methodsOn()[0]||{}).id, lastId:sale.id});
  if (k!=='online') return toast('Sale ' + sale.id + ' recorded · ' + money(total));
  // recorded (receipt number, stock); now get the QR code or link. The dialog opens on the redraw after this returns.
  state.modal = {type:'pay', id:sale.uuid, busy:state.payMode};
  setTimeout(() => startCharge(sale.uuid, state.payMode));
}
