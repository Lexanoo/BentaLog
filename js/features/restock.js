/* Restocking (owners): receive a delivery of several products at once, or correct one product's stock by hand.
   Each save is one Firestore transaction that changes stock and logs it in stockMoves (see api.moveStock),
   shown under History → Stock and on each product's stock card. */

const blankRestock = () => ({store:state.store, lines:[], supplier:'', ref:'', note:'', updateCost:true});
const suppliers = () => [...new Set(db.moves.filter(m => m.supplier).map(m => m.supplier))].sort();
/* the draft survives closing the form, so a delivery can be entered in parts */
function openRestock(pid, suggested){
  if (!state.restock || state.restock.store!==state.store) state.restock = blankRestock();
  if (suggested) addSuggested();
  if (pid) addRestockLine(pid);
  state.modal = {type:'restock'};
}
function addRestockLine(pid, qty){
  const r = state.restock, p = findProduct(pid); if (!p) return;
  let i = r.lines.findIndex(l => l.pid===pid);
  if (i < 0) { r.lines.push({pid, qty:'', cost: p.cost!=null ? fmtNum(p.cost) : ''}); i = r.lines.length - 1; }
  if (qty) r.lines[i].qty = fmtNum(r2((num(r.lines[i].qty) || 0) + qty));
  state.focus = `[data-rs="qty"][data-i="${i}"]`;
}
/* everything low, out, or running out within a week, with enough to last coverDays() */
function addSuggested(){
  const v = velocity(), r = state.restock;
  const due = products().filter(p => needsRestock(p, v) && !r.lines.some(l => l.pid===p.id)).sort((a, b) => daysLeft(a, v) - daysLeft(b, v));
  due.forEach(p => r.lines.push({pid:p.id, qty:fmtNum(suggestQty(p, v)), cost: p.cost!=null ? fmtNum(p.cost) : ''}));
  return due.length;
}

function restockModal(){
  const r = state.restock || (state.restock = blankRestock()), v = velocity(), canSuggest = products().some(p => needsRestock(p, v) && !r.lines.some(l => l.pid===p.id));
  return `<form id="restockForm" class="card sheet wide" data-stop role="dialog" aria-label="Receive stock" novalidate>
    <div class="cart-head"><h2>Receive stock</h2><button type="button" class="btn ghost" data-act="closeModal">Close</button></div>
    <p class="muted" style="margin:0;font-size:14px">Delivery for <strong style="color:var(--ink)">${esc(store().name)}</strong>. Add each product that arrived and how many. Stock goes up when you save.</p>
    ${db.movesOff ? `<p class="note warn-note">${RULES_NOTE}</p>` : ''}
    <div class="rs-find">
      <label class="field"><span class="sr">Find a product to add</span><input id="rsQ" type="search" placeholder="Search or scan a product to add" autocomplete="off" data-autofocus></label>
      ${canScan() ? `<button type="button" class="btn" data-act="scan" data-v="restock" aria-label="Scan a barcode">${icon('scan')}<span>Scan</span></button>` : ''}
      <button type="button" class="btn" data-act="rsSuggest" ${canSuggest ? '' : 'disabled'}>${icon('zap')}<span>Add what’s running low</span></button>
    </div>
    <div class="rs-hits" id="rsHits"></div>
    <div class="rs-lines">${rsLines()}</div>
    <div class="row2">
      <label class="field"><span>Supplier <span class="hint">Optional</span></span><input id="rsSup" list="supList" value="${esc(r.supplier)}" maxlength="40" placeholder="Who delivered it"></label>
      <label class="field"><span>Invoice or delivery no. <span class="hint">Optional</span></span><input id="rsRef" value="${esc(r.ref)}" maxlength="30"></label>
    </div>
    <datalist id="supList">${suppliers().map(s => `<option value="${esc(s)}">`).join('')}</datalist>
    <label class="field"><span>Note <span class="hint">Optional</span></span><input id="rsNote" value="${esc(r.note)}" maxlength="120"></label>
    <label class="check"><input type="checkbox" id="rsCost" ${r.updateCost ? 'checked' : ''}><span>Save each cost as the product’s cost price, for profit in Reports</span></label>
    <div class="sheet-foot">
      <div class="rs-sum" id="rsSum">${rsSum()}</div>
      <p class="err" id="mErr" role="alert"></p>
      <div class="actions"><button class="btn primary" type="submit" ${r.lines.length ? '' : 'disabled'}>Save delivery</button>${r.lines.length ? '<button type="button" class="btn ghost" data-act="rsClear" data-confirm="Tap again to clear the list">Clear list</button>' : ''}</div>
    </div>
  </form>`;
}
function rsLines(){
  const r = state.restock;
  if (!r.lines.length) return `<div class="empty">Nothing added yet. Search above${canScan() ? ', scan a barcode,' : ''} or tap <b>Add what’s running low</b>.</div>`;
  return `<div class="rs-row rs-head" aria-hidden="true"><span>Product</span><span>Received</span><span>Cost each</span><span>Total</span><span></span></div>
  ${r.lines.map((l, i) => { const p = findProduct(l.pid); if (!p) return '';
    return `<div class="rs-row">
      <div class="rs-p${usesPhotos() ? ' has-pic' : ''}">${usesPhotos() ? pimg(p, 'sm') : ''}<span class="lr-t"><strong>${esc(p.name)}</strong><small>${p.stock==null ? 'Not tracked yet: starts at what you receive' : `${fmtQty(p.stock, p.unit)} now → <b id="rsAfter${i}">${rsAfter(p, l)}</b>`}</small></span></div>
      <label class="field"><span class="rs-lbl" aria-hidden="true">Received</span><span class="sr">How many ${esc(p.name)}</span><input data-rs="qty" data-i="${i}" type="text" inputmode="decimal" data-num="2" autocomplete="off" placeholder="0" value="${esc(l.qty)}"></label>
      <label class="field"><span class="rs-lbl" aria-hidden="true">Cost each</span><span class="sr">Cost per ${esc(p.unit)}</span><input data-rs="cost" data-i="${i}" type="text" inputmode="decimal" data-num="2" autocomplete="off" placeholder="${esc(cfg().currency)} per ${esc(p.unit)}" value="${esc(l.cost)}"></label>
      <span class="rs-lt mono" id="rsLt${i}">${rsLineTotal(l)}</span>
      <button type="button" class="icon-btn" data-act="rsRm" data-i="${i}" aria-label="Remove ${esc(p.name)}">${icon('x')}</button>
    </div>`; }).join('')}`;
}
const rsAfter = (p, l) => fmtQty(r2((p.stock || 0) + (num(l.qty) || 0)), p.unit);
const rsLineTotal = l => { const q = num(l.qty), c = num(l.cost); return q > 0 && c >= 0 ? money(q * c) : '—'; };
function rsSum(){
  const ls = state.restock.lines.filter(l => num(l.qty) > 0), costed = ls.filter(l => num(l.cost) >= 0);
  if (!ls.length) return '';
  const total = r2(costed.reduce((a, l) => a + num(l.qty) * num(l.cost), 0));
  return `<span>${plural(ls.length, 'product')} · ${fmtNum(r2(ls.reduce((a, l) => a + num(l.qty), 0)))} units</span>
    <strong>${costed.length ? 'Total cost ' + money(total) : 'No costs entered'}</strong>${costed.length && costed.length < ls.length ? `<small>${ls.length - costed.length} without a cost</small>` : ''}`;
}
/* search box: up to 6 matches to add (Enter adds the first; a scanner types the SKU and presses Enter) */
function rsHits(){
  const q = ($('#rsQ') ? $('#rsQ').value : '').trim().toLowerCase();
  if (!q) return '';
  const hits = products().filter(p => [p.name, p.sku, p.category].some(x => (x || '').toLowerCase().includes(q))).slice(0, 6);
  if (!hits.length) return `<div class="empty">No product matches “${esc(q)}”.</div>`;
  return hits.map(p => `<button type="button" class="hit-row" data-act="rsAdd" data-id="${p.id}">${usesPhotos() ? pimg(p, 'sm') : ''}<span class="lr-t"><strong>${esc(p.name)}</strong><small>${p.stock==null ? 'Not tracked' : fmtQty(p.stock, p.unit) + ' in stock'}${p.sku ? ' · SKU ' + esc(p.sku) : ''}</small></span>${icon('plus')}</button>`).join('');
}
function rsEnter(){
  const q = $('#rsQ').value.trim(), p = findBySku(q) || products().find(x => [x.name, x.sku].some(y => (y || '').toLowerCase().includes(q.toLowerCase())));
  if (!q || !p) return false;
  addRestockLine(p.id, findBySku(q) ? 1 : 0);
  rerender();
}

/* ---------- saving ---------- */
/* shows a saved movement on this device at once (the live listener brings the same moments later) */
function applyMove(m, costs){
  db.moves.push(m); db.moves.sort((a, b) => a.ts - b.ts);
  for (const it of m.items) {
    const p = (db.products[m.store] || []).find(x => x.id===it.pid); if (!p) continue;
    p.stock = it.after; if (costs && it.cost!=null) p.cost = it.cost;
  }
}
async function saveRestock(e){
  const r = state.restock, errEl = $('#mErr'), err = t => { errEl.textContent = t; return false; }, lines = [];
  if (db.movesOff) return err(RULES_OFF);
  for (const l of r.lines) {
    const p = findProduct(l.pid); if (!p) continue;
    const q = num(l.qty), c = String(l.cost).trim()==='' ? null : num(l.cost);
    if (!(q > 0)) return err('Enter how many ' + p.name + ' arrived, or remove it from the list.');
    if (c!=null && !(c >= 0)) return err('The cost of ' + p.name + ' can’t be negative.');
    lines.push({pid:p.id, qty:r2(q), cost: c==null ? null : r2(c)});
  }
  if (!lines.length) return err('Add at least one product.');
  let move;
  if (!await attempt(async () => { move = await api.moveStock({store:state.store, kind:'restock', lines, supplier:r.supplier, ref:r.ref, note:r.note, updateCost:r.updateCost, byName:me.name}); }, {btn:e.submitter, errEl})) return false;
  applyMove(move, r.updateCost);
  state.restock = null; state.modal = null;
  toast('Stock received: ' + plural(move.items.length, 'product') + (move.total ? ' · ' + money(move.total) : ''));
}

/* ---------- adjust one product by hand ---------- */
function adjustModal(){
  const m = state.modal, p = findProduct(m.id); if (!p) return '';
  const mode = m.mode || 'remove', reasons = ADJUST_REASONS[mode];
  return `<form id="adjustForm" class="card sheet" data-stop role="dialog" aria-label="Adjust stock of ${esc(p.name)}" novalidate>
    <div class="cart-head"><h2>Adjust stock</h2><button type="button" class="btn ghost" data-act="closeModal">Close</button></div>
    <div class="adj-p">${p.photo ? pimg(p, 'sm') : ''}<strong>${esc(p.name)}</strong><span class="muted">${p.stock==null ? 'Not tracked yet' : fmtQty(p.stock, p.unit) + ' in stock'}</span></div>
    ${db.movesOff ? `<p class="note warn-note">${RULES_NOTE}</p>` : ''}
    <div class="seg full" role="group" aria-label="Change" data-ind="adj">${[['remove','Remove'],['add','Add'],['set','Set count']].map(([k, l]) => `<button type="button" data-act="adjMode" data-v="${k}" aria-pressed="${mode===k}">${l}</button>`).join('')}</div>
    <label class="field">${mode==='set' ? 'How many you counted' : mode==='add' ? 'How many to add' : 'How many to remove'}<input id="adjQty" type="text" inputmode="decimal" data-num="2" autocomplete="off" placeholder="0" value="${esc(m.qty || '')}" data-autofocus="always"></label>
    <div class="adj-prev" id="adjPrev">${adjPreview()}</div>
    <label class="field">Reason<select id="adjReason">${reasons.map(x => `<option ${m.reason===x ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select></label>
    <label class="field"><span>Note <span class="hint">Optional</span></span><input id="adjNote" maxlength="120" value="${esc(m.note || '')}"></label>
    <p class="err" id="mErr" role="alert"></p>
    <div class="actions"><button class="btn primary" type="submit">Save adjustment</button></div>
  </form>`;
}
function adjPreview(){
  const m = state.modal, p = findProduct(m.id), q = num(m.qty || ''), base = p.stock==null ? 0 : p.stock;
  if (!(q >= 0)) return `<span class="muted">${p.stock==null ? 'Saving starts tracking this product’s stock.' : 'Enter an amount to see the new stock.'}</span>`;
  const after = r2(m.mode==='set' ? q : m.mode==='add' ? base + q : base - q);
  if (after < 0) return `<span class="txt-bad">Only ${fmtQty(base, p.unit)} in stock.</span>`;
  return `<span class="mono">${fmtNum(base)}</span> ${icon('arrow')} <strong class="mono">${fmtQty(after, p.unit)}</strong> <span class="muted">(${after >= base ? '+' : '−'}${fmtNum(Math.abs(r2(after - base)))})</span>`;
}
async function saveAdjust(e){
  const m = state.modal, p = findProduct(m.id), errEl = $('#mErr'), q = num($('#adjQty').value), mode = m.mode || 'remove';
  if (db.movesOff) { errEl.textContent = RULES_OFF; return false; }
  if (!(q >= 0) || (mode!=='set' && !(q > 0))) { errEl.textContent = mode==='set' ? 'Enter how many you counted.' : 'Enter how many to ' + (mode==='add' ? 'add.' : 'remove.'); return false; }
  if (mode==='remove' && q > (p.stock || 0)) { errEl.textContent = 'Only ' + fmtQty(p.stock || 0, p.unit) + ' in stock.'; return false; }
  const line = mode==='set' ? {pid:p.id, count:r2(q)} : {pid:p.id, qty:r2(mode==='add' ? q : -q)};
  let move;
  if (!await attempt(async () => { move = await api.moveStock({store:state.store, kind: mode==='set' ? 'count' : 'adjust', lines:[line], reason:$('#adjReason').value, note:$('#adjNote').value, byName:me.name}); }, {btn:e.submitter, errEl})) return false;
  applyMove(move);
  state.modal = null;
  toast(p.name + ': ' + fmtQty(move.items[0].after, p.unit) + ' in stock');
}

/* ---------- one movement, opened from History → Stock or a stock card ---------- */
function moveModal(){
  const m = db.moves.find(x => x.id===state.modal.id); if (!m) return '';
  const [label] = MOVE_KINDS[m.kind] || [m.kind], owner = isOwner();
  return `<div class="card sheet" data-stop role="dialog" aria-label="${esc(label)}">
    <div class="cart-head"><h2>${esc(label)}</h2><button type="button" class="btn ghost" data-act="closeModal">Close</button></div>
    <div class="receipt">
      ${m.items.map(it => `<div class="r"><span>${esc(it.name)}${it.before!=null ? ` <span class="muted">${fmtNum(it.before)} → ${fmtNum(it.after)}</span>` : ''}${owner && it.cost!=null ? ` <span class="muted">@ ${money(it.cost)}</span>` : ''}</span><span>${it.qty > 0 ? '+' : it.qty < 0 ? '−' : ''}${fmtQty(Math.abs(it.qty), it.unit)}</span></div>`).join('')}
      ${owner && m.total ? `<div class="r tot"><span>TOTAL COST</span><span>${money(m.total)}</span></div>` : ''}
    </div>
    <dl class="meta">
      <dt>When</dt><dd>${fmtDate(dayKey(m.ts))}, ${fmtTime(m.ts)}</dd>
      ${m.supplier ? `<dt>Supplier</dt><dd>${esc(m.supplier)}</dd>` : ''}${m.ref ? `<dt>Invoice no.</dt><dd>${esc(m.ref)}</dd>` : ''}
      ${m.reason ? `<dt>Reason</dt><dd>${esc(m.reason)}</dd>` : ''}${m.note ? `<dt>Note</dt><dd>${esc(m.note)}</dd>` : ''}
      <dt>By</dt><dd>${esc(m.by || '—')}</dd>
    </dl>
  </div>`;
}
