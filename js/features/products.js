/* Products: the add / edit form, hide, duplicate, delete with undo. One list per business tab; the list itself is on Inventory.
   The form puts what every product needs first (photo, name, price), then stock and category; the rest sits under "More details".
   "Save & add another" keeps the category, unit and step, so a whole shelf can be entered quickly. */

function productModal(){
  const mo = state.modal, p = mo.id ? findProduct(mo.id) : null, k = mo.keep || {}, step = p ? p.step : (k.step || 1);
  if (!p && !mo.newId) mo.newId = api.newProductId(db.workspace.id);   // lets the photo upload before the product exists
  const units = [...new Set([...UNITS, ...products().map(x=>x.unit)])], cats = categories();
  const v = (field, fallback = '') => p ? (p[field]==null ? '' : p[field]) : (k[field] ?? fallback);
  const moreOpen = !!(p || k.sku);
  return `<form id="productForm" class="card sheet pform" data-stop role="dialog" aria-label="${p?'Edit product':'Add product'}" novalidate>
    <div class="cart-head"><h2>${p?'Edit product':'Add a product'}</h2><button type="button" class="btn ghost" data-act="closeModal">Close</button></div>
    <p class="note">${p?'Business':'Adding to'}: <strong>${esc(store().name)}</strong>${p ? '' : ' · <span class="req">*</span> required'}</p>
    ${p ? (st => `<div class="pstats"><div><span class="eyebrow">Sold · 30 days</span><b>${fmtQty(st.q,p.unit)}</b></div><div><span class="eyebrow">Revenue · 30 days</span><b>${money(st.v)}</b></div><div><span class="eyebrow">Last sold</span><b>${st.last?fmtDate(dayKey(st.last)):'Never'}</b></div></div>`)(productStats(p)) : ''}
    <div class="pf-top">
      <div class="ph-box" id="pPhotoBox">${photoEditor()}</div>
      <input type="file" id="pPhotoFile" accept="image/*" hidden>
      <div class="pf-main">
        <label class="field"><span>Product name <span class="req" aria-hidden="true">*</span></span><input id="pName" value="${esc(v('name'))}" maxlength="60" placeholder="e.g. Iced coffee, 16 oz" autocomplete="off" required aria-required="true" ${p ? '' : 'data-autofocus'}></label>
        <label class="field"><span>Selling price (${esc(cfg().currency)}) <span class="req" aria-hidden="true">*</span></span><input id="pPrice" type="text" inputmode="decimal" data-num="2" autocomplete="off" value="${v('price')}" placeholder="0.00" required aria-required="true"></label>
      </div>
    </div>
    <div class="row2">
      <label class="field"><span>Cost price <span class="hint">Optional, for profit</span></span><input id="pCost" type="text" inputmode="decimal" data-num="2" autocomplete="off" value="${v('cost')}" placeholder="What you pay"></label>
      <label class="field"><span>Stock on hand <span class="hint">Blank = not counted</span></span><input id="pStock" type="text" inputmode="decimal" data-num="2" autocomplete="off" value="${v('stock')}" placeholder="Not tracked"></label>
    </div>
    <p class="margin-out" id="pMargin">${marginOut(p ? p.price : NaN, p && p.cost!=null ? p.cost : NaN)}</p>
    <div class="qadj" aria-label="Adjust stock">${[-10,-1,1,10].map(n=>`<button type="button" class="btn" data-act="stockAdj" data-v="${n}">${n>0?'+':'−'}${Math.abs(n)}</button>`).join('')}<span class="muted" style="font-size:12px;align-self:center">${p ? 'A change here is logged as a stock count. For deliveries, use Receive stock.' : 'Quick adjust stock'}</span></div>
    <label class="field"><span>Category <span class="hint">Optional</span></span><input id="pCat" list="catList" value="${esc(v('category'))}" maxlength="30" placeholder="e.g. Drinks" autocomplete="off"></label>
    <datalist id="catList">${cats.map(c=>`<option value="${esc(c)}">`).join('')}</datalist>
    ${cats.length ? `<div class="mini-chips" role="group" aria-label="Pick a category">${cats.slice(0, 10).map(c=>`<button type="button" class="chip sm" data-act="pickCat" data-v="${esc(c)}">${esc(c)}</button>`).join('')}</div>` : ''}
    <details class="pf-more" ${moreOpen ? 'open' : ''}>
      <summary>More details <span class="hint">barcode, unit, low-stock alert</span></summary>
      <div class="pf-more-body">
        <div class="row2">
          <label class="field"><span>SKU or barcode <span class="hint">A scanner gun can type it here</span></span><input id="pSku" value="${esc(v('sku'))}" maxlength="30" autocapitalize="characters" autocomplete="off"></label>
          <label class="field"><span>Sold per <span class="hint">pc, kg, hour…</span></span><input id="pUnit" list="unitList" value="${esc(p ? p.unit : (k.unit || 'pc'))}" maxlength="12" autocomplete="off"></label>
        </div>
        <datalist id="unitList">${units.map(u=>`<option value="${esc(u)}">`).join('')}</datalist>
        <div class="row2">
          <label class="field">Quantity can be sold in<select id="pStep">${STEPS.map(([n,l])=>`<option value="${n}" ${n===step?'selected':''}>${l}</option>`).join('')}</select></label>
          <label class="field"><span>Low-stock alert at <span class="hint">Blank = ${esc(fmtNum(+cfg().lowStock||0))}</span></span><input id="pReorder" type="text" inputmode="decimal" data-num="2" autocomplete="off" value="${v('reorder')}" placeholder="${esc(fmtNum(+cfg().lowStock||0))}"></label>
        </div>
      </div>
    </details>
    <label class="check"><input type="checkbox" id="pActive" ${!p||p.active!==false?'checked':''}><span>Show on the Sell screen</span></label>
    <div class="sheet-foot">
      <p class="err" id="mErr" role="alert"></p>
      <div class="actions"><button class="btn primary" type="submit">${p?'Save changes':'Add product'}</button>${p
        ? `<button type="button" class="btn" data-act="dupProduct">Duplicate</button><button type="button" class="btn" data-act="delProduct" data-confirm="Tap again to delete">Delete product</button>`
        : `<button class="btn" type="submit" data-more="1" title="Keeps the category, unit and step for the next one">Save &amp; add another</button>`}</div>
    </div>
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
  const mo = state.modal, p = mo.id ? findProduct(mo.id) : null, errEl = $('#mErr'), btn = e.submitter, more = !p && btn && btn.dataset.more;
  $('#productForm').querySelectorAll('[aria-invalid]').forEach(x => x.removeAttribute('aria-invalid'));
  // shows the problem and puts the cursor in the field that needs fixing
  const err = (m, sel) => {
    errEl.textContent = m;
    const f = sel && $(sel);
    if (f) { const d = f.closest('details'); if (d) d.open = true; f.setAttribute('aria-invalid', 'true'); f.focus(); }
    return false;
  };
  const name = $('#pName').value.trim().replace(/\s+/g, ' '), price = num($('#pPrice').value), unit = $('#pUnit').value.trim().toLowerCase(), sv = $('#pStock').value.trim();
  const sku = $('#pSku').value.trim(), category = $('#pCat').value.trim(), cv = $('#pCost').value.trim(), rv = $('#pReorder').value.trim();
  if (!name) return err('Enter a product name.', '#pName');
  if (products().some(x => x.name.toLowerCase()===name.toLowerCase() && x!==p)) return err('A product with that name already exists in this business.', '#pName');
  if (!(price > 0)) return err('Enter a price above ' + money0(0) + '.', '#pPrice');
  if (price >= 1e9) return err('That price is too large.', '#pPrice');
  if (cv!=='' && !(num(cv) >= 0)) return err('The cost price can’t be negative.', '#pCost');
  if (sv!=='' && !(num(sv) >= 0)) return err('Stock can’t be negative.', '#pStock');
  if (sku && products().some(x => (x.sku||'').toLowerCase()===sku.toLowerCase() && x!==p)) return err('Another product already uses that SKU.', '#pSku');
  if (!unit) return err('Enter what the product is sold per, such as pc or kg.', '#pUnit');
  if (/[<>"'&]/.test(unit)) return err('Use letters and numbers for the unit, such as pc or kg.', '#pUnit');
  if (rv!=='' && !(num(rv) >= 0)) return err('The low-stock alert can’t be negative.', '#pReorder');
  const data = {name, category, sku, price:r2(price), cost: cv==='' ? null : r2(num(cv)), unit, step:+$('#pStep').value,
    stock: sv==='' ? null : r2(num(sv)), reorder: rv==='' ? null : r2(num(rv)), active: $('#pActive').checked};
  // on an existing product a new stock figure is saved as a stock count, so it shows in its stock history
  const counted = p && data.stock!=null && data.stock!==p.stock && !db.movesOff;
  const pid = p ? p.id : mo.newId, oldPath = p && p.photoPath, ph = mo.photo;
  const ok = await attempt(async () => {
    // the photo goes up first; if saving the product then fails, a retry reuses the same upload
    let pic = p ? {photo:p.photo, photoPath:p.photoPath} : {photo:null, photoPath:null};
    if (ph===null) pic = {photo:null, photoPath:null};
    else if (ph && ph.blob) {
      if (!ph.saved) { if (btn) btn.textContent = 'Uploading photo…'; ph.saved = await api.uploadPhoto(db.workspace.id, pid, ph.blob); if (btn && btn.isConnected) btn.textContent = 'Saving…'; }
      pic = ph.saved;
    }
    Object.assign(data, pic);
    if (p) {
      Object.assign(p, await api.updateProduct(p.id, data, {stock: !counted && data.stock!==p.stock}));
      if (counted) applyMove(await api.moveStock({store:state.store, kind:'count', lines:[{pid:p.id, count:data.stock}], reason:'Edited in product form', byName:me.name}));
      state.cart.forEach(l => { if (l.pid===p.id) Object.assign(l, {name, price:data.price, unit, step:data.step}); });
    } else products().push(...await api.addProducts(db.workspace.id, state.store, [{...data, id:pid}]));
  }, {btn, errEl});
  if (!ok) return false;
  if (oldPath && oldPath!==data.photoPath) api.deletePhoto(oldPath);   // the replaced or removed picture
  if (ph && ph.blob) URL.revokeObjectURL(ph.url);
  toast(p ? 'Saved changes to ' + name : name + ' added');
  if (more) { state.modal = {type:'product', id:null, keep:{category, unit, step:data.step}}; state.focus = '#pName'; return; }
  state.modal = null;
}

async function toggleProduct(el){
  const p = findProduct(el.dataset.id), active = p.active===false;
  if (!await attempt(async () => Object.assign(p, await api.updateProduct(p.id, {...p, active})), {btn:el, label:'…'})) return false;
  toast(p.name + (active ? ' is back on the Sell screen' : ' hidden from the Sell screen'));
}

/* the copy starts without a photo: each product owns its own picture file */
async function duplicateProduct(el){
  const p = findProduct(state.modal.id), list = products();
  let n = p.name + ' (copy)', k = 2; while (list.some(x => x.name.toLowerCase()===n.toLowerCase())) n = p.name + ' (copy ' + k++ + ')';
  let copy;
  if (!await attempt(async () => { [copy] = await api.addProducts(db.workspace.id, state.store, [{...p, id:null, created_at:null, name:n, sku:'', photo:null, photoPath:null}]); }, {btn:el, errEl:$('#mErr')})) return false;
  list.push(copy); state.modal = {type:'product', id:copy.id}; toast('Copy created. Add its photo and change what you need.');
}

/* Deletes, then offers Undo for 6 seconds (puts the same product back with the same id).
   Its photo is removed only once Undo is no longer possible. */
async function deleteProduct(id, btn){
  const sid = state.store, list = db.products[sid], p = list.find(x => x.id===id);
  if (!await attempt(() => api.deleteProduct(id), {btn, errEl:$('#mErr'), label:'Deleting…'})) return false;
  list.splice(list.indexOf(p), 1); state.cart = state.cart.filter(l => l.pid!==id); state.modal = null;
  let restored = false;
  if (p.photoPath) setTimeout(() => { if (!restored) api.deletePhoto(p.photoPath); }, 7000);
  toast(p.name + ' deleted', async () => {
    restored = true;
    if (!await attempt(async () => { const [back] = await api.addProducts(db.workspace.id, sid, [p]); (db.products[sid] ||= []).push(back); })) return;
    db.products[sid].sort((a,b) => (a.created_at||'') < (b.created_at||'') ? -1 : 1);
    toast(p.name + ' restored'); rerender();
  });
}
