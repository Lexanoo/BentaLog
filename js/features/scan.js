/* Barcode scanning.
   Camera: browsers that can read barcodes (BarcodeDetector: Chrome and Edge on Android, ChromeOS, macOS). Scans keep going,
   so several items can be scanned in a row. Scanner guns (USB or Bluetooth) work on any device: they type the code fast
   and press Enter. A code that matches a product's SKU or barcode adds it to the sale, or to the delivery being received. */

const canScan = () => 'BarcodeDetector' in window && !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
let scanStream = null, scanTimer = null, lastCode = '', lastAt = 0;

function openScan(target){ state.modal = {type:'scan', target: target || 'sell'}; setTimeout(startScan, 60); }
function scanModal(){
  const sell = state.modal.target==='sell';
  return `<div class="card sheet scan" data-stop role="dialog" aria-label="Scan a barcode">
    <div class="cart-head"><h2>Scan ${sell ? 'to sell' : 'what arrived'}</h2><button type="button" class="btn ${sell ? 'ghost' : 'primary'}" data-act="${sell ? 'closeModal' : 'scanDone'}">${sell ? 'Close' : 'Done'}</button></div>
    <div class="scan-view"><video id="scanVideo" playsinline muted></video><div class="scan-frame" aria-hidden="true"><i></i></div></div>
    <p class="scan-msg" id="scanMsg" role="status">Point the camera at a barcode. Keep scanning; each one is added.</p>
    <div class="scan-new" id="scanNew"></div>
    <p class="scan-tot" id="scanTot">${scanTotal()}</p>
  </div>`;
}
const scanTotal = () => state.modal && state.modal.target==='restock'
  ? (state.restock && state.restock.lines.length ? plural(state.restock.lines.length, 'product') + ' in this delivery' : '')
  : state.cart.length ? `${plural(state.cart.length, 'item')} in the sale · <b class="mono">${money(cartTotal())}</b>` : '';

async function startScan(){
  const msg = () => $('#scanMsg');
  if (!$('#scanVideo')) return;
  try {
    scanStream = await navigator.mediaDevices.getUserMedia({video:{facingMode:'environment'}, audio:false});
    if (!state.modal || state.modal.type!=='scan') return stopScan();   // closed while the camera was starting
    const detector = new BarcodeDetector();
    const tick = async () => {
      if (!scanStream) return;
      const v = $('#scanVideo');   // the dialog may have been redrawn: give the new video the stream
      if (v && v.srcObject!==scanStream) { v.srcObject = scanStream; v.play().catch(() => {}); }
      try { const codes = v && v.readyState >= 2 ? await detector.detect(v) : []; if (codes.length) onScan(codes[0].rawValue); }
      catch (e) { /* a frame that couldn't be read; try the next */ }
      scanTimer = setTimeout(tick, 160);
    };
    tick();
  } catch (e) {
    console.error(e);
    const m = msg(); if (m) { m.classList.add('bad'); m.textContent = e.name==='NotAllowedError' ? 'Camera access is blocked. Allow the camera for this site in your browser settings, then try again.' : 'The camera couldn’t start. ' + friendly(e); }
  }
}
function stopScan(){ clearTimeout(scanTimer); if (scanStream) scanStream.getTracks().forEach(t => t.stop()); scanStream = null; }

/* a scanned code, from the camera or a scanner gun. The camera sees the same code many times a second, so repeats are ignored briefly. */
function onScan(code){
  code = String(code).trim(); if (!code) return;
  const now = Date.now(); if (code===lastCode && now - lastAt < 1500) return;
  lastCode = code; lastAt = now;
  const p = findBySku(code), m = state.modal, inScan = m && m.type==='scan';
  const target = inScan ? m.target : m && m.type==='restock' ? 'restock' : 'sell';
  if (!p) {
    if (navigator.vibrate) navigator.vibrate([40, 60, 40]);
    // owners can add the unknown item straight away, with the barcode filled in
    if (isOwner() && !m) { state.view = 'inventory'; state.modal = {type:'product', id:null, keep:{sku:code}}; rerender(); return toast('New barcode ' + code + '. Add it as a product.'); }
    scanSay(`No product has the barcode ${code}.`, true);
    const add = $('#scanNew');
    if (add && isOwner()) add.innerHTML = `<button type="button" class="btn sm" data-act="newProductSku" data-v="${esc(code)}">${icon('plus')}<span>Add ${esc(code)} as a new product</span></button>`;
    return;
  }
  const add = $('#scanNew'); if (add) add.innerHTML = '';
  if (navigator.vibrate) navigator.vibrate(35);
  if (target==='restock') {
    if (!state.restock || state.restock.store!==state.store) state.restock = blankRestock();
    addRestockLine(p.id, 1);
    if (!inScan) return rerender();
    return scanSay('+1 ' + p.name);
  }
  const why = addProductToCart(p.id);
  if (!inScan) { state.view = 'sell'; rerender(); }
  scanSay(why || p.name + ' · ' + money(p.price), !!why);
}
function scanSay(text, bad){
  const m = $('#scanMsg');
  if (!m) return toast(text);
  m.textContent = text; m.classList.toggle('bad', !!bad);
  m.classList.remove('flash'); void m.offsetWidth; m.classList.add('flash');
  const t = $('#scanTot'); if (t) t.innerHTML = scanTotal();
}

/* scanner guns type into whatever has focus. Outside a text field, fast keys ending in Enter are read as a scan. */
(function scannerGun(){
  let buf = '', at = 0;
  document.addEventListener('keydown', e => {
    if (state.phase!=='app' || e.ctrlKey || e.metaKey || e.altKey) return;
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;   // a field handles its own Enter (Sell search, Receive stock)
    const now = Date.now();
    if (now - at > 60) buf = '';   // people type slower than scanners
    at = now;
    if (e.key==='Enter') { if (buf.length >= 4) { e.preventDefault(); onScan(buf); } buf = ''; }
    else if (e.key.length===1) buf += e.key;
  });
})();
