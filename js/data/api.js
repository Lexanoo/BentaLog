/* Every backend call lives in this file. Sign-in: Firebase Authentication (email/password, Google).
   Everything else: Supabase (Postgres, Storage, Realtime, Edge Functions), which receives the person's Firebase ID token
   with each request (accessToken below) and checks it itself; supabase/schema.sql's uid() reads the Firebase user id from it.
   Each function returns plain app objects (see the "to…" mappers) or throws an Error.
   Tables, security policies and the database actions (record_sale, void_sale, move_stock…): supabase/schema.sql

   Tables (all rows carry workspace_id)
     profiles          one per person: name, email, avatar, provider, last_login
     workspaces        shop: name, settings, join_code, hitpay {connected, live, since}
     members           workspace_id + user_id: role, status, name, email, avatar, last_seen
     stores            business tabs: name, prefix, seq (last receipt number)
     payment_methods   name, kind (cash | digital | online | credit), active, qr (image data URL), account
     products          store_id, name, category, sku, price, cost, unit, step, stock, reorder, active, photo, photo_path
     sales             store_id, receipt_no, ts, items, total, method_id, …, unpaid, pay (online payment, server only)
     stock_moves       store_id, kind (restock | adjust | count), ts, items [{pid, name, unit, qty, cost, before, after}], …
     closings          id = storeId_day: store_id, day, expected, counted, diff
   Product photos: Storage bucket product-photos, files {shop}/{product}/{random}.webp.
   Online payments (HitPay) run in supabase/functions; the API key never reaches the browser.
   Times are milliseconds (Date.now()). */

const CONFIG = window.BENTALOG_CONFIG || {};
const SALES_DAYS = +CONFIG.salesDays || 180;
const SB_URL = String(CONFIG.supabaseUrl || '').trim().replace(/\/+$/, ''), SB_KEY = String(CONFIG.supabaseAnonKey || '').trim();
const FB = CONFIG.firebase || {};
const isConfigured = () => /^https:\/\/[^\s/]+$/.test(SB_URL) && SB_KEY.length > 20 && !!(FB.apiKey && FB.projectId && FB.appId);
const fbAuth = isConfigured() && window.firebase && window.supabase ? firebase.initializeApp(FB).auth() : null;
/* Supabase sends the signed-in person's Firebase ID token (refreshed by Firebase before it expires) with every request */
const sb = fbAuth
  ? window.supabase.createClient(SB_URL, SB_KEY, {accessToken: async () => fbAuth.currentUser ? await fbAuth.currentUser.getIdToken() : null})
  : null;
const appUrl = () => location.origin + location.pathname;
const PHOTO_BUCKET = 'product-photos';

/* ---------- helpers ---------- */
/* unwraps Supabase's {data, error} */
async function q(promise){ const {data, error} = await promise; if (error) throw error; return data; }
/* Supabase returns at most 1000 rows per request; this keeps asking until everything is in */
async function qAll(makeQuery){
  const out = [];
  for (let from = 0; ; from += 1000) {
    const rows = await q(makeQuery().range(from, from + 999));
    out.push(...rows);
    if (rows.length < 1000) return out;
  }
}
/* inserts many rows in chunks */
async function inChunks(rows, write, size = 500){ const out = []; for (let i = 0; i < rows.length; i += size) out.push(...(await write(rows.slice(i, i + size)) || [])); return out; }
const uid = () => { const u = fbAuth.currentUser; if (!u) throw new Error('You need to sign in first.'); return u.uid; };
const curWs = () => db.workspace.id;          // the open shop, for calls that only pass a record id
const makeId = (n = 20) => { const A = 'abcdefghijklmnopqrstuvwxyz0123456789', r = crypto.getRandomValues(new Uint32Array(n)); return [...r].map(x => A[x % A.length]).join(''); };
const num0 = v => v==null ? null : +v;
/* Fields any member can write (sale lines, receipt numbers, units) appear on other people's screens.
   clean() drops the characters HTML needs, so a crafted value can't turn into markup even where a screen forgets esc(). */
const clean = (v, max = 60) => String(v ?? '').replace(/[<>"'&\u0000-\u001f]/g, '').slice(0, max);
const cleanLine = it => ({...it, name:String(it.name ?? '').slice(0, 120), unit:clean(it.unit, 12), qty:+it.qty || 0, price:+it.price || 0,
  ...(it.cost!=null ? {cost:+it.cost || 0} : {})});
/* only files from this project's product-photos bucket are shown as product photos */
const photoBase = () => SB_URL + '/storage/v1/object/public/' + PHOTO_BUCKET + '/';
const safePhoto = u => typeof u==='string' && u.length < 2000 && u.startsWith(photoBase()) ? u : null;

/* ---------- database rows -> app objects ---------- */
/* a Firebase user -> the app's user */
const toUser = u => ({id:u.uid, email:u.email || '', name:u.displayName || (u.email || '').split('@')[0],
  avatar: /^https:\/\//.test(u.photoURL || '') ? u.photoURL : null,
  provider: u.providerData.some(p => p.providerId==='google.com') ? 'google' : 'email',
  verified: !!u.emailVerified,                                          // the database refuses accounts whose email isn't confirmed
  hasPassword: u.providerData.some(p => p.providerId==='password')});   // can sign in with email and password
const toStore = r => ({id:r.id, name:r.name, prefix:r.prefix, seq:+r.seq || 0});
const toMethod = r => ({id:r.id, name:r.name, kind:r.kind, active:r.active!==false,
  qr: /^data:image\//.test(r.qr || '') ? r.qr : null, account: r.account || ''});
const toProduct = r => ({id:r.id, store:r.store_id, name:r.name, category:r.category||'', sku:r.sku||'', price:+r.price, cost:num0(r.cost),
  unit:clean(r.unit, 12), step:+r.step, stock:num0(r.stock), reorder:num0(r.reorder), active:r.active!==false, created_at:+r.created_at,
  photo:safePhoto(r.photo), photoPath: safePhoto(r.photo) && typeof r.photo_path==='string' ? r.photo_path : null});
const toMove = r => ({id:r.id, store:r.store_id, kind:r.kind, ts:+r.ts, items:(r.items || []).map(cleanLine), total:+r.total || 0, supplier:r.supplier || '',
  ref:r.ref || '', note:r.note || '', reason:r.reason || '', by:r.by_name || ''});
const toSale = r => ({uuid:r.id, id:clean(r.receipt_no, 40), store:r.store_id, ts:+r.ts, items:(r.items || []).map(cleanLine), total:+r.total || 0, method:r.method_id,
  tendered: r.tendered==null ? undefined : +r.tendered, customer: r.customer || undefined, gref: r.ref || undefined,
  late: !!r.late, recordedTs: +r.recorded_ts || +r.ts, paidTs: r.paid_ts ? +r.paid_ts : undefined, voided: r.voided || undefined, by: r.by_name || '',
  pay: r.pay || undefined});
const toClosing = r => ({id:r.id, store:r.store_id, date:r.day, expected:+r.expected, counted:+r.counted, diff:+r.diff, by:r.by_name || ''});
const toMember = r => ({id:r.user_id, role:r.role, status:r.status, created:+r.created_at, lastLogin:r.last_seen ? +r.last_seen : null,
  name:r.name || '', email:r.email || '', avatar:r.avatar || null});
/* app product -> row columns */
const productRow = p => ({name:p.name, category:p.category||'', sku:p.sku||'', price:p.price, cost:p.cost ?? null, unit:p.unit, step:p.step,
  stock:p.stock ?? null, reorder:p.reorder ?? null, active:p.active!==false, photo:p.photo || null, photo_path:p.photo ? p.photoPath || null : null});
/* backup / sample rows (named like the app's sale objects' fields) -> sales columns */
const saleRow = (ws, me, r) => ({workspace_id:ws, store_id:r.storeId, receipt_no:String(r.receiptNo), ts:r.ts, items:r.items || [], total:+r.total || 0,
  method_id:r.methodId, tendered:r.tendered ?? null, customer:r.customer || null, ref:r.ref || null, late:!!r.late, recorded_ts:r.recordedTs || r.ts,
  paid_ts:r.paidTs || null, voided:r.voided || null, unpaid: kindOf(r.methodId)==='credit' && !r.paidTs && !r.voided, by_name:r.byName || '', by_user:me});

/* ---------- the open shop, kept live ---------- */
/* rows by table (Maps keyed by id), the source of the app's `db` */
const TABLES = ['workspaces', 'members', 'stores', 'payment_methods', 'products', 'sales', 'stock_moves', 'closings'];
const keyOf = (t, r) => t==='members' ? r.workspace_id + '/' + r.user_id : r.id;
let watching = null, approvalCh = null;

async function fetchShop(ws, since){
  const byWs = t => sb.from(t).select('*').eq('workspace_id', ws);
  const [w, stores, methods, prods, closings, members, recent, unpaid, moves] = await Promise.all([
    q(sb.from('workspaces').select('*').eq('id', ws).maybeSingle()),
    qAll(() => byWs('stores').order('created_at').order('id')),
    qAll(() => byWs('payment_methods').order('created_at').order('id')),
    qAll(() => byWs('products').order('created_at').order('id')),
    qAll(() => byWs('closings').order('day').order('id')),
    qAll(() => byWs('members').order('created_at').order('user_id')),
    qAll(() => byWs('sales').gte('ts', since).order('ts').order('id')),
    qAll(() => byWs('sales').eq('unpaid', true).lt('ts', since).order('ts').order('id')),
    qAll(() => byWs('stock_moves').gte('ts', since).order('ts').order('id')),
  ]);
  if (!w) { const e = new Error('You don’t have access to this shop anymore.'); e.code = 'permission-denied'; throw e; }
  const map = (t, rows) => new Map(rows.map(r => [keyOf(t, r), r]));
  return {workspaces:map('workspaces', [w]), members:map('members', members), stores:map('stores', stores), payment_methods:map('payment_methods', methods),
    products:map('products', prods), sales:map('sales', [...unpaid, ...recent]), stock_moves:map('stock_moves', moves), closings:map('closings', closings)};
}

/* builds the app's shop data from the rows on hand */
function assembleShop(w){
  const c = w.cache, rows = t => [...c[t].values()], byCreated = (a, b) => (+a.created_at || 0) - (+b.created_at || 0) || (a.id < b.id ? -1 : 1);
  const ws = c.workspaces.get(w.ws) || {};
  const stores = rows('stores').sort(byCreated), byStore = {};
  stores.forEach(s => byStore[s.id] = []);
  rows('products').sort(byCreated).forEach(p => (byStore[p.store_id] ||= []).push(toProduct(p)));
  return {
    workspace: {id:w.ws, name:ws.name, joinCode:ws.join_code, hitpay: ws.hitpay && ws.hitpay.connected ? ws.hitpay : null},
    settings: {...DEFAULT_SETTINGS, ...(ws.settings || {})},
    stores: stores.map(toStore), methods: rows('payment_methods').sort(byCreated).map(toMethod), products: byStore,
    sales: rows('sales').map(toSale).sort((a, b) => a.ts - b.ts),
    moves: rows('stock_moves').map(toMove).sort((a, b) => a.ts - b.ts), movesOff: false,
    closings: rows('closings').map(toClosing).sort((a, b) => a.date < b.date ? -1 : 1),
    members: rows('members').sort((a, b) => (+a.created_at || 0) - (+b.created_at || 0)).map(toMember),
    loadedFrom: w.loadedFrom, fetchedDays: [],
  };
}

/* one change from Supabase Realtime: put the row in, or take it out */
function onRow(w, table, p){
  if (watching!==w || !w.cache) return;
  const map = w.cache[table];
  if (p.eventType==='DELETE') { if (!p.old) return; const k = keyOf(table, p.old); if (!map.has(k)) return; map.delete(k); }
  else {
    const r = p.new, k = keyOf(table, r);
    if (table==='workspaces' && r.id!==w.ws) return;
    if (table!=='workspaces' && r.workspace_id!==w.ws) return;
    // older sales and stock moves are loaded on request only; keep ones already on screen up to date
    const recent = !(table==='sales' || table==='stock_moves') || +r.ts >= w.since || (table==='sales' && r.unpaid);
    if (!recent && !map.has(k)) return;
    map.set(k, r);
  }
  w.onChange(assembleShop(w));
}

const api = {
  /* ---------- sign in (Firebase Authentication) ---------- */
  /* fn(user) runs once on load and on every sign-in / sign-out */
  onAuth: fn => fbAuth.onAuthStateChanged(u => fn(u ? toUser(u) : null)),
  signIn: (email, password) => fbAuth.signInWithEmailAndPassword(email, password),
  /* new email accounts must confirm their address before the database lets them in (uid() in schema.sql);
     the profile is saved after that, in proceed() (main.js) */
  async signUp(name, email, password){
    const {user} = await fbAuth.createUserWithEmailAndPassword(email, password);
    await user.updateProfile({displayName:name});
    await api.sendVerification().catch(e => console.warn('Confirmation email not sent', e));   // "Send the link again" retries
    return toUser(user);
  },
  /* emails the confirmation link; the link brings the person back to the app */
  sendVerification: () => withContinueUrl(s => fbAuth.currentUser.sendEmailVerification(s)),
  /* fetches the latest account details (e.g. after the email was confirmed) and a fresh token that carries them */
  async refreshUser(){
    const u = fbAuth.currentUser; if (!u) throw new Error('You need to sign in first.');
    await u.reload();
    if (fbAuth.currentUser.emailVerified) await fbAuth.currentUser.getIdToken(true);
    return toUser(fbAuth.currentUser);
  },
  /* Google accounts: add a password, so the same account also signs in with email and password */
  async addPassword(password){
    const u = fbAuth.currentUser; if (!u) throw new Error('You need to sign in first.');
    const cred = firebase.auth.EmailAuthProvider.credential(u.email, password);
    const link = () => u.linkWithCredential(cred).catch(e => { if (e.code!=='auth/provider-already-linked') throw e; });
    try { await link(); }
    catch (e) {
      if (e.code!=='auth/requires-recent-login') throw e;
      await u.reauthenticateWithPopup(new firebase.auth.GoogleAuthProvider());   // Firebase wants a fresh Google sign-in first
      await link();
    }
    return api.refreshUser();
  },
  /* popup first; falls back to a full-page redirect when the browser blocks popups */
  async google(){
    const provider = new firebase.auth.GoogleAuthProvider();
    try { await fbAuth.signInWithPopup(provider); }
    catch (e) {
      if (e.code==='auth/popup-blocked') return fbAuth.signInWithRedirect(provider);
      if (e.code==='auth/popup-closed-by-user' || e.code==='auth/cancelled-popup-request') return;
      throw e;
    }
  },
  /* Firebase emails a link to its own page where the new password is set */
  sendReset: email => withContinueUrl(s => fbAuth.sendPasswordResetEmail(email, s)).catch(e => { if (e.code!=='auth/user-not-found') throw e; }),
  setPassword: password => fbAuth.currentUser.updatePassword(password),
  signOut: () => fbAuth.signOut(),
  /* profiles: one per person, kept up to date at every sign-in. Then picks up shops made under an earlier sign-in
     with the same verified email (claim_my_shops in schema.sql). */
  async saveProfile(){
    const u = fbAuth.currentUser; if (!u) return;
    const x = toUser(u);
    const {error} = await sb.from('profiles').upsert({id:x.id, name:x.name.slice(0, 80), email:x.email, avatar:x.avatar, provider:x.provider, last_login:Date.now()});
    if (error) return console.warn('Profile not saved', error);
    const {data:n, error:e2} = await sb.rpc('claim_my_shops');
    if (e2) console.warn('Earlier shops not checked', e2);
    else if (n) console.info('Linked', n, 'shop membership(s) from an earlier sign-in');
  },

  /* ---------- shops (workspaces) and membership ---------- */
  /* every shop this user belongs to: [{workspaceId, name, role, status}] */
  myMemberships: async userId => (await q(sb.from('members').select('workspace_id, role, status, workspaces(name)').eq('user_id', userId)))
    .map(m => ({workspaceId:m.workspace_id, name:(m.workspaces && m.workspaces.name) || 'Shop', role:m.role, status:m.status})),
  /* while someone waits for approval: calls onActive(workspaceId) as soon as an owner approves them */
  watchApproval(userId, onActive){
    api.unsubscribe();
    approvalCh = sb.channel('approval-' + userId)
      .on('postgres_changes', {event:'UPDATE', schema:'public', table:'members', filter:'user_id=eq.' + userId}, p => { if (p.new && p.new.status==='active') onActive(p.new.workspace_id); })
      .subscribe();
  },
  /* the caller becomes the owner; comes with one business and 4 payment methods */
  createShop: (name, storeName, prefix) => q(sb.rpc('create_workspace', {p_name:name, p_store:storeName || 'Main store', p_prefix:prefix || 'MS', p_settings:{...DEFAULT_SETTINGS, business:name}})),
  /* asks to join with an invite code; the owner approves under Users */
  joinShop: code => q(sb.rpc('join_workspace', {p_code:code})),
  touch: ws => sb.rpc('touch_member', {p_ws:ws}).then(() => {}, () => {}),
  newJoinCode: ws => q(sb.rpc('new_join_code', {p_ws:ws})),
  saveSettings: (ws, settings) => q(sb.from('workspaces').update({settings, name:settings.business}).eq('id', ws)),

  /* Opens a shop and keeps it in sync. Resolves with the shop's data once it has loaded;
     after that, onChange(shop) runs whenever anything changes on any device.
     Sales and stock moves: the last `days` days, plus older unpaid pay-later sales. */
  async watchShop(ws, onChange, days = SALES_DAYS){
    api.unsubscribe();
    const since = new Date(); since.setHours(0,0,0,0); since.setDate(since.getDate() - days);
    const w = watching = {ws, since:+since, loadedFrom:dayKey(since), onChange, cache:null, channel:null, joined:false};
    w.cache = await fetchShop(ws, w.since);
    if (watching!==w) return assembleShop(w);
    const ch = sb.channel('shop-' + ws);
    for (const t of TABLES) {
      ch.on('postgres_changes', {event:'INSERT', schema:'public', table:t, filter:(t==='workspaces' ? 'id' : 'workspace_id') + '=eq.' + ws}, p => onRow(w, t, p));
      ch.on('postgres_changes', {event:'UPDATE', schema:'public', table:t, filter:(t==='workspaces' ? 'id' : 'workspace_id') + '=eq.' + ws}, p => onRow(w, t, p));
      ch.on('postgres_changes', {event:'DELETE', schema:'public', table:t}, p => onRow(w, t, p));   // deletes can't be filtered
    }
    ch.subscribe(status => {
      if (watching!==w) return;
      // reconnected after a drop: catch up on anything missed meanwhile
      if (status==='SUBSCRIBED' && w.joined) api.refresh().catch(e => console.warn('Catch-up failed', e));
      if (status==='SUBSCRIBED') w.joined = true;
    });
    w.channel = ch;
    return assembleShop(w);
  },
  /* the open shop as this device last saw it */
  currentShop: () => watching && watching.cache ? assembleShop(watching) : null,
  /* loads the open shop again from the database (after bulk changes, or coming back online) */
  async refresh(){
    const w = watching; if (!w) return null;
    try { w.cache = await fetchShop(w.ws, w.since); }
    catch (e) { if (e.code==='permission-denied' && watching===w) { w.onChange(null); return null; } throw e; }
    return watching===w ? assembleShop(w) : null;
  },
  unsubscribe(){
    if (watching && watching.channel) sb.removeChannel(watching.channel);
    if (approvalCh) sb.removeChannel(approvalCh);
    watching = null; approvalCh = null;
  },

  /* sales or stock moves from older days (`from` to `to` inclusive), for History and Reports */
  async between(ws, name, from, to){
    const a = new Date(from + 'T00:00'), b = new Date(to + 'T00:00'); b.setDate(b.getDate() + 1);
    const sales = name==='sales';
    const rows = await qAll(() => sb.from(sales ? 'sales' : 'stock_moves').select('*').eq('workspace_id', ws).gte('ts', +a).lt('ts', +b).order('ts').order('id'));
    return rows.map(sales ? toSale : toMove);
  },
  /* every sale ever, and all stock history, for backups */
  allSales: async ws => (await qAll(() => sb.from('sales').select('*').eq('workspace_id', ws).order('ts').order('id'))).map(toSale),
  allMoves: async ws => (await qAll(() => sb.from('stock_moves').select('*').eq('workspace_id', ws).order('ts').order('id'))).map(toMove),

  /* ---------- businesses (stores) ---------- */
  async addStore(ws, name, prefix){
    try { return toStore(await q(sb.from('stores').insert({workspace_id:ws, name, prefix, seq:0, created_at:Date.now()}).select().single())); }
    catch (e) { if (e.code==='23505') throw new Error('Another business already uses that receipt prefix.'); throw e; }
  },
  async updateStore(id, patch){
    try { await q(sb.from('stores').update(patch).eq('id', id)); }
    catch (e) { if (e.code==='23505') throw new Error('Another business already uses that receipt prefix.'); throw e; }
  },
  /* takes the business's products (and their photos), stock history and closings with it; refused if it has sales */
  async deleteStore(id){
    const ws = curWs();
    if ((await q(sb.from('sales').select('id').eq('workspace_id', ws).eq('store_id', id).limit(1))).length)
      throw new Error('This business has recorded sales, so it can’t be deleted. Rename it instead.');
    const photos = (await qAll(() => sb.from('products').select('photo_path').eq('store_id', id).not('photo_path', 'is', null).order('id'))).map(r => r.photo_path);
    await q(sb.from('stores').delete().eq('id', id));
    if (photos.length) await sb.storage.from(PHOTO_BUCKET).remove(photos).catch(e => console.warn('Photos not deleted', e));
  },

  /* ---------- payment methods ---------- */
  async addMethod(ws, m){
    const row = {workspace_id:ws, name:m.name, kind:m.kind, active:m.active!==false, qr:m.qr || null, account:m.account || '', created_at:Date.now()};
    return toMethod(await q(sb.from('payment_methods').insert(row).select().single()));
  },
  updateMethod: (id, m) => q(sb.from('payment_methods').update({name:m.name, kind:m.kind, active:m.active, qr:m.qr || null, account:m.account || ''}).eq('id', id)),
  async deleteMethod(id){
    try { await q(sb.from('payment_methods').delete().eq('id', id)); }
    catch (e) { if (e.code==='23503') throw new Error('This method is used in past sales. Turn it off instead so old receipts still show it.'); throw e; }
  },

  /* ---------- products ---------- */
  /* list items may carry id/created_at (used by Undo to put a deleted product back exactly) */
  async addProducts(ws, storeId, list){
    const t = Date.now();
    const rows = list.map((p, i) => ({id: p.id || crypto.randomUUID(), workspace_id:ws, store_id:storeId, ...productRow(p), created_at: p.created_at || t + i}));
    return (await inChunks(rows, chunk => q(sb.from('products').insert(chunk).select()))).map(toProduct);
  },
  /* stock is only written when {stock:true}: otherwise a sale on another phone a moment ago could be undone */
  async updateProduct(id, p, {stock = false} = {}){
    const patch = productRow(p);
    if (!stock) delete patch.stock;
    return toProduct(await q(sb.from('products').update(patch).eq('id', id).select().single()));
  },
  deleteProduct: id => q(sb.from('products').delete().eq('id', id)),
  /* an id for a product that isn't saved yet, so its photo can be uploaded under it first */
  newProductId: () => crypto.randomUUID(),

  /* ---------- product photos (Supabase Storage) ---------- */
  photosOn: () => !!sb,
  /* uploads an image already shrunk by photos.js; returns the fields to save on the product.
     Every upload gets a new file name, so no phone keeps showing an old cached picture. */
  async uploadPhoto(ws, pid, blob){
    const ext = {'image/webp':'webp', 'image/png':'png'}[blob.type] || 'jpg', path = `${ws}/${pid}/${makeId()}.${ext}`;
    await q(sb.storage.from(PHOTO_BUCKET).upload(path, blob, {contentType: blob.type || 'image/jpeg', cacheControl:'31536000', upsert:false}));
    return {photo: sb.storage.from(PHOTO_BUCKET).getPublicUrl(path).data.publicUrl, photoPath: path};
  },
  /* removing a photo that's already gone is fine */
  deletePhoto(path){
    if (!sb || typeof path!=='string' || !path) return Promise.resolve();
    return sb.storage.from(PHOTO_BUCKET).remove([path]).then(({error}) => { if (error) console.warn('Photo not deleted', path, error); });
  },

  /* ---------- stock ---------- */
  /* Owner: receives a delivery (kind 'restock'), or corrects stock by hand ('adjust' adds or removes, 'count' sets what was counted).
     The database changes each product's stock and logs it in one transaction (move_stock in schema.sql), so it can't clash with a sale.
     lines: [{pid, qty}] (change; deliveries may add cost per unit) or [{pid, count}] (counted on hand). */
  async moveStock({store, kind, lines, supplier, ref, note, reason, updateCost, byName}){
    const byPid = new Map();
    for (const l of lines || []) {   // the same product twice adds up
      const had = byPid.get(l.pid);
      byPid.set(l.pid, had && l.count==null ? {...had, qty:r2(+had.qty + +l.qty), cost:l.cost ?? had.cost} : {...l});
    }
    if (!byPid.size) throw new Error('Add at least one item.');
    return toMove(await q(sb.rpc('move_stock', {p_ws:curWs(), p_store:store, p_kind:kind, p_lines:[...byPid.values()],
      p_supplier:supplier || '', p_ref:ref || '', p_note:note || '', p_reason:reason || '', p_update_cost:!!updateCost, p_by_name:byName || ''})));
  },
  /* restoring a backup: puts old stock history back as it was (stock itself isn't touched); skips entries already there */
  async insertMoves(ws, rows){
    const me = uid();
    await inChunks(rows.map(r => ({id:String(r.id), workspace_id:ws, store_id:r.storeId, kind:r.kind, ts:r.ts, items:r.items || [], total:+r.total || 0,
      supplier:(r.supplier || '').slice(0, 60), ref:(r.ref || '').slice(0, 60), note:(r.note || '').slice(0, 200), reason:(r.reason || '').slice(0, 60),
      by_name:(r.byName || '').slice(0, 80), by_user:me})), chunk => q(sb.from('stock_moves').upsert(chunk, {onConflict:'id', ignoreDuplicates:true})));
  },

  /* ---------- sales ---------- */
  /* The database gives the next receipt number and takes items out of stock in one transaction (record_sale in schema.sql),
     so two phones selling at once can't get the same receipt number or oversell. */
  recordSale: async ({store, items, method, tendered, customer, ref, ts, late, byName}) => {
    if (!items || !items.length) throw new Error('The sale has no items.');
    return toSale(await q(sb.rpc('record_sale', {p_ws:curWs(), p_store:store, p_items:items.map(({pid, name, price, qty, unit}) => ({pid, name, price, qty, unit})),
      p_method:method, p_tendered:tendered ?? null, p_customer:customer ?? null, p_ref:ref ?? null, p_ts:ts || null, p_late:!!late, p_by_name:byName || ''})));
  },
  /* owner: void with a reason and put the items back in stock */
  voidSale: async (saleUuid, reason, byName) => toSale(await q(sb.rpc('void_sale', {p_sale:saleUuid, p_reason:reason, p_by_name:byName || ''}))),
  markPaid: async saleUuid => toSale(await q(sb.from('sales').update({paid_ts:Date.now(), unpaid:false}).eq('id', saleUuid).select().single())),
  /* owner-only bulk insert (sample data, restoring a backup); skips receipt numbers that already exist.
     rows: {storeId, receiptNo, ts, items, total, methodId, tendered, customer, ref, late, recordedTs, paidTs, voided, byName} */
  async insertSales(ws, rows){
    const me = uid();
    await inChunks(rows.map(r => saleRow(ws, me, r)), chunk => q(sb.from('sales').upsert(chunk, {onConflict:'workspace_id,receipt_no', ignoreDuplicates:true})));
  },
  async clearSales(ws){
    await q(sb.from('closings').delete().eq('workspace_id', ws));
    await q(sb.from('sales').delete().eq('workspace_id', ws));
    await q(sb.from('stores').update({seq:0}).eq('workspace_id', ws));
  },
  async saveClosing(ws, c){
    const id = c.store + '_' + c.date, row = {id, workspace_id:ws, store_id:c.store, day:c.date, expected:c.expected, counted:c.counted, diff:c.diff, by_name:c.by || '', created_at:Date.now()};
    return toClosing(await q(sb.from('closings').upsert(row).select().single()));
  },

  /* ---------- online payments (HitPay, through supabase/functions/hitpay) ---------- */
  online: {
    /* resolves with {live, addedMethod, webhook}: webhook is the address to add in HitPay (optional) */
    connect: (ws, apiKey) => callServer('connect', {ws, apiKey}),
    disconnect: ws => callServer('disconnect', {ws}),
    /* mode 'qr' (QR Ph code on screen) or 'link' (checkout page to send); resolves with the sale's new `pay` */
    charge: (saleUuid, mode) => callServer('charge', {ws:curWs(), saleId:saleUuid, mode}).then(r => r.pay),
    /* asks HitPay whether the sale was paid; resolves with the sale's `pay` */
    check: saleUuid => callServer('check', {ws:curWs(), saleId:saleUuid}).then(r => r.pay),
    /* the customer didn't pay: voids the sale and puts its items back in stock (any member may do this, unlike voidSale) */
    cancel: saleUuid => callServer('cancel', {ws:curWs(), saleId:saleUuid}),
  },

  /* ---------- people ---------- */
  setMember(ws, userId, role, status){
    if (userId===uid()) return Promise.reject(new Error('You can’t change your own role or status. Ask another owner.'));
    return q(sb.from('members').update({role, status}).eq('workspace_id', ws).eq('user_id', userId));
  },
  removeMember(ws, userId){
    if (userId===uid()) return Promise.reject(new Error('You can’t remove yourself.'));
    return q(sb.from('members').delete().eq('workspace_id', ws).eq('user_id', userId));
  },
  /* renames the sign-in account, the profile, and every shop membership */
  async updateMyName(userId, name){
    await fbAuth.currentUser.updateProfile({displayName:name});
    await q(sb.from('profiles').update({name}).eq('id', userId));
    await q(sb.from('members').update({name}).eq('user_id', userId));
  },
};

/* Firebase emails (confirm address, reset password) link back to this page when its address is an authorized domain
   in Firebase; otherwise the email is sent without the way back rather than not at all. */
async function withContinueUrl(send){
  try { return await send({url:appUrl()}); }
  catch (e) {
    if (!/auth\/(unauthorized-continue-uri|invalid-continue-uri|missing-continue-uri|unauthorized-domain)/.test(e.code || '')) throw e;
    return send(undefined);
  }
}

/* runs the online payment server function (supabase/functions/hitpay) and returns what it sends back */
async function callServer(action, body){
  if (!sb) throw new Error('Online payments need the server functions. See README → Online payments.');
  const {data, error} = await sb.functions.invoke('hitpay', {body:{action, ...body}});
  if (!error) return data;
  let msg = '';
  try { const r = error.context; if (r && typeof r.json==='function') { const j = await r.json(); msg = j && j.error; if (r.status===404 && !msg) msg = 'not-found'; } } catch (e) {}
  if (!msg || msg==='not-found' || /Failed to send a request|FunctionsFetchError|404/i.test(msg + ' ' + error.message))
    throw new Error(msg && msg!=='not-found' ? msg : 'The payment server isn’t set up yet. Deploy supabase/functions (README → Online payments).');
  throw new Error(msg);
}
