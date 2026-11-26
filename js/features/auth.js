/* Sign in, create account, Google, forgot password, and the "not configured yet" screen.
   Sign-in is Firebase Authentication: it emails the reset link and hosts the page where the new password is set.
   Session changes are handled in js/app/main.js (onAuth). */

/* exactly what keeps the app from starting, so the setup screen never just repeats the general steps */
function setupProblem(){
  const C = window.BENTALOG_CONFIG;
  if (!C) return 'js/config.js didn’t load or has a mistake in it. It must start with <code>window.BENTALOG_CONFIG = {</code>, like js/config.example.js. Don’t paste Firebase’s whole code snippet into it, only the values.';
  const F = C.firebase || {}, missing = [];
  ['apiKey', 'authDomain', 'projectId', 'appId'].forEach(k => { if (!String(F[k] || '').trim()) missing.push('firebase.' + k); });
  if (!/^https:\/\/[^\s/]+$/.test(String(C.supabaseUrl || '').trim().replace(/\/+$/, ''))) missing.push('supabaseUrl');
  if (String(C.supabaseAnonKey || '').trim().length <= 20) missing.push('supabaseAnonKey');
  if (missing.length) return 'js/config.js is missing: <code>' + missing.join('</code>, <code>') + '</code>.';
  if (!window.firebase) return 'The Firebase library didn’t load. Check your internet connection, then reload.';
  if (!window.supabase) return 'The Supabase library didn’t load. Check your internet connection, then reload.';
  return '';
}

function viewSetup(){
  const why = setupProblem();
  return `<div class="screen"><div class="card setup">
    <h1 class="logo" style="font-size:34px">Benta<b>Log</b></h1>
    <h2 style="font-size:20px">Connect Firebase sign-in and Supabase</h2>
    ${why ? `<p class="note"><strong>What’s wrong:</strong> ${why}</p>` : ''}
    <ol>
      <li>Firebase (free): turn on <b>Authentication</b> (Email/Password and Google). From your web app’s config, copy only the values of <code>apiKey</code>, <code>authDomain</code>, <code>projectId</code> and <code>appId</code> into <code>firebase</code> in <code>js/config.js</code>.</li>
      <li>Supabase (free): in <b>SQL Editor</b>, run everything from <code>supabase/schema.sql</code>.</li>
      <li>Supabase: <b>Authentication → Sign In / Providers → Third-Party Auth</b>, add <b>Firebase</b> with your Firebase project ID.</li>
      <li>Supabase: <b>Project Settings → API</b>, copy the Project URL and publishable key into <code>js/config.js</code>. Reload this page.</li>
    </ol>
    <p class="note">The full guide is in <code>README.md</code>.</p>
  </div></div>`;
}

function viewAuth(){
  const t = state.authTab, invite = savedJoinCode();
  const tabs = `<div class="seg auth-tabs" role="group" aria-label="Account">
      <button data-act="authTab" data-v="login" aria-pressed="${t==='login'}">Sign in</button>
      <button data-act="authTab" data-v="signup" aria-pressed="${t==='signup'}">Create account</button>
    </div>`;
  const google = `<div class="or">or</div><button type="button" class="btn google" data-act="google">${GOOGLE_G}<span>Continue with Google</span></button>`;
  const forms = {
    login: `<form id="loginForm" class="auth-form" novalidate>
        <div><h2>Welcome back</h2><p class="muted lede">Sign in to record and review sales.</p></div>
        <p class="ok" role="status">${esc(state.authMsg)}</p>
        <label class="field">Email<input id="lEmail" type="email" autocomplete="email" autocapitalize="none" spellcheck="false"></label>
        <label class="field">Password${pwInput('lPass','current-password')}</label>
        <div style="text-align:right;margin-top:-6px"><button type="button" class="linkbtn" data-act="authTab" data-v="forgot" style="font-size:13px">Forgot password?</button></div>
        <p class="err" id="authErr" role="alert"></p>
        <button class="btn primary record" type="submit">Sign in</button>
        ${google}
      </form>`,
    signup: `<form id="signupForm" class="auth-form" novalidate>
        <div><h2>Create your account</h2><p class="muted lede">${invite ? 'Then the owner approves you and the shop opens.' : 'Then set up your shop, or join one with an invite code.'}</p></div>
        <label class="field">Full name<input id="sName" autocomplete="name" maxlength="60"></label>
        <label class="field">Email<input id="sEmail" type="email" autocomplete="email" autocapitalize="none" spellcheck="false"></label>
        <div class="row2">
          <label class="field"><span>Password <span class="hint">6+ characters</span></span>${pwInput('sPass','new-password')}</label>
          <label class="field">Confirm password${pwInput('sPass2','new-password')}</label>
        </div>
        <p class="err" id="authErr" role="alert"></p>
        <button class="btn primary record" type="submit">Create account</button>
        ${google}
        <p class="hint" style="margin:0;text-align:center">We’ll email you a link to confirm your address before you can start.</p>
      </form>`,
    forgot: `<form id="forgotForm" class="auth-form" novalidate>
        <div><h2>Reset your password</h2><p class="muted lede">We’ll email you a link to set a new one.</p></div>
        <p class="ok" role="status">${esc(state.authMsg)}</p>
        <label class="field">Email<input id="fEmail" type="email" autocomplete="email" autocapitalize="none"></label>
        <p class="err" id="authErr" role="alert"></p>
        <button class="btn primary record" type="submit">Send reset link</button>
        <p class="muted" style="margin:0;text-align:center;font-size:14px"><button type="button" class="linkbtn" data-act="authTab" data-v="login">Back to sign in</button></p>
      </form>`,
  };
  return `<div class="auth">
    <div class="auth-side">
      <h1 class="logo">Benta<b>Log</b></h1>
      <p>Sales recording & monitoring for any shop, stall or branch.</p>
      <ul class="auth-points"><li>Record every sale in a few taps</li><li>See daily totals, unpaid accounts and best sellers</li><li>Your team signs in on their own phones, synced in real time</li></ul>
    </div>
    <div class="card auth-card">${invite && t!=='forgot' ? `<p class="invite-note"><strong>You’re invited to join a shop</strong> (code <span class="mono">${esc(invite)}</span>). ${t==='signup' ? 'Create your account' : 'Sign in'} and your request goes to the owner automatically.</p>` : ''}${t==='login'||t==='signup' ? tabs : ''}${forms[t] || forms.login}</div>
  </div>`;
}

/* Two steps between signing in and the shop (see proceed() in main.js):
   verify: email accounts confirm their address first, so nobody gets in with an email they don't own;
   setpw:  Google accounts add a password, so they can also sign in with email and password. */
const gateCard = body => `<div class="screen"><div class="card auth-card" style="max-width:440px;width:100%">
    <h1 class="logo" style="font-size:30px">Benta<b>Log</b></h1>${body}</div></div>`;

function viewVerify(){
  const u = state.user || {};
  return gateCard(`<div class="auth-form">
    <div><h2>Check your email</h2>
      <p class="muted lede">We sent a confirmation link to <b>${esc(u.email)}</b>. Open it, then come back here. This page continues by itself once you’ve confirmed.</p></div>
    <p class="ok" role="status">${esc(state.authMsg)}</p>
    <p class="err" id="authErr" role="alert"></p>
    <button type="button" class="btn primary record" data-act="checkVerified">I’ve confirmed my email</button>
    <button type="button" class="btn" data-act="resendVerify">Send the link again</button>
    <p class="muted" style="margin:0;text-align:center;font-size:14px">Not in your inbox? Check Spam. Wrong email?
      <button type="button" class="linkbtn" data-act="logout">Sign out</button> and create the account again.</p>
  </div>`);
}

function viewSetPassword(){
  const u = state.user || {};
  return gateCard(`<form id="setPwForm" class="auth-form" novalidate>
    <div><h2>Set a password</h2>
      <p class="muted lede">You signed in with Google as <b>${esc(u.email)}</b>. Add a password so you can also sign in with this email and password, for example on a shared phone.</p></div>
    <input type="email" autocomplete="username" value="${esc(u.email)}" hidden>
    <div class="row2">
      <label class="field"><span>Password <span class="hint">6+ characters</span></span>${pwInput('gPass','new-password')}</label>
      <label class="field">Confirm password${pwInput('gPass2','new-password')}</label>
    </div>
    <p class="err" id="authErr" role="alert"></p>
    <button class="btn primary record" type="submit">Save password and continue</button>
    <p class="muted" style="margin:0;text-align:center;font-size:14px"><button type="button" class="linkbtn" data-act="logout">Sign out</button></p>
  </form>`);
}

/* ---------- actions ---------- */
let signingUp = false;
const authErr = m => { const e = $('#authErr'); if (e) e.textContent = m; return false; };

async function doLogin(e){
  const email = $('#lEmail').value.trim(), pw = $('#lPass').value;
  if (!isEmail(email)) return authErr('Enter your email address.');
  if (!pw) return authErr('Enter your password.');
  if (!await attempt(() => api.signIn(email, pw), {btn:e.submitter, errEl:$('#authErr'), label:'Signing in…'})) return false;
  // success continues in onAuth (main.js)
}

async function doSignup(e){
  const name = $('#sName').value.trim(), email = $('#sEmail').value.trim(), pw = $('#sPass').value, pw2 = $('#sPass2').value;
  if (name.length < 2) return authErr('Enter your full name.');
  if (!isEmail(email)) return authErr('Enter a valid email address.');
  if (pw.length < 6) return authErr('Password must be at least 6 characters.');
  if (pw !== pw2) return authErr('The two passwords don’t match.');
  let user;
  // Firebase signs the new account in before its name is saved; onAuth waits so the profile and any join request carry the name
  signingUp = true;
  const ok = await attempt(async () => { user = await api.signUp(name, email, pw); }, {btn:e.submitter, errEl:$('#authErr'), label:'Creating…'});
  signingUp = false;
  if (ok) state.user = user;
  if (!state.user) return false;
  // the account exists and is signed in (also when only the name step failed): next is confirming the email
  state.authMsg = '';
  await proceed();
  return false;
}

async function doResendVerify(el){
  if (!await attempt(() => api.sendVerification(), {btn:el, errEl:$('#authErr'), label:'Sending…'})) return false;
  state.authMsg = 'A new link is on its way to ' + state.user.email + '.';
}

async function doCheckVerified(el){
  let u;
  if (!await attempt(async () => { u = await api.refreshUser(); }, {btn:el, errEl:$('#authErr'), label:'Checking…'})) return false;
  if (!u.verified) return authErr('Not confirmed yet. Open the link in the email we sent, then try again.');
  state.user = u; state.authMsg = '';
  await proceed();
  return false;
}

async function doSetPassword(e){
  const pw = $('#gPass').value, pw2 = $('#gPass2').value;
  if (pw.length < 6) return authErr('Password must be at least 6 characters.');
  if (pw !== pw2) return authErr('The two passwords don’t match.');
  let u;
  if (!await attempt(async () => { u = await api.addPassword(pw); }, {btn:e.submitter, errEl:$('#authErr'), label:'Saving…'})) return false;
  state.user = u;
  toast('Password saved. You can now also sign in with ' + u.email + '.');
  await proceed();
  return false;
}

async function doGoogle(el){
  await attempt(() => api.google(), {btn:el, errEl:$('#authErr'), label:'Opening Google…'});
  return false; // success continues in onAuth (main.js)
}

async function doForgot(e){
  const email = $('#fEmail').value.trim();
  if (!isEmail(email)) return authErr('Enter the email you signed up with.');
  if (!await attempt(() => api.sendReset(email), {btn:e.submitter, errEl:$('#authErr'), label:'Sending…'})) return false;
  state.authMsg = `If ${email} has an account, a reset link is on its way. Check your inbox.`;
}

async function logout(){
  entering++; api.unsubscribe(); await api.signOut();   // cancels a shop that is still loading
  me = null; db = emptyDb();
  Object.assign(state, {phase:'auth', authTab:'login', authMsg:'', cart:[], modal:null, openId:null, lastId:null, view:'sell'});
  rerender();
}
