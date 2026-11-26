/* HitPay helpers shared by the hitpay and hitpay-webhook functions.
   API docs: https://docs.hitpayapp.com (Payment Requests). Requests are form-encoded and carry the shop's
   API key in the X-BUSINESS-API-KEY header. Sandbox (test) and live accounts use different hosts. */

import { createClient } from 'jsr:@supabase/supabase-js@2';

export const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });

export class Fail extends Error { constructor(public status: number, msg: string) { super(msg); } }
export const isId = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(v);
export const ok = <T>(r: { data: T; error: { message: string } | null }) => { if (r.error) throw new Fail(500, r.error.message); return r.data; };

const HOST = { live: 'https://api.hit-pay.com/v1', sandbox: 'https://api.sandbox.hit-pay.com/v1' };
export type Keys = { api_key: string; live: boolean };

/* one HitPay API call; arrays are sent as name[]=a&name[]=b, as HitPay expects */
export async function hp(k: Keys, path: string, method = 'GET', params?: Record<string, string | string[] | undefined>) {
  let body: URLSearchParams | undefined;
  if (params) {
    body = new URLSearchParams();
    for (const [name, v] of Object.entries(params)) {
      if (v == null) continue;
      if (Array.isArray(v)) v.forEach(x => body!.append(name + '[]', x)); else body.append(name, v);
    }
  }
  const res = await fetch((k.live ? HOST.live : HOST.sandbox) + path, {
    method,
    headers: { 'X-BUSINESS-API-KEY': k.api_key, 'X-Requested-With': 'XMLHttpRequest', 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const errs = data && typeof data.errors === 'object' ? Object.values(data.errors).flat().join(' ') : '';
    const detail = errs || (data && data.message) || 'HTTP ' + res.status;
    console.warn('HitPay', method, path, res.status, detail);
    const e = new Fail(res.status === 401 || res.status === 403 ? 400 : 502,
      res.status === 401 || res.status === 403 ? 'HitPay refused the API key. Connect HitPay again in Settings.' : 'HitPay: ' + detail);
    (e as any).hitpayStatus = res.status;
    throw e;
  }
  return data;
}

export async function keysOf(ws: string): Promise<Keys> {
  const { data } = await admin.from('hitpay_keys').select('api_key, live').eq('workspace_id', ws).maybeSingle();
  if (!data) throw new Fail(400, 'This shop isn’t connected to HitPay yet. An owner can connect it in Settings.');
  return data;
}

const pesos = (v: unknown) => { const n = parseFloat(String(v ?? '')); return Number.isFinite(n) ? n : null; };

/* Asks HitPay whether a sale's payment request was paid, and records the answer (pm_payment_event in schema.sql).
   The app and the webhook both use this, so a sale is only ever marked paid on HitPay's own word. Returns the sale's `pay`. */
export async function checkSale(ws: string, saleId: string) {
  const { data: s } = await admin.from('sales').select('pay').eq('id', saleId).eq('workspace_id', ws).maybeSingle();
  if (!s) throw new Fail(404, 'That sale no longer exists.');
  const pay = s.pay || {};
  if (pay.status !== 'awaiting' || !isId(pay.requestId)) return pay;
  const pr = await hp(await keysOf(ws), '/payment-requests/' + pay.requestId);
  const status = String(pr.status || '').toLowerCase();
  const payments: any[] = Array.isArray(pr.payments) ? pr.payments : [];
  const paid = payments.find(p => String(p.status).toLowerCase() === 'succeeded') || null;
  if (status === 'completed' || paid) {
    const p = paid || payments[0] || {}, amount = pesos(p.amount ?? pr.amount), fee = pesos(p.fees);
    ok(await admin.rpc('pm_payment_event', {
      p_ws: ws, p_sale: saleId, p_failed: false, p_amount: amount == null ? null : Math.round(amount * 100),
      p_payment_id: p.id || pr.id || null, p_channel: p.payment_type || (pay.mode === 'qr' ? 'qrph_netbank' : null),
      p_fee: fee, p_net: amount != null && fee != null ? Math.round((amount - fee) * 100) / 100 : null, p_error: null,
    }));
  } else if (['failed', 'expired', 'canceled', 'cancelled', 'inactive'].includes(status)) {
    const why = (payments.find(p => p.status_reason) || {}).status_reason;
    ok(await admin.rpc('pm_payment_event', {
      p_ws: ws, p_sale: saleId, p_failed: true, p_amount: null, p_payment_id: null, p_channel: null, p_fee: null, p_net: null,
      p_error: why || (status === 'expired' ? 'The payment request expired.' : 'Payment ' + status + '.'),
    }));
  }
  const { data: fresh } = await admin.from('sales').select('pay').eq('id', saleId).maybeSingle();
  return (fresh && fresh.pay) || pay;
}
