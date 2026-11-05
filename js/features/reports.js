/* Reports for the open business and any date range, compared with the period just before:
   Sales report (totals, trend, payment methods, categories, products, busiest times, staff, voids) and
   Inventory report (stock value, movement in the period, what to reorder, what isn't selling, every product).
   Export CSV for spreadsheets, or Print / Save as PDF (print styles hide the app around the report).
   Cost and profit are shown to owners only. */

const repRange = () => rangeOf(state.repR, state.repFrom, state.repTo);

function viewReports(){
  const tab = state.repTab, tk = todayKey(), [from, to] = repRange();
  return `<div class="sec-head no-print"><h2>Reports</h2>
    <div class="seg" role="group" aria-label="Report" data-ind="rep">${[['sales','Sales'],['stock','Inventory']].map(([k, l]) => `<button data-act="repTab" data-v="${k}" aria-pressed="${tab===k}">${l} report</button>`).join('')}</div></div>
  <div class="filters hf no-print">
    <label class="field">Dates<select id="repR">${RANGES.map(([k, l]) => `<option value="${k}" ${state.repR===k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
    ${state.repR==='custom' ? `<label class="field">From<input type="date" id="repFrom" value="${from}" max="${tk}"></label><label class="field">To<input type="date" id="repTo" value="${to}" max="${tk}"></label>` : ''}
    <div class="rep-actions"><button class="btn" data-act="exportRep">${icon('download')}<span>Export CSV</span></button><button class="btn" data-act="printRep">${icon('print')}<span>Print or PDF</span></button></div>
  </div>
  <div class="print-head"><h1>${tab==='sales' ? 'Sales report' : 'Inventory report'}</h1><p>${esc(cfg().business)} · ${esc(store().name)} · ${fmtRange(from, to)} · printed ${fmtWhen(Date.now())}</p></div>
  <div id="repBody" class="${state.repLoading ? 'loading' : ''}" ${state.repLoading ? 'aria-busy="true"' : ''}>${tab==='sales' ? salesReport(from, to) : stockReport(from, to)}</div>`;
}
const repTile = (label, value, sub = '', cls = '') => `<div class="card kpi ${cls}"><div class="eyebrow">${label}</div><div class="v">${value}</div><div class="kpi-sub">${sub}</div></div>`;

/* ---------- sales report ---------- */
function salesReport(from, to){
  const owner = isOwner(), [pf, pt] = prevRange(from, to), all = rangeSales(from, to, true), sales = all.filter(s => !s.voided), prevSales = rangeSales(pf, pt);
  const cur = summarize(sales), prev = summarize(prevSales), days = daysBetween(from, to), vs = 'vs ' + fmtRange(pf, pt);
  const voided = all.filter(s => s.voided), unpaid = sales.filter(s => kindOf(s.method)==='credit' && !s.paidTs);
  const prods = byProduct(sales), meth = byMethod(sales), staff = byStaff(sales);
  let chart;
  if (days.length===1) {
    const hv = hourTotals(sales), used = [...Array(24).keys()].filter(h => hv[h]), h0 = Math.min(6, used[0] ?? 6), h1 = Math.max(20, used.at(-1) ?? 20);
    const hours = [...Array(h1 - h0 + 1)].map((_, i) => h0 + i);
    chart = `<h3>Sales by hour</h3>${columnChart({labels:hours.map(hourLabel), values:hours.map(h => hv[h]), span:'full', tips:hours.map(h => hourLabel(h) + '–' + hourLabel((h + 1) % 24))})}`;
  } else chart = `<h3>Sales by day</h3>${lineChart({labels:days.map(d => days.length <= 7 ? new Date(d + 'T12:00').toLocaleDateString(loc(), {weekday:'short'}) : shortDay(d)),
    values:dayTotals(sales, days), prev:dayTotals(prevSales, daysBetween(pf, pt)), span:'full', gap: days.length <= 7 ? 40 : 60, tips:days.map(fmtDate), name:fmtRange(from, to), prevName:fmtRange(pf, pt)})}`;
  return `<p class="rep-sub">${plural(days.length, 'day')} · compared with ${fmtRange(pf, pt)}</p>
  <div class="kpis">
    ${repTile('Sales', money(cur.net), delta(cur.net, prev.net, vs) + ` <span>${plural(cur.n, 'sale')}</span>`, 'main')}
    ${repTile('Average sale', money(cur.avg), delta(cur.avg, prev.avg, vs))}
    ${repTile('Items sold', fmtNum(cur.units), delta(cur.units, prev.units, vs))}
    ${owner && cur.profit!=null ? repTile('Gross profit', money(cur.profit), delta(cur.profit, prev.profit, vs) + ` <span>${fmtPct(cur.margin)} margin</span>`)
      : repTile('Voided', String(voided.length), money(voided.reduce((a, s) => a + s.total, 0)) + ' cancelled')}
  </div>
  <div class="flags">
    <div class="card flag"><span class="pill p-utang">Unpaid</span><b>${money(unpaid.reduce((a, s) => a + s.total, 0))}</b> still to collect from ${plural(unpaid.length, 'sale')}</div>
    ${owner && cur.profit!=null ? `<div class="card flag"><span class="pill p-void">Void</span><b>${voided.length}</b> cancelled · ${money(voided.reduce((a, s) => a + s.total, 0))}</div>` : ''}
    <div class="card flag"><span class="pill p-late">Late</span><b>${all.filter(s => s.late).length}</b> entered after the fact</div>
  </div>
  ${owner && cur.profit!=null && cur.coverage < .98 ? `<p class="notice" style="margin:-4px 0 14px">Profit covers ${fmtPct(cur.coverage)} of sales: items without a cost price are left out. Add cost prices under Inventory.</p>` : ''}
  <div class="card panel">${chart}</div>
  <div class="two" style="margin-top:16px">
    <div class="card panel"><h3>By payment method</h3>${meth.length ? `<table class="ttable"><thead><tr><th>Method</th><th class="amt">Sales</th><th class="amt">Amount</th><th class="amt">Share</th></tr></thead><tbody>
      ${meth.map(m => `<tr><td><span class="pill ${KINDS[m.kind].pill}">${esc(m.name)}</span></td><td class="amt">${m.n}</td><td class="amt">${money(m.v)}</td><td class="amt">${fmtPct(cur.net ? m.v / cur.net : 0)}</td></tr>`).join('')}</tbody></table>` : noSales()}</div>
    <div class="card panel"><h3>By category</h3>${prods.length ? hbars(byCategory(prods)) : noSales()}</div>
  </div>
  <div class="card panel" style="margin-top:16px"><div class="panel-head"><h3>By product</h3>
    <label class="field inline no-print"><span>Sort</span><select id="repSort">${[['sales','Sales'],['qty','Quantity'],...(owner ? [['profit','Profit']] : []),['name','Name']].map(([k, l]) => `<option value="${k}" ${state.repSort===k ? 'selected' : ''}>${l}</option>`).join('')}</select></label></div>
    ${productTable(prods, cur.net, owner)}</div>
  <div class="two" style="margin-top:16px">
    <div class="card panel"><h3>Busiest times</h3>${heatGrid(weekHours(sales))}</div>
    <div class="card panel"><h3>By staff</h3>${staff.length ? `<table class="ttable"><thead><tr><th>Recorded by</th><th class="amt">Sales</th><th class="amt">Amount</th><th class="amt">Average</th></tr></thead><tbody>
      ${staff.map(s => `<tr><td>${esc(s.name)}</td><td class="amt">${s.n}</td><td class="amt">${money(s.v)}</td><td class="amt">${money(s.v / s.n)}</td></tr>`).join('')}</tbody></table>` : noSales()}</div>
  </div>
  ${voided.length ? `<div class="card panel" style="margin-top:16px"><h3>Voided sales</h3><table class="ttable"><thead><tr><th>Receipt</th><th>When</th><th>Reason</th><th class="amt">Amount</th></tr></thead><tbody>
    ${voided.map(s => `<tr class="tap" data-act="open" data-id="${s.id}"><td class="mono">${s.id}</td><td>${fmtWhen(s.ts)}</td><td>${esc(s.voided.reason)} <span class="muted">· ${esc(s.voided.by)}</span></td><td class="amt">${money(s.total)}</td></tr>`).join('')}</tbody></table></div>` : ''}`;
}
const noSales = () => '<p class="muted" style="margin:0">No sales in this period.</p>';
const SORTS = {sales:(a, b) => b.v - a.v, qty:(a, b) => b.q - a.q, profit:(a, b) => (b.profit ?? -1e15) - (a.profit ?? -1e15), name:(a, b) => a.name.localeCompare(b.name)};
function productTable(rows, net, owner){
  if (!rows.length) return noSales();
  const top = Math.max(...rows.map(r => r.v)) || 1;
  return `<div class="tbl-wrap"><table class="ttable ptable"><thead><tr><th>Product</th><th class="amt">Sold</th><th class="amt">Sales</th><th>Share</th>${owner ? '<th class="amt">Profit</th><th class="amt">Margin</th>' : ''}</tr></thead><tbody>
    ${[...rows].sort(SORTS[state.repSort] || SORTS.sales).map(r => `<tr><td>${esc(r.name)}${r.category ? `<small class="muted" style="display:block">${esc(r.category)}</small>` : ''}</td>
      <td class="amt">${fmtQty(r.q, r.unit)}</td><td class="amt">${money(r.v)}</td>
      <td><div class="share"><i style="width:${(r.v / top * 100).toFixed(1)}%"></i></div><small class="muted">${fmtPct(net ? r.v / net : 0, 1)}</small></td>
      ${owner ? `<td class="amt">${r.profit==null ? '—' : money(r.profit)}</td><td class="amt">${r.margin==null ? '—' : fmtPct(r.margin)}</td>` : ''}</tr>`).join('')}
  </tbody></table></div>`;
}

/* ---------- inventory report ---------- */
function stockRows(from, to){
  const v = velocity(), sold = {}, last = {}, mv = moveTotals(rangeMoves(from, to));
  for (const r of byProduct(rangeSales(from, to))) if (r.pid) sold[r.pid] = r.q;
  for (const s of storeSales()) if (!s.voided) for (const it of s.items) if (it.pid) last[it.pid] = s.ts;
  return products().map(p => ({p, sold:sold[p.id] || 0, got:(mv[p.id] || {}).received || 0, adj:(mv[p.id] || {}).adjusted || 0,
    spent:(mv[p.id] || {}).spent || 0, perDay:v[p.id] || 0, left:daysLeft(p, v), last:last[p.id] || 0, suggest:suggestQty(p, v), due:needsRestock(p, v)}));
}
function stockReport(from, to){
  const owner = isOwner(), rows = stockRows(from, to), tracked = rows.filter(r => r.p.stock!=null), val = stockValue(tracked.map(r => r.p));
  const moves = rangeMoves(from, to), deliveries = moves.filter(m => m.kind==='restock'), atCost = owner && val.cost > 0, month = Date.now() - 30 * 864e5;
  const due = rows.filter(r => r.due).sort((a, b) => a.left - b.left), dead = tracked.filter(r => r.p.stock > 0 && r.last < month);
  const worth = p => p.stock > 0 ? p.stock * (atCost && p.cost!=null ? p.cost : p.price) : 0;
  const sum = f => r2(rows.reduce((a, r) => a + f(r), 0)), sups = {};
  deliveries.forEach(m => { if (m.supplier) { sups[m.supplier] ||= {name:m.supplier, v:0, n:0}; sups[m.supplier].v += m.total; sups[m.supplier].n++; } });
  return `<p class="rep-sub">Stock on hand as of now · movement ${fmtRange(from, to)}</p>
  ${db.movesOff && owner ? `<p class="note warn-note">${RULES_NOTE}</p>` : ''}
  <div class="kpis">
    ${repTile('Stock value ' + (atCost ? 'at cost' : 'at selling price'), money(atCost ? val.cost : val.retail), atCost ? `sells for ${money(val.retail)}` : plural(tracked.length, 'product') + ' tracked', 'main')}
    ${atCost ? repTile('Potential profit', money(val.retail - val.cost), val.uncosted ? `${val.uncosted} without a cost price` : 'if everything sells at today’s prices') : repTile('Units on hand', fmtNum(val.units), plural(tracked.length, 'product'))}
    ${repTile('Low or out', String(tracked.filter(r => stockState(r.p)!=='ok').length), `${tracked.filter(r => stockState(r.p)==='out').length} out of stock`, tracked.some(r => stockState(r.p)==='out') ? 'bad' : '')}
    ${repTile('Not selling', String(dead.length), dead.length ? money(dead.reduce((a, r) => a + worth(r.p), 0)) + ' tied up' : 'everything sold in 30 days', dead.length ? 'warn' : '')}
  </div>
  <div class="two">
    <div class="card panel"><h3>Movement in this period</h3><div class="recon">
      <div class="r"><span>Received · ${plural(deliveries.length, 'delivery', 'deliveries')}</span><span>+${fmtNum(sum(r => r.got))}</span></div>
      <div class="r"><span>Sold</span><span>−${fmtNum(sum(r => r.sold))}</span></div>
      <div class="r"><span>Corrected by hand</span><span>${sum(r => r.adj) > 0 ? '+' : sum(r => r.adj) < 0 ? '−' : ''}${fmtNum(Math.abs(sum(r => r.adj)))}</span></div>
      ${owner ? `<div class="r big"><span>Spent on deliveries</span><span>${money(deliveries.reduce((a, m) => a + m.total, 0))}</span></div>` : ''}
    </div>${owner && Object.keys(sups).length ? `<div class="eyebrow" style="margin:14px 0 8px">Suppliers</div>${hbars(Object.values(sups).sort((a, b) => b.v - a.v).slice(0, 5))}` : ''}</div>
    <div class="card panel"><div class="panel-head"><h3>Reorder list</h3>${owner && due.length ? '<button class="btn primary sm no-print" data-act="restockSuggested">Restock these</button>' : ''}</div>
      ${due.length ? `<table class="ttable"><thead><tr><th>Product</th><th class="amt">On hand</th><th>Runs out</th><th class="amt">Order</th>${owner ? '<th class="amt">Est. cost</th>' : ''}</tr></thead><tbody>
        ${due.map(r => `<tr class="tap" data-act="stockCard" data-id="${r.p.id}"><td>${esc(r.p.name)}</td><td class="amt">${fmtNum(r.p.stock)}</td><td>${fmtLeft(r.left)}</td><td class="amt"><b>${fmtQty(r.suggest, r.p.unit)}</b></td>${owner ? `<td class="amt">${r.p.cost!=null ? money(r.suggest * r.p.cost) : '—'}</td>` : ''}</tr>`).join('')}
      </tbody></table><p class="notice">Enough for about ${coverDays()} days at the last 30 days’ pace, on top of each alert level. Change the days in Settings.</p>`
      : '<p class="muted" style="margin:0">Nothing needs reordering right now.</p>'}</div>
  </div>
  ${dead.length ? `<div class="card panel" style="margin-top:16px"><h3>Not selling · no sales in 30 days</h3><table class="ttable"><thead><tr><th>Product</th><th class="amt">On hand</th><th class="amt">Value</th><th>Last sold</th></tr></thead><tbody>
    ${dead.sort((a, b) => worth(b.p) - worth(a.p)).map(r => `<tr class="tap" data-act="stockCard" data-id="${r.p.id}"><td>${esc(r.p.name)}</td><td class="amt">${fmtQty(r.p.stock, r.p.unit)}</td><td class="amt">${money(worth(r.p))}</td><td>${r.last ? fmtDate(dayKey(r.last)) : 'Not in loaded history'}</td></tr>`).join('')}</tbody></table>
    <p class="notice">Consider a promo, a bundle, or ordering less of these next time.</p></div>` : ''}
  <div class="card panel" style="margin-top:16px"><h3>All products</h3>${rows.length ? `<div class="tbl-wrap"><table class="ttable ptable"><thead><tr><th>Product</th><th class="amt">On hand</th><th class="amt">Alert at</th><th class="amt">Sold</th><th class="amt">Received</th><th class="amt">Corrected</th><th class="amt">Per day</th><th>Runs out</th><th class="amt">Value</th></tr></thead><tbody>
    ${rows.sort((a, b) => a.p.name.localeCompare(b.p.name)).map(r => { const st = stockState(r.p); return `<tr class="tap" data-act="stockCard" data-id="${r.p.id}"><td>${esc(r.p.name)} ${st==='out' ? '<span class="pill p-void">Out</span>' : st==='low' ? '<span class="pill p-late">Low</span>' : ''}</td>
      <td class="amt">${r.p.stock==null ? '—' : fmtNum(r.p.stock)}</td><td class="amt">${r.p.stock==null ? '—' : fmtNum(reorderAt(r.p))}</td><td class="amt">${fmtNum(r.sold)}</td><td class="amt">${r.got ? '+' + fmtNum(r.got) : '—'}</td>
      <td class="amt">${r.adj ? (r.adj > 0 ? '+' : '−') + fmtNum(Math.abs(r.adj)) : '—'}</td><td class="amt">${r.perDay ? fmtNum(r2(r.perDay)) : '—'}</td><td>${r.p.stock==null ? '—' : fmtLeft(r.left)}</td><td class="amt">${r.p.stock > 0 ? money(worth(r.p)) : '—'}</td></tr>`; }).join('')}
  </tbody></table></div>` : '<p class="muted" style="margin:0">No products yet.</p>'}</div>`;
}

/* ---------- actions ---------- */
async function setRepRange(){
  const [from, to] = repRange();
  if (!missingDays(from, to).length) return;
  state.repLoading = true; rerender();
  await attempt(() => ensureRange(from, to));
  state.repLoading = false;
}
function exportRep(){
  const [from, to] = repRange(), owner = isOwner(), span = from + (from===to ? '' : '-to-' + to);
  if (state.repTab==='sales') {
    const sales = rangeSales(from, to), net = summarize(sales).net, rows = byProduct(sales).sort(SORTS[state.repSort] || SORTS.sales);
    downloadCsv(`${store().prefix}-sales-report-${span}.csv`, [['Product','Category','SKU','Quantity sold','Unit','Sales', ...(owner ? ['Cost','Profit','Margin %'] : []),'Share %'],
      ...rows.map(r => [r.name, r.category, r.sku, r.q, r.unit, r.v, ...(owner ? [r.profit==null ? '' : r.cost, r.profit ?? '', r.margin==null ? '' : r2(r.margin * 100)] : []), net ? r2(r.v / net * 100) : 0])]);
  } else {
    const atCost = owner;
    downloadCsv(`${store().prefix}-inventory-report-${span}.csv`, [['Product','Category','SKU','Unit','On hand','Alert at','Status','Sold','Received','Corrected','Sold per day','Days left','Suggested order','Price', ...(atCost ? ['Cost','Value at cost'] : []),'Value at price'],
      ...stockRows(from, to).map(r => { const p = r.p;
        return [p.name, p.category, p.sku, p.unit, p.stock ?? '', p.stock==null ? '' : reorderAt(p), {out:'Out', low:'Low', ok:'OK'}[stockState(p)] || 'Not tracked', r.sold, r.got, r.adj,
          r2(r.perDay), r.left==null || r.left===Infinity ? '' : Math.round(r.left), r.suggest || '', p.price,
          ...(atCost ? [p.cost ?? '', p.cost!=null && p.stock > 0 ? r2(p.stock * p.cost) : ''] : []), p.stock > 0 ? r2(p.stock * p.price) : '']; })]);
  }
  toast('CSV downloaded');
  return false;
}
