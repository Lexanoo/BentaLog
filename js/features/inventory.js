/* Inventory: what's in stock in the open business, what it's worth, and when each item runs out at the recent pace.
   Everyone can look; owners receive deliveries, adjust stock and edit products from here.
   Tap a product for its stock card: every sale, delivery and correction, with the balance after each. */

const RULES_NOTE = 'Stock history is off: run the updated <code>supabase/schema.sql</code> in Supabase (see README) to receive and adjust stock.';
const RULES_OFF = 'Stock history isn’t set up yet. Run supabase/schema.sql in Supabase (see README), reload, and try again.';

function viewInventory(){
  const list = products(), owner = isOwner(), v = velocity(), tracked = list.filter(p => p.stock!=null), val = stockValue(tracked);
  const count = f => list.filter(f).length, low = count(p => stockState(p)==='low'), out = count(p => stockState(p)==='out');
  const due = list.filter(p => needsRestock(p, v)), cats = categories(), atCost = owner && val.cost > 0;
  const chips = [['all','All',list.length],['low','Low',low],['out','Out',out],['untracked','Not tracked',count(p => p.stock==null)],['hidden','Hidden',count(p => p.active===false)]];
  return `<div class="sec-head"><div><h2>Inventory · ${esc(store().name)}</h2>
      <span class="muted" style="font-size:14px">${tracked.length ? plural(tracked.length, 'product') + ' tracked' : 'Stock isn’t tracked for any product yet'}</span></div>
    ${owner ? `<div class="actions"><button class="btn primary" data-act="restock">${icon('truck')}<span>Receive stock</span>${state.restock && state.restock.store===state.store && state.restock.lines.length ? `<span class="badge" title="A delivery is being entered">${state.restock.lines.length}</span>` : ''}</button><button class="btn" data-act="newProduct">${icon('plus')}<span>Add product</span></button></div>` : ''}
  </div>
  ${db.movesOff && owner ? `<p class="note warn-note">${RULES_NOTE}</p>` : ''}
  <div class="kpis">
    <div class="card kpi main"><div class="eyebrow">Stock value ${atCost ? 'at cost' : 'at selling price'}</div><div class="v" data-count="${atCost ? val.cost : val.retail}" data-fmt="money">${money(atCost ? val.cost : val.retail)}</div>
      <div class="kpi-sub">${atCost ? `Sells for ${money(val.retail)} · ${money(val.retail - val.cost)} profit` : owner && tracked.length ? 'Add cost prices to see profit' : 'Price × units on hand'}</div></div>
    <div class="card kpi"><div class="eyebrow">Units on hand</div><div class="v" data-count="${val.units}">${fmtNum(val.units)}</div><div class="kpi-sub">${plural(tracked.length, 'product')}</div></div>
    <div class="card kpi${low ? ' warn' : ''}"><div class="eyebrow">Low stock</div><div class="v">${low}</div><div class="kpi-sub">at or below the alert level</div></div>
    <div class="card kpi${out ? ' bad' : ''}"><div class="eyebrow">Out of stock</div><div class="v">${out}</div><div class="kpi-sub">${out ? 'can’t be sold now' : 'nothing sold out'}</div></div>
  </div>
  ${due.length ? `<div class="card alert-card"><span class="al-ic">${icon('alert')}</span>
    <div><strong>${plural(due.length, 'product')} to restock soon</strong><div class="muted">${esc(due.slice(0, 4).map(p => p.name).join(', '))}${due.length > 4 ? ' and ' + (due.length - 4) + ' more' : ''}. Suggested amounts cover about ${coverDays()} days of sales.</div></div>
    ${owner ? '<button class="btn primary sm" data-act="restockSuggested">Restock these</button>' : ''}</div>` : ''}
  <div class="toolbar">
    <label class="field q"><span class="sr">Search inventory</span><input id="invQ" type="search" placeholder="Search name, category or SKU" value="${esc(state.invQ)}" autocomplete="off"></label>
    <div class="chips" role="group" aria-label="Show">${chips.map(([k, l, n]) => `<button class="chip" data-act="invF" data-v="${k}" aria-pressed="${state.invF===k}">${l} <span class="chip-n">${n}</span></button>`).join('')}</div>
    <div class="toolbar-r">
      ${cats.length > 1 ? `<label class="field"><span class="sr">Category</span><select id="invCat"><option value="all">All categories</option>${cats.map(c => `<option value="${esc(c)}" ${state.invCat===c ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select></label>` : ''}
      <label class="field"><span class="sr">Sort by</span><select id="invSort">${[['name','Name A–Z'],['left','Runs out soonest'],['stock','Lowest stock'],['sold','Best selling'],['value','Highest value']].map(([k, l]) => `<option value="${k}" ${state.invSort===k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
    </div>
  </div>
  <div class="card" id="invList">${invRows()}</div>
  <p class="notice">Stock goes down when a sale is recorded and back up when one is voided. “Runs out” uses the last 30 days of sales. Leave stock blank on a product you don’t count.</p>`;
}

function invRows(){
  const list = products(), owner = isOwner(), v = velocity(), q = state.invQ.trim().toLowerCase(), f = state.invF;
  if (!list.length) return `<div class="empty" style="padding:32px 16px;display:grid;gap:12px;justify-items:center"><strong style="color:var(--ink);font-size:16px">${esc(store().name)} has no products yet</strong>
    <span>${owner ? 'Add what this business sells: name, price, and how it’s sold (per piece, kg, hour…).' : 'The owner adds products here.'}</span>${owner ? '<button class="btn primary" data-act="newProduct">+ Add the first product</button>' : ''}</div>`;
  const left = p => { const d = daysLeft(p, v); return d==null ? 2e9 : d===Infinity ? 1e9 : d; };
  const worth = p => p.stock > 0 ? p.stock * (owner && p.cost!=null ? p.cost : p.price) : 0;
  const sorts = {name:(a, b) => a.name.localeCompare(b.name), left:(a, b) => left(a) - left(b) || a.name.localeCompare(b.name),
    stock:(a, b) => (a.stock ?? 1e12) - (b.stock ?? 1e12), sold:(a, b) => (v[b.id] || 0) - (v[a.id] || 0), value:(a, b) => worth(b) - worth(a)};
  const rows = list.filter(p => (!q || [p.name, p.category, p.sku].some(x => (x || '').toLowerCase().includes(q))) &&
    (state.invCat==='all' || p.category===state.invCat) &&
    (f==='all' || (f==='low' && stockState(p)==='low') || (f==='out' && stockState(p)==='out') || (f==='untracked' && p.stock==null) || (f==='hidden' && p.active===false)))
    .sort(sorts[state.invSort] || sorts.name);
  if (!rows.length) return `<div class="empty" style="padding:28px">No products match.</div>`;
  const pics = usesPhotos();
  return `<div class="tbl-wrap"><table class="rtable inv"><thead><tr><th>Product</th><th>In stock</th><th>Runs out</th><th class="amt">${owner ? 'Value' : 'Worth'}</th><th class="amt">Price</th>${owner ? '<th></th>' : ''}</tr></thead><tbody>
    ${rows.map(p => { const st = stockState(p), d = daysLeft(p, v), full = Math.max(reorderAt(p) * 3, 1), sells = v[p.id] || 0;
      const margin = p.cost!=null && p.price > 0 ? (p.price - p.cost) / p.price : null;
      return `<tr class="${p.active===false ? 'dim' : ''}">
      <td class="main"><button class="linkrow${pics ? ' has-pic' : ''}" data-act="stockCard" data-id="${p.id}">${pics ? pimg(p, 'sm') : ''}<span class="lr-t"><strong>${esc(p.name)}</strong>${p.active===false ? ' <span class="pill p-paid">Hidden</span>' : ''}
        <small>${[p.category, p.sku && 'SKU ' + p.sku].filter(Boolean).map(esc).join(' · ') || 'View stock card'}</small></span></button></td>
      <td data-label="In stock">${p.stock==null ? '<span class="muted">Not tracked</span>' : `<div class="lvl"><span class="mono">${fmtQty(p.stock, p.unit)}</span>${st==='out' ? '<span class="pill p-void">Out</span>' : st==='low' ? '<span class="pill p-late">Low</span>' : ''}</div>
        <div class="meter m-${st}" title="Alert at ${fmtNum(reorderAt(p))}"><i style="width:${Math.min(100, Math.max(0, p.stock) / full * 100).toFixed(0)}%"></i></div>`}</td>
      <td data-label="Runs out"><span class="${d!=null && d < 3 ? 'txt-bad' : d!=null && d <= 7 ? 'txt-warn' : ''}">${fmtLeft(d)}</span>${sells ? `<small class="muted" style="display:block;font-size:12px">sells ~${fmtNum(r2(sells))}/day</small>` : ''}</td>
      <td class="amt" data-label="${owner ? 'Value' : 'Worth'}">${p.stock > 0 ? (owner && p.cost==null ? '<span class="muted" title="Add a cost price">—</span>' : money(worth(p))) : '<span class="muted">—</span>'}</td>
      <td class="amt" data-label="Price">${money(p.price)}${owner && margin!=null ? `<small class="muted" style="display:block;font-size:12px;font-family:var(--f-body)">cost ${money(p.cost)} · ${fmtPct(margin)} margin</small>` : ''}</td>
      ${owner ? `<td class="act"><button class="btn sm" data-act="restock" data-id="${p.id}" title="Receive stock">${icon('plus')}<span>Stock</span></button><button class="btn sm" data-act="adjust" data-id="${p.id}">Adjust</button><button class="btn sm" data-act="editProduct" data-id="${p.id}">Edit</button></td>` : ''}
    </tr>`; }).join('')}
  </tbody></table></div>`;
}

/* ---------- stock card ---------- */
/* one product's stock story, newest first. The balance runs back from today's stock; each logged movement re-anchors it. */
function stockEvents(p){
  const ev = [];
  for (const s of storeSales()) for (const it of s.items) if (it.pid===p.id) {
    ev.push({ts:s.ts, what:'Sale', ref:s.id, qty:-it.qty, open:s.id});
    if (s.voided) ev.push({ts:s.voided.ts, what:'Void', ref:s.id, qty:+it.qty, open:s.id});
  }
  for (const m of storeMoves()) for (const it of m.items) if (it.pid===p.id)
    ev.push({ts:m.ts, what:MOVE_KINDS[m.kind] ? MOVE_KINDS[m.kind][0] : m.kind, ref:m.supplier || m.reason, qty:it.qty, move:m.id, after:it.after, before:it.before});
  ev.sort((a, b) => b.ts - a.ts);
  let bal = p.stock;
  for (const e of ev) {
    if (bal==null) break;
    if (e.after!=null) bal = e.after;
    e.bal = bal;
    bal = e.move ? (e.before==null ? null : e.before) : r2(bal - e.qty);
  }
  return ev;
}
function stockCardModal(){
  const p = findProduct(state.modal.id); if (!p) return '';
  const owner = isOwner(), v = velocity(), ev = stockEvents(p), st = productStats(p), d = daysLeft(p, v), shown = ev.slice(0, 60);
  return `<div class="card sheet wide" data-stop role="dialog" aria-label="Stock card: ${esc(p.name)}">
    ${p.photo ? `<div class="sc-photo">${pimg(p, 'lg')}</div>` : ''}
    <div class="cart-head"><div><h2>${esc(p.name)}</h2><small class="muted">${[p.category, p.sku && 'SKU ' + p.sku, money(p.price) + ' per ' + p.unit].filter(Boolean).map(esc).join(' · ')}</small></div>
      <button type="button" class="btn ghost" data-act="closeModal">Close</button></div>
    <div class="pstats four">
      <div><span class="eyebrow">In stock</span><b>${p.stock==null ? '—' : fmtQty(p.stock, p.unit)}</b></div>
      <div><span class="eyebrow">Runs out</span><b>${fmtLeft(d)}</b></div>
      <div><span class="eyebrow">Sold · 30 days</span><b>${fmtQty(st.q, p.unit)}</b></div>
      <div><span class="eyebrow">Sales · 30 days</span><b>${money(st.v)}</b></div>
    </div>
    ${owner ? `<div class="actions"><button class="btn primary sm" data-act="restock" data-id="${p.id}">${icon('truck')}<span>Receive stock</span></button><button class="btn sm" data-act="adjust" data-id="${p.id}">Adjust stock</button><button class="btn sm" data-act="editProduct" data-id="${p.id}">Edit product</button></div>` : ''}
    <div class="eyebrow">Stock card${ev.length > shown.length ? ' · latest ' + shown.length : ''}</div>
    ${shown.length ? `<div class="tbl-wrap"><table class="ttable ledger"><thead><tr><th>When</th><th>What</th><th class="amt">Change</th>${p.stock==null ? '' : '<th class="amt">Balance</th>'}</tr></thead><tbody>
      ${shown.map(e => `<tr ${e.open ? `data-act="open" data-id="${esc(e.open)}"` : e.move ? `data-act="openMove" data-id="${e.move}"` : ''} class="${e.open || e.move ? 'tap' : ''}">
        <td>${fmtWhen(e.ts)}</td><td>${esc(e.what)}${e.ref ? ` <span class="muted">${esc(e.ref)}</span>` : ''}</td>
        <td class="amt ${e.qty > 0 ? 'txt-good' : e.qty < 0 ? '' : 'muted'}">${e.qty > 0 ? '+' : e.qty < 0 ? '−' : ''}${fmtNum(Math.abs(e.qty))}</td>
        ${p.stock==null ? '' : `<td class="amt">${e.bal==null ? '—' : fmtNum(e.bal)}</td>`}</tr>`).join('')}
    </tbody></table></div>` : '<p class="muted" style="margin:0">No sales or stock changes in the loaded history yet.</p>'}
  </div>`;
}
