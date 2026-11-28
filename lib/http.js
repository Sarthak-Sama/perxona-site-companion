// Shared helpers for Vercel Web-standard functions (export GET/POST/OPTIONS).
export const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};
export const json = (data, status = 200, extra = {}) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', ...CORS, ...extra } });
export const fail = (status, error) => json({ error }, status);
export const preflight = () => new Response(null, { status: 204, headers: CORS });
export const env = (k, d = '') => (process.env[k] ?? d).trim();
export const perxonaBase = () => `https://console.perxona.ai/${env('PERXONA_REGION', 'asia')}/api/v1/connect`;
