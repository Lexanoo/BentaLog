/* BentaLog server code (Supabase Edge Function): online payments through HitPay, called by the app (js/data/api.js callServer).
   The browser never sees the HitPay API key: an owner connects the shop's HitPay account in Settings,
   and the key is kept in the hitpay_keys table, which the security policies close to every app user.

   Actions (POST {action, ...})
     connect     owner: checks the API key (live or sandbox), turns online payments on
     disconnect  owner: forgets the key
     charge      any active member: starts a payment for a recorded sale (QR Ph code on screen, or a payment link)
     check       any active member: asks HitPay whether the sale was paid (the payment screen does this every few seconds)
     cancel      any active member: the customer didn't pay, so void the sale and put its items back in stock
   HitPay's own notifications go to the hitpay-webhook function.

   Who is calling: the app sends the person's Firebase ID token; it's checked here against Google's public keys
   and the shop's Firebase project id (secret FIREBASE_PROJECT_ID).

   Deploy: supabase functions deploy hitpay --no-verify-jwt   (README → Online payments) */

import { createRemoteJWKSet, jwtVerify } from 'npm:jose@5';
import QRCode from 'npm:qrcode@1.5.4';
import { admin, checkSale, Fail, hp, isId, keysOf, ok, type Keys } from '../_shared/hitpay.ts';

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

const MIN_AMOUNT = 1;               // pesos; HitPay refuses tiny amounts
const QR_METHOD = 'qrph_netbank';   // HitPay's QR Ph (InstaPay): GCash, Maya and bank apps all scan it

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

/* the caller's active membership; owner = true also needs the owner role */
async function member(userId: string, ws: unknown, owner = false) {
  if (!isId(ws)) throw new Fail(400, 'Missing shop.');
  const { data: m } = await admin.from('members').select('role, status, name').eq('workspace_id', ws).eq('user_id', userId).maybeSingle();
  if (!m || m.status !== 'active') throw new Fail(403, 'You are not an active member of this shop.');
  if (owner && m.role !== 'owner') throw new Fail(403, 'Only an owner can change this.');
  return { name: m.name || '' };
}

/* the address HitPay notifies; ?ws= says which shop */
export const webhookUrl = (ws: string) => `${Deno.env.get('SUPABASE_URL')}/functions/v1/hitpay-webhook?ws=${encodeURIComponent(ws)}`;

/* ---------- connect / disconnect (owners) ---------- */
/* A key belongs to either a live or a sandbox account. Looking up a payment request that can't exist tells them apart:
   "not found" means the key works on that host, "unauthorized" means it doesn't. */
async function whichHost(apiKey: string): Promise<boolean | null> {
  for (const live of [true, false]) {
    try { await hp({ api_key: apiKey, live }, '/payment-requests/00000000-0000-0000-0000-000000000000'); return live; }
    catch (e) { const st = (e as any).hitpayStatus; if (st && st !== 401 && st !== 403) return live; }
  }
  return null;
}

async function connect(userId: string, { ws, apiKey }: Record<string, unknown>) {
  await member(userId, ws, true);
  const key = String(apiKey || '').trim();
  if (!/^[A-Za-z0-9._-]{20,200}$/.test(key)) throw new Fail(400, 'Paste the API key from HitPay → Settings → API Keys (a long code with no spaces).');
  const live = await whichHost(key);
  if (live === null) throw new Fail(400, 'HitPay didn’t accept that API key. Copy it again from HitPay → Settings → API Keys.');
  const t = Date.now();
  ok(await admin.from('hitpay_keys').upsert({ workspace_id: ws, api_key: key, live, connected_by: userId, connected_at: t }));
  ok(await admin.from('workspaces').update({ hitpay: { connected: true, live, since: t } }).eq('id', ws));
  // a ready-to-use payment method, unless the shop already has one
  const { data: methods } = await admin.from('payment_methods').select('id').eq('workspace_id', ws).eq('kind', 'online').limit(1);
  const addedMethod = !methods || !methods.length;
  if (addedMethod) ok(await admin.from('payment_methods').insert({ workspace_id: ws, name: 'QR Ph (HitPay)', kind: 'online', active: true, created_at: t }));
  return { live, addedMethod, webhook: webhookUrl(ws as string) };
}

async function disconnect(userId: string, { ws }: Record<string, unknown>) {
  await member(userId, ws, true);
  ok(await admin.from('hitpay_keys').delete().eq('workspace_id', ws));
  ok(await admin.from('workspaces').update({ hitpay: null }).eq('id', ws));
  return { ok: true };
}

/* ---------- charge a recorded sale ---------- */
/* mode 'qr': a QR Ph code shown on the screen; any GCash, Maya or bank app pays it.
   mode 'link': HitPay's checkout page (every method the shop turned on in HitPay) to send to the customer. */
async function charge(userId: string, { ws, saleId, mode = 'qr' }: Record<string, unknown>) {
  const who = await member(userId, ws);
  if (!isId(saleId) || !['qr', 'link'].includes(mode as string)) throw new Fail(400, 'Missing sale.');
  const keys = await keysOf(ws as string);
  const { data: s } = await admin.from('sales').select('*').eq('id', saleId).eq('workspace_id', ws).maybeSingle();
  if (!s) throw new Fail(404, 'That sale no longer exists.');
  if (s.voided) throw new Fail(400, 'This sale was voided.');
  const { data: m } = await admin.from('payment_methods').select('kind').eq('id', s.method_id).maybeSingle();
  if (!m || m.kind !== 'online') throw new Fail(400, 'This sale isn’t paid online.');
  const old = s.pay || {};
  if (old.status === 'paid') throw new Fail(400, 'This sale is already paid.');
  // asking again for the same thing gives back the code or link already made
  if (old.status === 'awaiting' && old.provider === 'hitpay' && old.mode === mode && (old.qr || old.url)) return { pay: old };

  const total = Math.round(+s.total * 100) / 100;
  if (!(total >= MIN_AMOUNT)) throw new Fail(400, 'Online payments need ₱1.00 or more.');
  const { data: w } = await admin.from('workspaces').select('name').eq('id', ws).maybeSingle();
  const params: Record<string, string | string[] | undefined> = {
    amount: total.toFixed(2), currency: 'PHP', reference_number: s.receipt_no,
    purpose: `${(w && w.name) || 'BentaLog'} · ${s.receipt_no}`.slice(0, 255),
    webhook: webhookUrl(ws as string),
  };
  if (mode === 'qr') { params['payment_methods'] = [QR_METHOD]; params.generate_qr = 'true'; }
  const create = (p: typeof params) => hp(keys, '/payment-requests', 'POST', p);
  let pr;
  try { pr = await create(params); }
  catch (e) {
    // HitPay is retiring the per-request webhook; without it the payment screen still checks HitPay by itself
    if (!/webhook/i.test((e as Error).message)) throw e;
    delete params.webhook; pr = await create(params);
  }
  if (!isId(pr.id)) throw new Fail(502, 'HitPay didn’t return a payment request. Try again.');

  const t = Date.now();
  let qr: string | null = null;
  if (mode === 'qr') {
    const code = pr.qr_code_data && (pr.qr_code_data.qr_code || pr.qr_code_data.qr_code_url);
    if (!code) throw new Fail(502, 'HitPay didn’t return a QR code. In HitPay, turn on QRPH under Settings → Payment Methods, or use a payment link.');
    const svg = await QRCode.toString(String(code), { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
    qr = 'data:image/svg+xml;base64,' + btoa(svg);
  }
  const pay = { provider: 'hitpay', mode, status: 'awaiting', requestId: pr.id, qr, url: mode === 'link' ? pr.url : null,
    expiresAt: null, startedTs: t, startedBy: who.name };
  ok(await admin.from('hitpay_refs').upsert({ id: pr.id, workspace_id: ws, sale_id: saleId, created_at: t }));
  ok(await admin.from('sales').update({ pay }).eq('id', saleId));
  // the request made for the other mode (if any) shouldn't be payable any more
  if (old.provider === 'hitpay' && isId(old.requestId) && old.requestId !== pr.id && old.status !== 'paid')
    await hp(keys, '/payment-requests/' + old.requestId, 'DELETE').catch(e => console.warn('Old request not removed', e.message));
  return { pay };
}

async function check(userId: string, { ws, saleId }: Record<string, unknown>) {
  await member(userId, ws);
  if (!isId(saleId)) throw new Fail(400, 'Missing sale.');
  return { pay: await checkSale(ws as string, saleId) };
}

/* ---------- customer didn't pay: void the sale ---------- */
async function cancel(userId: string, { ws, saleId }: Record<string, unknown>) {
  const who = await member(userId, ws);
  if (!isId(saleId)) throw new Fail(400, 'Missing sale.');
  // paid at the last moment? then it must not be voided here
  await checkSale(ws as string, saleId).catch(e => console.warn('Status check before cancel failed', e.message));
  const { data: old, error } = await admin.rpc('pm_cancel_sale', { p_ws: ws, p_sale: saleId, p_by: who.name });
  if (error) throw new Fail(400, error.message);
  if (old && isId(old.requestId)) {
    const k: Keys | null = await keysOf(ws as string).catch(() => null);
    if (k) await hp(k, '/payment-requests/' + old.requestId, 'DELETE').catch(e => console.warn('Request not removed', e.message));
  }
  return { ok: true };
}

const ACTIONS: Record<string, (userId: string, body: Record<string, unknown>) => Promise<unknown>> = { connect, disconnect, charge, check, cancel };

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
