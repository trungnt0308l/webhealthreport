import assert from 'node:assert/strict';
import { it } from 'node:test';
import { Miniflare } from 'miniflare';
import { MockAgent } from 'undici';
import { readFile } from 'node:fs/promises';

it('DNS lookup works on production compatibility settings and refuses redirects', async () => {
  const source = await readFile('functions/_lib/network.js', 'utf8');
  const agent = new MockAgent();
  agent.disableNetConnect();
  const dns = agent.get('https://cloudflare-dns.com');
  dns.intercept({ path: '/dns-query?name=ok.example&type=A' }).reply(200, { Status: 0 }, { headers: { 'content-type': 'application/dns-json' } });
  dns.intercept({ path: '/dns-query?name=redirect.example&type=A' }).reply(302, '', { headers: { location: 'https://example.com/' } });
  const worker = new Miniflare({
    modules: [
      { type: 'ESModule', path: 'worker.js', contents: `
        import { dnsQuery } from './network.js';
        export default { async fetch(request) {
          try { return Response.json(await dnsQuery(new URL(request.url).pathname.slice(1), 'A')); }
          catch (error) { return new Response(error.message, { status: 502 }); }
        }};
      ` },
      { type: 'ESModule', path: 'network.js', contents: source },
    ],
    compatibilityDate: '2024-09-23',
    compatibilityFlags: ['nodejs_compat'],
    fetchMock: agent,
  });
  try {
    const success = await worker.dispatchFetch('http://localhost/ok.example');
    assert.equal(success.status, 200, await success.clone().text());
    assert.deepEqual(await success.json(), { Status: 0 });
    const redirect = await worker.dispatchFetch('http://localhost/redirect.example');
    assert.equal(redirect.status, 502);
    assert.match(await redirect.text(), /^DNS (redirect refused|unavailable)$/);
    agent.assertNoPendingInterceptors();
  } finally {
    await worker.dispose();
    await agent.close();
  }
});
