'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const dns = require('node:dns');
const http = require('node:http');
const https = require('node:https');
const { EventEmitter } = require('node:events');

const {
  isBlockedLinkHost,
  isPrivateAddress,
  isPublicLinkUrl,
  fetchLinkPreviewHtml
} = require('../utils/link-preview');

// The guard resolves hostnames with dns.promises.lookup, so tests can answer DNS
// locally instead of depending on what a name resolves to on this machine.
function stubLookup(t, table) {
  const lookups = [];
  const original = dns.promises.lookup;
  dns.promises.lookup = async (hostname, options) => {
    // The guard must ask for every address, not just the first, or a name with one
    // public and one private answer would slip through.
    assert.equal(options?.all, true, 'expected the guard to resolve all addresses');
    lookups.push(hostname);
    const addresses = table[hostname];
    if (!addresses) {
      const error = new Error(`getaddrinfo ENOTFOUND ${hostname}`);
      error.code = 'ENOTFOUND';
      throw error;
    }
    return addresses.map((address) => ({ address, family: address.includes(':') ? 6 : 4 }));
  };
  t.after(() => { dns.promises.lookup = original; });
  return lookups;
}

function stubTransport(t, routes) {
  const requests = [];
  const originals = { http: http.request, https: https.request };
  const install = (module, original) => {
    module.request = (url, options, callback) => {
      const target = new URL(url);
      requests.push({ url: target.href, lookup: options.lookup });
      const request = new EventEmitter();
      request.end = () => setImmediate(() => {
        const route = routes[target.href];
        if (!route) {
          request.emit('error', new Error(`unexpected preview request for ${target.href}`));
          return;
        }
        const response = new EventEmitter();
        response.statusCode = route.status;
        response.headers = route.location ? { location: route.location } : {};
        response.resume = () => {};
        response.destroy = () => {};
        callback(response);
        // Emit the body after the caller has attached its listeners.
        setImmediate(() => {
          for (const chunk of route.chunks || []) response.emit('data', Buffer.from(chunk));
          response.emit('end');
        });
      });
      return request;
    };
  };
  install(http, originals.http);
  install(https, originals.https);
  t.after(() => { http.request = originals.http; https.request = originals.https; });
  return requests;
}

function redirectResponse(location, status = 302) {
  return { status, location };
}

function htmlResponse(body, status = 200) {
  return { status, chunks: [body] };
}

test('refuses every loopback, private and metadata URL form', async () => {
  const blocked = [
    'http://127.0.0.1/',
    'http://127.0.0.1:8080/admin',
    'http://127.1/',
    'http://0177.0.0.1/',
    'http://2130706433/',
    'http://0.0.0.0/',
    'http://10.1.2.3/',
    'http://172.16.0.1/',
    'http://192.168.1.1/',
    'http://100.64.0.1/',
    'http://169.254.169.254/latest/meta-data/',
    'http://[::1]/',
    'http://[0:0:0:0:0:ffff:7f00:1]/',
    'http://[fd00::1]/',
    'http://[fe80::1]/',
    'http://localhost/',
    'http://localhost./',
    'http://api.localhost/',
    'http://metadata.google.internal/computeMetadata/v1/',
    'http://printer.local/',
    'http://intranet/',
    'ftp://example.com/',
    'file:///etc/passwd',
    'http://user:password@example.com/'
  ];

  for (const url of blocked) {
    assert.equal(await isPublicLinkUrl(url), false, `expected ${url} to be refused`);
  }
});

test('allows public IP literals without touching DNS', async (t) => {
  const lookups = stubLookup(t, {});
  for (const url of ['http://8.8.8.8/', 'https://1.1.1.1/path?q=1', 'http://[2606:4700:4700::1111]/']) {
    assert.equal(await isPublicLinkUrl(url), true, `expected ${url} to be allowed`);
  }
  assert.deepEqual(lookups, []);
});

test('classifies addresses and hostnames directly', () => {
  for (const address of ['127.0.0.1', '10.0.0.1', '169.254.169.254', '::1', '::ffff:127.0.0.1', 'fd00::1', 'fe80::1', 'ff02::1', '2001:db8::1']) {
    assert.equal(isPrivateAddress(address), true, `expected ${address} to be private`);
  }
  for (const address of ['8.8.8.8', '1.1.1.1', '2606:4700:4700::1111']) {
    assert.equal(isPrivateAddress(address), false, `expected ${address} to be public`);
  }
  for (const host of ['localhost', 'localhost.', 'foo.local', 'bar.internal', 'metadata.google.internal', 'intranet']) {
    assert.equal(isBlockedLinkHost(host), true, `expected ${host} to be blocked`);
  }
  for (const host of ['example.com', 'sub.example.co.uk']) {
    assert.equal(isBlockedLinkHost(host), false, `expected ${host} to be allowed`);
  }
});

test('refuses a hostname that resolves to a private address', async (t) => {
  const lookups = stubLookup(t, {
    'public.example': ['93.184.216.34'],
    'mixed.example': ['93.184.216.34', '10.0.0.5'],
    'internal.example': ['192.168.1.20'],
    'loopback.example': ['127.0.0.1'],
    'mapped.example': ['::ffff:127.0.0.1']
  });

  assert.equal(await isPublicLinkUrl('http://public.example/page'), true);
  assert.equal(await isPublicLinkUrl('http://internal.example/'), false);
  assert.equal(await isPublicLinkUrl('http://loopback.example/'), false);
  assert.equal(await isPublicLinkUrl('http://mapped.example/'), false);
  // One private answer among public ones is enough to refuse the name.
  assert.equal(await isPublicLinkUrl('http://mixed.example/'), false);
  // A name that does not resolve fails closed.
  assert.equal(await isPublicLinkUrl('http://missing.example/'), false);
  assert.deepEqual(lookups, ['public.example', 'internal.example', 'loopback.example', 'mapped.example', 'mixed.example', 'missing.example']);
});

test('refuses a private hostname before issuing any request', async (t) => {
  stubLookup(t, { 'rebind.example': ['10.0.0.5'] });
  const requests = stubTransport(t, {});

  assert.equal(await fetchLinkPreviewHtml('http://rebind.example/notes'), null);
  assert.deepEqual(requests, []);
});

test('pins the checked addresses on the connection lookup', async (t) => {
  stubLookup(t, { 'start.example': ['93.184.216.34', '93.184.216.35'] });
  const requests = stubTransport(t, { 'http://start.example/a': htmlResponse('<title>Pinned</title>') });

  const preview = await fetchLinkPreviewHtml('http://start.example/a');
  assert.equal(preview.html, '<title>Pinned</title>');
  const lookup = requests[0].lookup;
  const all = await new Promise((resolve, reject) => lookup('start.example', { all: true }, (error, addresses) => error ? reject(error) : resolve(addresses)));
  assert.deepEqual(all, [{ address: '93.184.216.34', family: 4 }, { address: '93.184.216.35', family: 4 }]);
  const single = await new Promise((resolve, reject) => lookup('start.example', { family: 4 }, (error, address, family) => error ? reject(error) : resolve({ address, family })));
  assert.deepEqual(single, { address: '93.184.216.34', family: 4 });
});

test('never follows a redirect into a private network', async (t) => {
  stubLookup(t, { 'start.example': ['93.184.216.34'], 'inside.example': ['10.0.0.5'] });
  const requests = stubTransport(t, {
    'http://start.example/go': redirectResponse('http://inside.example/admin')
  });

  assert.equal(await fetchLinkPreviewHtml('http://start.example/go'), null);
  assert.deepEqual(requests.map((entry) => entry.url), ['http://start.example/go']);
});

test('never follows a redirect to a metadata, loopback or IPv6 loopback target', async (t) => {
  stubLookup(t, { 'start.example': ['93.184.216.34'] });
  const requests = stubTransport(t, {
    'http://start.example/a': redirectResponse('http://169.254.169.254/latest/meta-data/'),
    'http://start.example/b': redirectResponse('http://127.0.0.1:8080/'),
    'http://start.example/c': redirectResponse('http://[::1]/'),
    'http://start.example/d': redirectResponse('file:///etc/passwd'),
    'http://start.example/e': redirectResponse('http://printer.local/router-admin'),
    'http://start.example/f': redirectResponse('//169.254.169.254/latest/meta-data/')
  });

  for (const url of ['http://start.example/a', 'http://start.example/b', 'http://start.example/c', 'http://start.example/d', 'http://start.example/e', 'http://start.example/f']) {
    assert.equal(await fetchLinkPreviewHtml(url), null, `expected ${url} to be refused`);
  }
  assert.deepEqual(requests.map((entry) => entry.url), ['http://start.example/a', 'http://start.example/b', 'http://start.example/c', 'http://start.example/d', 'http://start.example/e', 'http://start.example/f']);
});

test('refuses a redirect whose hostname resolves to a private address', async (t) => {
  stubLookup(t, { 'start.example': ['93.184.216.34'], 'rebind.example': ['93.184.216.35', '10.1.2.3'] });
  const requests = stubTransport(t, {
    'http://start.example/go': redirectResponse('http://rebind.example/internal')
  });

  assert.equal(await fetchLinkPreviewHtml('http://start.example/go'), null);
  assert.deepEqual(requests.map((entry) => entry.url), ['http://start.example/go']);
});

test('follows redirects that stay public and returns the final page', async (t) => {
  stubLookup(t, { 'start.example': ['93.184.216.34'], 'end.example': ['93.184.216.36'] });
  const requests = stubTransport(t, {
    'http://start.example/a': redirectResponse('/b'),
    'http://start.example/b': redirectResponse('https://end.example/final'),
    'https://end.example/final': htmlResponse('<html><title>Study notes</title></html>')
  });

  const preview = await fetchLinkPreviewHtml('http://start.example/a');
  assert.equal(preview.response.status, 200);
  assert.equal(preview.response.url, 'https://end.example/final');
  assert.equal(preview.html, '<html><title>Study notes</title></html>');
  assert.deepEqual(requests.map((entry) => entry.url), ['http://start.example/a', 'http://start.example/b', 'https://end.example/final']);
});

test('stops after three redirects without requesting the next target', async (t) => {
  stubLookup(t, {
    'one.example': ['93.184.216.34'],
    'two.example': ['93.184.216.35'],
    'three.example': ['93.184.216.36'],
    'four.example': ['93.184.216.37']
  });
  const requests = stubTransport(t, {
    'http://one.example/1': redirectResponse('http://two.example/2'),
    'http://two.example/2': redirectResponse('http://three.example/3'),
    'http://three.example/3': redirectResponse('http://four.example/4'),
    'http://four.example/4': redirectResponse('http://five.example/5')
  });

  assert.equal(await fetchLinkPreviewHtml('http://one.example/1'), null);
  assert.equal(requests.length, 4);
  assert.equal(requests.some((entry) => entry.url === 'http://five.example/5'), false);
});

test('treats a redirect without a location as a failure', async (t) => {
  stubLookup(t, { 'start.example': ['93.184.216.34'] });
  stubTransport(t, { 'http://start.example/a': redirectResponse('', 302) });

  assert.equal(await fetchLinkPreviewHtml('http://start.example/a'), null);
});

test('reads no more than 500 KB of preview HTML', async (t) => {
  stubLookup(t, { 'start.example': ['93.184.216.34'] });
  stubTransport(t, { 'http://start.example/a': { status: 200, chunks: ['x'.repeat(300000), 'x'.repeat(300000)] } });

  const preview = await fetchLinkPreviewHtml('http://start.example/a');
  assert.equal(preview.html.length, 500000);
});

test('never issues a request for a blocked preview target', async () => {
  assert.equal(await fetchLinkPreviewHtml('http://127.0.0.1:9/'), null);
  assert.equal(await fetchLinkPreviewHtml('http://169.254.169.254/latest/meta-data/'), null);
  assert.equal(await fetchLinkPreviewHtml('not a url'), null);
});
