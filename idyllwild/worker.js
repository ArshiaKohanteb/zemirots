// Idyllwild Shabbaton: Cloudflare Worker serving zemirots.com/idyllwild
// Bindings: TRIP (KV namespace). The organizer code is set in the Cloudflare dashboard, not stored here.
// Page source order: idyllwild/index.html in the GitHub repo (if pushed), else the page uploaded to KV.
const SECTIONS = ['info', 'guests', 'costs', 'tasks', 'food', 'plan', 'rides', 'rsvps'];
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
  delete d.tasks; delete d.rsvps;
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
