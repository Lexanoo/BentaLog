/* Products: the add / edit form, hide, duplicate, delete with undo. One list per business tab; the list itself is on Inventory. */

function productModal(){
  const p = state.modal.id ? findProduct(state.modal.id) : null, step = p ? p.step : 1;
  const units = [...new Set([...UNITS, ...products().map(x=>x.unit)])];
  return `<form id="productForm" class="card sheet" data-stop role="dialog" aria-label="${p?'Edit product':'Add product'}" novalidate>
    <div class="cart-head"><h2>${p?'Edit product':'Add a product'}</h2><button type="button" class="btn ghost" data-act="closeModal">Close</button></div>
    <p class="note">${p?'Business':'Adding to'}: <strong>${esc(store().name)}</strong></p>
    ${p ? (st => `<div class="pstats"><div><span class="eyebrow">Sold · 30 days</span><b>${fmtQty(st.q,p.unit)}</b></div><div><span class="eyebrow">Revenue · 30 days</span><b>${money(st.v)}</b></div><div><span class="eyebrow">Last sold</span><b>${st.last?fmtDate(dayKey(st.last)):'Never'}</b></div></div>`)(productStats(p)) : ''}
    <label class="field">Product name<input id="pName" value="${p?esc(p.name):''}" maxlength="60" placeholder="e.g. Iced coffee, 16 oz"></label>
    <div class="row2">
      <label class="field"><span>Category <span class="hint">Optional</span></span><input id="pCat" list="catList" value="${p?esc(p.category||''):''}" maxlength="30" placeholder="e.g. Drinks"></label>
      <label class="field"><span>SKU or barcode <span class="hint">Optional</span></span><input id="pSku" value="${p?esc(p.sku||''):''}" maxlength="30" autocapitalize="characters"></label>
    </div>
    <datalist id="catList">${categories().map(c=>`<option value="${esc(c)}">`).join('')}</datalist>
    <div class="row2">
      <label class="field">Selling price (${esc(cfg().currency)})<input id="pPrice" type="text" inputmode="decimal" data-num="2" autocomplete="off" value="${p?p.price:''}" placeholder="0.00"></label>
      <label class="field"><span>Cost price <span class="hint">Optional, for profit</span></span><input id="pCost" type="text" inputmode="decimal" data-num="2" autocomplete="off" value="${p&&p.cost!=null?p.cost:''}" placeholder="What you pay"></label>
    </div>
    <p class="margin-out" id="pMargin">${marginOut(p ? p.price : NaN, p && p.cost!=null ? p.cost : NaN)}</p>
    <div class="row2">
      <label class="field"><span>Sold per <span class="hint">pc, kg, hour…</span></span><input id="pUnit" list="unitList" value="${esc(p ? p.unit : 'pc')}" maxlength="12"></label>
      <label class="field">Quantity can be sold in<select id="pStep">${STEPS.map(([v,l])=>`<option value="${v}" ${v===step?'selected':''}>${l}</option>`).join('')}</select></label>
    </div>
    <datalist id="unitList">${units.map(u=>`<option value="${esc(u)}">`).join('')}</datalist>
    <div class="row2">
      <label class="field"><span>Stock on hand <span class="hint">Blank if you don't count it</span></span><input id="pStock" type="text" inputmode="decimal" data-num="2" autocomplete="off" value="${p&&p.stock!=null?p.stock:''}" placeholder="Not tracked"></label>
      <label class="field"><span>Low-stock alert at <span class="hint">Blank = ${esc(fmtNum(+cfg().lowStock||0))} (Settings)</span></span><input id="pReorder" type="text" inputmode="decimal" data-num="2" autocomplete="off" value="${p&&p.reorder!=null?p.reorder:''}" placeholder="${esc(fmtNum(+cfg().lowStock||0))}"></label>
    </div>
    <div class="qadj" aria-label="Adjust stock">${[-10,-1,1,10].map(v=>`<button type="button" class="btn" data-act="stockAdj" data-v="${v}">${v>0?'+':'−'}${Math.abs(v)}</button>`).join('')}<span class="muted" style="font-size:12px;align-self:center">${p ? 'A change here is logged as a stock count. For deliveries, use Receive stock.' : 'Quick adjust'}</span></div>
    <label class="check"><input type="checkbox" id="pActive" ${!p||p.active!==false?'checked':''}><span>Show on the Sell screen</span></label>
    <p class="err" id="mErr" role="alert"></p>
    <div class="actions"><button class="btn primary" type="submit">${p?'Save changes':'Add product'}</button>${p?`<button type="button" class="btn" data-act="dupProduct">Duplicate</button><button type="button" class="btn" data-act="delProduct" data-confirm="Tap again to delete">Delete product</button>`:''}</div>
  </form>`;
}
/* "Profit ₱6.00 per pc · 30% margin", updated as the prices are typed */
function marginOut(price, cost){
  if (!(price > 0) || !(cost >= 0)) return '';
  const m = (price - cost) / price;
  return `<span class="${m < 0 ? 'txt-bad' : ''}">${m < 0 ? 'Loss' : 'Profit'} <b>${money(Math.abs(price - cost))}</b> each · ${fmtPct(m)} margin</span>`;
}
function productStats(p){
  const since = Date.now() - 30*864e5; let q = 0, v = 0, last = 0;
  db.sales.forEach(s => { if (s.store!==state.store || s.voided) return;
    s.items.forEach(it => { if (it.pid!==p.id) return; if (s.ts>=since) { q += it.qty; v += it.price*it.qty; } if (s.ts>last) last = s.ts; }); });
  return {q:r2(q), v:r2(v), last};
}

/* ---------- actions (each one saves to Firestore first, then updates the screen) ---------- */
async function saveProduct(e){
  const p = state.modal.id ? findProduct(state.modal.id) : null, errEl = $('#mErr'), err = m => { errEl.textContent = m; return false; };
  const name = $('#pName').value.trim(), price = num($('#pPrice').value), unit = $('#pUnit').value.trim().toLowerCase(), sv = $('#pStock').value.trim();
  const sku = $('#pSku').value.trim(), category = $('#pCat').value.trim(), cv = $('#pCost').value.trim(), rv = $('#pReorder').value.trim();
  if (!name) return err('Enter a product name.');
  if (products().some(x => x.name.toLowerCase()===name.toLowerCase() && x!==p)) return err('A product with that name already exists in this business.');
  if (sku && products().some(x => (x.sku||'').toLowerCase()===sku.toLowerCase() && x!==p)) return err('Another product already uses that SKU.');
  if (!(price > 0)) return err('Enter a price above ' + money0(0) + '.');
  if (cv!=='' && !(num(cv) >= 0)) return err('The cost price can’t be negative.');
  if (!unit) return err('Enter what the product is sold per, such as pc or kg.');
  if (sv!=='' && !(num(sv) >= 0)) return err('Stock can’t be negative.');
  if (rv!=='' && !(num(rv) >= 0)) return err('The low-stock alert can’t be negative.');
  const data = {name, category, sku, price:r2(price), cost: cv==='' ? null : r2(num(cv)), unit, step:+$('#pStep').value,
    stock: sv==='' ? null : r2(num(sv)), reorder: rv==='' ? null : r2(num(rv)), active: $('#pActive').checked};
  // on an existing product a new stock figure is saved as a stock count, so it shows in its stock history
  const counted = p && data.stock!=null && data.stock!==p.stock && !db.movesOff;
  const ok = await attempt(async () => {
    if (p) {
      Object.assign(p, await api.updateProduct(p.id, data, {stock: !counted && data.stock!==p.stock}));
      if (counted) applyMove(await api.moveStock({store:state.store, kind:'count', lines:[{pid:p.id, count:data.stock}], reason:'Edited in product form', byName:me.name}));
      state.cart.forEach(l => { if (l.pid===p.id) Object.assign(l, {name, price:data.price, unit, step:data.step}); });
    } else products().push(...await api.addProducts(db.workspace.id, state.store, [data]));
  }, {btn:e.submitter, errEl});
  if (!ok) return false;
  state.modal = null; toast(p ? 'Saved changes to ' + name : name + ' added');
}

async function toggleProduct(el){
  const p = findProduct(el.dataset.id), active = p.active===false;
  if (!await attempt(async () => Object.assign(p, await api.updateProduct(p.id, {...p, active})), {btn:el, label:'…'})) return false;
  toast(p.name + (active ? ' is back on the Sell screen' : ' hidden from the Sell screen'));
}

async function duplicateProduct(el){
  const p = findProduct(state.modal.id), list = products();
  let n = p.name + ' (copy)', k = 2; while (list.some(x => x.name.toLowerCase()===n.toLowerCase())) n = p.name + ' (copy ' + k++ + ')';
  let copy;
  if (!await attempt(async () => { [copy] = await api.addProducts(db.workspace.id, state.store, [{...p, id:null, created_at:null, name:n, sku:''}]); }, {btn:el, errEl:$('#mErr')})) return false;
  list.push(copy); state.modal = {type:'product', id:copy.id}; toast('Copy created. Change what you need and save.');
}

/* Deletes, then offers Undo for 6 seconds (puts the same product back with the same id) */
async function deleteProduct(id, btn){
  const sid = state.store, list = db.products[sid], p = list.find(x => x.id===id);
  if (!await attempt(() => api.deleteProduct(id), {btn, errEl:$('#mErr'), label:'Deleting…'})) return false;
  list.splice(list.indexOf(p), 1); state.cart = state.cart.filter(l => l.pid!==id); state.modal = null;
  toast(p.name + ' deleted', async () => {
    if (!await attempt(async () => { const [back] = await api.addProducts(db.workspace.id, sid, [p]); (db.products[sid] ||= []).push(back); })) return;
    db.products[sid].sort((a,b) => (a.created_at||'') < (b.created_at||'') ? -1 : 1);
    toast(p.name + ' restored'); rerender();
  });
}
