/* BentaLog server code (Supabase Edge Function): PayMongo payments, called by the app (js/data/api.js callServer).
   The browser never sees a PayMongo secret key: each shop connects its own PayMongo account in Settings,
   and the key is kept in the paymongo_keys table, which the security policies close to every app user.

   Actions (POST {action, ...})
     connect     owner: checks a secret key, registers the webhook, turns online payments on
     disconnect  owner: forgets the key and turns the webhook off
     charge      any active member: starts a payment for a recorded sale (QR Ph code or a payment link)
     cancel      any active member: the customer didn't pay, so void the sale and put its items back in stock
   PayMongo's own calls go to the paymongo-webhook function.

   Who is calling: the app sends the person's Firebase ID token; it's checked here against Google's public keys
   and the shop's Firebase project id (secret FIREBASE_PROJECT_ID).

   Deploy: supabase functions deploy paymongo --no-verify-jwt   (README → PayMongo) */

import { createClient } from 'jsr:@supabase/supabase-js@2';
import { createRemoteJWKSet, jwtVerify } from 'npm:jose@5';

const FIREBASE_PROJECT = Deno.env.get('FIREBASE_PROJECT_ID') || 'bentalog-c934e';
const GOOGLE_KEYS = createRemoteJWKSet(new URL('https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com'));
/* the Firebase user id from a valid, unexpired Firebase ID token for this project whose email is confirmed; null otherwise */
async function firebaseUser(token: string): Promise<string | null> {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, GOOGLE_KEYS, { issuer: 'https://securetoken.google.com/' + FIREBASE_PROJECT, audience: FIREBASE_PROJECT });
    if (payload.email_verified !== true) return null;
    return typeof payload.sub === 'string' && payload.sub ? payload.sub : null;
  } catch { return null; }
}

const API = 'https://api.paymongo.com/v1';
const MIN_AMOUNT = 2000;            // PayMongo's smallest charge, in centavos (₱20.00)
const QR_MINUTES = 30;              // a QR Ph code stays valid this long
// what a payment link offers; turn off any your PayMongo account isn't activated for
const LINK_METHODS = ['qrph', 'gcash', 'paymaya', 'card', 'grab_pay'];
const EVENTS = ['payment.paid', 'payment.failed', 'checkout_session.payment.paid'];

const URL_ = Deno.env.get('SUPABASE_URL')!;
const admin = createClient(URL_, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
class Fail extends Error { constructor(public status: number, msg: string) { super(msg); } }
const isId = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(v);

/* the caller's active membership; owner = true also needs the owner role */
async function member(userId: string, ws: unknown, owner = false) {
  if (!isId(ws)) throw new Fail(400, 'Missing shop.');
  const { data: m } = await admin.from('members').select('role, status, name').eq('workspace_id', ws).eq('user_id', userId).maybeSingle();
  if (!m || m.status !== 'active') throw new Fail(403, 'You are not an active member of this shop.');
  if (owner && m.role !== 'owner') throw new Fail(403, 'Only an owner can change this.');
  return { name: m.name || '' };
}

/* one PayMongo API call; PayMongo wraps every body as {data:{attributes}} */
async function pm(key: string, path: string, method = 'GET', attributes?: unknown) {
  const res = await fetch(API + path, {
    method,
    headers: { Authorization: 'Basic ' + btoa(key + ':'), 'Content-Type': 'application/json', Accept: 'application/json' },
    body: attributes ? JSON.stringify({ data: { attributes } }) : undefined,
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const detail = ((body.errors || []) as { detail?: string }[]).map(e => e.detail).filter(Boolean).join(' ') || 'HTTP ' + res.status;
    console.warn('PayMongo', method, path, res.status, detail);
    throw new Fail(400, res.status === 401 ? 'PayMongo refused the secret key. Connect PayMongo again in Settings.' : 'PayMongo: ' + detail);
  }
  return body.data;
}

async function keyOf(ws: string) {
  const { data } = await admin.from('paymongo_keys').select('*').eq('workspace_id', ws).maybeSingle();
  if (!data) throw new Fail(400, 'This shop isn’t connected to PayMongo yet. An owner can connect it in Settings.');
  return data;
}
/* the address PayMongo posts events to; ?ws= tells the webhook which shop's secret signs them */
const webhookUrl = (ws: string) => `${URL_}/functions/v1/paymongo-webhook?ws=${encodeURIComponent(ws)}`;
const ok = <T>(r: { data: T; error: { message: string } | null }) => { if (r.error) throw new Fail(500, r.error.message); return r.data; };

/* ---------- connect / disconnect (owners) ---------- */
async function connect(userId: string, { ws, secretKey }: Record<string, unknown>) {
  await member(userId, ws, true);
  const key = String(secretKey || '').trim();
  if (/^pk_/.test(key)) throw new Fail(400, 'That is the public key. Paste the secret key (it starts with sk_test_ or sk_live_).');
  if (!/^sk_(test|live)_[A-Za-z0-9]+$/.test(key)) throw new Fail(400, 'Paste the secret key from PayMongo → Developers → API keys. It starts with sk_test_ or sk_live_.');
  const live = key.startsWith('sk_live_'), url = webhookUrl(ws as string);

  // listing webhooks also proves the key works; reuse ours if it's already registered
  const hooks = await pm(key, '/webhooks');
  let hook = (hooks || []).find((h: any) => h.attributes.url === url);
  if (!hook) hook = await pm(key, '/webhooks', 'POST', { url, events: EVENTS });
  else {
    if (hook.attributes.status !== 'enabled') hook = await pm(key, `/webhooks/${hook.id}/enable`, 'POST');
    if (EVENTS.some(e => !(hook.attributes.events || []).includes(e))) hook = await pm(key, `/webhooks/${hook.id}`, 'PUT', { url, events: EVENTS });
  }
  if (!hook.attributes.secret_key) throw new Fail(500, 'PayMongo didn’t return the webhook’s signing secret. Try again.');

  const t = Date.now();
  ok(await admin.from('paymongo_keys').upsert({ workspace_id: ws, secret_key: key, live, webhook_id: hook.id, webhook_secret: hook.attributes.secret_key, connected_by: userId, connected_at: t }));
  ok(await admin.from('workspaces').update({ paymongo: { connected: true, live, since: t } }).eq('id', ws));
  // a ready-to-use payment method, unless the shop already has one
  const { data: methods } = await admin.from('payment_methods').select('id').eq('workspace_id', ws).eq('kind', 'online').limit(1);
  const addedMethod = !methods || !methods.length;
  if (addedMethod) ok(await admin.from('payment_methods').insert({ workspace_id: ws, name: 'QR Ph (PayMongo)', kind: 'online', active: true, created_at: t }));
  return { live, addedMethod };
}

async function disconnect(userId: string, { ws }: Record<string, unknown>) {
  await member(userId, ws, true);
  const { data: k } = await admin.from('paymongo_keys').select('*').eq('workspace_id', ws).maybeSingle();
  if (k) await pm(k.secret_key, `/webhooks/${k.webhook_id}/disable`, 'POST').catch(e => console.warn('Webhook not disabled', e.message));
  ok(await admin.from('paymongo_keys').delete().eq('workspace_id', ws));
  ok(await admin.from('workspaces').update({ paymongo: null }).eq('id', ws));
  return { ok: true };
}

/* ---------- charge a recorded sale ---------- */
/* mode 'qr': a QR Ph code shown on the screen; any GCash, Maya or bank app pays it.
   mode 'link': a PayMongo checkout page (QR Ph, GCash, Maya, card…) to send to the customer. */
async function charge(userId: string, { ws, saleId, mode = 'qr' }: Record<string, unknown>) {
  const who = await member(userId, ws);
  if (!isId(saleId) || !['qr', 'link'].includes(mode as string)) throw new Fail(400, 'Missing sale.');
  const { secret_key: secretKey } = await keyOf(ws as string);
  const { data: s } = await admin.from('sales').select('*').eq('id', saleId).eq('workspace_id', ws).maybeSingle();
  if (!s) throw new Fail(404, 'That sale no longer exists.');
  if (s.voided) throw new Fail(400, 'This sale was voided.');
  const { data: m } = await admin.from('payment_methods').select('kind').eq('id', s.method_id).maybeSingle();
  if (!m || m.kind !== 'online') throw new Fail(400, 'This sale isn’t paid online.');
  const old = s.pay || {};
  if (old.status === 'paid') throw new Fail(400, 'This sale is already paid.');
  // asking again for the same thing gives back the code or link that's still valid
  if (old.status === 'awaiting' && old.mode === mode && (old.qr || old.url) && (!old.expiresAt || old.expiresAt > Date.now() + 60000)) return { pay: old };

  const amount = Math.round(+s.total * 100), receiptNo = s.receipt_no;
  if (!(amount >= MIN_AMOUNT)) throw new Fail(400, 'PayMongo can only charge ₱20.00 or more.');
  const { data: w } = await admin.from('workspaces').select('name').eq('id', ws).maybeSingle();
  const description = `${(w && w.name) || 'BentaLog'} · ${receiptNo}`, metadata = { ws, saleId, receiptNo };
  const t = Date.now();
  let pay;
  if (mode === 'qr') {
    const intent = await pm(secretKey, '/payment_intents', 'POST', { amount, currency: 'PHP', payment_method_allowed: ['qrph'], description, metadata });
    const method = await pm(secretKey, '/payment_methods', 'POST', { type: 'qrph' });
    const attached = await pm(secretKey, `/payment_intents/${intent.id}/attach`, 'POST', { payment_method: method.id });
    const code = ((attached.attributes || {}).next_action || {}).code || {};
    if (!code.image_url) throw new Fail(500, 'PayMongo didn’t return a QR code. Check that QR Ph is turned on for your PayMongo account.');
    pay = { provider: 'paymongo', mode, status: 'awaiting', intentId: intent.id, sessionId: null, qr: code.image_url, url: null,
      expiresAt: t + QR_MINUTES * 60000, startedTs: t, startedBy: who.name };
  } else {
    const session = await pm(secretKey, '/checkout_sessions', 'POST', {
      line_items: [{ name: 'Receipt ' + receiptNo, amount, currency: 'PHP', quantity: 1 }],
      payment_method_types: LINK_METHODS, description, reference_number: receiptNo,
      send_email_receipt: false, show_description: true, show_line_items: true, metadata,
    });
    pay = { provider: 'paymongo', mode, status: 'awaiting', intentId: ((session.attributes || {}).payment_intent || {}).id || null,
      sessionId: session.id, qr: null, url: session.attributes.checkout_url, expiresAt: null, startedTs: t, startedBy: who.name };
  }
  const refs = [pay.intentId, pay.sessionId].filter(Boolean).map(id => ({ id, workspace_id: ws, sale_id: saleId, created_at: t }));
  if (refs.length) ok(await admin.from('paymongo_refs').upsert(refs));
  ok(await admin.from('sales').update({ pay }).eq('id', saleId));
  return { pay };
}

/* ---------- customer didn't pay: void the sale ---------- */
async function cancel(userId: string, { ws, saleId }: Record<string, unknown>) {
  const who = await member(userId, ws);
  if (!isId(saleId)) throw new Fail(400, 'Missing sale.');
  const { data: old, error } = await admin.rpc('pm_cancel_sale', { p_ws: ws, p_sale: saleId, p_by: who.name });
  if (error) throw new Fail(400, error.message);
  // a payment link stops working; a QR Ph code simply runs out
  if (old && old.sessionId) {
    const k = await keyOf(ws as string).catch(() => null);
    if (k) await pm(k.secret_key, `/checkout_sessions/${old.sessionId}/expire`, 'POST').catch(e => console.warn('Link not expired', e.message));
  }
  return { ok: true };
}

const ACTIONS: Record<string, (userId: string, body: Record<string, unknown>) => Promise<unknown>> = { connect, disconnect, charge, cancel };

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405);
  try {
    const userId = await firebaseUser((req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, ''));
    if (!userId) throw new Fail(401, 'You need to sign in first.');
    const body = await req.json().catch(() => ({}));
    const run = ACTIONS[body.action];
    if (!run) throw new Fail(400, 'Unknown action.');
    return json(await run(userId, body));
  } catch (e) {
    const status = e instanceof Fail ? e.status : 500;
    if (status === 500) console.error(e);
    return json({ error: e instanceof Fail ? e.message : 'The payment server had a problem. Try again.' }, status);
  }
});
