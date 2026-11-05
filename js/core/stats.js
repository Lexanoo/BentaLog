/* Sales and stock math shared by the Dashboard, Inventory, History and Reports.
   Ranges are day keys ('2026-10-28'), both ends included. Everything reads the open business (state.store). */

const daysBetween = (from, to) => { const out = []; for (let k = from; k <= to && out.length < 4000; k = shiftDay(k, 1)) out.push(k); return out; };
const rangeSales = (from, to, incVoid) => storeSales().filter(s => { const k = dayKey(s.ts); return k >= from && k <= to && (incVoid || !s.voided); });
const rangeMoves = (from, to) => storeMoves().filter(m => { const k = dayKey(m.ts); return k >= from && k <= to; });

/* a RANGES preset -> [from, to]; 'custom' uses the two dates given (swapped if backwards, never past today) */
function rangeOf(id, from, to){
  const t = todayKey(), weekday = (new Date(t + 'T12:00').getDay() + 6) % 7;   // Monday = 0
  switch (id) {
    case 'today':     return [t, t];
    case 'yesterday': return [shiftDay(t, -1), shiftDay(t, -1)];
    case '7':         return [shiftDay(t, -6), t];
    case '30':        return [shiftDay(t, -29), t];
    case 'week':      return [shiftDay(t, -weekday), t];
    case 'month':     return [t.slice(0, 8) + '01', t];
    case 'lastmonth': { const end = shiftDay(t.slice(0, 8) + '01', -1); return [end.slice(0, 8) + '01', end]; }
    default: {
      const a = from || t, b = to || a;
      let [x, y] = a <= b ? [a, b] : [b, a];
      if (y > t) y = t; if (x > y) x = y;
      return [x, y];
    }
  }
}
/* the same number of days just before, for "compared with the previous period" */
const prevRange = (from, to) => { const n = daysBetween(from, to).length; return [shiftDay(from, -n), shiftDay(from, -1)]; };

/* ---------- sales ---------- */
/* cost of one unit of a sold item: saved on the sale, else the product's current cost price, else null (unknown) */
function unitCost(it, storeId){
  if (it.cost!=null && !isNaN(it.cost)) return +it.cost;
  const p = it.pid && (db.products[storeId] || []).find(x => x.id===it.pid);
  return p && p.cost!=null ? p.cost : null;
}

/* totals for a list of valid sales. Profit counts only items with a known cost; `coverage` is the share of sales it covers. */
function summarize(sales){
  let net = 0, units = 0, cost = 0, costed = 0;
  for (const s of sales) {
    net += s.total;
    for (const it of s.items) {
      units += +it.qty;
      const c = unitCost(it, s.store);
      if (c!=null) { cost += c * it.qty; costed += it.price * it.qty; }
    }
  }
  const n = sales.length;
  return {net:r2(net), n, avg: n ? r2(net / n) : 0, units:r2(units), cost:r2(cost), costed:r2(costed),
    profit: costed ? r2(costed - cost) : null, margin: costed ? (costed - cost) / costed : null, coverage: net ? Math.min(1, costed / net) : 0};
}

/* per product (custom items by name): units, sales, profit; best sellers first */
function byProduct(sales){
  const m = new Map();
  for (const s of sales) for (const it of s.items) {
    const k = it.pid || 'item:' + it.name.toLowerCase();
    let a = m.get(k);
    if (!a) m.set(k, a = {pid:it.pid || null, name:it.name, unit:it.unit, q:0, v:0, cost:0, costed:0, n:0});
    a.q += +it.qty; a.v += it.price * it.qty; a.n++;
    const c = unitCost(it, s.store);
    if (c!=null) { a.cost += c * it.qty; a.costed += it.price * it.qty; }
  }
  return [...m.values()].map(a => {
    const p = a.pid && findProduct(a.pid);
    return {...a, name: p ? p.name : a.name, category: p ? p.category : '', sku: p ? p.sku : '', q:r2(a.q), v:r2(a.v), cost:r2(a.cost),
      profit: a.costed ? r2(a.costed - a.cost) : null, margin: a.costed ? (a.costed - a.cost) / a.costed : null};
  }).sort((a, b) => b.v - a.v);
}
function byCategory(rows){
  const m = {};
  for (const r of rows) { const c = r.pid ? (r.category || 'No category') : 'Other items'; m[c] ||= {name:c, v:0, q:0}; m[c].v += r.v; m[c].q += r.q; }
  return Object.values(m).map(c => ({...c, v:r2(c.v)})).sort((a, b) => b.v - a.v);
}
const byMethod = sales => db.methods.map(m => ({id:m.id, name:m.name, kind:m.kind, n:sales.filter(s => s.method===m.id).length, v:sumBy(sales, s => s.method===m.id)}))
  .filter(r => r.n).sort((a, b) => b.v - a.v);
function byStaff(sales){
  const m = {};
  for (const s of sales) { const k = s.by || 'Unknown'; m[k] ||= {name:k, n:0, v:0}; m[k].n++; m[k].v += s.total; }
  return Object.values(m).map(r => ({...r, v:r2(r.v)})).sort((a, b) => b.v - a.v);
}
function dayTotals(sales, days){
  const at = {}, v = days.map(() => 0);
  days.forEach((d, i) => at[d] = i);
  for (const s of sales) { const i = at[dayKey(s.ts)]; if (i!=null) v[i] += s.total; }
  return v.map(r2);
}
const hourTotals = sales => { const v = Array(24).fill(0); for (const s of sales) v[new Date(s.ts).getHours()] += s.total; return v.map(r2); };
/* [weekday Mon..Sun][hour] -> sales */
function weekHours(sales){
  const g = [...Array(7)].map(() => Array(24).fill(0));
  for (const s of sales) { const d = new Date(s.ts); g[(d.getDay() + 6) % 7][d.getHours()] += s.total; }
  return g;
}

/* ---------- stock ---------- */
/* average units sold per day, per product id, over the last `days` days (or since the first sale, if more recent) */
function velocity(days = 30){
  const t = todayKey(), from = shiftDay(t, -(days - 1)), first = storeSales().find(s => !s.voided);
  if (!first) return {};
  const start = dayKey(first.ts) > from ? dayKey(first.ts) : from, span = Math.max(1, daysBetween(start, t).length), v = {};
  for (const s of rangeSales(from, t)) for (const it of s.items) if (it.pid) v[it.pid] = (v[it.pid] || 0) + +it.qty;
  for (const k in v) v[k] /= span;
  return v;
}
/* days until a product runs out at the recent pace: null = not tracked, Infinity = not selling lately */
const daysLeft = (p, v) => p.stock==null ? null : p.stock <= 0 ? 0 : v[p.id] > 0 ? p.stock / v[p.id] : Infinity;
const fmtLeft = d => d==null ? 'Not tracked' : d===0 ? 'Out of stock' : d===Infinity ? 'No recent sales' : d < 1 ? 'Under a day' : '~' + plural(Math.round(d), 'day');
/* how much to order so stock lasts `coverDays` (Settings) on top of the alert level */
function suggestQty(p, v){
  if (p.stock==null) return 0;
  const want = Math.max(reorderAt(p) * 2, (v[p.id] || 0) * coverDays() + reorderAt(p)), need = want - Math.max(0, p.stock);
  const step = p.step > 0 && p.step <= 1 ? p.step : 1;   // rounded up to what the product sells in (whole, halves…)
  return need <= 0 ? 0 : r2(Math.ceil(r2(need / step)) * step);
}
/* low, out, or running out within a week, and on sale */
const needsRestock = (p, v) => p.stock!=null && p.active!==false && (stockState(p)!=='ok' || daysLeft(p, v) <= 7) && suggestQty(p, v) > 0;
function stockValue(list){
  let units = 0, cost = 0, retail = 0, uncosted = 0;
  for (const p of list) if (p.stock > 0) { units += p.stock; retail += p.stock * p.price; if (p.cost!=null) cost += p.stock * p.cost; else uncosted++; }
  return {units:r2(units), cost:r2(cost), retail:r2(retail), uncosted};
}
/* per product id: units received and spent on deliveries, and net change by hand, within the moves given */
function moveTotals(moves){
  const t = {};
  for (const m of moves) for (const it of m.items) {
    const a = t[it.pid] ||= {received:0, adjusted:0, spent:0};
    if (m.kind==='restock') { a.received = r2(a.received + it.qty); a.spent = r2(a.spent + (it.cost || 0) * it.qty); }
    else a.adjusted = r2(a.adjusted + it.qty);
  }
  return t;
}

/* ---------- older days ---------- */
/* days in a range from before the first load that haven't been fetched yet */
function missingDays(from, to){
  if (!db.loadedFrom || from >= db.loadedFrom) return [];
  const have = new Set(db.fetchedDays);
  return daysBetween(from, to < db.loadedFrom ? to : shiftDay(db.loadedFrom, -1)).filter(k => !have.has(k));
}
/* fetches them once (sales and stock moves) for History and Reports */
async function ensureRange(from, to){
  const days = missingDays(from, to);
  if (!days.length) return;
  const ws = db.workspace.id, [sales, moves] = await Promise.all([api.between(ws, 'sales', days[0], days.at(-1)),
    db.movesOff ? [] : api.between(ws, 'stockMoves', days[0], days.at(-1)).catch(e => { console.warn(e); return []; })]);
  const hs = new Set(db.sales.map(s => s.uuid)), hm = new Set(db.moves.map(m => m.id));
  db.sales.push(...sales.filter(s => !hs.has(s.uuid))); db.sales.sort((a, b) => a.ts - b.ts);
  db.moves.push(...moves.filter(m => !hm.has(m.id))); db.moves.sort((a, b) => a.ts - b.ts);
  db.fetchedDays.push(...days);
}
