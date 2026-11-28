import { preflight } from '../lib/http.js';
import { streamAgent } from '../lib/stream-agent.js';

export const OPTIONS = preflight;
export const config = { maxDuration: 60 };
export const POST = req => streamAgent(req);
