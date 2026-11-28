// Continuous Web Speech recognition with auto-restart. Chrome/Edge only.
type Handlers = { onFinal: (t: string) => void; onInterim?: (t: string) => void; onState?: (listening: boolean) => void; onError?: (e: string) => void };

const SR: any = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
export const supported = !!SR;
let rec: any = null;
let wanted = false;
let h: Handlers;

export function start(handlers: Handlers, lang = 'en-US') {
  h = handlers;
  if (!SR) { h.onError?.('Speech recognition not supported in this browser — use Chrome, or type with Ctrl+K.'); return; }
  wanted = true;
  if (rec) { try { rec.start(); } catch {} return; }
  rec = new SR();
  rec.lang = lang; rec.continuous = true; rec.interimResults = true; rec.maxAlternatives = 1;
  rec.onstart = () => h.onState?.(true);
  rec.onresult = (e: any) => {
    let interim = '';
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const r = e.results[i];
      if (r.isFinal) { const t = r[0].transcript.trim(); if (t) h.onFinal(t); }
      else interim += r[0].transcript;
    }
    if (interim) h.onInterim?.(interim.trim());
  };
  rec.onerror = (e: any) => { if (e.error !== 'no-speech' && e.error !== 'aborted') h.onError?.(e.error); if (e.error === 'not-allowed') wanted = false; };
  rec.onend = () => { h.onState?.(false); if (wanted) setTimeout(() => { try { rec.start(); } catch {} }, 150); };
  try { rec.start(); } catch {}
}
export function stop() { wanted = false; try { rec?.stop(); } catch {} }
export const isOn = () => wanted;
