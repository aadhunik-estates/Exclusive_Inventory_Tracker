// Property Activity Tracker - backend
const express = require('express'), fs = require('fs'), path = require('path');
const cfg = JSON.parse(fs.readFileSync(path.join(__dirname, 'config.json'), 'utf8'));
const TOKEN = process.env.BOT_TOKEN, CHAT = process.env.CHAT_ID, ADMIN = process.env.ADMIN_KEY;
const DATA = process.env.DATA_DIR || path.join(__dirname, 'data');
fs.mkdirSync(DATA, { recursive: true });
const LOG = path.join(DATA, 'submissions.jsonl'), BOX = path.join(DATA, 'outbox.json');

const SOURCES = ['Calling', 'Reference', 'Social media', '99acres', 'Notice board', 'Others'];
const MKT = ['WhatsApp status', 'WhatsApp groups', 'Broadcast', 'Meta', 'Notice board'];
const RESP = ['Liked', 'Not liked'];
const NEXT = ['Will discuss with family', 'Will visit again', 'Wants a meeting', 'Looking for more options', 'Will get back to us'];

const sleep = ms => new Promise(r => setTimeout(r, ms));
const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const clip = (s, n = 300) => String(s ?? '').trim().slice(0, n);

// ---------- durable outbox (survives restarts) ----------
let box = { queue: [], failed: [] };
try { box = JSON.parse(fs.readFileSync(BOX, 'utf8')); } catch (e) {}
const saveBox = () => fs.writeFileSync(BOX, JSON.stringify(box));
const seen = new Set();
try { fs.readFileSync(LOG, 'utf8').split('\n').filter(Boolean).forEach(l => seen.add(JSON.parse(l).id)); } catch (e) {}

let busy = false;
async function pump() {
  if (busy) return; busy = true;
  while (box.queue.length) {
    const m = box.queue[0];
    try {
      const r = await fetch(`https://api.telegram.org/bot${TOKEN}/sendMessage`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: CHAT, message_thread_id: m.thread || undefined, text: m.text, parse_mode: 'HTML', disable_web_page_preview: true })
      });
      const j = await r.json();
      if (j.ok) { box.queue.shift(); saveBox(); await sleep(1100); continue; } // ~1 msg/sec keeps us under Telegram limits
      if (j.error_code === 429) { await sleep(((j.parameters && j.parameters.retry_after) || 5) * 1000 + 500); continue; }
      throw new Error(j.description || 'Telegram error');
    } catch (e) {
      m.tries = (m.tries || 0) + 1; m.err = String(e.message);
      if (m.tries >= 8) { box.queue.shift(); box.failed.push(m); }
      saveBox(); await sleep(Math.min(30000, 2000 * m.tries));
    }
  }
  busy = false;
}
const enqueue = (thread, text) => { box.queue.push({ thread, text, tries: 0 }); saveBox(); pump(); };

// ---------- message builders ----------
const when = () => new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true });
const fmtDate = d => { const x = new Date(d + 'T00:00:00'); return x.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }); };
const head = (icon, title, prop, broker, date) => `${icon} <b>${title}</b>\n🏠 <b>${esc(prop)}</b>\n👤 Broker: ${esc(broker)}\n🗓 Activity date: ${fmtDate(date)}\n`;

function build(broker, date, e) {
  const out = [];
  if (e.calls) out.push(head('📞', 'CALL REPORT', e.property, broker, date) + `📊 Calls made: <b>${e.calls}</b>\n🕒 Submitted: ${when()}`);
  if (e.marketing && e.marketing.length) out.push(head('📣', 'MARKETING REPORT', e.property, broker, date) + `✅ Done on:\n${e.marketing.map(x => '   • ' + esc(x)).join('\n')}\n🕒 Submitted: ${when()}`);
  (e.visits || []).forEach((v, i, a) => {
    const client = v.client ? esc(v.client) : 'Not known';
    out.push(head('🚪', `SITE VISIT ${a.length > 1 ? `(${i + 1} of ${a.length})` : ''}`.trim(), e.property, broker, date) +
      `🧑 Client: <b>${client}</b>\n` + (v.dealer ? `🤝 Via dealer: <b>${esc(v.dealerName)}</b>\n` : '') +
      `📍 Source: ${esc(v.source === 'Others' ? 'Others – ' + v.other : v.source)}\n` +
      `${v.resp === 'Liked' ? '👍' : '👎'} Property response: <b>${esc(v.resp)}</b>\n➡️ Next step: ${esc(v.next)}\n` +
      (v.notes ? `📝 Notes: ${esc(v.notes)}\n` : '') + `🕒 Submitted: ${when()}`);
  });
  return out;
}

// ---------- validation ----------
function clean(body) {
  const props = new Map(cfg.properties.map(p => [p.name, p]));
  if (!body || !/^[\w-]{8,64}$/.test(body.id || '') || !/^\d{4}-\d{2}-\d{2}$/.test(body.date || '')) throw 'Invalid request';
  if (!Array.isArray(body.entries) || !body.entries.length || body.entries.length > 25) throw 'No properties selected';
  const entries = body.entries.map(e => {
    const p = props.get(e.property); if (!p) throw 'Unknown property: ' + clip(e.property, 50);
    const o = { property: p.name, thread: p.topic_id, visits: [] };
    if (e.calls) { o.calls = +e.calls; if (!(o.calls >= 1 && o.calls <= 30)) throw 'Calls must be 1 to 30'; }
    if (e.marketing && e.marketing.length) { o.marketing = e.marketing.filter(x => MKT.includes(x)); if (!o.marketing.length) throw 'Invalid marketing'; }
    (e.visits || []).slice(0, 10).forEach(v => {
      const c = { client: clip(v.client, 80), dealer: !!v.dealer, dealerName: clip(v.dealerName, 80), source: v.source, other: clip(v.other, 80), resp: v.resp, next: v.next, notes: clip(v.notes, 300) };
      if (!c.client) c.dealer = true;
      if (c.dealer && !c.dealerName) throw 'Dealer name required for ' + p.name;
      if (!SOURCES.includes(c.source) || !RESP.includes(c.resp) || !NEXT.includes(c.next)) throw 'Incomplete visit for ' + p.name;
      if (c.source === 'Others' && !c.other) throw 'Please type the source for ' + p.name;
      o.visits.push(c);
    });
    if (!o.calls && !(o.marketing && o.marketing.length) && !o.visits.length) throw 'Nothing to report for ' + p.name;
    return o;
  });
  return entries;
}

// ---------- app ----------
const app = express();
app.use(express.json({ limit: '200kb' }));
const who = req => cfg.brokers.find(b => b.password === req.get('x-pass'));
const auth = (req, res, next) => { const b = who(req); if (!b) return res.status(401).json({ error: 'Invalid password' }); req.broker = b; next(); };
const adm = (req, res, next) => (ADMIN && req.get('x-admin') === ADMIN) ? next() : res.status(401).json({ error: 'Admin key wrong' });

app.get('/api/me', auth, (req, res) => res.json({ name: req.broker.name, properties: cfg.properties.map(p => p.name), sources: SOURCES, marketing: MKT, next: NEXT }));

app.post('/api/submit', auth, (req, res) => {
  let entries; try { entries = clean(req.body); } catch (e) { return res.status(400).json({ error: String(e) }); }
  if (seen.has(req.body.id)) return res.json({ ok: true, duplicate: true }); // double-tap / retry safe
  seen.add(req.body.id);
  fs.appendFileSync(LOG, JSON.stringify({ id: req.body.id, at: new Date().toISOString(), broker: req.broker.name, date: req.body.date, entries }) + '\n'); // saved BEFORE sending
  let n = 0;
  entries.forEach(e => build(req.broker.name, req.body.date, e).forEach(t => { enqueue(e.thread, t); n++; }));
  res.json({ ok: true, messages: n });
});

// ---------- admin ----------
app.get('/admin', (q, r) => r.type('html').send(`<!doctype html><meta name=viewport content="width=device-width,initial-scale=1"><title>Admin</title>
<body style="font:15px system-ui;max-width:640px;margin:16px auto;padding:0 14px"><h2>Tracker admin</h2><div id=o></div>
<script>let k=sessionStorage.k||(sessionStorage.k=prompt('Admin key'));
const api=(u,b)=>fetch(u,{method:b?'POST':'GET',headers:{'x-admin':k,'Content-Type':'application/json'},body:b?JSON.stringify(b):undefined}).then(r=>r.json());
const o=document.getElementById('o');const show=(t,x)=>o.insertAdjacentHTML('afterbegin','<h4>'+t+'</h4><pre style="white-space:pre-wrap;background:#eef;padding:8px">'+JSON.stringify(x,null,1)+'</pre>');
o.innerHTML='<button onclick="api(\\'/api/admin/status\\').then(x=>show(\\'Status\\',x))">Queue status</button> <button onclick="api(\\'/api/admin/discover\\').then(x=>show(\\'Detected chats/topics\\',x))">Detect chat &amp; topic IDs</button> <button onclick="api(\\'/api/admin/retry\\',{}).then(x=>show(\\'Retry\\',x))">Retry failed</button><p>Send test to property:</p><div id=p></div>';
api('/api/admin/status').then(x=>{p.innerHTML=x.properties.map(n=>'<button style="margin:3px" onclick="api(\\'/api/admin/test\\',{property:this.textContent}).then(x=>show(\\'Test\\',x))">'+n+'</button>').join('')});</script>`));
app.get('/api/admin/status', adm, (q, r) => r.json({ queued: box.queue.length, failed: box.failed.length, lastError: (box.queue[0] || box.failed.slice(-1)[0] || {}).err || null, properties: cfg.properties.map(p => p.name) }));
app.post('/api/admin/test', adm, (q, r) => { const p = cfg.properties.find(x => x.name === q.body.property); if (!p) return r.status(400).json({ error: 'Unknown' }); enqueue(p.topic_id, `✅ Test message for <b>${esc(p.name)}</b> – bot is connected to this topic.`); r.json({ queued: true }); });
app.post('/api/admin/retry', adm, (q, r) => { const n = box.failed.length; box.failed.forEach(m => { m.tries = 0; box.queue.push(m); }); box.failed = []; saveBox(); pump(); r.json({ requeued: n }); });
app.get('/api/admin/discover', adm, async (q, r) => {
  const j = await (await fetch(`https://api.telegram.org/bot${TOKEN}/getUpdates`)).json(); const seenK = {};
  (j.result || []).forEach(u => { const m = u.message || u.edited_message; if (!m) return; const t = m.message_thread_id || 0, k = m.chat.id + '|' + t;
    const name = m.reply_to_message && m.reply_to_message.forum_topic_created ? m.reply_to_message.forum_topic_created.name : (m.forum_topic_created || {}).name;
    seenK[k] = { chat_id: m.chat.id, chat: m.chat.title, topic_id: t, topic_name: name || (seenK[k] && seenK[k].topic_name) || '?', sample: (m.text || '').slice(0, 30) }; });
  r.json(Object.values(seenK));
});

app.use(express.static(path.join(__dirname, 'public')));
app.listen(process.env.PORT || 3000, () => { console.log('Running'); pump(); });
