/* History: sales for a date range (search; payment, status and staff filters; grouped by day; CSV export),
   and the stock log (deliveries received and stock corrected by hand).
   Tap a sale for its receipt: the owner can void it or mark pay-later as paid; anyone can show an online (PayMongo) sale's
   QR code or link again, or cancel it if the customer didn't pay. Older days load when a range reaches them. */

const histRange = () => rangeOf(state.histR, state.histFrom, state.histTo);
const unpaidSales = () => storeSales().filter(s => kindOf(s.method)==='credit' && !s.paidTs && !s.voided);
/* online sales still waiting for PayMongo (any date) */
const awaitingSales = () => storeSales().filter(s => kindOf(s.method)==='online' && !s.voided && payState(s)!=='paid');
/* "Paid online", "Awaiting payment"…, for online sales only */
const payPill = s => { if (kindOf(s.method)!=='online') return ''; const [l, c] = PAY_STATUS[payState(s)] || PAY_STATUS.none; return `<span class="pill ${c}">${l}</span>`; };

function filteredHist(){
  const q = state.histQ.trim().toLowerCase(), m = state.histM, [from, to] = histRange();
  return (m==='unpaid' ? unpaidSales() : m==='awaiting' ? awaitingSales() : rangeSales(from, to, true)).filter(s =>
    (m==='all' || m==='unpaid' || m==='awaiting' || m===s.method || (m==='late' && s.late) || (m==='void' && s.voided)) &&
    (state.histS==='all' || s.by===state.histS) &&
    (!q || s.id.toLowerCase().includes(q) || (s.customer||'').toLowerCase().includes(q) || (s.gref||'').toLowerCase().includes(q) || s.items.some(i => i.name.toLowerCase().includes(q)))
  ).reverse();
}
const loadingRows = () => `<div class="empty" style="padding:28px"><div class="spinner"></div>Loading older days…</div>`;

function histRows(){
  if (state.histLoading) return loadingRows();
  const rows = filteredHist(), valid = rows.filter(s => !s.voided), [from, to] = histRange();
  if (!rows.length) return `<div class="empty" style="padding:28px">No sales match. Try other dates or clear the search.</div>`;
  const days = {};
  for (const s of valid) { const d = days[dayKey(s.ts)] ||= {n:0, v:0}; d.n++; d.v += s.total; }
  const unpaid = rows.filter(s => kindOf(s.method)==='credit' && !s.paidTs && !s.voided);
  let html = '', cur = '';
  for (const s of rows) {
    const k = dayKey(s.ts);
    if (k!==cur) { cur = k; const d = days[k] || {n:0, v:0};
      html += `${html ? '</tbody>' : ''}<tbody><tr class="day-row"><th colspan="5"><span>${k===todayKey() ? 'Today, ' : ''}${fmtDate(k)}</span><span>${plural(d.n, 'sale')} · <b class="mono">${money(d.v)}</b></span></th></tr>`; }
    html += `<tr data-act="open" data-id="${s.id}" class="${s.voided ? 'voided' : ''}">
      <td class="mono h-id">${s.id}</td><td class="h-time">${fmtTime(s.ts)}</td>
      <td class="h-items">${esc(s.items.map(i => i.name).join(', '))} ${s.late ? '<span class="pill p-late">Late</span>' : ''} ${s.voided ? '<span class="pill p-void">Void</span>' : ''}</td>
      <td class="h-pay"><span class="pill ${pillFor(s.method)}">${esc(method(s.method).name)}</span>${s.customer ? `<div class="muted" style="font-size:12px">${esc(s.customer)}${kindOf(s.method)==='credit' && !s.voided ? (s.paidTs ? ' · paid' : ' · unpaid') : ''}</div>` : ''}${kindOf(s.method)==='online' && !s.voided && payState(s)!=='paid' ? `<div style="font-size:12px">${payPill(s)}</div>` : ''}</td>
      <td class="amt h-amt">${money(s.total)}</td></tr>`;
  }
  return `<div class="sumbar"><span><b>${plural(valid.length, 'sale')}</b> · ${state.histM==='unpaid' ? 'any date' : fmtRange(from, to)}${rows.length > valid.length ? ` · ${rows.length - valid.length} voided` : ''}${unpaid.length && state.histM!=='unpaid' ? ` · ${money(unpaid.reduce((a, s) => a + s.total, 0))} unpaid` : ''}</span>
    <strong class="mono">${money(valid.reduce((a, x) => a + x.total, 0))}</strong></div>
  <div class="tbl-wrap"><table class="htable"><thead><tr><th>Receipt</th><th>Time</th><th>Items</th><th>Payment</th><th class="amt">Total</th></tr></thead>${html}</tbody></table></div>`;
}

function filteredMoves(){
  const q = state.histQ.trim().toLowerCase(), k = state.histK, [from, to] = histRange();
  return rangeMoves(from, to).filter(m => (k==='all' || m.kind===k) &&
    (!q || [m.supplier, m.ref, m.note, m.reason, m.by, ...m.items.map(i => i.name)].some(x => (x || '').toLowerCase().includes(q)))).reverse();
}
function moveRows(){
  if (state.histLoading) return loadingRows();
  if (db.movesOff) return `<div class="empty" style="padding:24px">${isOwner() ? RULES_NOTE : 'Stock history isn’t switched on for this shop yet. Ask the owner.'}</div>`;
  const rows = filteredMoves(), owner = isOwner(), [from, to] = histRange();
  if (!rows.length) return `<div class="empty" style="padding:28px">No stock changes in these dates. Deliveries received and stock corrected by hand show up here.</div>`;
  const got = rows.filter(m => m.kind==='restock'), units = r2(got.reduce((a, m) => a + m.items.reduce((b, it) => b + it.qty, 0), 0)), spent = r2(got.reduce((a, m) => a + m.total, 0));
  return `<div class="sumbar"><span><b>${plural(rows.length, 'entry', 'entries')}</b> · ${fmtRange(from, to)}${got.length ? ` · ${fmtNum(units)} units received` : ''}</span>${owner && spent ? `<strong class="mono">${money(spent)} spent</strong>` : ''}</div>
  <div class="tbl-wrap"><table class="htable mtable"><thead><tr><th>When</th><th>Type</th><th>Items</th><th>Details</th><th class="amt">${owner ? 'Cost' : ''}</th></tr></thead><tbody>
    ${rows.map(m => { const [label, pill] = MOVE_KINDS[m.kind] || [m.kind, 'p-paid'];
      return `<tr data-act="openMove" data-id="${m.id}">
      <td class="h-time">${fmtWhen(m.ts)}</td><td class="h-id"><span class="pill ${pill}">${esc(label)}</span></td>
      <td class="h-items">${esc(m.items.map(i => `${i.name} ${i.qty > 0 ? '+' : i.qty < 0 ? '−' : '±'}${fmtNum(Math.abs(i.qty))}`).join(', '))}</td>
      <td class="h-pay muted">${esc([m.supplier, m.reason, m.ref && 'No. ' + m.ref].filter(Boolean).join(' · ') || '—')}<div style="font-size:12px">${esc(m.by)}</div></td>
      <td class="amt h-amt">${owner && m.kind==='restock' && m.total ? money(m.total) : ''}</td></tr>`; }).join('')}
  </tbody></table></div>`;
}

function viewHistory(){
  const tab = state.histTab, tk = todayKey(), [from, to] = histRange();
  const staff = [...new Set(storeSales().map(s => s.by).filter(Boolean))].sort();
  const opts = [['all','All sales'], ...db.methods.map(m => [m.id, m.name]), ['unpaid','Unpaid (any date)'], ...(db.methods.some(m => m.kind==='online') ? [['awaiting','Awaiting online payment']] : []), ['late','Late entries'], ['void','Voided']];
  return `<div class="sec-head"><h2>History</h2>
    <div class="head-r"><div class="seg" role="group" aria-label="Show" data-ind="hist">${[['sales','Sales'],['stock','Stock']].map(([k, l]) => `<button data-act="histTab" data-v="${k}" aria-pressed="${tab===k}">${l}</button>`).join('')}</div>
    <button class="btn sm" data-act="exportHist">${icon('download')}<span>CSV</span></button></div></div>
  <div class="filters hf">
    <label class="field">Dates<select id="hR">${RANGES.map(([k, l]) => `<option value="${k}" ${state.histR===k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
    ${state.histR==='custom' ? `<label class="field">From<input type="date" id="hFrom" value="${from}" max="${tk}"></label><label class="field">To<input type="date" id="hTo" value="${to}" max="${tk}"></label>` : ''}
    <label class="field q">Search<input id="hQ" type="search" placeholder="${tab==='sales' ? 'Receipt no., item, customer or reference' : 'Product, supplier, reason or note'}" value="${esc(state.histQ)}"></label>
    ${tab==='sales' ? `<label class="field">Show<select id="hM">${opts.map(([k, v]) => `<option value="${esc(k)}" ${state.histM===k ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select></label>
      ${staff.length > 1 ? `<label class="field">Recorded by<select id="hS"><option value="all">Everyone</option>${staff.map(n => `<option value="${esc(n)}" ${state.histS===n ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></label>` : ''}`
    : `<label class="field">Show<select id="hK">${[['all','All changes'], ...Object.entries(MOVE_KINDS).map(([k, [l]]) => [k, l + 's'])].map(([k, l]) => `<option value="${k}" ${state.histK===k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>`}
  </div>
  <div class="card" id="hList">${tab==='sales' ? histRows() : moveRows()}</div>`;
}

function sheet(){
  const s = db.sales.find(x=>x.id===state.openId); if (!s) return '';
  const owner = isOwner(), credit = kindOf(s.method)==='credit', online = kindOf(s.method)==='online', p = s.pay || {}, ps = online ? payState(s) : '';
  const resume = online && !s.voided && ps!=='paid';
  return `<div class="overlay" data-act="closeSheet"><div class="card sheet" role="dialog" aria-label="Receipt ${s.id}" data-stop>
    <div class="cart-head"><h2 class="mono" style="font-size:20px">${s.id}</h2><button class="btn ghost" data-act="closeSheet">Close</button></div>
    <div class="receipt">
      ${s.items.map(i=>`<div class="r"><span>${esc(i.name)} × ${fmtQty(i.qty,i.unit)}</span><span>${money(i.price*i.qty)}</span></div>`).join('')}
      <div class="r tot"><span>TOTAL</span><span>${money(s.total)}</span></div>
      ${s.tendered?`<div class="r"><span>Cash</span><span>${money(s.tendered)}</span></div><div class="r"><span>Change</span><span>${money(s.tendered-s.total)}</span></div>`:''}
    </div>
    <dl class="meta">
      <dt>Sale time</dt><dd>${fmtDate(dayKey(s.ts))}, ${fmtTime(s.ts)}</dd>
      ${s.late?`<dt>Recorded at</dt><dd>${fmtTime(s.recordedTs)} <span class="pill p-late">Late entry</span></dd>`:''}
      <dt>Payment</dt><dd>${esc(method(s.method).name)}${s.gref?' · ref '+esc(s.gref):''}${s.customer?' · '+esc(s.customer):''} ${credit?(s.paidTs?'<span class="pill p-paid">Paid</span>':'<span class="pill p-utang">Unpaid</span>'):''} ${payPill(s)}</dd>
      ${online && ps==='paid'?`<dt>Paid online</dt><dd>${esc(channelName(p.channel))} · ${fmtTime(p.paidTs)}${p.paymentId?` · <span class="mono">${esc(p.paymentId)}</span>`:''}${owner && p.fee!=null?`<br><span class="muted">PayMongo fee ${money(p.fee)} · you get ${money(p.net)}</span>`:''}</dd>`:''}
      <dt>Recorded by</dt><dd>${esc(s.by)}</dd>
      ${s.voided?`<dt>Voided</dt><dd>${esc(s.voided.reason)} · ${esc(s.voided.by)}, ${fmtTime(s.voided.ts)}</dd>`:''}
    </dl>
    ${p.afterVoid?`<p class="err" style="margin:0">The customer paid ${money(s.total)} after this sale was voided. Refund it in the PayMongo dashboard, or record the sale again.</p>`:''}
    ${resume?`<div class="actions"><button class="btn primary" data-act="payOpen" data-id="${s.uuid}">${ps==='awaiting' && !payExpired(p) ? 'Show the QR code or link' : 'Charge again or cancel'}</button></div>`:''}
    ${s.voided?'':(owner?`
      ${state.voidMode?`<label class="field">Reason for voiding<input id="voidReason" placeholder="e.g. Customer returned item" value="${esc(state.voidReason)}"></label>
        ${online && ps==='paid'?'<p class="note">Voiding doesn’t send the money back. Refund it in the PayMongo dashboard too.</p>':''}
        <div class="actions"><button class="btn danger" data-act="confirmVoid" ${state.voidReason.trim()?'':'disabled'} id="cvBtn">Void ${s.id}</button><button class="btn" data-act="cancelVoid">Keep sale</button></div>`
      :`<div class="actions">${credit&&!s.paidTs?`<button class="btn primary" data-act="paid">Mark as paid</button>`:''}<button class="btn" data-act="voidMode">Void this sale</button></div>`}`
      :resume?'':`<div class="lock">Only the owner can void a sale or mark it as paid. The record stays in history either way.</div>`)}
  </div></div>`;
}

/* ---------- actions ---------- */
/* a new date range: fetch older days it reaches first */
async function setHistRange(){
  const [from, to] = histRange();
  if (!missingDays(from, to).length) return;
  state.histLoading = true;
  const list = $('#hList'); if (list) list.innerHTML = loadingRows();
  await attempt(() => ensureRange(from, to));
  state.histLoading = false;
}
const openSale = id => db.sales.find(x => x.id===id);
function replaceSale(s){ const i = db.sales.findIndex(x => x.uuid===s.uuid); if (i >= 0) db.sales[i] = s; }

async function confirmVoid(btn){
  const s = openSale(state.openId), reason = state.voidReason.trim();
  let saved;
  if (!await attempt(async () => { saved = await api.voidSale(s.uuid, reason, me.name); }, {btn})) return false;
  replaceSale(saved);
  s.items.forEach(it => { const p = it.pid && (db.products[s.store]||[]).find(x => x.id===it.pid); if (p && p.stock!=null) p.stock = r2(p.stock + it.qty); });
  state.voidMode = false; toast(s.id + ' voided. It stays in history.');
}
async function markPaid(btn){
  const s = openSale(state.openId);
  let saved;
  if (!await attempt(async () => { saved = await api.markPaid(s.uuid); }, {btn})) return false;
  replaceSale(saved); toast((s.customer || s.id) + ' marked as paid');
}

/* the list as shown (same dates, filters and search) as a CSV file for Excel or Google Sheets */
function exportHist(){
  const [from, to] = histRange(), sales = state.histTab==='sales', owner = isOwner();
  const name = `${store().prefix}-${sales ? 'sales' : 'stock'}-${sales && state.histM==='unpaid' ? 'unpaid' : from + (from===to ? '' : '-to-' + to)}.csv`;
  if (sales) downloadCsv(name, [['Receipt','Date','Time','Items','Payment','Customer','Reference','Total','Status','Late entry','Recorded by'],
    ...filteredHist().reverse().map(s => [s.id, dayKey(s.ts), fmtTime(s.ts), s.items.map(i => i.name + ' x ' + (+i.qty)).join('; '), method(s.method).name,
      s.customer || '', s.gref || '', s.total, s.voided ? 'Voided: ' + s.voided.reason : kindOf(s.method)==='credit' && !s.paidTs ? 'Unpaid' : kindOf(s.method)==='online' && payState(s)!=='paid' ? 'Awaiting online payment' : 'Paid', s.late ? 'Yes' : '', s.by])]);
  else downloadCsv(name, [['Date','Time','Type','Product','Change','Unit','Before','After', ...(owner ? ['Cost each'] : []),'Supplier','Invoice no.','Reason','Note','By'],
    ...filteredMoves().reverse().flatMap(m => m.items.map(it => [dayKey(m.ts), fmtTime(m.ts), (MOVE_KINDS[m.kind] || [m.kind])[0], it.name, it.qty, it.unit,
      it.before ?? '', it.after, ...(owner ? [it.cost ?? ''] : []), m.supplier, m.ref, m.reason, m.note, m.by]))]);
  toast('CSV downloaded: ' + name);
  return false;
}
