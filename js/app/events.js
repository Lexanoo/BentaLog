/* Wires the page to the feature code.
   Buttons carry data-act="name"; ACTIONS maps each name to a function(el, event).
   A handler that returns false skips the redraw; async handlers redraw when they finish. */

/* another business tab: its own products, cart and receipts */
function switchStore(id){ Object.assign(state, {store:id, cart:[], dashDate:null, lastId:null, openId:null, modal:null, cat:'all', sellQ:'', invQ:'', invCat:'all'}); }

const ACTIONS = {
  /* sign in */
  authTab:      el => { state.authTab = el.dataset.v; state.authMsg = ''; },
  google:       el => doGoogle(el),
  resendVerify: el => doResendVerify(el),
  checkVerified: el => doCheckVerified(el),
  logout:       () => logout(),
  retry:        () => enterShop(),
  pwToggle:     el => { const i = el.parentElement.querySelector('input'), show = i.type==='password';
                        i.type = show ? 'text' : 'password'; el.textContent = show ? 'Hide' : 'Show'; el.setAttribute('aria-pressed', show); return false; },
  /* onboarding / account */
  recheck:      () => enterShop(),
  backToShop:   () => enterShop(),
  otherShop:    () => { state.modal = null; api.unsubscribe(); state.phase = 'onboard'; },
  account:      () => { state.modal = {type:'account'}; },
  theme:        el => { setTheme(el.dataset.v); },

  /* navigation */
  view:         el => { state.view = el.dataset.v; state.openId = null; state.modal = null; },
  more:         () => { state.modal = {type:'more'}; },
  store:        el => switchStore(el.dataset.v),
  closeModal:   () => { state.modal = null; },
  closeSheet:   () => { state.openId = null; },
  undo:         () => { const f = undoFn; undoFn = null; $('#toast').hidden = true; if (f) f(); return false; },
  palette:      () => openPalette(),
  palGo:        el => palRun(+el.dataset.i),

  /* sell */
  add:          el => addToCart(el),
  inc:          el => changeQty(el, 1),
  dec:          el => changeQty(el, -1),
  rm:           el => { state.cart.splice(+el.dataset.i, 1); },
  method:       el => { state.method = el.dataset.v; },
  cat:          el => { state.cat = el.dataset.v; },
  lateOn:       () => { state.view = 'sell'; state.late = true; },
  record:       el => recordSale(el),
  toCart:       () => { $('#cart').scrollIntoView({behavior:'smooth', block:'start'}); return false; },
  showQr:       el => { state.modal = {type:'qr', id:el.dataset.id}; },
  /* online payments (HitPay) */
  payMode:      el => { state.payMode = el.dataset.v; },
  payOpen:      el => { state.openId = null; state.modal = {type:'pay', id:el.dataset.id}; },
  payAgain:     el => { startCharge(state.modal.id, el.dataset.v); return false; },
  payCancel:    el => cancelPayment(el),
  payCopy:      () => copyText($('#payUrl').value, 'Payment link'),
  payShare:     () => sharePayLink(),
  goProducts:   () => { state.view = 'inventory'; state.modal = {type:'product', id:null}; },
  scan:         el => openScan(el.dataset.v),
  scanDone:     () => { stopScan(); state.modal = {type:'restock'}; },

  /* dashboard */
  dashP:        el => { state.dashP = el.dataset.v; },
  dprev:        () => dashPrev(),
  dnext:        () => dashNext(),
  dtoday:       () => { state.dashDate = todayKey(); },
  unpaidList:   () => showUnpaid(),
  awaitingList: () => { state.view = 'history'; Object.assign(state, {histTab:'sales', histM:'awaiting', histQ:''}); },

  /* history + receipt */
  histTab:      el => { state.histTab = el.dataset.v; state.histQ = ''; },
  open:         el => { state.openId = el.dataset.id; state.modal = null; state.voidMode = false; state.voidReason = ''; },
  openMove:     el => { state.modal = {type:'move', id:el.dataset.id}; },
  voidMode:     () => { state.voidMode = true; },
  cancelVoid:   () => { state.voidMode = false; },
  confirmVoid:  el => confirmVoid(el),
  paid:         el => markPaid(el),
  exportHist:   () => exportHist(),

  /* close the day */
  saveClose:    el => saveClosing(el),

  /* inventory and restocking */
  invF:         el => { state.invF = el.dataset.v; },
  stockCard:    el => { state.modal = {type:'stockcard', id:el.dataset.id}; },
  restock:      el => openRestock(el.dataset.id),
  restockSuggested: () => openRestock(null, true),
  rsAdd:        el => { addRestockLine(el.dataset.id); },
  rsRm:         el => { state.restock.lines.splice(+el.dataset.i, 1); },
  rsSuggest:    () => { const n = addSuggested(); toast(n ? plural(n, 'product') + ' added with suggested amounts' : 'Nothing else is running low'); },
  rsClear:      el => { if (!arm(el)) return false; state.restock = blankRestock(); },
  adjust:       el => { state.modal = {type:'adjust', id:el.dataset.id, mode:'remove', qty:'', reason:'', note:''}; },
  adjMode:      el => { state.modal.mode = el.dataset.v; state.modal.reason = ''; },

  /* reports */
  repTab:       el => { state.repTab = el.dataset.v; },
  exportRep:    () => exportRep(),
  printRep:     () => { window.print(); return false; },

  /* products */
  newProduct:   () => { state.modal = {type:'product', id:null}; },
  editProduct:  el => { state.modal = {type:'product', id:el.dataset.id}; },
  toggleProduct:el => toggleProduct(el),
  dupProduct:   el => duplicateProduct(el),
  delProduct:   el => arm(el) ? deleteProduct(state.modal.id, el) : false,
  stockAdj:     el => { const i = $('#pStock'); i.value = fmtNum(Math.max(0, (num(i.value)||0) + +el.dataset.v)); return false; },
  pickPhoto:    () => { $('#pPhotoFile').click(); return false; },
  rmPhoto:      () => removeFormPhoto(),
  pickCat:      el => { const i = $('#pCat'); i.value = el.dataset.v; i.focus(); return false; },
  /* a scanned barcode no product has: start a new product with it filled in */
  newProductSku:el => { stopScan(); state.view = 'inventory'; state.modal = {type:'product', id:null, keep:{sku:el.dataset.v}}; },

  /* users */
  editUser:     el => { state.modal = {type:'user', id:el.dataset.id}; },
  approve:      el => approveUser(el),
  decline:      el => arm(el) ? declineUser(el) : false,
  removeUser:   el => arm(el) ? removeUser(el) : false,
  newCode:      el => arm(el) ? newInviteCode(el) : false,
  copyCode:     () => copyText(db.workspace.joinCode, 'Invite code'),
  copyLink:     () => copyText(inviteLink(), 'Invite link'),

  /* settings */
  newStore:     () => { state.modal = {type:'store', id:null}; },
  editStore:    el => { state.modal = {type:'store', id:el.dataset.id}; },
  delStore:     el => deleteStore(el),
  newMethod:    () => { state.modal = {type:'method', id:null}; },
  editMethod:   el => { state.modal = {type:'method', id:el.dataset.id}; },
  delMethod:    el => deleteMethod(el),
  pickQr:       () => { $('#mQrFile').click(); return false; },
  rmQr:         () => removeQr(),
  pmDisconnect: el => disconnectHitpay(el),
  pmCopyHook:   () => { copyText($('#pmHook').value, 'Webhook address copied'); return false; },
  reset:        el => resetSales(el),
  export:       el => downloadBackup(el),
  import:       () => { $('#importFile').click(); return false; },
};

/* form id -> submit handler(event) */
const FORMS = {
  loginForm:doLogin, signupForm:doSignup, forgotForm:doForgot, setPwForm:doSetPassword,
  createShopForm:doCreateShop, joinShopForm:doJoinShop,
  productForm:saveProduct, userForm:saveUser, accountForm:saveAccount,
  bizForm:saveBiz, storeForm:saveStore, methodForm:saveMethod, pmForm:connectHitpay,
  customForm:addCustomItem, restockForm:saveRestock, adjustForm:saveAdjust,
};

/* runs a handler and redraws afterwards unless it returned false */
function runAction(fn, ...args){
  let r;
  try { r = fn(...args); } catch (err) { console.error(err); toast(friendly(err)); return; }
  if (r && typeof r.then==='function') r.then(v => { if (v!==false) rerender(); }, err => { console.error(err); toast(friendly(err)); rerender(); });
  else if (r!==false) rerender();
}

document.addEventListener('click', e => {
  const el = e.target.closest('[data-act]'); if (!el) return;
  const a = el.dataset.act;
  // clicks inside a dialog bubble up to its backdrop; only a click on the backdrop itself closes it
  if ((a==='closeSheet' || a==='closeModal') && el.classList.contains('overlay') && e.target.closest('[data-stop]')) return;
  if (a!=='reset') state.resetArm = false;
  if (!ACTIONS[a]) return console.warn('No action named', a);
  runAction(ACTIONS[a], el, e);
});

document.addEventListener('submit', e => {
  const fn = FORMS[e.target.id]; if (!fn) return;
  e.preventDefault();
  runAction(fn, e);
});

/* live formatting of number inputs; runs before the handler below reads the value */
document.addEventListener('input', e => { if (e.target.matches('input[data-num]')) fmtNumInput(e.target, true); });

/* typing updates only the part of the page that depends on it, so the field keeps focus */
document.addEventListener('input', e => {
  const t = e.target;
  if (t.dataset.rs) {   // a quantity or cost in Receive stock
    const i = +t.dataset.i, l = state.restock.lines[i], p = findProduct(l.pid);
    l[t.dataset.rs] = t.value;
    const after = $('#rsAfter' + i); if (after && p) after.textContent = rsAfter(p, l);
    $('#rsLt' + i).textContent = rsLineTotal(l); $('#rsSum').innerHTML = rsSum();
    return;
  }
  switch (t.id) {
    case 'tendered':   state.tendered = t.value; updateCheckout(); break;
    case 'customer':   state.customer = t.value; updateCheckout(); break;
    case 'lateTime':   state.lateTime = t.value; updateCheckout(); break;
    case 'hQ':         state.histQ = t.value; $('#hList').innerHTML = state.histTab==='sales' ? histRows() : moveRows(); break;
    case 'voidReason': state.voidReason = t.value; $('#cvBtn').disabled = !t.value.trim(); break;
    case 'float':      state.float = t.value; $('#closeOut').innerHTML = closeOut(); break;
    case 'counted':    state.counted = t.value; $('#closeOut').innerHTML = closeOut(); break;
    case 'invQ':       state.invQ = t.value; $('#invList').innerHTML = invRows(); break;
    case 'uQ':         state.userQ = t.value; $('#uList').innerHTML = userRows(); break;
    case 'sellQ':      state.sellQ = t.value; $('#sellGrid').innerHTML = sellGrid(); break;
    case 'palQ':       state.modal.q = t.value; state.modal.i = 0; palUpdate(); break;
    case 'rsQ':        $('#rsHits').innerHTML = rsHits(); break;
    case 'rsSup':      state.restock.supplier = t.value; break;
    case 'rsRef':      state.restock.ref = t.value; break;
    case 'rsNote':     state.restock.note = t.value; break;
    case 'adjQty':     state.modal.qty = t.value; $('#adjPrev').innerHTML = adjPreview(); break;
    case 'adjNote':    state.modal.note = t.value; break;
    case 'pPrice': case 'pCost': $('#pMargin').innerHTML = marginOut(num($('#pPrice').value), num($('#pCost').value)); break;
  }
});

document.addEventListener('change', e => {
  const t = e.target;
  switch (t.id) {
    case 'uF':      state.userF = t.value; $('#uList').innerHTML = userRows(); break;
    case 'hR':      state.histR = t.value; if (t.value==='custom') [state.histFrom, state.histTo] = rangeOf('7'); runAction(setHistRange); break;
    case 'hFrom':   state.histFrom = t.value; runAction(setHistRange); break;
    case 'hTo':     state.histTo = t.value; runAction(setHistRange); break;
    case 'hM':      state.histM = t.value; $('#hList').innerHTML = histRows(); break;
    case 'hS':      state.histS = t.value; $('#hList').innerHTML = histRows(); break;
    case 'hK':      state.histK = t.value; $('#hList').innerHTML = moveRows(); break;
    case 'invSort': state.invSort = t.value; $('#invList').innerHTML = invRows(); break;
    case 'invCat':  state.invCat = t.value; $('#invList').innerHTML = invRows(); break;
    case 'repR':    state.repR = t.value; if (t.value==='custom') [state.repFrom, state.repTo] = rangeOf('30'); runAction(setRepRange); break;
    case 'repFrom': state.repFrom = t.value; runAction(setRepRange); break;
    case 'repTo':   state.repTo = t.value; runAction(setRepRange); break;
    case 'repSort': state.repSort = t.value; rerender(); break;
    case 'rsCost':  state.restock.updateCost = t.checked; break;
    case 'adjReason': state.modal.reason = t.value; break;
    case 'bLoc':    { const l = LOCALES.find(x => x[0]===t.value); if (l) $('#bCur').value = l[2]; break; }   // still editable before saving
    case 'aShop':   switchShop(t.value); break;
    case 'importFile': if (t.files[0]) restoreBackup(t.files[0]); break;
    case 'mQrFile':    loadQr(t); break;
    case 'pPhotoFile': pickPhotoFile(t); break;
    case 'lateChk':
      state.late = t.checked;
      if (t.checked && !state.lateTime) { const d = new Date(Date.now()-30*60000); state.lateTime = pad(d.getHours())+':'+pad(d.getMinutes()); }
      rerender(); break;
  }
  if (t.name==='mKind') $('#mQrBox').hidden = t.value!=='digital';
});

/* keyboard: Esc closes, Ctrl+K / ⌘K or "/" opens search, arrows move through its results,
   Enter in a search box adds the match (that's also how scanner guns finish a code) */
document.addEventListener('keydown', e => {
  const t = e.target, typing = /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName);
  if (e.key==='Escape' && (state.openId || state.modal)) { state.openId = null; state.modal = null; rerender(); return; }
  if (state.phase!=='app') return;
  if ((e.key==='k' || e.key==='K') && (e.ctrlKey || e.metaKey)) { e.preventDefault(); if (state.modal && state.modal.type==='palette') state.modal = null; else openPalette(); rerender(); return; }
  if (e.key==='/' && !typing && !state.modal && !state.openId) { e.preventDefault(); openPalette(); rerender(); return; }
  if (t.id==='palQ') {
    if (e.key==='ArrowDown' || e.key==='ArrowUp') { e.preventDefault(); palMove(e.key==='ArrowDown' ? 1 : -1); }
    else if (e.key==='Enter') { e.preventDefault(); runAction(palRun, state.modal.i); }
  } else if (e.key==='Enter' && t.id==='sellQ') { e.preventDefault(); sellEnter(); }
  else if (e.key==='Enter' && t.id==='rsQ') { e.preventDefault(); rsEnter(); }
});

/* charts are drawn for the window's width (charts.js frame): draw them again when it changes noticeably */
let resizeT;
window.addEventListener('resize', () => { clearTimeout(resizeT); resizeT = setTimeout(() => { if (state.phase==='app' && charts.size && Math.abs(innerWidth - drawnAt) > 40) softRender(); }, 250); });

window.addEventListener('online',  () => { state.online = true;  if (state.phase==='app') { reloadShop(); softRender(); } });
window.addEventListener('offline', () => { state.online = false; if (state.phase==='app') softRender(); });
