/* Charts, drawn as SVG/HTML strings like the rest of the page.
   One accent hue carries the data; the previous period, when shown for comparison, is the recessive gray.
   Thin marks: 2px lines over a light wash, columns at most 24px wide with 4px rounded tops, hairline grid.
   Hover: line charts get a crosshair that snaps to the nearest point; columns and heat cells their own tooltip.
   Keyboard: a focused line chart steps through its points with ← →. Trend charts also open as a table. */

const charts = new Map();   // chart id -> what the hover layer needs; emptied on every redraw (render.js)
let chartSeq = 0, drawnAt = 0;   // drawnAt: the window width the charts were drawn for

function niceMax(v){ if (v<=0) return 100; const p = Math.pow(10, Math.floor(Math.log10(v))), m = v/p; return (m<=1?1:m<=2?2:m<=2.5?2.5:m<=5?5:10)*p; }
const hourLabel = h => (h%12||12) + (h<12?'a':'p');
/* Monday-first short weekday names in the shop's language (1 Jan 2024 was a Monday) */
const weekdays = () => [...Array(7)].map((_, i) => new Date(2024, 0, 1 + i).toLocaleDateString(loc(), {weekday:'short'}));

/* The drawing box in real pixels: the width the chart gets on this screen (a whole panel, or half of a two-column row),
   so text and lines come out at their true size instead of scaling with the panel. Redrawn when the window resizes (events.js). */
function frame(span = 'half', H = 210){
  const main = Math.min(innerWidth, 1140) - 32, two = innerWidth > 760;
  drawnAt = innerWidth;
  return {W: Math.max(260, Math.round((span==='full' || !two ? main : (main - 16) / 2) - 34)), H, L:50, R:12, T:12, B:26};
}
/* labels at least `gap` px apart */
const every = (n, iw, gap) => Math.max(1, Math.ceil(n * gap / iw));

function axes(f, max, labels, xAt, step){
  const {W, H, L, R, T, B} = f, ih = H - T - B;
  let s = '';
  [0, .5, 1].forEach(k => { const y = T + ih * (1 - k);
    s += `<line class="grid" x1="${L}" x2="${W-R}" y1="${y}" y2="${y}"/><text class="axis" x="${L-8}" y="${y+4}" text-anchor="end">${esc(moneyShort(max*k))}</text>`; });
  labels.forEach((l, i) => { if (i % step===0) s += `<text class="axis" x="${xAt(i).toFixed(1)}" y="${H-7}" text-anchor="middle">${esc(l)}</text>`; });
  return s;
}
const legend = items => `<div class="legend">${items.map(([label, cls]) => `<span class="lg ${cls}"><i></i>${esc(label)}</span>`).join('')}</div>`;
/* the numbers behind a chart, for screen readers and anyone who wants exact values */
const tableView = (tips, series) => `<details class="tview"><summary>Show numbers</summary><div class="tbl-wrap"><table class="ttable">
  <thead><tr><th></th>${series.map(s => `<th class="amt">${esc(s.name)}</th>`).join('')}</tr></thead>
  <tbody>${tips.map((t, i) => `<tr><td>${esc(t)}</td>${series.map(s => `<td class="amt">${s.values[i]==null ? '—' : money(s.values[i])}</td>`).join('')}</tr>`).join('')}</tbody></table></div></details>`;

/* trend over time: `values` in the accent, `prev` (optional) in gray, one point per label.
   `values` may stop early (today, before the day is over). `tips` = the full label of each point, for the tooltip.
   span: 'half' (a panel in a two-column row) or 'full'; gap: the room each x label needs, in px */
function lineChart({labels, values, prev, tips = labels, name = 'This period', prevName = 'Previous period', span, gap = 44}){
  const id = 'ch' + (++chartSeq), f = frame(span, span==='full' ? 240 : 210), {W, H, L, R, T, B} = f, iw = W - L - R, ih = H - T - B, n = labels.length, m = values.length;
  const max = niceMax(Math.max(0, ...values, ...(prev || []))), x = i => L + (n > 1 ? i * iw / (n - 1) : iw / 2), y = v => T + ih - ih * v / max;
  const d = vals => vals.map((v, i) => (i ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(v).toFixed(1)).join('');
  const series = [{name, values, cls:'cur'}, ...(prev ? [{name:prevName, values:prev, cls:'prev'}] : [])];
  charts.set(id, {kind:'line', W, n, m, x, y, x0:L, step: n > 1 ? iw / (n - 1) : 1, tips, series});
  const top = values.indexOf(Math.max(...values));
  return `${prev ? legend([[name, 'cur'], [prevName, 'prev']]) : ''}
  <svg class="chart line-chart" id="${id}" viewBox="0 0 ${W} ${H}" role="img" tabindex="0" aria-label="${esc(name)}. Highest ${esc(money(values[top] || 0))}, ${esc(tips[top] || '')}. Use the arrow keys to read each point.">
    ${axes(f, max, labels, x, every(n, iw, gap))}
    ${prev ? `<path class="ln prev" d="${d(prev)}"/>` : ''}
    <path class="area" d="${d(values)}L${x(m-1).toFixed(1)} ${T+ih}L${x(0).toFixed(1)} ${T+ih}Z"/>
    <path class="ln cur" d="${d(values)}"/>
    <circle class="end" cx="${x(m-1).toFixed(1)}" cy="${y(values[m-1]).toFixed(1)}" r="4"/>
    <line class="xhair" x1="0" x2="0" y1="${T}" y2="${T+ih}"/><circle class="xdot" r="4" cx="0" cy="0"/>
  </svg>${tableView(tips, series)}`;
}

/* magnitude per slot (hours of a day): one accent; `hi` is the slot to point out */
function columnChart({labels, values, hi = -1, tips = labels, name = 'Sales', span, gap = 36}){
  const id = 'ch' + (++chartSeq), f = frame(span, span==='full' ? 240 : 210), {W, H, L, R, T, B} = f, iw = W - L - R, ih = H - T - B, n = values.length;
  const cw = iw / n, bw = Math.min(24, cw * .7), max = niceMax(Math.max(...values)), base = T + ih;
  charts.set(id, {kind:'col', tips, series:[{name, values, cls:'cur'}]});
  const bars = values.map((v, i) => {
    if (!(v > 0)) return '';
    const h = ih * v / max, bx = L + i * cw + (cw - bw) / 2, by = base - h, r = Math.min(4, h, bw / 2), f = k => k.toFixed(1);
    return `<path class="bar${i===hi ? ' hi' : ''}" data-i="${i}" d="M${f(bx)} ${base}V${f(by+r)}Q${f(bx)} ${f(by)} ${f(bx+r)} ${f(by)}H${f(bx+bw-r)}Q${f(bx+bw)} ${f(by)} ${f(bx+bw)} ${f(by+r)}V${base}Z"/>`;
  }).join('');
  const hits = values.map((v, i) => `<rect class="hit" data-i="${i}" x="${(L + i * cw).toFixed(1)}" y="${T}" width="${cw.toFixed(1)}" height="${ih}"/>`).join('');
  return `<svg class="chart col-chart" id="${id}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(name)} by hour">${axes(f, max, labels, i => L + i * cw + cw / 2, every(n, iw, gap))}${bars}${hits}</svg>${tableView(tips, [{name, values}])}`;
}

/* weekday × hour, darker = more sales (one hue, with a scale); quiet hours at the edges are trimmed */
function heatGrid(grid){
  const used = [...Array(24).keys()].filter(h => grid.some(r => r[h] > 0));
  if (!used.length) return '<p class="muted" style="margin:0">No sales in this period.</p>';
  const from = Math.min(used[0], 8), to = Math.max(used.at(-1), 18), hours = [...Array(to - from + 1)].map((_, i) => from + i);
  const max = Math.max(...grid.flat()), days = weekdays();
  return `<div class="heat" style="--cols:${hours.length}" role="img" aria-label="Sales by weekday and hour. Busiest: ${esc(busiest(grid, days))}">
    <span></span>${hours.map(h => `<span class="hh">${h % 3===0 ? hourLabel(h) : ''}</span>`).join('')}
    ${grid.map((row, d) => `<span class="hd">${esc(days[d])}</span>${hours.map(h => {
      const v = row[h], f = v > 0 ? Math.round(14 + 86 * v / max) : 0;
      return `<span class="cell" style="--f:${f}%" data-tip="${esc(days[d] + ' ' + hourLabel(h))}" data-v="${esc(money(v))}"></span>`;
    }).join('')}`).join('')}
  </div><div class="heat-scale" aria-hidden="true"><span>Fewer sales</span><i></i><span>More</span></div>
  <details class="tview"><summary>Show numbers</summary><div class="tbl-wrap"><table class="ttable heat-t"><thead><tr><th></th>${hours.map(h => `<th class="amt">${hourLabel(h)}</th>`).join('')}</tr></thead>
    <tbody>${grid.map((row, d) => `<tr><td>${esc(days[d])}</td>${hours.map(h => `<td class="amt">${row[h] ? esc(moneyShort(row[h])) : '·'}</td>`).join('')}</tr>`).join('')}</tbody></table></div></details>`;
}
function busiest(grid, days){ let b = [0, 0, -1]; grid.forEach((r, d) => r.forEach((v, h) => { if (v > b[2]) b = [d, h, v]; })); return days[b[0]] + ' ' + hourLabel(b[1]); }

/* tiny trend for a stat tile: gray line, the latest point in the accent */
function sparkline(values){
  if (values.length < 2 || !values.some(v => v > 0)) return '';
  const W = 96, H = 28, max = Math.max(...values), x = i => 2 + i * (W - 6) / (values.length - 1), y = v => H - 4 - (H - 8) * v / max;
  return `<svg class="spark" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" aria-hidden="true"><path d="${values.map((v, i) => (i ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(v).toFixed(1)).join('')}"/><circle cx="${x(values.length - 1).toFixed(1)}" cy="${y(values.at(-1)).toFixed(1)}" r="3"/></svg>`;
}

/* ranked list: name, bar, value (labelled directly, so no hover needed) */
function hbars(rows, fmt = money){
  const max = Math.max(0, ...rows.map(r => r.v)) || 1;
  return rows.map(r => `<div class="hbar"><span title="${esc(r.name)}">${esc(r.name)}</span><div class="track"><div class="fill" style="width:${(r.v / max * 100).toFixed(1)}%"></div></div><span class="amt">${fmt(r.v)}</span></div>`).join('');
}

/* ---------- hover layer: one tooltip for every chart ---------- */
let tipEl = null, hotChart = null;
function tipBox(){
  if (!tipEl) { tipEl = document.createElement('div'); tipEl.className = 'chart-tip'; tipEl.setAttribute('role', 'status'); document.body.append(tipEl); }
  return tipEl;
}
/* title, then one row per series: value first (strong), name after, keyed by a short line in the series colour */
function fillTip(title, rows){
  const t = tipBox(), b = document.createElement('b');
  b.textContent = title; t.replaceChildren(b);
  for (const [value, name, cls] of rows) {
    const r = document.createElement('div'), k = document.createElement('i'), v = document.createElement('strong'), n = document.createElement('span');
    r.className = 'tip-row ' + (cls || 'cur'); v.textContent = value; n.textContent = name; r.append(k, v, n); t.append(r);
  }
  t.classList.add('on');
}
function placeTip(cx, cy){
  const t = tipBox(), w = t.offsetWidth, h = t.offsetHeight;
  let x = cx + 14, y = cy - h - 14;
  if (x + w > innerWidth - 8) x = cx - w - 14;
  if (y < 8) y = cy + 18;
  t.style.transform = `translate(${Math.max(8, x)}px,${y}px)`;
}
function hideTip(){
  if (tipEl) tipEl.classList.remove('on');
  if (hotChart) { hotChart.classList.remove('hover'); hotChart.querySelectorAll('.bar.on').forEach(b => b.classList.remove('on')); hotChart = null; }
}
/* line chart: crosshair and dot on point i */
function pointAt(svg, i){
  const c = charts.get(svg.id); if (!c) return null;
  i = Math.max(0, Math.min(c.n - 1, i));
  const px = c.x(i).toFixed(1), xh = svg.querySelector('.xhair'), dot = svg.querySelector('.xdot'), v = c.series[0].values[i];
  xh.setAttribute('x1', px); xh.setAttribute('x2', px); dot.setAttribute('cx', px);
  if (v!=null) dot.setAttribute('cy', c.y(v).toFixed(1));
  dot.style.display = v==null ? 'none' : '';
  if (hotChart && hotChart!==svg) hideTip();
  svg.classList.add('hover'); svg.dataset.i = i; hotChart = svg;
  fillTip(c.tips[i], c.series.filter(s => s.values[i]!=null).map(s => [money(s.values[i]), s.name, s.cls]));
  return c;
}
(function chartHover(){
  const track = e => {
    const t = e.target, line = t.closest && t.closest('.line-chart'), hit = t.closest && t.closest('.col-chart .hit'), cell = t.closest && t.closest('.heat .cell');
    if (line) {
      const c = charts.get(line.id); if (!c) return;
      const r = line.getBoundingClientRect();
      pointAt(line, Math.round(((e.clientX - r.left) * c.W / r.width - c.x0) / c.step));
    } else if (hit) {
      const svg = hit.closest('svg'), c = charts.get(svg.id), i = +hit.dataset.i; if (!c) return;
      if (hotChart && hotChart!==svg) hideTip();
      svg.querySelectorAll('.bar.on').forEach(b => b.classList.remove('on'));
      const bar = svg.querySelector(`.bar[data-i="${i}"]`); if (bar) bar.classList.add('on');
      hotChart = svg; fillTip(c.tips[i], [[money(c.series[0].values[i]), c.series[0].name]]);
    } else if (cell) { hideTip(); fillTip(cell.dataset.tip, [[cell.dataset.v, 'Sales']]); }
    else { if (hotChart || (tipEl && tipEl.classList.contains('on'))) hideTip(); return; }
    placeTip(e.clientX, e.clientY);
  };
  document.addEventListener('pointermove', track, {passive:true});
  document.addEventListener('pointerdown', track, {passive:true});
  addEventListener('scroll', hideTip, {passive:true});
  document.addEventListener('focusin', e => {
    const svg = e.target; if (!svg.classList || !svg.classList.contains('line-chart')) return;
    const c = pointAt(svg, charts.get(svg.id) ? charts.get(svg.id).m - 1 : 0); if (!c) return;
    const r = svg.getBoundingClientRect(); placeTip(r.left + c.x(+svg.dataset.i) * r.width / c.W, r.top + 24);
  });
  document.addEventListener('focusout', e => { if (e.target.classList && e.target.classList.contains('line-chart')) hideTip(); });
  document.addEventListener('keydown', e => {
    const svg = document.activeElement;
    if (!svg || !svg.classList || !svg.classList.contains('line-chart') || (e.key!=='ArrowLeft' && e.key!=='ArrowRight')) return;
    e.preventDefault();
    const c = pointAt(svg, +(svg.dataset.i || 0) + (e.key==='ArrowRight' ? 1 : -1)); if (!c) return;
    const r = svg.getBoundingClientRect(); placeTip(r.left + c.x(+svg.dataset.i) * r.width / c.W, r.top + 24);
  });
})();
