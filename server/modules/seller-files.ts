import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import https from 'node:https';
import type { Listing } from './inventory-catalog';

const privateIp = (ip: string) => {
  if (ip.startsWith('::ffff:')) return privateIp(ip.slice(7));
  if (ip === '::' || ip === '::1' || ip.startsWith('fc') || ip.startsWith('fd') || ip.startsWith('fe80:') || ip.startsWith('ff')) return true;
  const octets = ip.split('.').map(Number);
  return octets.length === 4 && (octets[0] === 10 || octets[0] === 127 || octets[0] === 0 || octets[0] >= 224 || (octets[0] === 100 && octets[1] >= 64 && octets[1] <= 127) || (octets[0] === 169 && octets[1] === 254) || (octets[0] === 172 && octets[1] >= 16 && octets[1] <= 31) || (octets[0] === 192 && (octets[1] === 0 || octets[1] === 168)) || (octets[0] === 198 && (octets[1] === 18 || octets[1] === 19)));
};
interface PublicOrigin { url: string; address: string; family: number }
async function publicOrigin(input: string): Promise<PublicOrigin | null> {
  try {
    const url = new URL(/^https:\/\//i.test(input) ? input : `https://${input}`);
    if (url.protocol !== 'https:' || !url.hostname.includes('.') || isIP(url.hostname) || (url.port && url.port !== '443') || url.username || url.password) return null;
    const addresses = await lookup(url.hostname, { all: true });
    if (!addresses.length || addresses.some((a) => privateIp(a.address))) return null;
    return { url: url.origin, address: addresses[0].address, family: addresses[0].family };
  } catch { return null; }
}
async function fetchFile(url: string, origin: PublicOrigin): Promise<string[] | null> {
  return new Promise((resolve) => {
    const request = https.get(url, {
      headers: { Accept: 'text/plain' }, timeout: 4500,
      lookup: ((_hostname: string, _options: unknown, callback: (error: NodeJS.ErrnoException | null, address: string, family: number) => void) => callback(null, origin.address, origin.family)) as never,
    }, (response) => {
      if (response.statusCode !== 200 || Number(response.headers['content-length'] ?? 0) > 1_000_000) { response.destroy(); resolve(null); return; }
      const chunks: Buffer[] = []; let size = 0;
      response.on('data', (chunk: Buffer) => { size += chunk.length; if (size > 1_000_000) { response.destroy(); resolve(null); } else chunks.push(chunk); });
      response.on('end', () => resolve(Buffer.concat(chunks).toString('utf8').split(/\r?\n/).map((line) => line.trim()).filter((line) => line && !line.startsWith('#'))));
      response.on('error', () => resolve(null));
    });
    request.on('timeout', () => { request.destroy(); resolve(null); });
    request.on('error', () => resolve(null));
  });
}
export async function checkSellerFiles(rows: Listing[]): Promise<Listing[]> {
  const sourceValues = [...new Set(rows.filter((row) => row.platform !== 'TV').map((row) => row.source_url || row.site_or_app))].slice(0, 20);
  const resolved = await Promise.all(sourceValues.map(async (value) => [value, await publicOrigin(value)] as const));
  const origins = new Map(resolved);
  const unique = [...new Map([...origins.values()].filter((v): v is PublicOrigin => Boolean(v)).map((v) => [v.url, v])).values()];
  const results = new Map<string, string[] | null>();
  await Promise.all(unique.map(async (origin) => {
    const candidates = rows.filter((r) => origins.get(r.source_url || r.site_or_app)?.url === origin.url);
    const appOnly = candidates.every((r) => r.platform === 'App' || r.platform === 'Mobile OTT');
    results.set(origin.url, await fetchFile(`${origin.url}/${appOnly ? 'app-ads.txt' : 'ads.txt'}`, origin));
  }));
  const at = new Date().toISOString();
  return rows.map((row) => {
    if (row.platform === 'TV') return { ...row, seller_check_status: 'not checked' };
    const origin = origins.get(row.source_url || row.site_or_app);
    const lines = origin ? results.get(origin.url) : null;
    return lines ? { ...row, seller_lines: lines, seller_check_status: 'checked', seller_checked_at: at } : { ...row, seller_lines: [], seller_check_status: 'not checked' };
  });
}
