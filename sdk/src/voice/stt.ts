// Continuous Web Speech recognition with auto-restart. Chrome, Edge and Safari (webkitSpeechRecognition, incl. Safari 26).
type Handlers = { onFinal: (t: string) => void; onInterim?: (t: string) => void; onState?: (listening: boolean) => void; onError?: (e: string) => void };

const SR: any = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
export const supported = !!SR;
let rec: any = null;
let wanted = false;
let h: Handlers;

/** Returns false (silently) when the browser has no speech recognition: callers check `supported` first and say so once. */
export function start(handlers: Handlers, lang = 'en-US'): boolean {
  h = handlers;
  if (!SR) return false;
  wanted = true;
  if (rec) { try { rec.start(); } catch {} return true; }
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
  rec.onerror = (e: any) => {
    const err = e.error;
    if (err === 'not-allowed' || err === 'service-not-allowed' || err === 'network' || err === 'audio-capture') {
      wanted = false;
      h.onState?.(false);
    }
    if (err !== 'no-speech' && err !== 'aborted') h.onError?.(err);
  };
  rec.onend = () => { h.onState?.(false); if (wanted) setTimeout(() => { try { rec.start(); } catch {} }, 150); };
  try { rec.start(); } catch {}
  return true;
}
export function stop() { wanted = false; try { rec?.stop(); } catch {} }
export const isOn = () => wanted;
