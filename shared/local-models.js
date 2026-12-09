// A local-only URL can be reached from the user's network, not from a hosted
// server. Cloud chats send requests for these providers to a connected device.
const privateV4 = /^(?:127(?:\.\d{1,3}){3}|10(?:\.\d{1,3}){3}|192\.168(?:\.\d{1,3}){2}|172\.(?:1[6-9]|2\d|3[01])(?:\.\d{1,3}){2})$/;
const localSuffix = /\.(?:local|localhost|lan|internal|home|home\.arpa)$/i;

export function localModelHost(hostname) {
  const host = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!host) return false;
  if (host === '::1' || host === '0:0:0:0:0:0:0:1') return true;
  if (/^(?:f[cd][0-9a-f]{2}|fe[89ab][0-9a-f]):/.test(host)) return true;
  if (privateV4.test(host) || localSuffix.test(host)) return true;
  // A single label is a computer or container name on the local network.
  return !host.includes('.') && !host.includes(':');
}

export function isLocalModelUrl(value) {
  if (typeof value !== 'string') return false;
  let url;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return false;
  return localModelHost(url.hostname);
}

export function localProviderUrl(value) {
  if (!isLocalModelUrl(value)) return null;
  const url = new URL(value);
  if (url.search || url.hash) return null;
  return url.href.replace(/\/+$/, '');
}
