import assert from 'node:assert/strict';
import { before, after, it } from 'node:test';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { sign } from 'node:crypto';
import { Miniflare } from 'miniflare';
import { MockAgent } from 'undici';
import { crc32 } from '../../functions/_lib/paypal-signature.js';
import { unstable_splitSqlQuery } from 'wrangler';

let runtime;
const origin = 'https://webhealthreport.pages.dev';
before(async () => {
  const buildEnv = Object.fromEntries(['PATH', 'SystemRoot', 'TEMP', 'TMP'].filter(name => process.env[name]).map(name => [name, process.env[name]]));
  execFileSync(process.execPath, ['node_modules/wrangler/bin/wrangler.js', 'pages', 'functions', 'build', '--compatibility-date=2024-09-23', '--compatibility-flags=nodejs_compat', '--outdir=.wrangler/security-runtime-build'], { env: { ...buildEnv, WRANGLER_LOG_PATH: '.wrangler/logs', WRANGLER_SEND_METRICS: 'false' }, timeout: 30000 });
  const cert = await readFile('tests/fixtures/webhook-test-cert.pem', 'utf8');
  const agent = new MockAgent();
  agent.disableNetConnect();
  agent.get('https://api.paypal.com').intercept({ path: '/v1/notifications/certs/CERT-runtime' }).reply(200, cert, { headers: { 'content-type': 'application/x-pem-file' } }).persist();
  runtime = new Miniflare({
    modules: true, scriptPath: '.wrangler/security-runtime-build/index.js',
    compatibilityDate: '2024-09-23', compatibilityFlags: ['nodejs_compat'],
    bindings: { ALLOWED_ORIGIN: origin, MONITOR_SECRET: 'fixture-admin', PAYPAL_WEBHOOK_ID: 'fixture-hook' },
    d1Databases: { DB: 'security-runtime' },
    serviceBindings: { ASSETS: () => new Response('<html>public app shell</html>', { headers: { 'content-type': 'text/html' } }) },
    fetchMock: agent,
  });
  const db = await runtime.getD1Database('DB');
  const schema = (await readFile('schema.sql', 'utf8')).replace('-- ALTER TABLE scans ADD COLUMN site_id TEXT REFERENCES monitored_sites(id);', 'ALTER TABLE scans ADD COLUMN site_id TEXT REFERENCES monitored_sites(id);');
  for (const sql of [schema, ...await Promise.all(['004_subscriptions', '005_report_leads', '006_security_boundaries', '007_billing_entitlements'].map(name => readFile(`migrations/${name}.sql`, 'utf8')))]) {
    await db.batch(unstable_splitSqlQuery(sql).map(query => db.prepare(query)));
  }
});
after(async () => { await runtime?.dispose(); });

it('runs Pages routing, direct auth, aliases and response policy inside workerd', async () => {
  for (const [path, expected] of [['/api/user/sites', 401], ['/api/user/sites/', 401], ['/api/monitored-sites', 403], ['/api/debug/check-url', 404], ['/api/monitored-sites/scan', 404], ['/api/%75ser/sites', 404], ['/api//user/sites', 404], ['/api/user/sites/%252f', 404]]) {
    const response = await runtime.dispatchFetch(origin + path);
    assert.equal(response.status, expected, path);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(typeof (await response.json()).error, 'string');
  }
});

it('serves historical report links anonymously despite the restricted migration default', async () => {
  const db = await runtime.getD1Database('DB');
  await db.prepare(`INSERT INTO scans (id, url, normalized_start_url, base_domain, status, started_at)
    VALUES ('historical-report', 'https://example.com/', 'https://example.com/', 'example.com', 'complete', 1)`).run();
  await db.prepare(`INSERT INTO reports (scan_id, rendered_summary_json, created_at) VALUES ('historical-report', ?, 1)`)
    .bind(JSON.stringify({ baseDomain: 'example.com', healthScore: 90, canEmail: true, canSuppress: true })).run();
  for (const suffix of ['', '/']) {
    const response = await runtime.dispatchFetch(origin + '/api/scans/historical-report/report' + suffix);
    assert.equal(response.status, 200, await response.clone().text());
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
    assert.equal(response.headers.get('x-robots-tag'), 'noindex, nofollow');
    const report = await response.json();
    assert.equal(report.healthScore, 90);
    assert.equal(report.canSuppress, false);
    assert.equal(report.canEmail, false);
  }
});

it('shares live monitored reports and retained reports without granting anonymous mutations', async () => {
  const db = await runtime.getD1Database('DB');
  await db.prepare(`INSERT INTO monitored_sites (id, url, base_domain, emails, next_scan_at, created_at, user_id)
    VALUES ('shared-site', 'https://example.com/', 'example.com', '["owner@example.com"]', 1, 1, 'owner')`).run();
  await db.prepare(`INSERT INTO scans (id, url, normalized_start_url, base_domain, status, started_at, site_id, access_owner_id)
    VALUES ('monitored-report', 'https://example.com/', 'https://example.com/', 'example.com', 'complete', 1, 'shared-site', 'owner')`).run();
  await db.prepare(`INSERT INTO issues (scan_id, issue_type, severity, fingerprint, title, explanation, recommended_action)
    VALUES ('monitored-report', 'missing_title', 'minor', 'missing-title', 'Missing title', 'No title', 'Add title')`).run();

  for (const [token, canSuppress] of [[null, false], ['invalid', false], ['fixture-admin', true]]) {
    const response = await runtime.dispatchFetch(origin + '/api/scans/monitored-report/report', { headers: token ? { Authorization: `Bearer ${token}` } : {} });
    assert.equal(response.status, 200, await response.clone().text());
    const summary = await response.json();
    assert.equal(summary.baseDomain, 'example.com');
    assert.equal(summary.totalIssues, 1);
    assert.equal(summary.canSuppress, canSuppress);
    assert.equal(summary.canEmail, false);
    assert.ok(!JSON.stringify(summary).includes('owner@example.com'));
  }

  for (const [path, method, expected, error] of [
    ['/api/scans/monitored-report/status', 'GET', 404, 'Scan not found'],
    ['/api/scans/monitored-report/email-report', 'POST', 404, 'Report not found'],
    ['/api/user/sites/shared-site/suppressions', 'POST', 401, 'Authentication required'],
    ['/api/monitored-sites/shared-site/suppressions', 'POST', 403, 'Access denied'],
  ]) {
    const response = await runtime.dispatchFetch(origin + path, { method, credentials: 'omit', headers: { Origin: origin }, ...(method === 'POST' ? { body: '{' } : {}) });
    assert.equal(response.status, expected, path);
    assert.equal((await response.json()).error, error, path);
  }
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM suppressed_issues').first()).n, 0);
  const suppress = await runtime.dispatchFetch(origin + '/api/monitored-sites/shared-site/suppressions', {
    method: 'POST', credentials: 'omit', headers: { Origin: origin, Authorization: 'Bearer fixture-admin', 'Content-Type': 'application/json' },
    body: JSON.stringify({ issueType: 'missing_title' }),
  });
  assert.equal(suppress.status, 200, await suppress.clone().text());
  const overlaid = await (await runtime.dispatchFetch(origin + '/api/scans/monitored-report/report')).json();
  assert.equal(overlaid.totalIssues, 0);
  assert.equal(overlaid.suppressedCount, 1);

  await db.batch([
    db.prepare("UPDATE scans SET site_id = NULL WHERE id = 'monitored-report'"),
    db.prepare("DELETE FROM monitored_sites WHERE id = 'shared-site'"),
  ]);
  const retained = await runtime.dispatchFetch(origin + '/api/scans/monitored-report/report');
  assert.equal(retained.status, 200);
  const summary = await retained.json();
  assert.equal(summary.totalIssues, 1);
  assert.equal(summary.canSuppress, false);
});

it('preserves report readiness, missing-link errors and method restrictions', async () => {
  const db = await runtime.getD1Database('DB');
  await db.prepare(`INSERT INTO scans (id, url, normalized_start_url, base_domain, status, started_at, access_scope)
    VALUES ('new-public-report', 'https://example.com/', 'https://example.com/', 'example.com', 'running', 1, 'public')`).run();
  const pending = await runtime.dispatchFetch(origin + '/api/scans/new-public-report/report');
  assert.equal(pending.status, 202);
  assert.deepEqual(await pending.json(), { error: 'Report not ready', status: 'running' });
  await db.prepare("UPDATE scans SET status = 'complete' WHERE id = 'new-public-report'").run();
  const completed = await runtime.dispatchFetch(origin + '/api/scans/new-public-report/report');
  assert.equal(completed.status, 200);
  assert.equal((await completed.json()).canEmail, true);
  for (const [path, method, expected, error] of [
    ['/api/scans/no-such-report/report', 'GET', 404, 'Not found'],
    ['/api/scans/new-public-report/report', 'POST', 405, 'Method not allowed'],
    ['/api/scans/new-public-report/%72eport', 'GET', 404, 'Not found'],
    ['/api/scans//new-public-report/report', 'GET', 404, 'Not found'],
  ]) {
    const response = await runtime.dispatchFetch(origin + path, { method, credentials: 'omit' });
    assert.equal(response.status, expected, path);
    assert.equal((await response.json()).error, error);
    assert.equal(response.headers.get('cache-control'), 'no-store');
  }
});

it('executes raw-byte PayPal RSA certificate verification inside workerd', async () => {
  const bytes = Buffer.from('{ "id":"WH-runtime", "event_type":"UNKNOWN" }');
  const time = new Date().toISOString(), id = 'runtime-transmission';
  const signature = sign('RSA-SHA256', Buffer.from(`${id}|${time}|fixture-hook|${crc32(bytes)}`), await readFile('tests/fixtures/webhook-test-key.pem')).toString('base64');
  const headers = { 'paypal-auth-algo': 'SHA256withRSA', 'paypal-transmission-id': id, 'paypal-transmission-time': time, 'paypal-transmission-sig': signature, 'paypal-cert-url': 'https://api.paypal.com/v1/notifications/certs/CERT-runtime' };
  const response = await runtime.dispatchFetch(origin + '/api/paypal/webhook', { method: 'POST', credentials: 'omit', headers: { ...headers }, body: bytes.toString() });
  assert.equal(response.status, 200, await response.text());
  assert.equal((await runtime.dispatchFetch(origin + '/api/paypal/webhook', { method: 'POST', credentials: 'omit', headers: { ...headers }, body: bytes.toString() + ' ' })).status, 401);
});
