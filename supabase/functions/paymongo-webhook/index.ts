/* BentaLog server code (Supabase Edge Function): PayMongo calls this when a payment succeeds or fails,
   and the sale is marked paid on every phone (pm_payment_event in supabase/schema.sql).
   Every call must carry PayMongo's signature, made with the shop's webhook secret; anything else is refused.
   PayMongo doesn't send a Supabase sign-in, so deploy it without one:
     supabase functions deploy paymongo-webhook --no-verify-jwt */

import { createClient } from 'jsr:@supabase/supabase-js@2';

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
const isId = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(v);
const reply = (text: string, status = 200) => new Response(text, { status });

/* Paymongo-Signature: t=<unix>,te=<test signature>,li=<live signature>; signature = HMAC-SHA256(secret, `${t}.${raw body}`) */
async function signed(header: string | null, raw: string, secret: string, live: boolean) {
  const parts = Object.fromEntries(String(header || '').split(',').map(p => p.split('=').map(x => x.trim())));
  const given = live ? parts.li : parts.te;
  if (!parts.t || !given) return false;
  if (Math.abs(Date.now() / 1000 - +parts.t) > 60 * 60 * 24) return false;   // stale replay
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(parts.t + '.' + raw)));
  const want = [...sig].map(b => b.toString(16).padStart(2, '0')).join('');
  if (want.length !== given.length) return false;
  let diff = 0;   // compare in constant time
  for (let i = 0; i < want.length; i++) diff |= want.charCodeAt(i) ^ given.charCodeAt(i);
  return diff === 0;
}

Deno.serve(async req => {
  if (req.method !== 'POST') return reply('POST only', 405);
  const ws = new URL(req.url).searchParams.get('ws') || '';
  if (!isId(ws)) return reply('Unknown shop', 400);
  const { data: k } = await admin.from('paymongo_keys').select('webhook_secret, live').eq('workspace_id', ws).maybeSingle();
  if (!k) return reply('Shop not connected');   // 200 so PayMongo stops retrying
  const raw = await req.text();
  if (!(await signed(req.headers.get('Paymongo-Signature'), raw, k.webhook_secret, k.live))) return reply('Bad signature', 401);

  let body: any; try { body = JSON.parse(raw); } catch { return reply('Bad body', 400); }
  const ev = ((body || {}).data || {}).attributes || {}, obj = ev.data || {}, a = obj.attributes || {};
  let payment: any, ids: string[];
  if (ev.type === 'payment.paid' || ev.type === 'payment.failed') { payment = obj; ids = [a.payment_intent_id]; }
  else if (ev.type === 'checkout_session.payment.paid') { payment = (a.payments || [])[0] || {}; ids = [obj.id, (a.payment_intent || {}).id]; }
  else return reply('Ignored');

  let link: { workspace_id: string; sale_id: string } | null = null;
  for (const id of ids.filter(isId)) {
    const { data } = await admin.from('paymongo_refs').select('workspace_id, sale_id').eq('id', id).maybeSingle();
    if (data) { link = data; break; }
  }
  if (!link || link.workspace_id !== ws) return reply('No matching sale');

  const pa = payment.attributes || {}, failed = ev.type === 'payment.failed';
  const { error } = await admin.rpc('pm_payment_event', {
    p_ws: ws, p_sale: link.sale_id, p_failed: failed, p_amount: pa.amount ?? null, p_payment_id: payment.id || null,
    p_channel: (pa.source || {}).type || pa.payment_method_used || 'qrph',
    p_fee: pa.fee != null ? pa.fee / 100 : null, p_net: pa.net_amount != null ? pa.net_amount / 100 : null,
    p_error: failed ? ((pa.last_payment_error || {}).message || pa.status || 'Payment failed') : null,
  });
  if (error) { console.error(error); return reply('Not saved', 500); }   // PayMongo retries
  return reply('OK');
});
