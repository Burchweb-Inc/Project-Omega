// Guards for the one place where the server fetches a URL a user typed.
// Loopback, private ranges and cloud metadata endpoints (169.254.169.254) are refused
// before any request. The validated address is pinned for the connection, so DNS
// rebinding cannot move the request to a private host after the check.

const dns = require('node:dns');
const http = require('node:http');
const https = require('node:https');
const net = require('node:net');

const LINK_PREVIEW_TIMEOUT_MS = 5000;
const LINK_PREVIEW_REDIRECT_LIMIT = 3;
const LINK_PREVIEW_MAX_BYTES = 500000;
const BLOCKED_LINK_HOSTS = new Set(['localhost', 'metadata', 'metadata.google.internal', 'instance-data']);
const BLOCKED_LINK_SUFFIXES = ['.localhost', '.local', '.internal', '.home.arpa'];
const PRIVATE_IPV4_BLOCKS = [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
  ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4]
];

function ipv4Value(address) { return address.split('.').reduce((total, part) => (total * 256) + Number(part), 0); }

function isPrivateIpv4(address) {
  const value = ipv4Value(address);
  return PRIVATE_IPV4_BLOCKS.some(([range, bits]) => {
    const base = ipv4Value(range);
    return value >= base && value < base + (2 ** (32 - bits));
  });
}

function isPrivateAddress(address) {
  if (net.isIPv4(address)) return isPrivateIpv4(address);
  if (!net.isIPv6(address)) return true;
  const lowered = address.toLowerCase();
  if (lowered === '::' || lowered === '::1') return true;
  // IPv4-mapped and NAT64 addresses hide an IPv4 target inside an IPv6 literal.
  if (lowered.startsWith('::ffff:') || lowered.startsWith('64:ff9b:')) return true;
  if (/^f[cd][0-9a-f]{2}:/.test(lowered)) return true;
  if (/^fe[89ab][0-9a-f]:/.test(lowered)) return true;
  if (/^ff[0-9a-f]{2}:/.test(lowered)) return true;
  if (lowered.startsWith('2001:db8:')) return true;
  return false;
}

function isBlockedLinkHost(hostname) {
  const host = hostname.toLowerCase().replace(/\.$/, '');
  if (!host || BLOCKED_LINK_HOSTS.has(host)) return true;
  if (BLOCKED_LINK_SUFFIXES.some((suffix) => host.endsWith(suffix))) return true;
  // Single-label names resolve through the host's own search domains.
  return !host.includes('.');
}

// Returns the URL and the addresses a connection may use, or null when refused.
async function resolvePublicLink(rawUrl) {
  let url;
  try { url = new URL(rawUrl); } catch (error) { return null; }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
  const hostname = url.hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(hostname)) {
    return isPrivateAddress(hostname) ? null : { url, addresses: [{ address: hostname, family: net.isIPv6(hostname) ? 6 : 4 }] };
  }
  if (isBlockedLinkHost(hostname)) return null;
  let addresses;
  try { addresses = await dns.promises.lookup(hostname, { all: true, verbatim: true }); }
  catch (error) { return null; }
  if (!addresses.length || addresses.some((entry) => isPrivateAddress(entry.address))) return null;
  return { url, addresses };
}

async function isPublicLinkUrl(rawUrl) {
  return Boolean(await resolvePublicLink(rawUrl));
}

function requestPreview(url, addresses, signal) {
  const transport = url.protocol === 'https:' ? https : http;
  // net.connect calls lookup on the hostname; answer only with the checked addresses.
  const lookup = (hostname, options, callback) => {
    if (options?.all) callback(null, addresses);
    else callback(null, addresses[0].address, addresses[0].family);
  };
  return new Promise((resolve, reject) => {
    const request = transport.request(url, {
      method: 'GET',
      signal,
      lookup,
      headers: { Accept: 'text/html,application/xhtml+xml' }
    }, resolve);
    request.on('error', reject);
    request.end();
  });
}

function readPreviewBody(response) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    const finish = () => resolve(Buffer.concat(chunks).toString('utf8'));
    response.on('data', (chunk) => {
      const remaining = LINK_PREVIEW_MAX_BYTES - size;
      if (remaining <= 0) return;
      chunks.push(chunk.length > remaining ? chunk.subarray(0, remaining) : chunk);
      size += Math.min(chunk.length, remaining);
      if (size >= LINK_PREVIEW_MAX_BYTES) {
        finish();
        response.destroy();
      }
    });
    response.on('end', finish);
    response.on('error', reject);
  });
}

// Follows redirects by hand so every hop is validated, within one overall timeout.
async function fetchLinkPreviewHtml(link) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), LINK_PREVIEW_TIMEOUT_MS);
  try {
    let target = link;
    for (let hop = 0; hop <= LINK_PREVIEW_REDIRECT_LIMIT; hop++) {
      const resolved = await resolvePublicLink(target);
      if (!resolved || controller.signal.aborted) return null;
      const response = await requestPreview(resolved.url, resolved.addresses, controller.signal);
      if (response.statusCode >= 300 && response.statusCode < 400) {
        const location = response.headers.location;
        response.resume();
        if (!location) return null;
        target = new URL(location, resolved.url).href;
        continue;
      }
      const html = await readPreviewBody(response);
      return { response: { status: response.statusCode, url: resolved.url.href }, html };
    }
    return null;
  } catch (error) {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

module.exports = {
  isBlockedLinkHost,
  isPrivateAddress,
  isPublicLinkUrl,
  fetchLinkPreviewHtml
};
