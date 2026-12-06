import { brokers } from '../lib/brokers.mjs';
import * as S from '../lib/shared.mjs';
export const config = { path: '/api/*' };
const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'Content-Type': 'application/json' } });
const trigger = (origin, id) => fetch(`${origin}/.netlify/functions/send-background`, { method: 'POST', headers: { 'x-internal': process.env.ADMIN_KEY }, body: JSON.stringify({ id }) });

async function admin(req, p, origin) {
  if (!process.env.ADMIN_KEY || req.headers.get('x-admin') !== process.env.ADMIN_KEY) return json({ error: 'Admin key wrong' }, 401);
  const body = req.method === 'POST' ? await req.json().catch(() => ({})) : {};
  if (p === '/api/admin/setup') return json(await S.tg('setWebhook', { url: origin + '/tg', secret_token: process.env.ADMIN_KEY, allowed_updates: ['message', 'edited_message'] }));
  if (p === '/api/admin/status') {
    const w = (await S.tg('getWebhookInfo', {})).result || {}, { blobs } = await S.chats().list();
    const seen = {}; for (const b of blobs) seen[b.key] = await S.chats().get(b.key);
    return json({ webhook: w.url || 'NOT SET - press Connect Telegram', last_error: w.last_error_message || null, chats_seen: seen, topics: await S.propList() });
  }
  if (p === '/api/admin/topics') {
    let n = 0; for (const l of String(body.lines || '').split('\n')) { const i = l.lastIndexOf(','), id = parseInt(l.slice(i + 1)), name = l.slice(0, i).trim(); if (i > 0 && id > 0 && name) { await S.topics().set(String(id), name); n++; } }
    return json({ added: n });
  }
  if (p === '/api/admin/test') {
    const x = (await S.propList()).find(z => z.name === body.property); if (!x) return json({ error: 'Unknown property' }, 400);
    const r = await S.sendMsg(x.topic_id, `✅ Test message for <b>${S.esc(x.name)}</b> – bot is connected to this topic.`);
    return json(r.ok ? { sent: true } : { error: r.description });
  }
  if (p === '/api/admin/retry') {
    const js = S.jobs(), { blobs } = await js.list(); let n = 0;
    for (const b of blobs) { const j = await js.get(b.key, { type: 'json' }); if (j && j.msgs.some(m => !m.sent)) { n++; await trigger(origin, b.key); } }
    return json({ retrying: n });
  }
  return json({ error: 'Not found' }, 404);
}

export default async req => {
  const url = new URL(req.url), p = url.pathname;
  try {
    if (p.startsWith('/api/admin/')) return await admin(req, p, url.origin);
    const b = brokers.find(x => x.password === req.headers.get('x-pass'));
    if (!b) return json({ error: 'Invalid password' }, 401);
    const list = await S.propList();
    if (p === '/api/me') return json({ name: b.name, properties: list.map(x => x.name), sources: S.SOURCES, marketing: S.MKT, next: S.NEXT });
    if (p === '/api/submit' && req.method === 'POST') {
      const body = await req.json().catch(() => null); let entries;
      try { entries = S.clean(body, list); } catch (e) { return json({ error: String(e) }, 400); }
      if (await S.jobs().get(body.id)) return json({ ok: true, duplicate: true }); // double-tap safe
      const msgs = []; entries.forEach(e => S.build(b.name, body.date, e).forEach(t => msgs.push({ thread: e.thread, text: t, sent: false })));
      await S.jobs().setJSON(body.id, { broker: b.name, date: body.date, at: Date.now(), msgs }); // saved BEFORE sending
      await trigger(url.origin, body.id);
      return json({ ok: true, messages: msgs.length });
    }
    return json({ error: 'Not found' }, 404);
  } catch (e) { return json({ error: 'Server error: ' + e.message }, 500); }
};
