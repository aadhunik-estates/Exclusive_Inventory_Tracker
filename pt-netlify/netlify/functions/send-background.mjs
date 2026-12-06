import { connectLambda } from '@netlify/blobs';
import * as S from '../lib/shared.mjs';
const sleep = ms => new Promise(r => setTimeout(r, ms));
export const handler = async event => { // runs up to 15 min in background: sends ~1 msg/sec, retries on errors
  connectLambda(event);
  if (event.headers['x-internal'] !== process.env.ADMIN_KEY) return { statusCode: 401 };
  const { id } = JSON.parse(event.body || '{}'), jobs = S.jobs(), job = await jobs.get(id, { type: 'json' });
  if (!job) return { statusCode: 404 };
  for (const m of job.msgs) {
    if (m.sent) continue;
    for (let t = 0; t < 6 && !m.sent; t++) {
      const r = await S.sendMsg(m.thread, m.text).catch(e => ({ ok: false, description: String(e) }));
      if (r.ok) m.sent = true;
      else if (r.error_code === 429) await sleep(((r.parameters && r.parameters.retry_after) || 5) * 1000 + 500);
      else { m.err = r.description; await sleep(2000 * (t + 1)); }
    }
    await jobs.setJSON(id, job); await sleep(1100);
  }
  return { statusCode: 200 };
};
