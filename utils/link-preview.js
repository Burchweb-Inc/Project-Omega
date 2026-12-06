// Guards for the one place where the server fetches a URL a user typed.
// A task title is enough to reach the network, so loopback, private ranges and
// cloud metadata endpoints (169.254.169.254) must be refused before any request.

const dns = require('node:dns');
const net = require('node:net');

const LINK_PREVIEW_TIMEOUT_MS = 5000;
const LINK_PREVIEW_REDIRECT_LIMIT = 3;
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

async function isPublicLinkUrl(rawUrl) {
  let url;
  try { url = new URL(rawUrl); } catch (error) { return false; }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return false;
  const hostname = url.hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(hostname)) return !isPrivateAddress(hostname);
  if (isBlockedLinkHost(hostname)) return false;
  let addresses;
  try { addresses = await dns.promises.lookup(hostname, { all: true, verbatim: true }); }
  catch (error) { return false; }
  return addresses.length > 0 && addresses.every((entry) => !isPrivateAddress(entry.address));
}

// Follows redirects by hand so every hop is validated, within one overall timeout.
async function fetchLinkPreviewHtml(link) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), LINK_PREVIEW_TIMEOUT_MS);
  try {
    let target = link;
    for (let hop = 0; hop <= LINK_PREVIEW_REDIRECT_LIMIT; hop++) {
      if (!(await isPublicLinkUrl(target))) return null;
      const response = await fetch(target, { signal: controller.signal, redirect: 'manual', headers: { Accept: 'text/html,application/xhtml+xml' } });
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        if (!location) return null;
        target = new URL(location, target).href;
        continue;
      }
      return { response, html: (await response.text()).slice(0, 500000) };
    }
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
