/* Dashboard: how the open business is doing, at a glance.
   One day (step back through days) or the last 7 / 30 days; every figure compares with the period just before.
   Insights point at what needs doing next: restock, collect pay-later sales, save the day's closing. */

function dashRange(){
  if (state.dashP==='7' || state.dashP==='30') return rangeOf(state.dashP);
  const k = currentDash(); return [k, k];
}
const shortDay = d => new Date(d + 'T12:00').toLocaleDateString(loc(), {month:'short', day:'numeric'});

function viewDash(){
  const tk = todayKey(), owner = isOwner(), day = state.dashP==='day', [from, to] = dashRange(), [pf, pt] = prevRange(from, to);
  // today is compared with yesterday up to the same time, so a day in progress isn't measured against a whole one
  const sameTime = day && from===tk, cutoff = Date.now() - 864e5;
  const sales = rangeSales(from, to), prevSales = rangeSales(pf, pt).filter(s => !sameTime || s.ts <= cutoff), cur = summarize(sales), prev = summarize(prevSales), v = velocity();
  const vs = day ? (sameTime ? 'vs yesterday by this time' : 'vs the day before') : `vs the ${state.dashP} days before`;
  const spark = dayTotals(storeSales().filter(s => !s.voided), daysBetween(shiftDay(to, -13), to));
  const profit = owner && cur.profit!=null;
  const tile = (label, value, fmt, d, sub, cls = '', extra = '') => `<div class="card kpi ${cls}"><div class="eyebrow">${label}</div>
    <div class="v" data-count="${value}" data-fmt="${fmt}">${fmt==='money' ? money(value) : fmtNum(value)}</div>${extra}<div class="kpi-sub">${d}${sub ? `<span>${sub}</span>` : ''}</div></div>`;
  return `
  <div class="sec-head dash-head">
    <div><div class="eyebrow">${esc(store().name)} · ${greeting()}, ${esc((me.name || '').split(' ')[0])}</div>
      <h2 class="dash-title">${day ? (from===tk ? 'Today, ' : '') + fmtDate(from) : fmtRange(from, to)}</h2>
      ${day && !state.dashDate && from!==tk ? '<p class="notice">No sales recorded yet today. Showing the most recent day with sales.</p>' : ''}</div>
    <div class="dash-ctl">
      <div class="seg" role="group" aria-label="Period" data-ind="dash">${[['day','Day'],['7','7 days'],['30','30 days']].map(([k, l]) => `<button data-act="dashP" data-v="${k}" aria-pressed="${state.dashP===k}">${l}</button>`).join('')}</div>
      ${day ? `<div class="datebar"><button class="btn" data-act="dprev" aria-label="Previous day">‹</button><button class="btn" data-act="dnext" aria-label="Next day" ${from>=tk ? 'disabled' : ''}>›</button>${from!==tk ? '<button class="btn ghost" data-act="dtoday">Today</button>' : ''}</div>` : ''}
    </div>
  </div>
  <div class="kpis">
    ${tile('Sales', cur.net, 'money', delta(cur.net, prev.net, vs), prev.net ? vs : '', 'main', sparkline(spark))}
    ${tile('Transactions', cur.n, 'int', delta(cur.n, prev.n, vs), prev.n ? vs : '')}
    ${tile('Average sale', cur.avg, 'money', delta(cur.avg, prev.avg, vs), prev.avg ? vs : '')}
    ${profit ? tile('Gross profit', cur.profit, 'money', delta(cur.profit, prev.profit, vs), cur.margin!=null ? fmtPct(cur.margin) + ' margin' : '')
      : tile('Items sold', cur.units, 'int', delta(cur.units, prev.units, vs), prev.units ? vs : '')}
  </div>
  <div class="card insights"><h3>${icon('zap')} Insights</h3><ul>${insights({day, from, to, cur, prev, sales, v, vs, owner}).map(([ic, html, act]) =>
    `<li><span class="in-ic">${icon(ic)}</span><span>${html}</span>${act ? `<button class="btn sm" data-act="${act[0]}" ${act[2] ? `data-v="${act[2]}"` : ''}>${act[1]}</button>` : ''}</li>`).join('')}</ul></div>
  <div class="two">${day ? dayCharts(from, sales) : rangeCharts(from, to, pf, pt, sales, rangeSales(pf, pt))}</div>
  <div class="three">
    <div class="card panel"><h3>Best sellers</h3>${(rows => rows.length ? `<ol class="top5">${rows.map(r => `<li><span>${esc(r.name)}<br><span class="q">${fmtQty(r.q, r.unit)} sold</span></span><span class="mono">${money(r.v)}</span></li>`).join('')}</ol>`
      : '<p class="muted" style="margin:0">No sales in this period.</p>')(byProduct(sales).slice(0, 5))}</div>
    <div class="card panel"><h3>How customers paid</h3>${(rows => rows.length ? hbars(rows) : '<p class="muted" style="margin:0">No sales in this period.</p>')(byMethod(sales))}</div>
    <div class="card panel"><h3>Stock watch</h3>${stockWatch(v)}</div>
  </div>`;
}

const greeting = () => { const h = new Date().getHours(); return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'; };

/* one day: the running total against the day before, and sales per hour */
function dayCharts(key, sales){
  const tk = todayKey(), pk = shiftDay(key, -1), hv = hourTotals(sales), pv = hourTotals(rangeSales(pk, pk));
  const used = [...Array(24).keys()].filter(h => hv[h] || pv[h]);
  const h0 = Math.min(6, used.length ? used[0] : 6), h1 = Math.max(20, used.length ? used.at(-1) : 20), hours = [...Array(h1 - h0 + 1)].map((_, i) => h0 + i);
  const running = arr => { let t = 0; return hours.map(h => r2(t += arr[h])); };
  const upTo = key===tk ? hours.filter(h => h <= new Date().getHours()).length : hours.length;
  const cur = running(hv).slice(0, Math.max(1, upTo)), peak = hours.reduce((b, h) => hv[h] > hv[b] ? h : b, hours[0]);
  return `<div class="card panel"><h3>Running total</h3>${lineChart({labels:hours.map(hourLabel), values:cur, prev:running(pv),
      tips:hours.map(h => 'By ' + hourLabel((h + 1) % 24)), name: key===tk ? 'Today' : fmtDate(key), prevName: key===tk ? 'Yesterday' : fmtDate(pk)})}</div>
    <div class="card panel"><h3>Sales by hour${sales.length ? ' · busiest at ' + hourLabel(peak) : ''}</h3>${columnChart({labels:hours.map(hourLabel), values:hours.map(h => hv[h]),
      hi: sales.length ? hours.indexOf(peak) : -1, tips:hours.map(h => hourLabel(h) + '–' + hourLabel((h + 1) % 24))})}</div>`;
}
/* 7 or 30 days: daily sales against the period before, and the busiest times of the week */
function rangeCharts(from, to, pf, pt, sales, prevSales){
  const days = daysBetween(from, to), n = days.length;
  return `<div class="card panel"><h3>Sales by day</h3>${lineChart({labels: n <= 7 ? days.map(d => new Date(d + 'T12:00').toLocaleDateString(loc(), {weekday:'short'})) : days.map(shortDay),
      values:dayTotals(sales, days), prev:dayTotals(prevSales, daysBetween(pf, pt)), gap: n <= 7 ? 40 : 56, tips:days.map(fmtDate), name:'Last ' + n + ' days', prevName:'The ' + n + ' days before'})}</div>
    <div class="card panel"><h3>Busiest times</h3>${heatGrid(weekHours(sales))}</div>`;
}

/* the products that will run out first at the recent pace */
function stockWatch(v){
  const tracked = products().filter(p => p.stock!=null && p.active!==false);
  if (!tracked.length) return `<p class="muted" style="margin:0">Count stock on your products to see when each will run out.</p>${isOwner() ? '<div class="actions" style="margin-top:10px"><button class="btn sm" data-act="view" data-v="inventory">Open Inventory</button></div>' : ''}`;
  const soon = tracked.map(p => ({p, d:daysLeft(p, v)})).filter(x => x.d!==Infinity).sort((a, b) => a.d - b.d).slice(0, 5);
  if (!soon.length) return '<p class="muted" style="margin:0">Nothing is close to running out at the recent pace.</p>';
  return `<ul class="watch">${soon.map(({p, d}) => `<li><button class="linkrow" data-act="stockCard" data-id="${p.id}"><strong>${esc(p.name)}</strong><small>${fmtQty(p.stock, p.unit)} left</small></button>
    <span class="pill ${d < 3 ? 'p-void' : d <= 7 ? 'p-late' : 'p-cash'}">${fmtLeft(d)}</span></li>`).join('')}</ul>`;
}

/* plain-language notes about the period, most useful first: [icon, html, [action, label, value]] */
function insights({day, from, to, cur, prev, sales, v, vs, owner}){
  const out = [], tk = todayKey(), all = rangeSales(from, to, true);
  if (cur.n && prev.net) { const f = cur.net / prev.net - 1; out.push(['reports', `Sales are <b>${Math.abs(f) < .005 ? 'level' : (f > 0 ? 'up ' : 'down ') + fmtPct(Math.abs(f))}</b> ${vs}.`]); }
  else if (cur.n) out.push(['reports', `<b>${money(cur.net)}</b> from ${plural(cur.n, 'sale')}. Nothing to compare with from the period before.`]);
  else out.push(['reports', 'No sales recorded in this period yet.', ['view', 'Start selling', 'sell']]);
  const top = byProduct(sales)[0];
  if (top) out.push(['zap', `Best seller: <b>${esc(top.name)}</b>, ${fmtQty(top.q, top.unit)} sold for ${money(top.v)}.`]);
  if (cur.n) { const hv = hourTotals(sales), h = hv.indexOf(Math.max(...hv)); out.push(['clock', `Busiest hour: <b>${hourLabel(h)}–${hourLabel((h + 1) % 24)}</b>${day ? '' : ' over the period'}, with ${money(hv[h])} in sales.`]); }
  const due = products().filter(p => needsRestock(p, v));
  if (due.length) out.push(['inventory', `<b>${plural(due.length, 'product')}</b> to restock soon: ${esc(due.slice(0, 3).map(p => p.name).join(', '))}${due.length > 3 ? '…' : ''}`, owner ? ['restockSuggested', 'Restock'] : ['view', 'Inventory', 'inventory']]);
  const unpaid = storeSales().filter(s => kindOf(s.method)==='credit' && !s.paidTs && !s.voided);
  if (unpaid.length) out.push(['close', `<b>${money(unpaid.reduce((a, s) => a + s.total, 0))}</b> to collect from ${plural(unpaid.length, 'pay-later sale')}.`, ['unpaidList', 'See who']]);
  const waiting = awaitingSales();
  if (waiting.length) out.push(['clock', `<b>${plural(waiting.length, 'online payment')}</b> (${money(waiting.reduce((a, s) => a + s.total, 0))}) not received yet. Show the QR again, or cancel if the customer left.`, ['awaitingList', 'See them']]);
  if (owner && from===tk && day && new Date().getHours() >= 17 && daySales(tk).length && !db.closings.some(c => c.store===state.store && c.date===tk))
    out.push(['card', 'Today’s cash count isn’t saved yet.', ['view', 'Close the day', 'close']]);
  const late = all.filter(s => s.late).length, voids = all.filter(s => s.voided).length;
  if (late || voids) out.push(['history', [late && plural(late, 'late entry', 'late entries'), voids && plural(voids, 'voided sale')].filter(Boolean).join(' and ') + ' in this period.']);
  return out;
}

/* ---------- actions ---------- */
function currentDash(){
  if (state.dashDate) return state.dashDate;
  const tk = todayKey(); if (daySales(tk).length) return tk;
  const last = storeSales().filter(s=>!s.voided).at(-1); return last ? dayKey(last.ts) : tk;
}
function dashPrev(){ state.dashDate = shiftDay(currentDash(), -1); }
function dashNext(){ state.dashDate = shiftDay(currentDash(), 1); if (state.dashDate >= todayKey()) state.dashDate = todayKey(); }
