// Pricing page: billing toggle and ROI estimator. Theme, menu and Supreme Mode live in /assets/chrome.js.
const $ = (id) => document.getElementById(id);
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const root = document.documentElement;
const fmt = (n) => Math.round(n).toLocaleString('en-US');
const usd = (n) => '$' + fmt(Math.abs(n));

// Plan constants (keep in step with the tier cards and matrix in index.html).
const PETTY = { monthly: 19, yearly: 15, included: 300 };
const SUPREME = { monthly: 99, yearly: 79, included: 1500, overage: 0.05 };
const EMPEROR_FROM = 12000; // decrees/mo above which Galactic Emperor ($799, 15,000 incl.) is the better conversation

// ---- Billing interval toggle ----
let billing = 'monthly';
const supremePrice = $('supreme-price');
const supremeWas = $('supreme-was');
const supremeCaption = $('supreme-caption');
const pettyPrice = $('petty-price');
const pettyWas = $('petty-was');
const pettyCaption = $('petty-caption');
const billBtns = [...document.querySelectorAll('.bill-btn')];

function updateBilling(next) {
  billing = next;
  for (const b of billBtns) {
    const active = b.dataset.plan === billing;
    b.classList.toggle('active', active);
    b.setAttribute('aria-pressed', String(active));
  }
  const yearly = billing === 'yearly';
  supremePrice.textContent = '$' + SUPREME[billing];
  supremeWas.hidden = !yearly;
  supremeCaption.textContent = yearly
    ? 'Billed annually ($948/yr) · 1,500 decrees/mo included'
    : 'Billed monthly · 1,500 decrees included';
  pettyPrice.textContent = '$' + PETTY[billing];
  pettyWas.hidden = !yearly;
  pettyCaption.textContent = yearly
    ? 'Billed annually ($180/yr) · 300 decrees/mo included'
    : 'Billed monthly · 300 decrees included';
  if (!reduced()) {
    for (const el of [supremePrice, pettyPrice]) {
      el.classList.remove('pop');
      void el.offsetWidth;
      el.classList.add('pop');
    }
  }
  updateCalc();
}
for (const b of billBtns) b.addEventListener('click', () => updateBilling(b.dataset.plan));

// ---- ROI estimator ----
const visitorsSlider = $('calc-visitors');
const presetBtns = [...document.querySelectorAll('.preset-btn')];
const num = (id, min, max) => {
  const v = parseFloat($(id).value);
  return Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : min;
};

function recommend(decrees) {
  if (decrees <= PETTY.included) {
    const price = PETTY[billing];
    return { name: 'Petty Tyrant', cost: price, text: `about ${usd(price)} / month` };
  }
  if (decrees > EMPEROR_FROM) return { name: 'Galactic Emperor', cost: null, text: 'from $799 / month, billed annually' };
  const base = SUPREME[billing];
  const over = Math.max(0, decrees - SUPREME.included);
  const cost = base + over * SUPREME.overage;
  const text = over > 0
    ? `about ${usd(cost)} / month (${usd(base)} + ${fmt(over)} extra decrees)`
    : `about ${usd(cost)} / month`;
  return { name: 'Supreme Leader', cost, text };
}

function updateCalc() {
  const visitors = Number(visitorsSlider.value);
  const ask = num('as-ask', 0, 100) / 100;
  const per = num('as-per', 0, 50);
  const ticketShare = num('as-ticket', 0, 100) / 100;
  const ticketCost = num('as-cost', 0, 500);
  const mins = num('as-mins', 0, 30);

  const decrees = visitors * ask * per;
  const tickets = decrees * ticketShare;
  const hours = (decrees * mins) / 60;
  const reco = recommend(decrees);

  $('out-visitors').textContent = fmt(visitors);
  $('calc-decrees').textContent = fmt(decrees);
  $('calc-tier').textContent = reco.name;
  $('calc-cost').textContent = reco.text;
  $('calc-tickets').textContent = '~' + fmt(tickets);
  $('calc-hours').textContent = fmt(hours) + ' hrs';

  const net = $('calc-net');
  if (reco.cost === null) {
    net.textContent = usd(tickets * ticketCost) + ' avoided';
  } else {
    const val = tickets * ticketCost - reco.cost;
    net.textContent = (val < 0 ? '-' : '+') + usd(val);
  }

  $('calc-verdict').textContent = root.dataset.supremeMode === '1' ? 'Estimated tribute' : 'Estimate';

  for (const p of presetBtns) p.classList.toggle('active', Number(p.dataset.visitors) === visitors);
}

visitorsSlider.addEventListener('input', updateCalc);
for (const id of ['as-ask', 'as-per', 'as-ticket', 'as-cost', 'as-mins']) $(id).addEventListener('input', updateCalc);
for (const p of presetBtns) {
  p.addEventListener('click', () => { visitorsSlider.value = p.dataset.visitors; updateCalc(); });
}
document.addEventListener('pxo:supreme', updateCalc);

updateBilling('monthly');
