/* BentaLog server code (Supabase Edge Function): HitPay calls this when a payment request is paid or fails.
   Nothing in the notification itself is trusted: it only says which payment request to look at, and checkSale()
   asks HitPay's API (with the shop's own key) whether it was really paid. So a forged call can't mark anything paid,
   and HitPay's different notification formats (form fields with `hmac`, or JSON with a Hitpay-Signature header) all work.
   HitPay doesn't send a Supabase sign-in, so deploy it without one:
     supabase functions deploy hitpay-webhook --no-verify-jwt */

import { admin, checkSale, isId } from '../_shared/hitpay.ts';

const reply = (text: string, status = 200) => new Response(text, { status });

/* the payment request id in a notification: form fields (payment_request_id) or JSON (a payment request's id, or a charge's payment_request_id) */
function requestIds(raw: string, type: string): string[] {
  const out: unknown[] = [];
  if (type.includes('json') || raw.trim().startsWith('{')) {
    try {
      const b = JSON.parse(raw), o = b && typeof b === 'object' ? (b.data && typeof b.data === 'object' ? b.data : b) : {};
      out.push(o.payment_request_id, o.id, b.payment_request_id, b.id);
    } catch { /* not JSON */ }
  } else {
    const f = new URLSearchParams(raw);
    out.push(f.get('payment_request_id'), f.get('reference'));
  }
  return [...new Set(out.filter(isId))] as string[];
}

Deno.serve(async req => {
  if (req.method !== 'POST') return reply('POST only', 405);
  const ws = new URL(req.url).searchParams.get('ws') || '';
  if (!isId(ws)) return reply('Unknown shop', 400);
  const raw = (await req.text()).slice(0, 100000);
  for (const id of requestIds(raw, req.headers.get('content-type') || '')) {
    const { data: link } = await admin.from('hitpay_refs').select('workspace_id, sale_id').eq('id', id).maybeSingle();
    if (!link || link.workspace_id !== ws) continue;
    try { await checkSale(ws, link.sale_id); }
    catch (e) { console.error('Check failed', e); return reply('Not saved', 500); }   // HitPay tries again later
    return reply('OK');
  }
  return reply('No matching sale');   // 200, so HitPay stops retrying
});
