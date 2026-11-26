/* Formatting, number inputs and small UI helpers shared by every screen. */

const $ = s => document.querySelector(s);
const esc = s => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
/* the shop's settings (currency, number format...) */
const cfg = () => db.settings;
const loc = () => cfg().locale || undefined;
const money = n => cfg().currency + (+n).toLocaleString(loc(),{minimumFractionDigits:2,maximumFractionDigits:2});
const money0 = n => Number.isInteger(+n) ? cfg().currency + (+n).toLocaleString(loc()) : money(n);
const moneyShort = n => n >= 1e6 ? cfg().currency + (n/1e6).toLocaleString(loc(),{maximumFractionDigits:1}) + 'M'
  : n >= 1000 ? cfg().currency + (n/1000).toLocaleString(loc(),{maximumFractionDigits:1}) + 'k' : cfg().currency + Math.round(n);
const r2 = n => Math.round(n*100)/100;
const pad = (n,l=2) => String(n).padStart(l,'0');
const dayKey = ts => { const d = new Date(ts); return d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate()); };
const todayKey = () => dayKey(Date.now());
const shiftDay = (key, n) => { const d = new Date(key+'T12:00'); d.setDate(d.getDate()+n); return dayKey(d); };
const fmtTime = ts => new Date(ts).toLocaleTimeString(loc(),{hour:'numeric',minute:'2-digit'});
const fmtDate = key => new Date(key+'T12:00').toLocaleDateString(loc(),{weekday:'short',month:'short',day:'numeric'});
const fmtQty = (q,u) => (+q).toLocaleString(loc(),{maximumFractionDigits:2}) + ' ' + u + (q!==1 && !MEASURES.includes(u) && !/s$/.test(u) && u.length>1 ? 's' : '');
/* number inputs: thousands separators while typing, in the business's number format */
function seps(){
  const parts = new Intl.NumberFormat(loc()).formatToParts(1234567.5);
  return {g:(parts.find(x=>x.type==='group')||{value:','}).value, d:(parts.find(x=>x.type==='decimal')||{value:'.'}).value};
}
const groupInt = (i, g) => i.replace(/\B(?=(\d{3})+(?!\d))/g, g);
/* reads a formatted input value ("100,000.50") back into a number; '' gives NaN */
function num(v){
  const s = String(v ?? '').trim(); if (!s) return NaN;
  const {g,d} = seps();
  return parseFloat(s.split(g).join('').split(d).join('.').replace(/[^\d.-]/g,''));
}
/* a number as an input would show it, e.g. 100000 -> "100,000" */
const fmtNum = n => { if (n==='' || n==null || isNaN(n)) return ''; const {g,d} = seps(), [i,f] = String(r2(+n)).split('.'); return groupInt(i,g) + (f ? d+f : ''); };
function fmtNumInput(el, keepCaret){
  const {g,d} = seps(), raw = el.value, max = +(el.dataset.num || 2);
  const isDec = ch => ch===d || (ch==='.' && g!=='.');
  const pos = keepCaret ? el.selectionStart : raw.length;
  let before = 0; for (let k = 0; k < pos; k++) if (/\d/.test(raw[k]) || isDec(raw[k])) before++;
  let i = '', f = null;
  for (const ch of raw) {
    if (/\d/.test(ch)) { if (f===null) i += ch; else if (f.length < max) f += ch; }
    else if (isDec(ch) && f===null && max > 0) f = '';
  }
  i = i.replace(/^0+(?=\d)/, ''); if (i==='' && f!==null) i = '0';
  const out = groupInt(i, g) + (f!==null ? d + f : '');
  if (out===raw) return;
  el.value = out;
  if (keepCaret && document.activeElement===el) {
    let c = 0, k = 0; while (k < out.length && c < before) { if (/\d/.test(out[k]) || out[k]===d) c++; k++; }
    el.setSelectionRange(k, k);
  }
}
const formatAll = () => document.querySelectorAll('input[data-num]').forEach(el => fmtNumInput(el, false));

/* ---------- small UI helpers ---------- */
const initials = n => String(n||'?').trim().split(/\s+/).map(w=>w[0]).slice(0,2).join('').toUpperCase();
const fmtWhen = ts => ts ? new Date(ts).toLocaleString(loc(),{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}) : 'Never';
const isEmail = s => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);
const avatarHtml = (name, url) => url ? `<span class="avatar"><img src="${esc(url)}" alt="" referrerpolicy="no-referrer"></span>` : `<span class="avatar">${esc(initials(name))}</span>`;
const pwInput = (id, ac) => `<span class="pw"><input id="${id}" type="password" autocomplete="${ac}"><button type="button" class="pw-toggle" data-act="pwToggle" aria-pressed="false">Show</button></span>`;
const icon = name => `<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ''}</svg>`;
const plural = (n, word, many) => n + ' ' + (n===1 ? word : many || word + 's');
const fmtInt = n => Math.round(+n).toLocaleString(loc());
const fmtPct = (f, digits=0) => (f*100).toLocaleString(loc(), {maximumFractionDigits:digits}) + '%';
const fmtRange = (from, to) => from===to ? fmtDate(from) : fmtDate(from) + ' – ' + fmtDate(to);
/* "▲ 12%" / "▼ 4%" against an earlier figure; nothing to compare with gives '' */
function delta(cur, prev, label){
  if (!prev || !isFinite(cur / prev)) return '';
  const f = cur / prev - 1, flat = Math.abs(f) < .005;
  return `<span class="delta ${flat ? '' : f > 0 ? 'up' : 'down'}" title="${esc(label || 'Compared with the previous period')}">${flat ? '±0%' : (f > 0 ? '▲ ' : '▼ ') + fmtPct(Math.abs(f), Math.abs(f) < .1 ? 1 : 0)}</span>`;
}

/* ---------- theme: follows the device unless someone picks light or dark (kept on this device) ---------- */
const THEME_KEY = 'bentalog-theme';
const savedTheme = () => { try { return localStorage.getItem(THEME_KEY) || 'auto'; } catch(e) { return 'auto'; } };
function applyTheme(t){ const r = document.documentElement; if (t==='light' || t==='dark') r.dataset.theme = t; else delete r.dataset.theme; }
const isDark = () => document.documentElement.dataset.theme==='dark' || (!document.documentElement.dataset.theme && matchMedia('(prefers-color-scheme: dark)').matches);
function setTheme(t){
  try { localStorage.setItem(THEME_KEY, t); } catch(e) {}
  // the new colours sweep in as a cross-fade where the browser supports view transitions
  if (document.startViewTransition && !matchMedia('(prefers-reduced-motion: reduce)').matches) document.startViewTransition(() => applyTheme(t));
  else applyTheme(t);
}

/* ---------- files: CSV for spreadsheets (Excel, Google Sheets) ---------- */
function downloadCsv(name, rows){
  const cell = v => {
    if (v==null) return '';
    if (typeof v==='number') return String(v);
    const s = /^[=+\-@\t\r]/.test(v) ? "'" + v : String(v);   // text starting with = + - @ would run as a formula
    return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  // BOM so Excel reads the currency symbol and accents correctly
  const blob = new Blob(['﻿' + rows.map(r => r.map(cell).join(',')).join('\r\n')], {type:'text/csv;charset=utf-8'});
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

let toastT, undoFn = null;
/* short message at the bottom; pass a function as `undo` to show an Undo button for 6 seconds */
function toast(msg, undo){
  const t = $('#toast'); undoFn = undo || null;
  t.innerHTML = '<span>' + esc(msg) + '</span>' + (undo ? '<button class="toast-undo" data-act="undo">Undo</button>' : '');
  // slides up, then away (styles: .toast.show); hidden only once the slide-out has finished
  clearTimeout(toastT);
  t.hidden = false; t.classList.remove('show'); void t.offsetWidth; t.classList.add('show');
  toastT = setTimeout(() => { t.classList.remove('show'); undoFn = null; toastT = setTimeout(() => { t.hidden = true; }, 350); }, undo ? 6000 : 3200);
}

/* first tap changes the button to "Tap again to …"; returns true on the second tap */
function arm(el){
  if (el.dataset.armed) return true;
  el.dataset.armed = '1'; el.classList.add('danger'); el.textContent = el.dataset.confirm || 'Tap again to confirm';
  return false;
}

/* Runs a database call with a "Saving…" button and shows any error.
   Returns true if it worked, false if it failed (the error is already shown). */
async function attempt(fn, {btn, errEl, label='Saving…'} = {}){
  const old = btn && btn.textContent;
  if (btn) { btn.disabled = true; btn.textContent = label; }
  if (errEl) errEl.textContent = '';
  try { await fn(); return true; }
  catch (e) {
    console.error(e);
    const m = friendly(e);
    if (errEl && errEl.isConnected) errEl.textContent = m; else toast(m);
    return false;
  }
  finally { if (btn && btn.isConnected) { btn.disabled = false; btn.textContent = old; } }
}

/* Firebase sign-in / Supabase / network errors -> sentences people can act on.
   Messages the database raises itself (supabase/schema.sql: "Only 3 pcs of Rice left in stock.") are already plain and pass through. */
const FRIENDLY = [
  [/auth\/(invalid-credential|invalid-login-credentials|wrong-password|user-not-found)/i, 'Email or password is incorrect. If you signed up with Google, use Continue with Google.'],
  [/auth\/(email-already-in-use|credential-already-in-use)/i, 'An account with this email already exists. Sign in instead (with Google if you signed up that way).'],
  [/auth\/(popup-closed-by-user|cancelled-popup-request)/i, 'The Google window was closed before finishing. Try again.'],
  [/auth\/user-mismatch/i, 'Choose the same Google account you signed in with.'],
  [/auth\/account-exists-with-different-credential/i, 'This email already signs in another way. Use email and password, or the method you used before.'],
  [/auth\/invalid-email/i, 'Enter a valid email address.'],
  [/auth\/weak-password/i, 'Password must be at least 6 characters.'],
  [/auth\/requires-recent-login/i, 'For your security, sign out and sign in again, then change your password.'],
  [/auth\/user-disabled/i, 'This account has been turned off. Contact the app owner.'],
  [/auth\/operation-not-allowed/i, 'This sign-in method is not turned on yet. In Firebase, open Authentication → Sign-in method.'],
  [/auth\/unauthorized-domain/i, 'This web address can’t sign in yet. In Firebase, add it under Authentication → Settings → Authorized domains.'],
  [/auth\/popup-blocked/i, 'Your browser blocked the Google window. Allow popups for this site and try again.'],
  [/auth\/too-many-requests|rate limit|too many requests/i, 'Too many attempts. Wait a minute and try again.'],
  [/auth\/network-request-failed|failed to fetch|networkerror|load failed|network request failed|fetch failed/i, 'Can’t reach the server. Check your internet connection and try again.'],
  [/auth\/(id-token-expired|user-token-expired)|jwt expired/i, 'Your session expired. Sign in again.'],
  // Supabase refuses the Firebase token: Firebase isn't added under Third-Party Auth, or a different Firebase project is
  [/Unregistered .*issuer|JWSError|no suitable key|wrong key type|invalid jwt|PGRST30[0-9]|JWT issued at future|invalid issuer|invalid audience/i, 'Supabase doesn’t accept this sign-in yet. In Supabase, add Firebase under Authentication → Third-Party Auth (see README).'],
  [/bucket not found/i, 'Photo storage isn’t set up yet. Run supabase/schema.sql again (README → Product photos).'],
  [/exceeded the maximum allowed size|payload too large/i, 'That photo is too large. Choose a smaller one.'],
  [/mime type .* is not supported/i, 'Choose a picture file, like a JPG, PNG or WebP.'],
  [/could not find the (function|table)|relation .* does not exist|schema cache/i, 'The database isn’t set up yet. Run supabase/schema.sql in the Supabase SQL Editor (see README).'],
  [/violates row-level security|permission denied for|permission-denied|insufficient permissions/i, 'You don’t have permission to do that. Only owners can change this.'],
  [/violates check constraint "\w*unit\w*"/i, 'Use letters and numbers for the unit, such as pc or kg.'],
  [/violates check constraint/i, 'Something in that entry isn’t allowed (too long, negative or the wrong kind of value). Check it and try again.'],
  [/violates foreign key constraint/i, 'That’s still used elsewhere (for example in past sales), so it can’t be removed.'],
];
function friendly(e){
  const m = (e && ((e.code ? e.code + ' ' : '') + (e.message || ''))) || String(e);
  // an owner being refused is a setup problem, not a missing role: show what refused it and why
  if (/violates row-level security|permission denied for|permission-denied|insufficient permissions/i.test(m) && typeof isOwner==='function' && isOwner()) {
    const where = e && e.name==='StorageApiError' ? 'photo storage' : 'the database';
    return `Supabase refused this change in ${where}: ${String((e && e.message) || m).slice(0, 160)}`;
  }
  for (const [re, text] of FRIENDLY) if (re.test(m)) return text;
  return (e && e.message) || m;
}
