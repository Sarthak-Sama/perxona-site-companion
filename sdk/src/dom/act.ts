import type { ActAction } from '../types';
import { sleep, clean } from '../state';
import { labelOf, stateOf, roleOf } from './snapshot';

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
      await sleep(150);
      return { result: `${action === 'toggle' ? 'toggled' : 'clicked'} "${label}"`, state: stateOf(el) };
    }
    case 'fill': {
      if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) {
        if (h.isContentEditable) { h.focus(); h.textContent = value; fire(el, 'input'); return { result: `typed into "${label}"` }; }
        const inner = el.querySelector('input, textarea');
        if (inner) return act(inner, 'fill', value);
        throw new Error(`"${label}" is not a text field (role ${roleOf(el)})`);
      }
      el.focus({ preventScroll: true });
      setNativeValue(el, value);
      fire(el, 'input'); fire(el, 'change');
      el.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true, key: 'Enter' }));
      await sleep(100);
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
        await sleep(100);
        return { result: `selected "${clean(opt.textContent)}" in "${label}"`, state: stateOf(el) };
      }
      if (el instanceof HTMLInputElement && /radio|checkbox/.test(el.type)) {
        if (!el.checked) el.click();
        await sleep(100);
        return { result: `selected "${label}"`, state: stateOf(el) };
      }
      // radiogroup / listbox: click the matching option within
      const v = clean(value).toLowerCase();
      const opt = [...el.querySelectorAll('[role=radio], [role=option], input[type=radio], label, button')].find((o) => labelOf(o).toLowerCase().includes(v));
      if (opt) { (opt as HTMLElement).click(); await sleep(120); return { result: `selected "${labelOf(opt)}"` }; }
      h.click();
      await sleep(120);
      return { result: `clicked "${label}"`, state: stateOf(el) };
    }
  }
  throw new Error(`unknown action ${action}`);
}
