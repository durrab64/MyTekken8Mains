import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = dirname(fileURLToPath(import.meta.url));
const files = readdirSync(dir).filter((f) => f.endsWith('.json') && !f.startsWith('summary')).sort();

const num = (a) => (a && typeof a.numericValue === 'number' ? a.numericValue : null);

function lcpInfo(a) {
  const b = a['lcp-breakdown-insight'];
  if (!b || !b.details) return { element: null, breakdown: null };
  const items = b.details.items || [];
  const breakdown = {};
  let element = null;
  for (const it of items) {
    if (it.type === 'table') {
      for (const row of it.items || []) breakdown[row.subpart] = row.duration;
    }
    if (it.type === 'node') element = it.selector || null;
  }
  return { element, breakdown };
}

const runs = [];
for (const f of files) {
  const j = JSON.parse(readFileSync(join(dir, f), 'utf8'));
  const A = j.audits || {};
  const cs = j.configSettings || {};
  const { element, breakdown } = lcpInfo(A);
  const mt = {};
  let totalMain = 0;
  for (const it of A['mainthread-work-breakdown']?.details?.items || []) {
    mt[it.group] = Math.round(it.duration);
    totalMain += it.duration;
  }
  const reqs = A['network-requests']?.details?.items || [];
  const byExt = {};
  for (const r of reqs) {
    const u = r.url || '';
    const ext = (u.match(/\.(woff2?|png|webp|jpe?g|js|css|svg|ico|json)(\?|$)/) || [, 'other'])[1];
    byExt[ext] = (byExt[ext] || 0) + (r.transferSize || 0);
  }
  const topReq = reqs
    .map((r) => ({ url: (r.url || '').replace('http://localhost:4174/', ''), kib: Math.round((r.transferSize || 0) / 1024) }))
    .sort((a, b) => b.kib - a.kib)
    .slice(0, 6);
  const shiftSel = (A['layout-shifts']?.details?.items || [])
    .map((i) => i.node?.selector || null)
    .filter(Boolean);
  const boot = (A['bootup-time']?.details?.items || []).map((i) => ({
    url: (i.url || '').replace('http://localhost:4174/', '').slice(-46),
    total: Math.round(i.total),
    scripting: Math.round(i.scripting),
  }));
  runs.push({
    name: f.replace('.json', ''),
    score: j.categories?.performance?.score != null ? Math.round(j.categories.performance.score * 100) : null,
    fcp: num(A['first-contentful-paint']),
    lcp: num(A['largest-contentful-paint']),
    si: num(A['speed-index']),
    tbt: num(A['total-blocking-time']),
    cls: num(A['cumulative-layout-shift']),
    tti: num(A['interactive']),
    byteKiB: num(A['total-byte-weight']) ? num(A['total-byte-weight']) / 1024 : null,
    reqCount: reqs.length,
    mainThreadMs: Math.round(totalMain),
    mt,
    lcpElement: element,
    lcpBreakdown: breakdown,
    lcpDiscoveryScore: A['lcp-discovery-insight']?.score ?? null,
    prioritizeLcp: A['prioritize-lcp-image']?.score ?? null,
    shiftSelectors: [...new Set(shiftSel)],
    byExtKiB: Object.fromEntries(Object.entries(byExt).map(([k, v]) => [k, Math.round(v / 1024)])),
    topReq,
    boot,
    config: {
      formFactor: cs.formFactor,
      throttlingMethod: cs.throttlingMethod,
      throttling: cs.throttling,
      screen: cs.screenEmulation ? `${cs.screenEmulation.width}x${cs.screenEmulation.height} dpr${cs.screenEmulation.deviceScaleFactor}` : null,
    },
  });
}

const median = (arr) => {
  const s = arr.filter((v) => v !== null && v !== undefined).sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : null;
};
const groups = {};
for (const r of runs) (groups[r.name.replace(/-run\d+$/, '')] ||= []).push(r);
const metrics = ['score', 'fcp', 'lcp', 'si', 'tbt', 'cls', 'tti', 'byteKiB', 'reqCount', 'mainThreadMs'];
const out = {};
for (const [g, rs] of Object.entries(groups)) {
  out[g] = {
    median: Object.fromEntries(metrics.map((m) => [m, median(rs.map((r) => r[m]))])),
    raw: Object.fromEntries(metrics.map((m) => [m, rs.map((r) => r[m])])),
    lcpElements: [...new Set(rs.map((r) => r.lcpElement))],
    lcpBreakdownMedian: rs[0]?.lcpBreakdown
      ? Object.fromEntries(Object.keys(rs[0].lcpBreakdown).map((k) => [k, median(rs.map((r) => r.lcpBreakdown?.[k]))]))
      : null,
    mtMedian: rs[0]?.mt
      ? Object.fromEntries(Object.keys(rs[0].mt).map((k) => [k, median(rs.map((r) => r.mt?.[k]))]))
      : null,
    shiftSelectors: [...new Set(rs.flatMap((r) => r.shiftSelectors))],
    byExtKiB: rs[0]?.byExtKiB,
    topReq: rs[0]?.topReq,
    boot: rs[0]?.boot,
    config: rs[0]?.config,
    prioritizeLcp: rs.map((r) => r.prioritizeLcp),
    lcpDiscoveryScore: rs.map((r) => r.lcpDiscoveryScore),
  };
}
console.log(JSON.stringify({ runCount: runs.length, summary: out }, null, 1));
