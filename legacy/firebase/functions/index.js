/* BentaLog server code (Firebase Cloud Functions): PayMongo payments.
   The browser never sees a PayMongo secret key. Each shop connects its own PayMongo account in Settings;
   the key is kept in paymongo/{ws}, a collection the security rules close to every app user.

   Functions
     paymongoConnect     owner: checks a secret key, registers the webhook, turns online payments on
     paymongoDisconnect  owner: forgets the key and turns the webhook off
     paymongoCharge      any active member: starts a payment for a recorded sale (QR Ph code or a payment link)
     paymongoCancel      any active member: the customer didn't pay, so void the sale and put its items back in stock
     paymongoWebhook     PayMongo calls this when a payment succeeds or fails; marks the sale paid

   Firestore (written here only, with admin rights)
     paymongo/{ws}                    secretKey, live, webhookId, webhookSecret, connectedBy, connectedAt
     paymongoRefs/{intentOrSessionId} ws, saleId            (webhook -> sale lookup)
     workspaces/{ws}.paymongo         {connected, live, since}  (what the app shows; no secrets)
     workspaces/{ws}/sales/{id}.pay   {provider, mode, status, intentId, sessionId, qr, url, expiresAt,
                                       paidTs, paymentId, channel, fee, net, afterVoid}  */

const {onCall, onRequest, HttpsError} = require('firebase-functions/v2/https');
const {initializeApp} = require('firebase-admin/app');
const {getFirestore, FieldValue} = require('firebase-admin/firestore');
const crypto = require('crypto');

initializeApp();
const fdb = getFirestore();

const REGION = 'asia-southeast1';   // Singapore, closest to the Philippines; js/config.js functionsRegion must match
// maxInstances caps how many copies can run at once, so a flood of requests can't run up the bill
const OPTS = {region: REGION, maxInstances: 10};
const API = 'https://api.paymongo.com/v1';
const MIN_AMOUNT = 2000;            // PayMongo's smallest charge, in centavos (₱20.00)
const QR_MINUTES = 30;              // a QR Ph code stays valid this long
// what a payment link offers; turn off any your PayMongo account isn't activated for
const LINK_METHODS = ['qrph', 'gcash', 'paymaya', 'card', 'grab_pay'];
const EVENTS = ['payment.paid', 'payment.failed', 'checkout_session.payment.paid'];

/* ---------- helpers ---------- */
const ws$ = ws => fdb.collection('workspaces').doc(ws);
const isId = v => typeof v==='string' && /^[A-Za-z0-9_-]{1,128}$/.test(v);

/* the caller's active membership; owner:true also needs the owner role */
async function member(req, ws, {owner = false} = {}){
  if (!req.auth) throw new HttpsError('unauthenticated', 'You need to sign in first.');
  if (!isId(ws)) throw new HttpsError('invalid-argument', 'Missing shop.');
  const m = await ws$(ws).collection('members').doc(req.auth.uid).get();
  if (!m.exists || m.get('status')!=='active') throw new HttpsError('permission-denied', 'You are not an active member of this shop.');
  if (owner && m.get('role')!=='owner') throw new HttpsError('permission-denied', 'Only an owner can change this.');
  return {uid: req.auth.uid, name: m.get('name') || ''};
}

/* one PayMongo API call; PayMongo wraps every body as {data:{attributes}} */
async function pm(key, path, method = 'GET', attributes){
  const res = await fetch(API + path, {
    method,
    headers: {Authorization: 'Basic ' + Buffer.from(key + ':').toString('base64'), 'Content-Type': 'application/json', Accept: 'application/json'},
    body: attributes ? JSON.stringify({data: {attributes}}) : undefined,
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const detail = (body.errors || []).map(e => e.detail).filter(Boolean).join(' ') || 'HTTP ' + res.status;
    console.warn('PayMongo', method, path, res.status, detail);
    throw new HttpsError(res.status===401 ? 'failed-precondition' : 'invalid-argument',
      res.status===401 ? 'PayMongo refused the secret key. Connect PayMongo again in Settings.' : 'PayMongo: ' + detail);
  }
  return body.data;
}

async function keyOf(ws){
  const k = await fdb.collection('paymongo').doc(ws).get();
  if (!k.exists) throw new HttpsError('failed-precondition', 'This shop isn’t connected to PayMongo yet. An owner can connect it in Settings.');
  return k.data();
}

/* the address PayMongo posts events to; ?ws= tells the webhook which shop's secret signs them */
function webhookUrl(ws){
  const base = process.env.PAYMONGO_WEBHOOK_URL || `https://${REGION}-${process.env.GCLOUD_PROJECT}.cloudfunctions.net/paymongoWebhook`;
  return base + '?ws=' + encodeURIComponent(ws);
}

/* puts a voided sale's items back in stock (same as voidSale in js/data/api.js) */
async function restock(tx, ws, items){
  const qty = {};
  for (const it of items || []) if (it.pid) qty[it.pid] = (qty[it.pid] || 0) + +it.qty;
  const refs = Object.keys(qty).map(id => ws$(ws).collection('products').doc(id));
  const snaps = await Promise.all(refs.map(r => tx.get(r)));
  return () => snaps.forEach(p => { if (p.exists && p.get('stock')!=null) tx.update(p.ref, {stock: Math.round((+p.get('stock') + qty[p.id]) * 100) / 100}); });
}

/* ---------- connect / disconnect (owners) ---------- */
exports.paymongoConnect = onCall(OPTS, async req => {
  const {ws, secretKey} = req.data || {};
  const who = await member(req, ws, {owner: true});
  const key = String(secretKey || '').trim();
  if (/^pk_/.test(key)) throw new HttpsError('invalid-argument', 'That is the public key. Paste the secret key (it starts with sk_test_ or sk_live_).');
  if (!/^sk_(test|live)_[A-Za-z0-9]+$/.test(key)) throw new HttpsError('invalid-argument', 'Paste the secret key from PayMongo → Developers → API keys. It starts with sk_test_ or sk_live_.');
  const live = key.startsWith('sk_live_'), url = webhookUrl(ws);

  // listing webhooks also proves the key works; reuse ours if it's already registered
  const hooks = await pm(key, '/webhooks');
  let hook = (hooks || []).find(h => h.attributes.url===url);
  if (!hook) hook = await pm(key, '/webhooks', 'POST', {url, events: EVENTS});
  else {
    if (hook.attributes.status!=='enabled') hook = await pm(key, `/webhooks/${hook.id}/enable`, 'POST');
    if (EVENTS.some(e => !(hook.attributes.events || []).includes(e))) hook = await pm(key, `/webhooks/${hook.id}`, 'PUT', {url, events: EVENTS});
  }
  if (!hook.attributes.secret_key) throw new HttpsError('internal', 'PayMongo didn’t return the webhook’s signing secret. Try again.');

  const t = Date.now(), b = fdb.batch();
  b.set(fdb.collection('paymongo').doc(ws), {secretKey: key, live, webhookId: hook.id, webhookSecret: hook.attributes.secret_key, connectedBy: who.uid, connectedAt: t});
  b.update(ws$(ws), {paymongo: {connected: true, live, since: t}});
  // a ready-to-use payment method, unless the shop already has one
  const methods = await ws$(ws).collection('methods').where('kind', '==', 'online').limit(1).get();
  if (methods.empty) b.set(ws$(ws).collection('methods').doc(), {name: 'QR Ph (PayMongo)', kind: 'online', active: true, qr: null, account: '', createdAt: t});
  await b.commit();
  return {live, addedMethod: methods.empty};
});

exports.paymongoDisconnect = onCall(OPTS, async req => {
  const {ws} = req.data || {};
  await member(req, ws, {owner: true});
  const k = await fdb.collection('paymongo').doc(ws).get();
  if (k.exists) await pm(k.get('secretKey'), `/webhooks/${k.get('webhookId')}/disable`, 'POST').catch(e => console.warn('Webhook not disabled', e.message));
  const b = fdb.batch();
  b.delete(fdb.collection('paymongo').doc(ws));
  b.update(ws$(ws), {paymongo: FieldValue.delete()});
  await b.commit();
  return {ok: true};
});

/* ---------- charge a recorded sale ---------- */
/* mode 'qr': a QR Ph code shown on the screen; any GCash, Maya or bank app pays it.
   mode 'link': a PayMongo checkout page (QR Ph, GCash, Maya, card…) to send to the customer. */
exports.paymongoCharge = onCall(OPTS, async req => {
  const {ws, saleId, mode = 'qr'} = req.data || {};
  const who = await member(req, ws);
  if (!isId(saleId) || !['qr', 'link'].includes(mode)) throw new HttpsError('invalid-argument', 'Missing sale.');
  const {secretKey} = await keyOf(ws);
  const ref = ws$(ws).collection('sales').doc(saleId), s = await ref.get();
  if (!s.exists) throw new HttpsError('not-found', 'That sale no longer exists.');
  if (s.get('voided')) throw new HttpsError('failed-precondition', 'This sale was voided.');
  const m = await ws$(ws).collection('methods').doc(s.get('methodId')).get();
  if (!m.exists || m.get('kind')!=='online') throw new HttpsError('failed-precondition', 'This sale isn’t paid online.');
  const old = s.get('pay') || {};
  if (old.status==='paid') throw new HttpsError('failed-precondition', 'This sale is already paid.');
  // asking again for the same thing gives back the code or link that's still valid
  if (old.status==='awaiting' && old.mode===mode && (old.qr || old.url) && (!old.expiresAt || old.expiresAt > Date.now() + 60000)) return {pay: old};

  const amount = Math.round(+s.get('total') * 100), receiptNo = s.get('receiptNo');
  if (!(amount >= MIN_AMOUNT)) throw new HttpsError('invalid-argument', 'PayMongo can only charge ₱20.00 or more.');
  const shop = (await ws$(ws).get()).get('name') || 'BentaLog', description = `${shop} · ${receiptNo}`, metadata = {ws, saleId, receiptNo};
  const t = Date.now();
  let pay;
  if (mode==='qr') {
    const intent = await pm(secretKey, '/payment_intents', 'POST', {amount, currency: 'PHP', payment_method_allowed: ['qrph'], description, metadata});
    const method = await pm(secretKey, '/payment_methods', 'POST', {type: 'qrph'});
    const attached = await pm(secretKey, `/payment_intents/${intent.id}/attach`, 'POST', {payment_method: method.id});
    const code = ((attached.attributes || {}).next_action || {}).code || {};
    if (!code.image_url) throw new HttpsError('internal', 'PayMongo didn’t return a QR code. Check that QR Ph is turned on for your PayMongo account.');
    pay = {provider: 'paymongo', mode, status: 'awaiting', intentId: intent.id, sessionId: null, qr: code.image_url, url: null,
      expiresAt: t + QR_MINUTES * 60000, startedTs: t, startedBy: who.name};
  } else {
    const session = await pm(secretKey, '/checkout_sessions', 'POST', {
      line_items: [{name: 'Receipt ' + receiptNo, amount, currency: 'PHP', quantity: 1}],
      payment_method_types: LINK_METHODS, description, reference_number: receiptNo,
      send_email_receipt: false, show_description: true, show_line_items: true, metadata,
    });
    pay = {provider: 'paymongo', mode, status: 'awaiting', intentId: ((session.attributes || {}).payment_intent || {}).id || null,
      sessionId: session.id, qr: null, url: session.attributes.checkout_url, expiresAt: null, startedTs: t, startedBy: who.name};
  }
  const b = fdb.batch();
  for (const id of [pay.intentId, pay.sessionId].filter(Boolean)) b.set(fdb.collection('paymongoRefs').doc(id), {ws, saleId, createdAt: t});
  b.update(ref, {pay});
  await b.commit();
  return {pay};
});

/* ---------- customer didn't pay: void the sale ---------- */
exports.paymongoCancel = onCall(OPTS, async req => {
  const {ws, saleId} = req.data || {};
  const who = await member(req, ws);
  if (!isId(saleId)) throw new HttpsError('invalid-argument', 'Missing sale.');
  const ref = ws$(ws).collection('sales').doc(saleId);
  const old = await fdb.runTransaction(async tx => {
    const s = await tx.get(ref);
    if (!s.exists) throw new HttpsError('not-found', 'That sale no longer exists.');
    const pay = s.get('pay') || {};
    if (pay.status==='paid') throw new HttpsError('failed-precondition', 'The customer already paid. Ask an owner to void it and refund it in PayMongo.');
    if (s.get('voided')) return pay;
    const m = await tx.get(ws$(ws).collection('methods').doc(s.get('methodId')));
    if (!m.exists || m.get('kind')!=='online') throw new HttpsError('failed-precondition', 'Only online payments can be cancelled here.');
    const putBack = await restock(tx, ws, s.get('items'));
    putBack();
    tx.update(ref, {voided: {reason: 'Online payment cancelled', ts: Date.now(), by: who.name}, unpaid: false,
      'pay.status': 'cancelled', 'pay.qr': null});
    return pay;
  });
  // a payment link stops working; a QR Ph code simply runs out
  if (old.sessionId) {
    const {secretKey} = await keyOf(ws).catch(() => ({}));
    if (secretKey) await pm(secretKey, `/checkout_sessions/${old.sessionId}/expire`, 'POST').catch(e => console.warn('Link not expired', e.message));
  }
  return {ok: true};
});

/* ---------- PayMongo -> BentaLog ---------- */
/* Paymongo-Signature: t=<unix>,te=<test signature>,li=<live signature>; signature = HMAC-SHA256(secret, `${t}.${raw body}`) */
function signed(header, raw, secret, live){
  const parts = Object.fromEntries(String(header || '').split(',').map(p => p.split('=').map(x => x.trim())));
  const given = live ? parts.li : parts.te;
  if (!parts.t || !given) return false;
  if (Math.abs(Date.now() / 1000 - +parts.t) > 60 * 60 * 24) return false;   // stale replay
  const want = crypto.createHmac('sha256', secret).update(parts.t + '.' + raw).digest('hex');
  return want.length===given.length && crypto.timingSafeEqual(Buffer.from(want), Buffer.from(given));
}

exports.paymongoWebhook = onRequest(OPTS, async (req, res) => {
  if (req.method!=='POST') return res.status(405).send('POST only');
  const ws = String(req.query.ws || '');
  if (!isId(ws)) return res.status(400).send('Unknown shop');
  const k = await fdb.collection('paymongo').doc(ws).get();
  if (!k.exists) return res.status(200).send('Shop not connected');   // 200 so PayMongo stops retrying
  const raw = req.rawBody ? req.rawBody.toString('utf8') : JSON.stringify(req.body);
  if (!signed(req.get('Paymongo-Signature'), raw, k.get('webhookSecret'), k.get('live'))) return res.status(401).send('Bad signature');

  const ev = ((req.body || {}).data || {}).attributes || {}, obj = ev.data || {}, a = obj.attributes || {};
  let payment, ids;
  if (ev.type==='payment.paid' || ev.type==='payment.failed') { payment = obj; ids = [a.payment_intent_id]; }
  else if (ev.type==='checkout_session.payment.paid') { payment = (a.payments || [])[0] || {}; ids = [obj.id, (a.payment_intent || {}).id]; }
  else return res.status(200).send('Ignored');

  let link;
  for (const id of ids.filter(isId)) { const r = await fdb.collection('paymongoRefs').doc(id).get(); if (r.exists) { link = r.data(); break; } }
  if (!link || link.ws!==ws) return res.status(200).send('No matching sale');

  const ref = ws$(ws).collection('sales').doc(link.saleId), pa = payment.attributes || {};
  await fdb.runTransaction(async tx => {
    const s = await tx.get(ref);
    if (!s.exists) return;
    const pay = s.get('pay') || {};
    if (pay.status==='paid') return;   // PayMongo can send the same event more than once
    if (ev.type==='payment.failed') {
      if (pay.status==='awaiting') tx.update(ref, {'pay.status': 'failed', 'pay.error': ((pa.last_payment_error || {}).message || pa.status || 'Payment failed').slice(0, 200)});
      return;
    }
    // the payment must cover the sale: never mark a sale paid for less than its total
    const want = Math.round(+s.get('total') * 100);
    if (pa.amount!=null && +pa.amount < want) {
      tx.update(ref, {'pay.status': 'failed', 'pay.error': `PayMongo received ${(+pa.amount / 100).toFixed(2)}, less than the sale's ${(want / 100).toFixed(2)}. Check it in PayMongo.`});
      return;
    }
    const channel = (pa.source || {}).type || pa.payment_method_used || (pay.mode==='qr' ? 'qrph' : null);
    tx.update(ref, {
      'pay.status': 'paid', 'pay.paidTs': Date.now(), 'pay.paymentId': payment.id || null, 'pay.channel': channel,
      'pay.fee': pa.fee!=null ? pa.fee / 100 : null, 'pay.net': pa.net_amount!=null ? pa.net_amount / 100 : null,
      'pay.qr': null, 'pay.afterVoid': !!s.get('voided'),   // paid after staff cancelled it: the owner should refund or re-record
      ref: s.get('ref') || payment.id || null,
    });
  });
  res.status(200).send('OK');
});
