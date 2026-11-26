/* App memory.
   db    = the open shop's data, loaded from Firestore (see js/data/api.js watchShop)
   me    = the signed-in user in this shop: {id, name, email, avatar, provider, role, status}
   state = what's on screen right now (current tab, cart, filters, open dialog…) */

const emptyDb = () => ({
  workspace: null,                 // {id, name, joinCode}
  settings: {...DEFAULT_SETTINGS},
  stores: [],                      // business tabs: {id, name, prefix, seq}
  methods: [],                     // payment methods: {id, name, kind, active}
  products: {},                    // {storeId: [{id, name, category, sku, price, cost, unit, step, stock, reorder, active}]}
  sales: [],                       // {uuid, id (receipt no.), store, ts, items, total, method, ...}
  moves: [],                       // stock movements: {id, store, kind, ts, items:[{pid, name, unit, qty, cost, before, after}], ...}
  movesOff: false,                 // true while the security rules don't allow stockMoves yet (rules not republished)
  closings: [],
  members: [],                     // {id, name, email, role, status, lastLogin}
  loadedFrom: null,                // sales and stock moves before this day are loaded only on request
  fetchedDays: [],
});
let db = emptyDb();
let me = null;

const state = {
  phase: 'boot',                   // boot | setup | auth | verify | setpw | loading | onboard | app | error
  user: null,                      // signed-in user: {id, email, name, avatar, provider, verified, hasPassword}
  memberships: [],                 // every shop this user belongs to
  error: '',
  authTab: 'login', authMsg: '',   // login | signup | forgot
  store: null, view: 'sell', cart: [], method: null, tendered: '', customer: '',
  late: false, lateTime: '', lastId: null, sellQ: '', cat: 'all',
  payMode: 'qr',                   // online (PayMongo) sales: 'qr' = QR Ph code on screen, 'link' = payment link to send
  dashP: 'day', dashDate: null,    // dashboard period: one day (dashDate, null = today) | '7' | '30' days
  histTab: 'sales', histR: 'today', histFrom: '', histTo: '', histQ: '', histM: 'all', histS: 'all', histK: 'all', histLoading: false,
  openId: null, voidMode: false, voidReason: '',
  float: '', counted: '', resetArm: false,
  modal: null, userQ: '', userF: 'all',
  invQ: '', invF: 'all', invCat: 'all', invSort: 'name',
  focus: null,                     // selector of a field to focus after the next redraw
  restock: null,                   // delivery being entered: {lines:[{pid, qty, cost}], supplier, ref, note, updateCost}; kept if the form is closed
  repTab: 'sales', repR: '30', repFrom: '', repTo: '', repSort: 'sales', repLoading: false,
  online: navigator.onLine, stale: false,
  invite: '', joinFail: null,      // invite link code waiting to be used; why it failed to join
  bump: null,                      // index of the cart line that just changed, for its pop animation
};

/* ---------- selectors: read-only views of db for the current business tab ---------- */
const isOwner = () => !!me && me.role==='owner';
const store = () => db.stores.find(s => s.id===state.store) || db.stores[0];
const products = () => (db.products[state.store] ||= []);
const findProduct = id => products().find(p => p.id===id);
const categories = () => [...new Set(products().map(p=>p.category).filter(Boolean))].sort();
/* a product's low-stock alert level: its own, else the shop's default from Settings */
const reorderAt = p => p.reorder!=null ? p.reorder : (+cfg().lowStock||0);
const stockState = p => p.stock==null ? '' : p.stock<=0 ? 'out' : p.stock<=reorderAt(p) ? 'low' : 'ok';
const coverDays = () => +cfg().coverDays || 14;
const storeMoves = () => db.moves.filter(m => m.store===state.store);
const findBySku = code => { const c = String(code).trim().toLowerCase(); return c ? products().find(p => (p.sku||'').toLowerCase()===c) : null; };
const method = id => db.methods.find(m => m.id===id) || {id, name:'Unknown', kind:'digital'};
const methodsOn = () => db.methods.filter(m => m.active!==false);
const kindOf = id => method(id).kind;
const pillFor = id => KINDS[kindOf(id)].pill;
const sumBy = (list, f) => r2(list.filter(f).reduce((a,x)=>a+x.total,0));
const storeSales = () => db.sales.filter(s => s.store===state.store);
const daySales = (key, incVoid) => storeSales().filter(s => dayKey(s.ts)===key && (incVoid || !s.voided));
const cashOf = sales => sumBy(sales, s => kindOf(s.method)==='cash');
const cartTotal = () => r2(state.cart.reduce((s,l)=>s+l.price*l.qty,0));
/* preview of the next receipt number; the database assigns the real one */
const nextId = () => store().prefix + '-' + pad((store().seq||0)+1,4);
const pendingMembers = () => db.members.filter(m => m.status==='pending');

/* "Coffee Shop" -> "CS", "Hardware" -> "HAR"; adds a number if taken */
function autoPrefix(name){
  const w = name.toUpperCase().replace(/[^A-Z0-9 ]/g,'').split(/\s+/).filter(Boolean);
  let base = (w.length > 1 ? w.map(x=>x[0]).join('') : (w[0]||'BZ')).slice(0,3);
  if (base.length < 2) base = (base + 'X').slice(0,2);
  let p = base, n = 2; while (db.stores.some(s=>s.prefix===p)) p = base + n++;
  return p.slice(0,4);
}

/* keeps the current tab / payment method valid after data changes */
function normalize(){
  if (!db.stores.some(s => s.id===state.store)) { state.store = db.stores[0] && db.stores[0].id; state.cart = []; }
  if (!methodsOn().some(m => m.id===state.method)) state.method = (methodsOn()[0] || {}).id;
  if (state.cat!=='all' && !categories().includes(state.cat)) state.cat = 'all';
  if (!VIEWS[state.view] || (!isOwner() && ['users','settings'].includes(state.view))) state.view = 'sell';
  if (state.restock && state.restock.store!==state.store) state.restock = null;
}
