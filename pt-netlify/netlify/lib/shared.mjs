import { getStore } from '@netlify/blobs';
export const SOURCES = ['Calling', 'Reference', 'Social media', '99acres', 'Notice board', 'Others'];
export const MKT = ['WhatsApp status', 'WhatsApp groups', 'Broadcast', 'Meta', 'Notice board'];
export const RESP = ['Liked', 'Not liked'];
export const NEXT = ['Will discuss with family', 'Will visit again', 'Wants a meeting', 'Looking for more options', 'Will get back to us'];
export const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const clip = (s, n = 300) => String(s ?? '').trim().slice(0, n);
export const topics = () => getStore('topics'), jobs = () => getStore('jobs'), chats = () => getStore('chats');

export async function propList() {
  const s = topics(), { blobs } = await s.list();
  const names = await Promise.all(blobs.map(b => s.get(b.key)));
  return blobs.map((b, i) => ({ name: names[i], topic_id: +b.key })).filter(p => p.name).sort((a, b) => a.name.localeCompare(b.name));
}
export async function tg(method, body) {
  const r = await fetch(`https://api.telegram.org/bot${process.env.BOT_TOKEN}/${method}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return r.json();
}
export const sendMsg = (thread, text) => tg('sendMessage', { chat_id: process.env.CHAT_ID, message_thread_id: thread || undefined, text, parse_mode: 'HTML', disable_web_page_preview: true });
export const topicOf = m => m.forum_topic_created ? m.message_id : (m.is_topic_message ? m.message_thread_id : 0);
export const topicName = m => (m.forum_topic_created || m.forum_topic_edited || (m.reply_to_message && m.reply_to_message.forum_topic_created) || {}).name;

const when = () => new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true });
const fmtDate = d => new Date(d + 'T00:00:00').toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
const head = (icon, title, prop, broker, date) => `${icon} <b>${title}</b>\n🏠 <b>${esc(prop)}</b>\n👤 Broker: ${esc(broker)}\n🗓 Activity date: ${fmtDate(date)}\n`;
export function build(broker, date, e) {
  const out = [];
  if (e.calls) out.push(head('📞', 'CALL REPORT', e.property, broker, date) + `📊 Calls made: <b>${e.calls}</b>\n🕒 Submitted: ${when()}`);
  if (e.marketing && e.marketing.length) out.push(head('📣', 'MARKETING REPORT', e.property, broker, date) + `✅ Done on:\n${e.marketing.map(x => '   • ' + esc(x)).join('\n')}\n🕒 Submitted: ${when()}`);
  (e.visits || []).forEach((v, i, a) => out.push(head('🚪', `SITE VISIT ${a.length > 1 ? `(${i + 1} of ${a.length})` : ''}`.trim(), e.property, broker, date) +
    `🧑 Client: <b>${v.client ? esc(v.client) : 'Not known'}</b>\n` + (v.dealer ? `🤝 Via dealer: <b>${esc(v.dealerName)}</b>\n` : '') +
    `📍 Source: ${esc(v.source === 'Others' ? 'Others – ' + v.other : v.source)}\n${v.resp === 'Liked' ? '👍' : '👎'} Property response: <b>${esc(v.resp)}</b>\n➡️ Next step: ${esc(v.next)}\n` +
    (v.notes ? `📝 Notes: ${esc(v.notes)}\n` : '') + `🕒 Submitted: ${when()}`));
  return out;
}
export function clean(body, list) {
  const props = new Map(list.map(p => [p.name, p]));
  if (!body || !/^[\w-]{8,64}$/.test(body.id || '') || !/^\d{4}-\d{2}-\d{2}$/.test(body.date || '')) throw 'Invalid request';
  if (!Array.isArray(body.entries) || !body.entries.length || body.entries.length > 25) throw 'No properties selected';
  return body.entries.map(e => {
    const p = props.get(e.property); if (!p) throw 'Unknown property: ' + clip(e.property, 50);
    const o = { property: p.name, thread: p.topic_id, visits: [] };
    if (e.calls) { o.calls = +e.calls; if (!(o.calls >= 1 && o.calls <= 30)) throw 'Calls must be 1 to 30'; }
    if (e.marketing && e.marketing.length) { o.marketing = e.marketing.filter(x => MKT.includes(x)); if (!o.marketing.length) throw 'Invalid marketing'; }
    (e.visits || []).slice(0, 10).forEach(v => {
      const c = { client: clip(v.client, 80), dealer: !!v.dealer, dealerName: clip(v.dealerName, 80), source: v.source, other: clip(v.other, 80), resp: v.resp, next: v.next, notes: clip(v.notes) };
      if (!c.client) c.dealer = true;
      if (c.dealer && !c.dealerName) throw 'Dealer name required for ' + p.name;
      if (!SOURCES.includes(c.source) || !RESP.includes(c.resp) || !NEXT.includes(c.next)) throw 'Incomplete visit for ' + p.name;
      if (c.source === 'Others' && !c.other) throw 'Please type the source for ' + p.name;
      o.visits.push(c);
    });
    if (!o.calls && !(o.marketing && o.marketing.length) && !o.visits.length) throw 'Nothing to report for ' + p.name;
    return o;
  });
}
