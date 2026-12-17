import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = dirname(fileURLToPath(import.meta.url));
const files = readdirSync(dir).filter((f) => f.endsWith('.json') && !f.startsWith('summary'));

const seen = {};
for (const f of files) {
  const j = JSON.parse(readFileSync(join(dir, f), 'utf8'));
  const b = j.audits['lcp-breakdown-insight'];
  let src = null, loading = null, fp = null;
  const items = (b && b.details && b.details.items) || [];
  for (const it of items) {
    if (it.type === 'node' && it.snippet) {
      const m = it.snippet.match(/src="([^"]+)"/); if (m) src = m[1].split('/').pop();
      const l = it.snippet.match(/loading="([^"]+)"/); if (l) loading = l[1];
      const p = it.snippet.match(/fetchpriority="([^"]+)"/i); if (p) fp = p[1];
    }
  }
  const g = f.replace(/-run\d+$/, '');
  (seen[g] ||= new Set()).add(JSON.stringify({ src, loading, fetchpriority: fp }));
}
for (const [g, s] of Object.entries(seen)) console.log(g + ': ' + [...s].join(' | '));

const j = JSON.parse(readFileSync(join(dir, 'd1-desktop-standard-run1.json'), 'utf8'));
console.log('--- image/lazy audits present:', Object.keys(j.audits).filter(k => /image|preload|priority|lazy|render|font/i.test(k)).join(', '));

const dump = (id, fn) => {
  const a = j.audits[id];
  if (!a) { console.log(id + ': NOT PRESENT'); return; }
  console.log(id + ' score:', a.score, a.details ? JSON.stringify(fn(a.details)) : '');
};
dump('unused-javascript', (d) => (d.items || []).map(i => ({ u: (i.url || '').split('/').pop().slice(0, 34), kb: Math.round(i.totalBytes / 1024), wastedMs: Math.round(i.wastedMs) })));
dump('offscreen-images', (d) => (d.items || []).map(i => ({ u: (i.url || '').split('/').pop().slice(0, 34), wastedMs: Math.round(i.wastedMs) })));
dump('render-blocking-resources', (d) => (d.items || []).map(i => ({ u: (i.url || '').split('/').pop().slice(0, 34), wastedMs: Math.round(i.wastedMs) })));
dump('unused-css-rules', (d) => (d.items || []).map(i => ({ u: (i.url || '').split('/').pop().slice(0, 34), wastedBytes: Math.round(i.wastedBytes / 1024) })));
dump('largest-contentful-paint-element', () => 'n/a');
dump('unsized-images', (d) => (d.items || []).length);
dump('uses-optimized-images', (d) => (d.items || []).length);
dump('uses-responsive-images', (d) => (d.items || []).map(i => (i.url || '').split('/').pop()));
dump('prioritize-lcp-image', (d) => d.items ? (d.items || []).length : d);
dump('lcp-discovery-insight', (d) => d.items ? d.items.length : d);
dump('network-dependency-tree', () => 'n/a');
// image requests: loading attr of each fullbody image
const reqs = j.audits['network-requests'].details.items;
console.log('--- all requests:');
for (const r of reqs) console.log('  ', Math.round((r.transferSize || 0) / 1024) + 'KiB', (r.url || '').replace('http://localhost:4174/', '').slice(0, 70), r.statusCode, Math.round(r.networkRequestTime || 0) + '->' + Math.round(r.networkEndTime || 0));
