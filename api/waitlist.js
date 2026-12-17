// Early-access signups. POST {email, name?, company?, site?, plan?, note?, source?, website?}; every record is stored with status 'petitioned' for the manual verification queue.
// `website` is a honeypot: humans never see it, so a value means a bot and we answer ok without storing.
// One JSON file per signup: Vercel Blob (private) in production, .data/waitlist/ locally (same decision as api/manifest.js).
import { json, fail, preflight, env } from '../lib/http.js';
import { mkdir, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
export const OPTIONS = preflight;

const LOCAL_DIR = new URL('../.data/', import.meta.url);
const useBlob = () => Boolean(env('BLOB_READ_WRITE_TOKEN') || env('BLOB_STORE_ID'));
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const PLANS = new Set(['coup', 'petty', 'supreme', 'emperor', 'unsure']);
const FIELD_MAX = 500;

const clean = (v) => (typeof v === 'string' ? v.replace(/[\u0000-\u0008\u000b-\u001f\u007f]+/g, ' ').trim().slice(0, FIELD_MAX) : '');

async function store(path, body) {
  if (useBlob()) {
    const { put } = await import('@vercel/blob');
    // Signups hold personal data, so the store must stay private: no public fallback here.
    await put(path, body, { access: 'private', contentType: 'application/json', addRandomSuffix: false });
  } else {
    const file = new URL(path, LOCAL_DIR);
    await mkdir(new URL('./', file), { recursive: true });
    await writeFile(file, body);
  }
}

export async function POST(req) {
  let m;
  try { m = await req.json(); } catch { return fail(400, 'Could not read that request.'); }
  if (!m || typeof m !== 'object') return fail(400, 'Could not read that request.');
  if (clean(m.website)) return json({ ok: true }); // honeypot: pretend success, store nothing
  const email = clean(m.email).toLowerCase();
  if (!EMAIL.test(email) || email.length > 254) return fail(400, 'Enter a valid email address.');
  if (process.env.VERCEL && !useBlob()) {
    console.error('Waitlist storage requires a connected Blob store on Vercel');
    return fail(503, 'Signups are temporarily unavailable. Please try again later.');
  }
  const plan = clean(m.plan).toLowerCase();
  const record = {
    email,
    name: clean(m.name),
    company: clean(m.company),
    site: clean(m.site),
    plan: PLANS.has(plan) ? plan : '',
    status: 'petitioned',
    note: clean(m.note),
    source: clean(m.source),
    createdAt: new Date().toISOString(),
    userAgent: clean(req.headers.get('user-agent') || ''),
  };
  const path = `waitlist/${record.createdAt.replace(/[:.]/g, '-')}-${randomUUID()}.json`;
  try {
    await store(path, JSON.stringify(record));
  } catch (error) {
    console.error('Could not store waitlist signup', error);
    return fail(503, 'Signups are temporarily unavailable. Please try again later.');
  }
  return json({ ok: true });
}
