// ACKMAN prices. The app calls this on every open and gets back CSV in its price format
// (key,symbol,price,currency,closeyest,tradetime,name,chgpct, then the Bank of Israel rates).
// It reads public price pages only, from a fixed list of sources, and answers only a valid ACKMAN access key.
// Nothing is guessed: a source that fails is skipped, and the app keeps its last saved price, marked with its date.

const SB_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SB_PUBLIC_KEY = 'sb_publishable_nY-xh7B83I4lgn9Z_vfMxQ_9qCBlU0m'; // the project's publishable key: public by design, the app ships it too
const UA = 'ACKMAN/1.0 (personal portfolio viewer)';
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'content-type',
};
const BOI_URL = 'https://edge.boi.gov.il/FusionEdgeServer/sdmx/v2/data/dataflow/BOI.STATISTICS/EXR/1.0/'
  + 'RER_USD_ILS+RER_EUR_ILS+RER_GBP_ILS?lastNObservations=1&format=csv';

type Row = { key: string; symbol: string; price: number; currency: string; closeyest: number | null; tradetime: string; name: string; chgpct: string };
type Src = [string, string];
type Item = { key: string; name?: string; src: Src[] };

const ID: Record<string, RegExp> = {
  bizetf: /^\d{5,9}$/, bizfund: /^\d{5,9}$/, justetf: /^[A-Z]{2}[A-Z0-9]{9}\d$/,
  yahoo: /^[A-Z0-9.\-^=]{1,15}$/, stooq: /^[a-z0-9.\-]{1,15}$/,
};

const cache = new Map<string, { at: number; row: Row | null; text?: string }>();

async function get(url: string, ms = 9000): Promise<string> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: '*/*' }, signal: ctl.signal });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return await r.text();
  } finally { clearTimeout(t); }
}

const num = (s: string | undefined | null) => {
  const n = parseFloat(String(s ?? '').replace(/,/g, ''));
  return isFinite(n) ? n : NaN;
};

async function bizEtf(id: string, it: Item): Promise<Row> {
  const t = await get('https://www.bizportal.co.il/tradedfund/quote/generalview/' + id);
  const box = t.slice(t.indexOf('id="paper_change"'), t.indexOf('id="paper_change"') + 2500);
  const p = num(/top-rate-line[^>]*>\s*<div class="num">\s*([0-9][0-9,]*\.?[0-9]*)\s*</.exec(box)?.[1]);
  const c = /class="num percent[^"]*"[^>]*>\s*<span>\s*(-?[0-9.]+)\s*%/.exec(box)?.[1];
  const d = /נכון ל:\s*(\d{2})\/(\d{2})\/(\d{4})/.exec(box);
  if (!(p > 0)) throw new Error('no price');
  return { key: it.key, symbol: 'BIZETF:' + id, price: p, currency: 'ILA', closeyest: null,
    tradetime: d ? `${d[3]}-${d[2]}-${d[1]}` : '', name: it.name ?? '', chgpct: c != null ? c + '%' : '' };
}

async function bizFund(id: string, it: Item): Promise<Row> {
  const t = await get('https://www.bizportal.co.il/mutualfunds/quote/generalview/' + id);
  const box = t.slice(t.indexOf('id="paper_change"'), t.indexOf('id="paper_change"') + 2500);
  const p = num(/מחיר פדיון<\/div>\s*<div class="num">\s*([0-9][0-9,]*\.?[0-9]*)\s*</.exec(box)?.[1]);
  const c = /class="num percent[^"]*"[^>]*>\s*<span>\s*(-?[0-9.]+)\s*%/.exec(box)?.[1];
  if (!(p > 0)) throw new Error('no price');
  // Bizportal shows no date next to a fund's price; the app labels it "latest published NAV".
  return { key: it.key, symbol: 'BIZ:' + id, price: p, currency: 'ILA', closeyest: null, tradetime: '', name: it.name ?? '',
    chgpct: c != null ? c + '%' : '' };
}

async function justEtf(isin: string, it: Item): Promise<Row> {
  const j = JSON.parse(await get(`https://www.justetf.com/api/etfs/${isin}/quote?locale=en&currency=EUR&isin=${isin}`));
  const p = num(j?.latestQuote?.raw), y = num(j?.previousQuote?.raw);
  if (!(p > 0)) throw new Error('no price');
  return { key: it.key, symbol: 'JUSTETF:' + isin, price: p, currency: 'EUR', closeyest: y > 0 ? y : null,
    tradetime: String(j?.latestQuoteDate ?? ''), name: it.name ?? '', chgpct: '' };
}

async function yahoo(sym: string, it: Item): Promise<Row> {
  const j = JSON.parse(await get(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?range=1d&interval=1d`));
  const m = j?.chart?.result?.[0]?.meta;
  let p = num(m?.regularMarketPrice), y = num(m?.chartPreviousClose ?? m?.previousClose), c = String(m?.currency ?? '');
  if (!(p > 0) || !/^[A-Za-z]{3}$/.test(c)) throw new Error('no price');
  if (c === 'GBp') { p /= 100; y /= 100; c = 'GBP'; }
  const ts = num(m?.regularMarketTime);
  return { key: it.key, symbol: 'YF:' + sym, price: p, currency: c.toUpperCase(), closeyest: y > 0 ? y : null,
    tradetime: ts > 0 ? new Date(ts * 1000).toISOString().slice(0, 10) : '', name: it.name ?? '', chgpct: '' };
}

async function stooq(sym: string, it: Item): Promise<Row> {
  const lines = (await get(`https://stooq.com/q/l/?s=${sym}&f=sd2t2c&h&e=csv`)).trim().split(/\r?\n/);
  const h = lines[0].split(','), r = (lines[1] ?? '').split(',');
  const v = (n: string) => r[h.indexOf(n)];
  const p = num(v('Close'));
  if (!(p > 0)) throw new Error('no price');
  return { key: it.key, symbol: 'STOOQ:' + sym, price: p, currency: sym.endsWith('.us') ? 'USD' : '', closeyest: null,
    tradetime: /^\d{4}-\d\d-\d\d$/.test(v('Date') ?? '') ? v('Date') : '', name: it.name ?? '', chgpct: '' };
}

const RUN: Record<string, (id: string, it: Item) => Promise<Row>> = { bizetf: bizEtf, bizfund: bizFund, justetf: justEtf, yahoo, stooq };

async function priceOf(it: Item, ttl: number, errs: string[]): Promise<Row | null> {
  for (const [src, id] of it.src) {
    const ck = src + ':' + id, hit = cache.get(ck);
    if (hit && Date.now() - hit.at < ttl && hit.row) return { ...hit.row, key: it.key };
    try {
      const row = await RUN[src](id, it);
      if (!row.currency) throw new Error('no currency');
      cache.set(ck, { at: Date.now(), row });
      return row;
    } catch (e) { errs.push(`${it.key} ${src}: ${(e as Error).message}`); }
  }
  return null;
}

async function boi(ttl: number, errs: string[]): Promise<string> {
  const hit = cache.get('boi');
  if (hit && Date.now() - hit.at < ttl && hit.text) return hit.text;
  try {
    const text = (await get(BOI_URL)).trim();
    if (!text.startsWith('SERIES_CODE')) throw new Error('unexpected format');
    cache.set('boi', { at: Date.now(), row: null, text });
    return text;
  } catch (e) { errs.push('BOI: ' + (e as Error).message); return ''; }
}

async function allowed(k: unknown): Promise<boolean> {
  if (typeof k !== 'string' || !/^[A-Za-z0-9_-]{20,128}$/.test(k)) return false;
  const r = await fetch(`${SB_URL}/rest/v1/rpc/api`, {
    method: 'POST', headers: { apikey: SB_PUBLIC_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ k, op: 'check', payload: {} }),
  });
  return r.ok;
}

function valid(x: unknown): Item[] | null {
  if (!Array.isArray(x) || x.length > 40) return null;
  const out: Item[] = [];
  for (const it of x) {
    if (!it || typeof it.key !== 'string' || !/^[A-Za-z0-9.]{1,20}$/.test(it.key) || !Array.isArray(it.src) || it.src.length > 3) return null;
    const src: Src[] = [];
    for (const s of it.src) {
      if (!Array.isArray(s) || !ID[s[0]] || typeof s[1] !== 'string' || !ID[s[0]].test(s[1])) return null;
      src.push([s[0], s[1]]);
    }
    out.push({ key: it.key, name: typeof it.name === 'string' ? it.name.slice(0, 60) : '', src });
  }
  return out;
}

const q = (v: unknown) => {
  const s = v == null ? '' : String(v);
  return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
  if (req.method !== 'POST') return new Response('POST only', { status: 405, headers: CORS });
  let body: { k?: unknown; items?: unknown; fresh?: unknown };
  try { body = JSON.parse(await req.text()); } catch { return new Response('bad request', { status: 400, headers: CORS }); }
  if (!(await allowed(body.k))) return new Response('not allowed', { status: 403, headers: CORS });
  const items = valid(body.items);
  if (!items) return new Response('bad items', { status: 400, headers: CORS });
  const ttl = body.fresh ? 15000 : 60000, errs: string[] = [];
  const [rows, rates] = await Promise.all([Promise.all(items.map((it) => priceOf(it, ttl, errs))), boi(ttl * 5, errs)]);
  const out = ['key,symbol,price,currency,closeyest,tradetime,name,chgpct'];
  for (const r of rows) if (r) out.push([r.key, r.symbol, r.price, r.currency, r.closeyest ?? '', r.tradetime, r.name, r.chgpct].map(q).join(','));
  for (const e of errs) out.push(['#error', e].map(q).join(','));
  if (rates) out.push('', rates);
  return new Response(out.join('\n') + '\n', {
    headers: { ...CORS, 'Content-Type': 'text/csv; charset=utf-8', 'Cache-Control': 'no-store' },
  });
});
