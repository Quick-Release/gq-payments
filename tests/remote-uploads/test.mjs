import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import { startFakeService } from '../e2e/fake-service/fake-service.mjs';
import { MBWAY } from '../e2e/lib/connect.mjs';
import { mbway, paymentOrders } from '../e2e/lib/orders.mjs';
import { paymentService } from '../e2e/lib/payment-service.mjs';
import { shopper } from '../e2e/lib/store.mjs';

const [url, container] = process.argv.slice(2);
const run = promisify(execFile);
const wp = async (...args) => (await run('docker', ['exec', container, 'wp', ...args])).stdout.trim();
const shop = (...args) => execFileSync('docker', ['exec', container, ...args], { encoding: 'utf8' });
const { product } = JSON.parse(shop('cat', '/tmp/product.json'));
const requests = () => shop('cat', '/tmp/fake-r2/requests.log').split('\n').filter(Boolean);

async function checkout() {
  const customer = await shopper({ url });
  const added = await customer.addItem(product);
  assert.equal(added.status, 201, added.text);
  const result = await customer.checkout({ payment: mbway });
  assert.equal(result.status, 200, result.text);
  assert.equal(result.json.status, 'pending');
  assert.equal(result.json.payment_method, mbway.method);
  return { id: result.json.order_id, key: result.json.order_key };
}

const fake = await startFakeService({ port: 0, siteUrl: url });
try {
  await wp('config', 'set', 'GQ_TEST_FAKE_SERVICE_PORT', String(fake.port), '--raw');
  const service = paymentService(fake, { methods: [MBWAY] });
  const connectionClass = 'GetQuick\\Payments\\Connection\\Connection::fromWordPress()';
  assert.equal(await wp('eval', `echo ${connectionClass}->request();`), 'requested');
  service.approve();
  await wp('eval', `${connectionClass}->refresh();`);
  const connection = { siteId: service.latest().siteId };
  const { sendState } = paymentOrders(fake, connection);

  // Keep the entire log across requests so late writes cannot be erased.
  const baseline = requests();
  function check(label) {
    const log = requests();
    console.log(`${label}: ${log.length - baseline.length} bucket requests`);
    assert.deepEqual(log, baseline, `${label} touched the bucket: ${log.slice(baseline.length).join(', ')}`);
  }

  const order = await checkout();
  check('Store API cart and checkout (gq_payments)');
  const snapshot = await fake.callSite({
    route: `/gq-payments/v1/orders/${order.id}/snapshot`,
    query: { key: order.key },
    siteId: connection.siteId,
  });
  assert.equal(snapshot.status, 200, snapshot.text);
  order.revision = snapshot.json.snapshot_revision;
  assert.ok(order.revision);
  check('Order Snapshot');

  const paid = await sendState(order, { state: 'paid' });
  assert.equal(paid.status, 200, paid.text);
  assert.deepEqual(paid.json, { order_id: order.id, version: 1, applied: true });
  check('Payment State (paid)');

  // Repeat checkout with WooCommerce's default log storage under uploads.
  shop('touch', '/tmp/fake-r2/unfixed');
  await checkout();
  const control = requests().slice(baseline.length);
  console.log(`Checkout control (logs in uploads): ${control.length} bucket requests`);
  assert.ok(control.some((entry) => entry.includes('uploads/wc-logs/')), 'Expected WooCommerce log storage to touch the bucket');

  shop('rm', '/tmp/fake-r2/unfixed');
  const saved = JSON.parse(await wp('wc', 'shop_order', 'get', String(order.id), '--user=demo', '--format=json'));
  assert.equal(saved.status, 'processing');
  assert.equal(saved.transaction_id, 'att_0001');
  const emails = JSON.parse(await wp('option', 'get', 'gq_test_emails', '--format=json'));
  const sent = emails.filter((email) => email.order_id === order.id).map((email) => email.id);
  assert.deepEqual(sent.sort(), ['customer_processing_order', 'new_order']);
  console.log(`Paid order: ${saved.status}, emails: ${sent.join(', ')}`);
} finally {
  await fake.close();
}
