import type { ActAction } from '../types';
import { sleep, clean } from '../state';
import { labelOf, stateOf, roleOf } from './snapshot';

let fxInjected = false;
function ensureFxStyle() {
  if (fxInjected || typeof document === 'undefined') return;
  fxInjected = true;
  if (document.getElementById('pxo-act-fx')) return;
  const s = document.createElement('style');
  s.id = 'pxo-act-fx';
  s.setAttribute('data-operator-ignore', '');
  s.textContent = `
@keyframes pxo-field-pulse{0%{box-shadow:0 0 0 0 rgba(56,242,212,.72),inset 0 0 0 1px rgba(56,242,212,.6)}50%{box-shadow:0 0 0 5px rgba(56,242,212,.22),inset 0 0 0 1px rgba(56,242,212,.45)}100%{box-shadow:0 0 0 9px rgba(56,242,212,0)}}
.pxo-acted{animation:pxo-field-pulse .52s cubic-bezier(.2,.8,.2,1)}
@media (prefers-reduced-motion:reduce){.pxo-acted{animation:none;outline:2px solid rgba(56,242,212,.85);outline-offset:1px}}
`;
  document.head.appendChild(s);
}

function flashActed(el: Element) {
  ensureFxStyle();
  el.classList.remove('pxo-acted');
  void (el as HTMLElement).offsetWidth; // restart animation if repeated quickly
  el.classList.add('pxo-acted');
  window.setTimeout(() => el.classList.remove('pxo-acted'), 540);
}

function setNativeValue(el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, value: string) {
  const proto = Object.getPrototypeOf(el);
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  if (setter) setter.call(el, value); else el.value = value;
}
const fire = (el: Element, type: string) => el.dispatchEvent(new Event(type, { bubbles: true }));

export async function act(el: Element, action: ActAction, value = ''): Promise<{ result: string; state?: string }> {
  const h = el as HTMLElement;
  const label = labelOf(el);
  switch (action) {
    case 'highlight':
      return { result: `highlighted "${label}"`, state: stateOf(el) };
    case 'click':
    case 'toggle': {
      h.focus?.({ preventScroll: true });
      h.click();
      await sleep(90);
      return { result: `${action === 'toggle' ? 'toggled' : 'clicked'} "${label}"`, state: stateOf(el) };
    }
    case 'fill': {
      if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) {
        if (h.isContentEditable) {
          h.focus();
          h.textContent = value;
          fire(el, 'input');
          flashActed(el);
          return { result: `typed into "${label}"` };
        }
        const inner = el.querySelector('input, textarea');
        if (inner) return act(inner, 'fill', value);
        throw new Error(`"${label}" is not a text field (role ${roleOf(el)})`);
      }
      el.focus({ preventScroll: true });
      setNativeValue(el, value);
      fire(el, 'input'); fire(el, 'change');
      el.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true, key: 'Enter' }));
      flashActed(el);
      await sleep(80);
      return { result: `filled "${label}" with "${value}"`, state: stateOf(el) };
    }
    case 'select': {
      if (el instanceof HTMLSelectElement) {
        const v = clean(value).toLowerCase();
        const opt = [...el.options].find((o) => o.value.toLowerCase() === v || clean(o.textContent).toLowerCase() === v)
          || [...el.options].find((o) => clean(o.textContent).toLowerCase().includes(v) || o.value.toLowerCase().includes(v));
        if (!opt) throw new Error(`no option "${value}" in "${label}". Options: ${[...el.options].map((o) => clean(o.textContent)).join(', ')}`);
        setNativeValue(el, opt.value);
        fire(el, 'input'); fire(el, 'change');
        flashActed(el);
        await sleep(80);
        return { result: `selected "${clean(opt.textContent)}" in "${label}"`, state: stateOf(el) };
      }
      if (el instanceof HTMLInputElement && /radio|checkbox/.test(el.type)) {
        if (!el.checked) el.click();
        flashActed(el.closest('.radio-card, label') || el);
        await sleep(80);
        return { result: `selected "${label}"`, state: stateOf(el) };
      }
      // radiogroup / listbox: click the matching option within
      const v = clean(value).toLowerCase();
      const opt = [...el.querySelectorAll('[role=radio], [role=option], input[type=radio], label, button')].find((o) => labelOf(o).toLowerCase().includes(v));
      if (opt) {
        (opt as HTMLElement).click();
        flashActed(opt);
        await sleep(85);
        return { result: `selected "${labelOf(opt)}"` };
      }
      h.click();
      flashActed(el);
      await sleep(85);
      return { result: `clicked "${label}"`, state: stateOf(el) };
    }
  }
  throw new Error(`unknown action ${action}`);
}
