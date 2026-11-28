// ElevenLabs Agent in TEXT-ONLY mode: we send transcripts, get text replies + client tool calls.
import { Conversation } from '@elevenlabs/client';
import { state } from '../state';

type Conv = Awaited<ReturnType<typeof Conversation.startSession>>;
type Opts = {
  api: string; prompt: string; firstMessage: string;
  clientTools: Record<string, (p: any) => Promise<string>>;
  onAgentText: (t: string) => void;
  onStatus: (s: string) => void;
  onError: (e: string) => void;
};

let conv: Conv | null = null;
let starting: Promise<Conv> | null = null;
let opts: Opts;
let greeted = false;

export function configure(o: Opts) { opts = o; }

async function connect(): Promise<Conv> {
  if (conv?.isOpen()) return conv;
  if (starting) return starting;
  starting = (async () => {
    const r = await fetch(`${opts.api}/api/agent-session`);
    if (!r.ok) throw new Error(`agent-session ${r.status}: ${await r.text()}`);
    const { signedUrl } = await r.json();
    const c = await Conversation.startSession({
      signedUrl,
      textOnly: true,
      overrides: {
        agent: { prompt: { prompt: opts.prompt }, firstMessage: greeted ? '' : opts.firstMessage, language: 'en' },
        conversation: { textOnly: true },
      },
      clientTools: opts.clientTools,
      onMessage: (m: { source: string; message: string }) => { if (m.source === 'ai' && m.message?.trim()) opts.onAgentText(m.message); },
      onStatusChange: ({ status }: { status: string }) => opts.onStatus(status),
      onError: (msg: string, ctx?: unknown) => { state.log('[agent] error', msg, ctx); opts.onError(msg); },
      onDisconnect: (d: unknown) => { state.log('[agent] disconnected', d); conv = null; },
    } as any);
    greeted = true;
    conv = c;
    return c;
  })();
  try { return await starting; } finally { starting = null; }
}

export const start = () => connect();

export async function send(text: string) {
  const c = await connect();
  c.sendUserMessage(text);
}
export async function context(text: string) {
  if (conv?.isOpen()) conv.sendContextualUpdate(text);
}
export function activity() { try { conv?.sendUserActivity(); } catch {} }
export async function stop() { await conv?.endSession(); conv = null; }
