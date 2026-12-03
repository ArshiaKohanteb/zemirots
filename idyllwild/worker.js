// Idyllwild Shabbaton: Cloudflare Worker serving zemirots.com/idyllwild
// Bindings: TRIP (KV namespace). Optional: ADMIN_PIN (required), ANTHROPIC_API_KEY (secret, turns on receipt reading), CLAUDE_MODEL.
// Page source order: idyllwild/index.html in the GitHub repo (if pushed), else the page uploaded to KV.
const SECTIONS = ['info', 'guests', 'costs', 'tasks', 'food', 'plan', 'rides', 'rsvps', 'receipts'];
const GH_PAGE = 'https://raw.githubusercontent.com/ArshiaKohanteb/zemirots/main/idyllwild/index.html';
const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const wait = ms => new Promise(r => setTimeout(r, ms));
const readTrip = async env => (await env.TRIP.get('trip', { type: 'json' })) || { rev: 0, data: {} };
async function gunzipB64(b64) {
  const bin = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
  return await new Response(new Blob([bin]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
}
function publicView(t) {
  const d = JSON.parse(JSON.stringify(t.data || {}));
  if (d.info) delete d.info.notes;
  if (d.guests && Array.isArray(d.guests.list)) d.guests.list = d.guests.list.map(({ id, name, status, pays, ride }) => ({ id, name, status, pays, ride }));
  delete d.tasks; delete d.rsvps; delete d.receipts;
  return { rev: t.rev, data: d };
}
export default {
  async fetch(req, env) {
    const url = new URL(req.url), p = url.pathname.replace(/\/+$/, '') || '/';
    const PIN = String(env.ADMIN_PIN || crypto.randomUUID()), okPin = () => req.headers.get('x-pin') === PIN;
    if (p === '/idyllwild' || p === '/idyllwild/index.html') {
      let page = null;
      try { const g = await fetch(GH_PAGE, { cf: { cacheTtl: 60, cacheEverything: true } }); if (g.ok) { const t = await g.text(); if (t.includes('/idyllwild/api')) page = t; } } catch (e) {}
      if (!page) { const k = await env.TRIP.get('page'); if (k) page = await gunzipB64(k); }
      return new Response(page || '<!DOCTYPE html><meta name=viewport content="width=device-width"><title>Idyllwild</title><p style="font:20px system-ui;padding:40px">Trip page coming soon.</p>', { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' } });
    }
    const im = p.match(/^\/idyllwild\/img\/([a-z0-9-]+\.(?:jpg|png|webp))$/);
    if (im && req.method === 'GET') {
      const { value, metadata } = await env.TRIP.getWithMetadata('img:' + im[1], { type: 'arrayBuffer' });
      if (!value) return new Response('not found', { status: 404 });
      return new Response(value, { headers: { 'content-type': (metadata && metadata.type) || 'image/jpeg', 'cache-control': 'public, max-age=86400' } });
    }
    const up = p.match(/^\/idyllwild\/api\/admin\/img\/([a-z0-9-]+\.(?:jpg|png|webp))$/);
    if (up && req.method === 'PUT') {
      if (!okPin()) { await wait(800); return json({ error: 'pin' }, 401); }
      const buf = await req.arrayBuffer(); if (buf.byteLength > 6e6) return json({ error: 'big' }, 413);
      await env.TRIP.put('img:' + up[1], buf, { metadata: { type: req.headers.get('content-type') || 'image/jpeg' } });
      return json({ ok: true, src: '/idyllwild/img/' + up[1] });
    }
    const rc = p.match(/^\/idyllwild\/api\/admin\/rc\/(rc-[a-z0-9]+\.jpg)$/);
    if (rc) {
      if (!okPin()) { await wait(800); return json({ error: 'pin' }, 401); }
      const k = 'rc:' + rc[1];
      if (req.method === 'PUT') { const buf = await req.arrayBuffer(); if (buf.byteLength > 5e6) return json({ error: 'big' }, 413); await env.TRIP.put(k, buf); return json({ ok: true }); }
      if (req.method === 'GET') { const v = await env.TRIP.get(k, { type: 'arrayBuffer' }); return v ? new Response(v, { headers: { 'content-type': 'image/jpeg', 'cache-control': 'private, max-age=86400' } }) : new Response('not found', { status: 404 }); }
    }
    if (p === '/idyllwild/api/admin/scan' && req.method === 'POST') {
      if (!okPin()) { await wait(800); return json({ error: 'pin' }, 401); }
      if (!env.ANTHROPIC_API_KEY) return json({ error: 'nokey' }, 501);
      let b; try { b = await req.json(); } catch (e) { return json({ error: 'json' }, 400); }
      const img = String(b.img || ''); if (!img || img.length > 7e6) return json({ error: 'img' }, 400);
      const cats = (Array.isArray(b.cats) ? b.cats : []).slice(0, 40).map(c => String(c.id).slice(0, 20) + ': ' + String(c.name).slice(0, 60)).join('\n');
      const prompt = 'This is a photo of a purchase receipt for a group trip. Read it and reply with JSON only, no other text, in this shape:\n{"readable":true,"merchant":"","date":"YYYY-MM-DD","total":0,"tax":0,"items":[{"name":"","qty":1,"price":0}],"category":"","new_category":""}\ntotal is the final amount paid, including tax and tip. merchant is the store name. category is the id of the budget line below that this purchase belongs to, or "" if none fits; if none fits, put a short name for a new budget line in new_category. If the image is not a readable receipt, set readable to false.\nBudget lines:\n' + (cats || '(none)');
      const r = await fetch('https://api.anthropic.com/v1/messages', { method: 'POST', headers: { 'x-api-key': env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' }, body: JSON.stringify({ model: env.CLAUDE_MODEL || 'claude-haiku-5-5', max_tokens: 2000, messages: [{ role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: img } }, { type: 'text', text: prompt }] }] }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) return json({ error: 'claude', status: r.status, detail: String((j.error && j.error.message) || '').slice(0, 200) }, 502);
      const t = ((j.content || []).find(x => x.type === 'text') || {}).text || '';
      try { return json({ ok: true, r: JSON.parse(t.slice(t.indexOf('{'), t.lastIndexOf('}') + 1)) }); } catch (e) { return json({ error: 'parse' }, 502); }
    }
    if (p === '/idyllwild/api/trip' && req.method === 'GET') return json(publicView(await readTrip(env)));
    if (p === '/idyllwild/api/login' && req.method === 'POST') {
      let b = {}; try { b = await req.json(); } catch (e) {}
      if (String(b.pin || '') === PIN) return json({ ok: true });
      await wait(800); return json({ ok: false }, 401);
    }
    if (p === '/idyllwild/api/rsvp' && req.method === 'POST') {
      let b = {}; try { b = await req.json(); } catch (e) {}
      const name = String(b.name || '').trim().slice(0, 60), note = String(b.note || '').trim().slice(0, 300);
      if (!name) return json({ error: 'name' }, 400);
      const t = await readTrip(env); t.data = t.data || {};
      const r = t.data.rsvps || { list: [] }; if (!Array.isArray(r.list)) r.list = [];
      if (r.list.length >= 200) return json({ error: 'full' }, 429);
      r.list.push({ id: 'r' + Date.now().toString(36), name, note, coming: b.coming !== false, at: new Date().toISOString() });
      t.data.rsvps = r; t.rev = Date.now(); await env.TRIP.put('trip', JSON.stringify(t));
      return json({ ok: true });
    }
    if (p === '/idyllwild/api/admin' && req.method === 'GET') {
      if (!okPin()) { await wait(800); return json({ error: 'pin' }, 401); }
      return json(await readTrip(env));
    }
    if (p === '/idyllwild/api/admin/page' && req.method === 'PUT') {
      if (!okPin()) { await wait(800); return json({ error: 'pin' }, 401); }
      const b64 = await req.text();
      try { const t = await gunzipB64(b64); if (!t.includes('<!DOCTYPE html>')) throw 0; } catch (e) { return json({ error: 'page' }, 400); }
      await env.TRIP.put('page', b64); return json({ ok: true });
    }
    const m = p.match(/^\/idyllwild\/api\/admin\/([a-z]+)$/);
    if (m && req.method === 'PUT') {
      if (!okPin()) { await wait(800); return json({ error: 'pin' }, 401); }
      if (!SECTIONS.includes(m[1])) return json({ error: 'section' }, 400);
      const text = await req.text(); if (text.length > 200000) return json({ error: 'big' }, 413);
      let v; try { v = JSON.parse(text); } catch (e) { return json({ error: 'json' }, 400); }
      if (!v || typeof v !== 'object' || Array.isArray(v)) return json({ error: 'shape' }, 400);
      const t = await readTrip(env); t.data = t.data || {}; t.data[m[1]] = v; t.rev = Date.now();
      await env.TRIP.put('trip', JSON.stringify(t)); return json({ ok: true, rev: t.rev });
    }
    if (p.startsWith('/idyllwild/')) return Response.redirect(url.origin + '/idyllwild', 302);
    return fetch(req);
  }
};
