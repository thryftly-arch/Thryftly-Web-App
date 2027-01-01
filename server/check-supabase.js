// Checks the Supabase backend and the Netlify function against a fake Supabase (REST + Storage)
// on localhost: reads, changed-rows-only saves, deletes, image upload, admin login.
// Run: node server/check-supabase.js   (also part of npm run check)
import http from 'node:http';
import assert from 'node:assert/strict';

const rows = new Map(), files = new Map(), log = [];
// Knobs for the invoice-number checks: another server takes the next number first / the store is down.
const trick = { steal: 0, failClaims: 0 };
// The PostgREST filters the app uses: coll=eq./not.in., id=like.prefix*, data->>key=eq.
const matches = (r, q) => {
  for (const [k, v] of q) {
    if (k === 'coll' && v.startsWith('eq.') && r.coll !== v.slice(3)) return false;
    if (k === 'coll' && v.startsWith('not.in.(') && v.slice(8, -1).split(',').includes(r.coll)) return false;
    if (k === 'id' && v.startsWith('eq.') && r.id !== v.slice(3)) return false;
    if (k === 'id' && v.startsWith('like.') && !r.id.startsWith(v.slice(5).replace(/\*$/, ''))) return false;
    if (k.startsWith('data->>') && v.startsWith('eq.') && String(r.data?.[k.slice(7)]) !== v.slice(3)) return false;
  }
  return true;
};
const mock = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x'), chunks = [];
  req.on('data', c => chunks.push(c));
  req.on('end', () => {
    const body = Buffer.concat(chunks);
    // Stand-in WordPress + WooCommerce bridge site (read key wc_k:wc_s): one variable product, two variations.
    if (u.pathname.startsWith('/wp-json/wc/v3/')) {
      const ok = req.headers.authorization === 'Basic ' + Buffer.from('wc_k:wc_s').toString('base64');
      res.writeHead(ok ? 200 : 401, { 'Content-Type': 'application/json', 'X-WP-Total': '1' });
      if (!ok) return res.end(JSON.stringify({ code: 'woocommerce_rest_cannot_view', message: 'Sorry, you cannot list resources.' }));
      if (u.pathname === '/wp-json/wc/v3/products') return res.end(JSON.stringify([{
        id: 77, name: 'Bridge Hoodie', slug: 'bridge-hoodie', type: 'variable', status: 'publish', description: '<p>Oversized fit</p>', sku: '',
        regular_price: '', categories: [{ id: 9, name: 'Hoodies' }], images: [{ id: 1, src: 'https://wp.example/front.jpg' }],
        attributes: [{ id: 0, name: 'Color', options: ['Black'], variation: true }, { id: 0, name: 'Size', options: ['M', 'L'], variation: true }],
      }]));
      if (u.pathname === '/wp-json/wc/v3/products/77/variations') return res.end(JSON.stringify(['M', 'L'].map((z, i) => ({
        id: 100 + i, sku: 'v-qk-' + z, regular_price: z === 'L' ? '1399' : '1299', image: { src: 'https://wp.example/black.jpg' },
        attributes: [{ id: 0, name: 'Color', option: 'Black' }, { id: 0, name: 'Size', option: z }],
      }))));
      return res.end('[]');
    }
    assert.equal(req.headers.apikey, 'sb_secret_test');
    log.push(req.method + ' ' + u.pathname);
    const send = (code, v) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(v ?? {})); };
    if (u.pathname === '/rest/v1/thryftly') {
      if (req.method === 'GET') {
        const all = [...rows.values()].filter(r => matches(r, u.searchParams)).sort((a, b) => (a.coll + a.id).localeCompare(b.coll + b.id));
        const off = +u.searchParams.get('offset') || 0, lim = +u.searchParams.get('limit') || Infinity;
        return send(200, all.slice(off, off + lim).map(({ coll, id, data }) => ({ coll, id, data })));
      }
      if (req.method === 'POST') {
        const list = JSON.parse(body), upsert = /merge-duplicates/.test(req.headers.prefer || '');
        if (!upsert) { // insert-only, like Postgres: a taken primary key fails the whole insert
          if (list.some(r => r.coll === 'invoices') && trick.failClaims > 0 && trick.failClaims--) return send(503, { message: 'mock: store down' });
          for (const r of list) if (r.coll === 'invoices' && trick.steal > 0 && trick.steal--) rows.set('invoices/' + r.id, { ...r, data: { orderId: 'someone-else' } });
          if (list.some(r => rows.has(r.coll + '/' + r.id))) return send(409, { code: '23505', message: 'duplicate key value violates unique constraint' });
        }
        for (const r of list) rows.set(r.coll + '/' + r.id, r);
        return send(201);
      }
      if (req.method === 'PATCH') { // update the rows the filters match, return them
        const hit = [...rows.values()].filter(r => matches(r, u.searchParams));
        const patch = JSON.parse(body);
        hit.forEach(r => Object.assign(r, patch));
        return send(200, hit);
      }
      if (req.method === 'DELETE') {
        log.push('DELETE ' + u.searchParams.get('coll'));
        const coll = u.searchParams.get('coll').slice(3), ids = JSON.parse('[' + u.searchParams.get('id').slice(4, -1) + ']');
        ids.forEach(i => rows.delete(coll + '/' + i));
        return send(204);
      }
    }
    if (u.pathname === '/storage/v1/object/list/uploads') return send(200, [...files.keys()].map(name => ({ name })));
    const m = /^\/storage\/v1\/object\/uploads\/(.+)$/.exec(u.pathname);
    if (m && req.method === 'POST') { files.set(decodeURIComponent(m[1]), body); return send(200, { Key: m[1] }); }
    send(404, { error: 'mock: no route ' + req.method + ' ' + u.pathname });
  });
});
await new Promise(r => mock.listen(0, r));

Object.assign(process.env, {
  SUPABASE_URL: `http://127.0.0.1:${mock.address().port}`, SUPABASE_SECRET_KEY: 'sb_secret_test',
  LAMBDA_TASK_ROOT: '/var/task', RAZORPAY_WEBHOOK_SECRET: 'whsec_test', RAZORPAY_KEY_SECRET: 'rzp_secret_test', ADMIN_PASSWORD: 'pw-for-check', SESSION_SECRET: 'x'.repeat(64),
  QIKINK_CLIENT_ID: '', RAZORPAY_KEY_ID: '', WOO_CONSUMER_KEY: 'ck_test', WOO_CONSUMER_SECRET: 'cs_test',
  WC_URL: `http://127.0.0.1:${mock.address().port}`, WC_KEY: 'wc_k', WC_SECRET: 'wc_s',
});
const { handler } = await import('../netlify/functions/api.mjs');
const S = await import('./store.js');

const call = async (method, path, { body, headers = {}, base64 } = {}) => {
  const r = await handler({
    httpMethod: method, path: '/.netlify/functions/api' + path, headers: { host: 'shop.test', 'x-forwarded-for': '1.2.3.4', ...headers },
    queryStringParameters: {}, body: base64 ?? (body ? JSON.stringify(body) : null), isBase64Encoded: !!base64,
  }, {});
  const text = r.isBase64Encoded ? Buffer.from(r.body, 'base64').toString() : r.body;
  return { status: r.statusCode, headers: r.headers, multi: r.multiValueHeaders, json: JSON.parse(text || 'null') };
};
const J = { 'content-type': 'application/json' };

// Empty project: first read seeds, nothing written until something changes.
let r = await call('GET', '/api/site');
assert.equal(r.status, 200, JSON.stringify(r.json));
assert.ok(r.json.products.length > 0, 'seed products served');
assert.equal(rows.size, 0);

// A write saves every row the first time (fresh project), then only what changed.
r = await call('POST', '/api/subscribe', { body: { email: 'A@b.co' }, headers: J });
assert.equal(r.status, 200, JSON.stringify(r.json));
assert.ok(rows.has('subscribers/a@b.co') && rows.has('doc/settings'), 'subscriber + seed saved');
const seeded = rows.size;
log.length = 0;
await call('POST', '/api/subscribe', { body: { email: 'c@d.co' }, headers: J });
assert.equal(rows.size, seeded + 1);
assert.deepEqual(log.filter(l => !l.startsWith('GET')), ['POST /rest/v1/thryftly'], 'one upsert, nothing else rewritten');

// Another server's change is seen on the next write (no stale overwrite).
rows.get('doc/settings').data.heroTitle = 'CHANGED ELSEWHERE';
await call('POST', '/api/contact', { body: { name: 'Ann', email: 'a@b.co', message: 'hi' }, headers: J });
assert.equal(rows.get('doc/settings').data.heroTitle, 'CHANGED ELSEWHERE');
assert.equal([...rows.keys()].filter(k => k.startsWith('messages/')).length, 1);

// Admin: login, edit, delete (row removed), upload (goes to Storage).
r = await call('POST', '/api/admin/login', { body: { password: 'pw-for-check' }, headers: J });
assert.equal(r.status, 200, JSON.stringify(r.json));
const cookie = String(r.headers['set-cookie'] || r.multi?.['set-cookie']?.[0]).split(';')[0];
const A = { ...J, cookie };
r = await call('GET', '/api/admin/products', { headers: A });
const victim = r.json[0];
r = await call('PUT', '/api/admin/products/' + victim.id, { body: { ...victim, price: 999 }, headers: A });
assert.equal(rows.get('products/' + victim.id).data.price, 999);
r = await call('DELETE', '/api/admin/products/' + victim.id, { headers: A });
assert.ok(!rows.has('products/' + victim.id), 'deleted row gone from Supabase');

const png = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex');
const multipart = Buffer.concat([Buffer.from('--B\r\nContent-Disposition: form-data; name="file"; filename="a.png"\r\nContent-Type: image/png\r\n\r\n'), png, Buffer.from('\r\n--B--\r\n')]);
r = await call('POST', '/api/admin/upload', { base64: multipart.toString('base64'), headers: { ...A, 'content-type': 'multipart/form-data; boundary=B' } });
assert.equal(r.status, 200, JSON.stringify(r.json));
const name = r.json.url.replace('/uploads/', '');
assert.ok(files.get(name)?.equals(png), 'image bytes landed in Storage');

// Imports can't run inside a function; the save of a failed write isn't attempted.
r = await call('POST', '/api/admin/import/shopify', { body: 'x', headers: { ...A, 'content-type': 'text/csv' } });
assert.equal(r.status, 400);

// Qikink "Push to store": /?rest_route=/wc/v3/… reaches the store through the function, is checked,
// saved (hidden, Qikink's image links kept) and logged for the admin.
const wp = async (method, route, { body, auth } = {}) => {
  const r = await handler({
    httpMethod: method, path: '/', queryStringParameters: { rest_route: route }, isBase64Encoded: false, body: body ? JSON.stringify(body) : null,
    headers: { host: 'shop.test', 'x-forwarded-for': '1.2.3.4', 'content-type': 'application/json', ...(auth && { authorization: 'Basic ' + Buffer.from('ck_test:cs_test').toString('base64') }) },
  }, {});
  return { status: r.statusCode, json: JSON.parse(r.body || 'null') };
};
r = await wp('GET', '/wc/v3/products');
assert.equal(r.status, 401, 'push without the store keys is refused');
r = await wp('POST', '/wc/v3/products', { auth: true, body: { name: 'Pushed Tee', type: 'simple', sku: 'qk-1', regular_price: '799', images: [{ src: 'https://qikink-assets.example/front.jpg' }] } });
assert.equal(r.status, 201, JSON.stringify(r.json));
const pushed = [...rows.values()].find(x => x.coll === 'products' && x.data.name === 'PUSHED TEE')?.data;
assert.ok(pushed && pushed.active === false && pushed.price === 799 && pushed.images.front === 'https://qikink-assets.example/front.jpg', 'pushed product saved hidden, with Qikink\'s image link');
assert.ok(rows.get('doc/wooLog')?.data.length >= 2, 'push requests logged for the admin');

// WordPress bridge: the admin sync imports the new product once, hidden, with sizes, Qikink SKUs and prices.
r = await call('GET', '/api/admin/qikink/bridge', { headers: A });
assert.equal(r.json.wooProducts, 1, JSON.stringify(r.json));
r = await call('POST', '/api/admin/qikink/bridge/sync', { headers: A });
assert.equal(r.status, 200, JSON.stringify(r.json));
assert.equal(r.json.added, 1);
const bridged = [...rows.values()].find(x => x.coll === 'products' && x.data.woo?.bridgeId === 77)?.data;
assert.ok(bridged && !bridged.active && bridged.category === 'HOODIES', 'imported hidden, filed under hoodies');
assert.deepEqual(bridged.sizes.map(z => [z.color, z.label, z.sku]), [['BLACK', 'M', 'v-qk-M'], ['BLACK', 'L', 'v-qk-L']]);
assert.equal(bridged.price, 1299, 'cheapest variation is the price');
r = await call('POST', '/api/admin/qikink/bridge/sync', { headers: A });
assert.equal(r.json.added, 0, 'a second sync adds nothing');

/* ---------- GST invoices: consecutive numbers per financial year, same invoice for customer and admin ---------- */
const crypto = await import('node:crypto');
const { financialYear, hourly } = await import('./index.js');
const { invoiceHtml, invoiceTotals, invoiceCsv } = await import('../src/invoice.js');
r = await call('PUT', '/api/admin/settings', { body: { currency: 'INR', symbol: '₹', legalName: 'THRYFTLY', gstin: '24ABCDE1234F1Z5', gstRate: 5, contact: { address: '12 Test Road, Ahmedabad, Gujarat 380008', email: 'shop@example.com' } }, headers: A });
assert.equal(r.status, 200, JSON.stringify(r.json));
const settings = r.json;
const person = (n, state) => ({ name: 'Test Buyer ' + n, email: `buyer${n}@example.com`, phone: '98765' + String(n).padStart(5, '0'), address1: '1 Test Street', address2: '', city: 'Testpur', state, zip: '380001' });
const item = (price, i = 0) => ({ productId: 'none', slug: 'test-tee', name: 'TEST TEE ' + i, size: 'L', color: 'BLACK', sku: '', qty: 1, price });
const order = (key, { items, discount = 0, shipping = 0, state = 'Gujarat', ...rest }) => {
  const subtotal = items.reduce((t, i) => t + i.price, 0);
  const o = { id: 'ord-' + key, number: 'thtest' + key, items, subtotal, shipping, amount: subtotal - discount + shipping, discount: discount ? { code: 'TESTCODE', amount: discount } : null,
    currency: 'INR', customer: person(key.length, state), status: 'created', createdAt: '2026-12-31T10:00:00.000Z', razorpayOrderId: 'order_' + key, ...rest };
  rows.set('orders/' + o.id, { coll: 'orders', id: o.id, data: o });
  return o;
};
const stored = idOf => rows.get('orders/' + idOf).data;
const claims = () => [...rows.values()].filter(x => x.coll === 'invoices' || x.coll === 'paying');
const pay = async (o, want = 200) => {
  const raw = JSON.stringify({ event: 'payment.captured', payload: { payment: { entity: { id: 'pay_' + o.id, order_id: o.razorpayOrderId } } } });
  const sig = crypto.createHmac('sha256', 'whsec_test').update(raw).digest('hex');
  const res = await handler({ httpMethod: 'POST', path: '/.netlify/functions/api/api/webhooks/razorpay', headers: { host: 'shop.test', 'x-forwarded-for': '1.2.3.4', 'content-type': 'application/json', 'x-razorpay-signature': sig }, queryStringParameters: {}, body: raw, isBase64Encoded: false }, {});
  assert.equal(res.statusCode, want, res.body);
  return stored(o.id);
};
const fy = financialYear(new Date()), no = n => `TH/${fy}/${String(n).padStart(4, '0')}`;

// Orders paid before numbering began (no GST-rate snapshot): the figures already filed must not move.
const filed = [
  order('f1', { state: 'Haryana', items: [item(899)], discount: 90, shipping: 59, status: 'sent_to_qikink', paidAt: '2026-10-12T08:00:00.000Z' }),
  order('f2', { items: [1099, 1199, 1199, 1099, 1099, 999, 999].map(item), discount: 1154, status: 'sent_to_qikink', paidAt: '2026-11-03T08:00:00.000Z' }),
  order('f3', { state: 'Haryana', items: [item(1799), item(1899, 1)], discount: 555, status: 'sent_to_qikink', paidAt: '2026-11-20T08:00:00.000Z' }),
];
assert.deepEqual(filed.map(o => o.amount), [868, 6539, 3143]);
const gst = o => { const t = invoiceTotals(o, settings); return [t.cgst, t.sgst, t.igst].map(v => Math.round(v * 100) / 100); };
assert.deepEqual(filed.map(gst), [[0, 0, 41.33], [155.69, 155.69, 0], [0, 0, 149.67]], 'GST as filed');
assert.match(invoiceHtml(filed[1], settings), /CGST 2\.5% \(included\)<\/td><td>₹155\.69/);
assert.match(invoiceHtml(filed[0], settings), /IGST 5% \(included\)<\/td><td>₹41\.33/);

// Two orders paid at the same moment get different, consecutive numbers; unpaid ones get none.
const [oa, ob, oc] = [order('a1', { items: [item(999)] }), order('b1', { state: 'Haryana', items: [item(1299)] }), order('c1', { items: [item(499)] })];
const [pa, pb] = await Promise.all([pay(oa), pay(ob)]);
assert.deepEqual([pa.invoiceNo, pb.invoiceNo].sort(), [no(1), no(2)]);
assert.equal(pa.gstRate, 5, 'rate saved with the payment');
assert.equal(stored(oc.id).invoiceNo, undefined, 'unpaid: no invoice number');
// The same order confirmed twice keeps its one number.
assert.equal((await pay(oa)).invoiceNo, pa.invoiceNo);
assert.equal(claims().filter(x => x.data.orderId === oa.id).length, 1);

// Another server takes the next number a moment before us: we get the one after.
trick.steal = 1;
const pd = await pay(order('d1', { items: [item(799)] }));
assert.equal(pd.invoiceNo, no(4));
// A number claimed before, whose save then failed: the retry keeps it.
const oe = order('e1', { items: [item(699)] });
rows.set(`invoices/${fy}-0005`, { coll: 'invoices', id: `${fy}-0005`, data: { orderId: oe.id } });
assert.equal((await pay(oe)).invoiceNo, no(5));
// The store refuses the claim: the payment still goes through, and the hourly job numbers it.
trick.failClaims = 1;
const pf = await pay(order('f9', { items: [item(599)] }));
assert.ok(pf.paidAt && !pf.invoiceNo, 'paid without a number');
// Numbering follows the payment date in India: 31 Mar 23:59 IST is last year, 1 Apr 00:01 IST starts at 0001.
order('g1', { items: [item(999)], status: 'sent_to_qikink', paidAt: '2027-03-31T18:29:00.000Z', gstRate: 5 });
order('h1', { items: [item(999)], status: 'sent_to_qikink', paidAt: '2027-03-31T18:31:00.000Z', gstRate: 5 });
const job = await hourly();
assert.equal(job.invoiced, 3);
assert.equal(stored(pf.id).invoiceNo, no(6));
assert.match(stored('ord-g1').invoiceNo, /^TH\/26-27\/\d{4}$/);
assert.equal(stored('ord-h1').invoiceNo, 'TH/27-28/0001');
assert.ok(filed.every(o => !stored(o.id).invoiceNo), 'orders from before keep their order code');
assert.match(invoiceHtml(stored('ord-f1'), settings), /Invoice no\. <b>THTESTF1<\/b>/);
assert.ok(claims().filter(x => x.coll === 'invoices').every(x => x.id.length <= 11) && no(1).length <= 16, 'Rule 46: 16 characters at most');

// The same order confirmed on two servers at once: only the one holding the payment claim goes on.
const race = order('r1', { items: [item(899)] });
rows.set('paying/' + race.id, { coll: 'paying', id: race.id, data: { at: new Date().toISOString(), number: race.number } });
let raced = await pay(race, 409); // webhook: not 2xx, so Razorpay sends it again later
assert.equal(raced.status, 'created', 'the other server does the work');
assert.ok(!raced.invoiceNo && !raced.paidAt);
r = await call('POST', '/api/checkout/verify', { body: { orderId: race.id, razorpay_order_id: race.razorpayOrderId, razorpay_payment_id: 'pay_x', razorpay_signature: 'x' }, headers: J });
assert.equal(r.status, 400, 'bad signature still refused');
// The browser's confirmation meanwhile: the payment is genuine, so the shopper sees it confirmed.
const signed = crypto.createHmac('sha256', 'rzp_secret_test').update(`${race.razorpayOrderId}|pay_x`).digest('hex');
r = await call('POST', '/api/checkout/verify', { body: { orderId: race.id, razorpay_order_id: race.razorpayOrderId, razorpay_payment_id: 'pay_x', razorpay_signature: signed }, headers: J });
assert.deepEqual([r.status, r.json.status], [200, 'paid']);
assert.equal(stored(race.id).status, 'created', 'and still left to the other server');
// The other server stopped midway (claim 10 minutes old, order unpaid): the retry takes over, once.
rows.get('paying/' + race.id).data.at = new Date(Date.now() - 10 * 60e3).toISOString();
raced = await pay(race);
assert.ok(raced.paidAt && raced.invoiceNo, 'taken over and confirmed');
assert.equal((await pay(race)).paidAt, raced.paidAt, 'a later retry changes nothing');
// It had already sent the order to Qikink before stopping: the one taking over doesn't send it again.
const sent = order('s1', { items: [item(899)] });
rows.set('paying/' + sent.id, { coll: 'paying', id: sent.id, data: { at: new Date(Date.now() - 10 * 60e3).toISOString(), number: sent.number, qikink: { order_id: 'QK123' } } });
const took = await pay(sent);
assert.equal(took.status, 'sent_to_qikink'); assert.equal(took.qikink.order_id, 'QK123');
// An ordinary payment leaves its claim behind, so a late duplicate from another server stops there.
assert.ok(rows.has('paying/' + oa.id));

// Claims survive later saves and a full reload (the loader skips them, so a save can't delete them).
const before = claims().length;
log.length = 0;
S.invalidate();
await call('POST', '/api/subscribe', { body: { email: 'later@b.co' }, headers: J });
await call('PUT', '/api/admin/settings', { body: { gstRate: 18 }, headers: A });
assert.equal(claims().length, before);
assert.ok(!log.some(l => /invoices|paying/.test(l)), 'no delete of claims');

// A numbered invoice keeps the rate it was paid at; customer and admin invoices match.
const later = (await call('GET', '/api/admin/settings', { headers: A })).json;
assert.equal(later.gstRate, 18);
const adminView = (await call('GET', '/api/admin/orders', { headers: A })).json.find(o => o.id === oa.id);
const customerView = (await call('POST', '/api/track', { body: { number: oa.number, email: oa.customer.email }, headers: J })).json;
assert.equal(customerView.invoiceNo, pa.invoiceNo);
const unmask = html => html.replace(/98[0-9•]{8}/g, 'PHONE');
const adminHtml = invoiceHtml({ ...adminView, placed: adminView.createdAt }, later);
assert.equal(unmask(invoiceHtml(customerView, later)), unmask(adminHtml), 'same invoice for both (phone masked for the customer)');
assert.match(adminHtml, /CGST 2\.5%/); assert.match(adminHtml, /GSTIN: <b>24ABCDE1234F1Z5/);
assert.match(adminHtml, new RegExp(`Invoice no\\. <b>${pa.invoiceNo}</b><br>Order no\\. <b>THTESTA1`));
assert.deepEqual(invoiceCsv(adminView, later), [pa.invoiceNo, new Date(pa.paidAt).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }), 5, 951.43, 23.79, 23.79, 0]);
assert.deepEqual(invoiceCsv(stored(oc.id), later), ['', '', '', '', '', '', ''], 'unpaid: blank tax columns');

assert.ok((await S.listFiles()).has(name));
mock.close();
console.log('supabase + netlify function checks ok');
