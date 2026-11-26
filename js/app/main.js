/* Startup and session flow:
   page load -> Firebase restores the signed-in user -> onAuth() -> proceed()
     signed out          -> sign-in screen
     email not confirmed -> "Check your email" (the database also refuses unconfirmed accounts)
     no password yet     -> "Set a password" (Google sign-ins), so email and password works too
     ready               -> save the profile (and pick up shops from an earlier sign-in), then
                            enterShop(): find the user's shops
       no active shop    -> onboarding (create one or join with a code)
       has a shop        -> openShop(): load its data from Supabase, keep it in sync live, show the app */

const SHOP_KEY = 'bentalog-shop';

async function onAuth(user){
  if (!user) {
    entering++; api.unsubscribe(); me = null; db = emptyDb(); state.user = null;
    if (state.phase!=='auth') { state.phase = 'auth'; rerender(); }
    return;
  }
  const same = state.user && state.user.id===user.id;
  state.user = user;
  if (signingUp) return;   // doSignup opens the shop once the new account has its name
  if (same && ['app', 'loading', 'onboard', 'verify', 'setpw'].includes(state.phase)) return;
  await proceed();
}

/* the steps every sign-in goes through before the shop opens */
async function proceed(){
  const u = state.user; if (!u) return;
  if (!u.verified) { state.phase = 'verify'; rerender(); watchVerified(); return; }
  if (!u.hasPassword) { state.phase = 'setpw'; rerender(); return; }
  state.phase = 'loading'; rerender();
  await api.saveProfile().catch(e => console.warn('Profile not saved', e));   // before looking for shops: it may link earlier ones
  await enterShop();
}

/* on "Check your email": notices the confirmation (made in another tab or on the phone) without a click */
let verifyTimer = null;
function watchVerified(){
  clearInterval(verifyTimer);
  verifyTimer = setInterval(async () => {
    if (state.phase!=='verify' || !state.user) return clearInterval(verifyTimer);
    try {
      const u = await api.refreshUser();
      if (!u.verified || state.phase!=='verify' || !state.user || u.id!==state.user.id) return;
      clearInterval(verifyTimer);
      state.user = u; state.authMsg = '';
      toast('Email confirmed');
      await proceed();
    } catch (e) { console.warn('Couldn’t check the email confirmation', e); }
  }, 5000);
}

/* gives up on a stalled request so the loading screen can't spin forever */
const LOAD_LIMIT = 25000;
const inTime = p => Promise.race([p, new Promise((_, no) => setTimeout(() =>
  no(new Error('Loading is taking too long. Check your internet connection, then try again.')), LOAD_LIMIT))]);

/* Picks a shop to open: `preferId`, else the last one used on this device, else the first. */
let entering = 0;
async function enterShop(preferId, view){
  const run = ++entering;   // a newer call (e.g. approval arriving) replaces this one
  state.phase = 'loading'; rerender();
  try {
    // came from an invite link: send the join request now, so nobody has to type the code
    const code = savedJoinCode();
    if (code) {
      clearJoinCode();
      try {
        const res = await inTime(api.joinShop(code));
        preferId = res.workspaceId; state.joinFail = null;
        toast('Request sent to ' + res.name + '. The owner needs to approve it.');
      } catch (e) { console.error(e); state.joinFail = {code, msg: friendly(e)}; }
      if (run!==entering) return;
    }
    state.memberships = await inTime(api.myMemberships(state.user.id));
    if (run!==entering) return;
    const active = state.memberships.filter(m => m.status==='active');
    let last = null; try { last = localStorage.getItem(SHOP_KEY); } catch(e) {}
    const pick = active.find(m => m.workspaceId===preferId) || active.find(m => m.workspaceId===last) || active[0];
    if (!pick) {
      state.phase = 'onboard'; rerender();
      // waiting for an owner to approve: open the shop by itself once they do
      if (state.memberships.some(m => m.status==='pending')) api.watchApproval(state.user.id, ws => { toast('You’re approved. Opening the shop…'); enterShop(ws); });
      else api.unsubscribe();
      return;
    }
    await inTime(openShop(pick.workspaceId, view, run));
  } catch (e) {
    if (run!==entering) return;
    console.error(e);
    entering++; api.unsubscribe();   // a load that finishes after the time limit is ignored
    state.phase = 'error'; state.error = friendly(e); rerender();
  }
}

async function openShop(wsId, view, run = entering){
  const shop = await api.watchShop(wsId, onShopChange);
  if (run!==entering) return;
  db = shop;
  setMe();
  try { localStorage.setItem(SHOP_KEY, wsId); } catch(e) {}
  Object.assign(state, {
    phase:'app', view: view || 'sell', store: db.stores[0] && db.stores[0].id, cart:[], method:null, tendered:'', customer:'',
    late:false, lastId:null, dashDate:null, openId:null, modal:null, cat:'all', sellQ:'', invQ:'', invF:'all', invCat:'all', restock:null,
    histR:'today', histQ:'', histM:'all', histS:'all', float: fmtNum(db.settings.float), counted:'',
  });
  api.touch(wsId);
  rerender();
}

/* me = this user's membership in the open shop, plus details from their sign-in */
function setMe(){
  const u = state.user, mine = db.members.find(m => m.id===u.id) || {};
  me = {id:u.id, email:u.email, role:mine.role, status:mine.status, name:mine.name || u.name, avatar:mine.avatar || u.avatar, provider:u.provider};
}

/* ---------- live updates: another phone changed something -> redraw quietly ---------- */
let changeT;
function onShopChange(fresh){
  clearTimeout(changeT);
  if (!fresh) return lostAccess();
  changeT = setTimeout(() => {
    const waiting = new Set(db.sales.filter(s => s.pay && s.pay.status==='awaiting').map(s => s.uuid));
    applyShop(fresh);
    // PayMongo's webhook marked a sale paid: say so on every device, and update the payment dialog if it's open
    const paid = db.sales.filter(s => waiting.has(s.uuid) && s.pay && s.pay.status==='paid');
    if (paid.length && !(state.modal && state.modal.type==='pay' && paid.some(s => s.uuid===state.modal.id)))
      toast(paid.map(s => s.id).join(', ') + ' paid online · ' + money(paid.reduce((a, s) => a + s.total, 0)));
    refreshPay();
    softRender();
  }, 300);
}

/* loads the shop again from the database (after bulk changes such as restoring a backup, or coming back online) */
async function reloadShop(){
  try { const fresh = await api.refresh(); if (fresh) applyShop(fresh); }
  catch (e) { console.warn('Reload failed', e); }
}

function applyShop(fresh){
  if (!db.workspace || !state.user || fresh.workspace.id!==db.workspace.id) return;
  const mine = fresh.members.find(m => m.id===state.user.id);
  if (!mine || mine.status!=='active') return lostAccess();   // the owner removed or turned off this user
  // keep older days that History and Reports fetched on request
  const have = new Set(fresh.sales.map(s => s.uuid)), haveMoves = new Set(fresh.moves.map(m => m.id));
  fresh.sales = db.sales.filter(s => dayKey(s.ts) < fresh.loadedFrom && !have.has(s.uuid)).concat(fresh.sales).sort((a,b) => a.ts-b.ts);
  fresh.moves = db.moves.filter(m => dayKey(m.ts) < fresh.loadedFrom && !haveMoves.has(m.id)).concat(fresh.moves).sort((a,b) => a.ts-b.ts);
  fresh.fetchedDays = db.fetchedDays;
  db = fresh; setMe();
}

function lostAccess(){
  api.unsubscribe(); toast('Your access to this shop was changed by the owner.');
  enterShop();
}

/* ---------- start ---------- */
(function boot(){
  applyTheme(savedTheme());
  if (!sb || !fbAuth) { state.phase = 'setup'; return rerender(); }
  // invite links look like index.html?join=ABC123
  const code = new URLSearchParams(location.search).get('join');
  if (code) {
    state.invite = code.trim().toUpperCase();
    try { sessionStorage.setItem(JOIN_KEY, state.invite); } catch(e) {}
    history.replaceState(null, '', appUrl() + location.hash);
    state.authTab = 'signup';   // most people opening an invite link are new
  }
  rerender();
  // Firebase calls this once on load and on every sign-in / sign-out
  api.onAuth(onAuth);
})();
