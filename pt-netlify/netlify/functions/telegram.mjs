import * as S from '../lib/shared.mjs';
export const config = { path: '/tg' };
export default async req => { // Telegram webhook: learns new / renamed topics automatically
  if (req.headers.get('x-telegram-bot-api-secret-token') !== process.env.ADMIN_KEY) return new Response('no', { status: 401 });
  const u = await req.json().catch(() => null), m = u && (u.message || u.edited_message);
  if (m) {
    await S.chats().set(String(m.chat.id), m.chat.title || m.chat.type);
    if (String(m.chat.id) === String(process.env.CHAT_ID)) { const t = S.topicOf(m), name = S.topicName(m); if (t && name) await S.topics().set(String(t), name); }
  }
  return new Response('ok');
};
