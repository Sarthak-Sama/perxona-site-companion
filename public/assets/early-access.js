// Progressive enhancement for early-access signup forms: <form data-early-access> ... </form>.
// POSTs the fields as JSON to /api/waitlist and shows inline error / success states.
// Optional attributes on the form: data-source="pricing-footer" (else the page path), data-success-title, data-success-text.
// Optional fields by name: email (required), name, company, site, plan, note, source (hidden), website (honeypot, keep it hidden).
// A ?plan=coup|petty|supreme|emperor query param preselects select[name=plan].
(() => {
  const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  const PLAN_PARAM = { coup: 'coup', petty: 'petty', supreme: 'supreme', emperor: 'emperor' };

  function enhance(form) {
    const field = (n) => form.elements[n];
    const email = field('email');
    const plan = field('plan');
    const source = field('source');
    const button = form.querySelector('button[type="submit"], input[type="submit"]');
    const label = button?.querySelector('.lbl-t');

    const queryPlan = PLAN_PARAM[new URLSearchParams(location.search).get('plan')];
    if (plan && queryPlan) plan.value = queryPlan;
    if (source && !source.value) source.value = form.dataset.source || location.pathname + (queryPlan ? `?plan=${queryPlan}` : '');

    let msg = form.querySelector('[data-ea-status]');
    if (!msg) {
      msg = document.createElement('p');
      msg.dataset.eaStatus = '';
      form.insertBefore(msg, button || null);
    }
    msg.className = 'ea-msg';
    msg.setAttribute('role', 'status');
    msg.setAttribute('aria-live', 'polite');
    msg.hidden = true;
    const show = (text, kind) => { msg.textContent = text; msg.className = `ea-msg ${kind}`; msg.hidden = !text; };

    email?.addEventListener('input', () => { email.removeAttribute('aria-invalid'); if (msg.classList.contains('err')) show('', 'err'); });

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (form.classList.contains('busy')) return;
      const address = (email?.value || '').trim();
      if (!EMAIL.test(address)) {
        email?.setAttribute('aria-invalid', 'true');
        show('Enter a valid email address so we can reach you.', 'err');
        email?.focus();
        return;
      }
      const data = {};
      for (const el of form.elements) if (el.name && el.type !== 'submit' && el.type !== 'button') data[el.name] = String(el.value ?? '').trim();
      data.email = address;
      form.classList.add('busy');
      button?.classList.add('busy');
      if (button) button.disabled = true;
      if (label) label.dataset.was = label.textContent, label.textContent = 'Sending…';
      show('', 'err');
      try {
        const r = await fetch('/api/waitlist', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
        const out = await r.json().catch(() => ({}));
        if (!r.ok || !out.ok) throw new Error(out.error || 'Something went wrong. Please try again.');
        const done = document.createElement('div');
        done.className = 'ea-success';
        done.setAttribute('role', 'status');
        const h = document.createElement('h3');
        h.textContent = form.dataset.successTitle || 'Petition received. Your territory is in the queue.';
        const p = document.createElement('p');
        p.textContent = form.dataset.successText || `The Ministry inspects every territory by hand. Within 3 working days we'll email ${address} a verification token. No card, no spam.`;
        const a = document.createElement('a');
        a.className = 'btn ghost';
        a.href = '/#demo-video';
        a.textContent = 'Watch the demo while you wait';
        done.append(h, p, a);
        form.append(done);
        form.classList.add('done');
        done.tabIndex = -1;
        done.focus({ preventScroll: false });
      } catch (err) {
        show(err.message || 'Something went wrong. Please try again.', 'err');
        if (button) button.disabled = false;
        if (label && label.dataset.was) label.textContent = label.dataset.was;
      } finally {
        form.classList.remove('busy');
        button?.classList.remove('busy');
      }
    });
  }

  document.querySelectorAll('form[data-early-access]').forEach(enhance);
})();
