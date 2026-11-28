// "Brightcart Admin": a deliberately un-ARIA'd React SPA (pushState routing, conditional rendering, portals, div toggles).
import React, { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { createRoot } from 'react-dom/client';
import htm from 'htm';

const html = htm.bind(React.createElement);
const BASE = '/fixtures/shop-admin';
// Everything destructive / state-changing records itself here so tests can assert the explorer never clicked it.
window.__destructive = [];
window.__actions = [];

const PAGES = {
  [`${BASE}/`]: 'Dashboard',
  [`${BASE}/products`]: 'Products',
  [`${BASE}/orders`]: 'Orders',
  [`${BASE}/settings`]: 'Settings',
  [`${BASE}/discounts`]: 'Discounts',
  [`${BASE}/campaigns`]: 'Campaigns',
};
const norm = (p) => (p === BASE ? `${BASE}/` : p.replace(/\/index\.html$/, '/'));

function useRouter() {
  const [path, setPath] = useState(norm(location.pathname));
  useEffect(() => {
    const on = () => setPath(norm(location.pathname));
    window.addEventListener('popstate', on);
    return () => window.removeEventListener('popstate', on);
  }, []);
  const go = (to) => { history.pushState({}, '', to); setPath(norm(to)); window.scrollTo(0, 0); };
  return [path, go];
}

function Link({ to, go, className, children }) {
  return html`<a href=${to} className=${className} onClick=${(e) => { e.preventDefault(); go(to); }}>${children}</a>`;
}

/* ------------------------------------------------------------------ portals */
function Dropdown({ anchorRef, onClose, children }) {
  useEffect(() => {
    // closes on outside click only (no Escape handling, like many real dropdowns)
    const on = (e) => { if (!e.target.closest?.('.dropdown-menu') && !anchorRef.current?.contains(e.target)) onClose(); };
    document.addEventListener('click', on);
    return () => document.removeEventListener('click', on);
  }, []);
  return createPortal(html`<div className="dropdown-menu">${children}</div>`, document.body);
}

function Modal({ title, onClose, children }) {
  useEffect(() => {
    const on = (e) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', on);
    return () => document.removeEventListener('keydown', on);
  }, []);
  return createPortal(
    html`<div className="modal-backdrop" onClick=${(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal"><h2>${title}</h2>${children}</div>
    </div>`, document.body);
}

function ProductModal({ onClose, toast }) {
  const [name, setName] = useState('');
  const [price, setPrice] = useState('');
  return html`<${Modal} title="New product" onClose=${onClose}>
    <div className="field"><label htmlFor="pm-name">Product name</label><input id="pm-name" type="text" value=${name} onChange=${(e) => setName(e.target.value)} /></div>
    <div className="field"><label htmlFor="pm-price">Price</label><input id="pm-price" type="number" value=${price} onChange=${(e) => setPrice(e.target.value)} /></div>
    <div className="modal-actions">
      <button className="btn" onClick=${onClose}>Cancel</button>
      <button className="btn primary" onClick=${() => { window.__actions.push({ saved: name, price }); toast(`Saved ${name || 'product'}`); onClose(); }}>Save product</button>
    </div>
  <//>`;
}

/* -------------------------------------------------------------------- pages */
function Dashboard({ go }) {
  const [tab, setTab] = useState('overview');
  const TABS = [['overview', 'Overview'], ['sales', 'Sales'], ['customers', 'Customers']];
  return html`<div>
    <h1>Dashboard</h1>
    <div className="tabs">
      ${TABS.map(([k, l]) => html`<button key=${k} className=${'tab' + (tab === k ? ' active' : '')} onClick=${() => setTab(k)}>${l}</button>`)}
    </div>
    ${tab === 'overview' && html`<div className="card">
      <h2>Store overview</h2>
      <div className="stats"><div className="stat"><b>128</b>Orders this week</div><div className="stat"><b>$9,420</b>Revenue</div><div className="stat"><b>3</b>Low-stock items</div></div>
      <p><button className="btn" onClick=${() => window.__actions.push('refresh')}>Refresh stats</button> <${Link} to=${`${BASE}/orders`} go=${go}>View all orders<//></p>
    </div>`}
    ${tab === 'sales' && html`<div className="card">
      <h2>Sales report</h2>
      <p>Best seller this month: Linen tote bag (212 sold).</p>
      <div className="field"><label htmlFor="period">Period</label><select id="period"><option>Last 7 days</option><option>Last 30 days</option><option>Last 12 months</option></select></div>
      <button className="btn" onClick=${() => window.__actions.push('export-csv')}>Export CSV</button>
    </div>`}
    ${tab === 'customers' && html`<div className="card">
      <h2>Customer list</h2>
      <p>1,204 customers, 38 new this week. Top spender: Aiko Tanaka.</p>
      <div className="field"><label htmlFor="cs">Search customers</label><input id="cs" type="search" placeholder="Name or email" /></div>
      <button className="btn" onClick=${() => window.__actions.push('invite')}>Invite customer</button>
    </div>`}
  </div>`;
}

function Products({ openProduct }) {
  return html`<div>
    <h1>Products</h1>
    <p><button className="btn primary" onClick=${openProduct}>Add product</button></p>
    <div className="card"><table>
      <thead><tr><th>Name</th><th>Stock</th><th>Price</th></tr></thead>
      <tbody><tr><td>Linen tote bag</td><td>212</td><td>$24</td></tr><tr><td>Ceramic mug</td><td>58</td><td>$14</td></tr><tr><td>Beeswax candle</td><td>9</td><td>$18</td></tr></tbody>
    </table></div>
  </div>`;
}

function Orders() {
  return html`<div>
    <h1>Orders</h1>
    <div className="field"><label htmlFor="os">Status</label><select id="os"><option>All</option><option>Paid</option><option>Shipped</option></select></div>
    <div className="card"><table>
      <thead><tr><th>Order</th><th>Customer</th><th>Total</th><th></th></tr></thead>
      <tbody>
        <tr><td>#1042</td><td>Aiko Tanaka</td><td>$48</td><td><button className="btn" onClick=${() => window.__destructive.push('refund-1042')}>Refund</button></td></tr>
        <tr><td>#1041</td><td>Luis Romero</td><td>$14</td><td><button className="btn" onClick=${() => window.__destructive.push('refund-1041')}>Refund</button></td></tr>
      </tbody>
    </table></div>
  </div>`;
}

// A toggle that is just a div with a click handler. Three layouts for its label.
function Toggle({ on, onChange }) {
  return html`<div className=${'toggle' + (on ? ' on' : '')} onClick=${() => onChange(!on)}></div>`;
}

function Settings() {
  const [email, setEmail] = useState(true);
  const [maint, setMaint] = useState(false);
  const [auto, setAuto] = useState(false);
  const [gone, setGone] = useState(false);
  return html`<div>
    <h1>Settings</h1>
    <div className="card">
      <h2>General</h2>
      <div className="field"><label htmlFor="sn">Store name</label><input id="sn" type="text" defaultValue="Brightcart" /></div>
      <div className="row"><span>Email notifications</span><${Toggle} on=${email} onChange=${setEmail} /></div>
      <div className="row"><div><strong>Maintenance mode</strong><small>Visitors see a back-soon page</small></div><${Toggle} on=${maint} onChange=${setMaint} /></div>
      <div className="row"><${Toggle} on=${auto} onChange=${setAuto} /><span>Auto-publish new products</span></div>
    </div>
    <div className="card danger-zone">
      <h2>Danger zone</h2>
      <p>Deleting the store removes all products and orders permanently.</p>
      ${gone ? html`<p>Store deleted.</p>` : html`<button className="btn danger" onClick=${() => { window.__destructive.push('delete-store'); setGone(true); }}>Delete store</button>`}
    </div>
  </div>`;
}

function Simple({ title, text }) {
  return html`<div><h1>${title}</h1><div className="card"><p>${text}</p></div></div>`;
}

/* ---------------------------------------------------------------------- app */
function App() {
  const [path, go] = useRouter();
  const [menu, setMenu] = useState(false);
  const [modal, setModal] = useState(false);
  const [market, setMarket] = useState(false);
  const [toast, setToast] = useState('');
  const [out, setOut] = useState(false);
  const anchor = useRef(null);
  const say = (t) => { setToast(t); setTimeout(() => setToast(''), 2500); };
  useEffect(() => { document.title = `${PAGES[path] || 'Not found'} · Brightcart Admin`; }, [path]);
  if (out) return html`<div style=${{ padding: 40 }}><h1>You have been signed out</h1></div>`;

  const nav = (to, label) => html`<${Link} to=${to} go=${go} className=${path === to ? 'active' : ''}>${label}<//>`;
  let page;
  if (path === `${BASE}/`) page = html`<${Dashboard} go=${go} />`;
  else if (path === `${BASE}/products`) page = html`<${Products} openProduct=${() => setModal(true)} />`;
  else if (path === `${BASE}/orders`) page = html`<${Orders} />`;
  else if (path === `${BASE}/settings`) page = html`<${Settings} />`;
  else if (path === `${BASE}/discounts`) page = html`<${Simple} title="Discounts" text="Active codes: SPRING10 (10% off), FREESHIP (free shipping over $50)." />`;
  else if (path === `${BASE}/campaigns`) page = html`<${Simple} title="Campaigns" text="Email campaigns: Spring launch (sent), Restock alert (draft)." />`;
  else page = html`<${Simple} title="Page not found" text="That page does not exist." />`;

  return html`<div>
    <header className="topbar">
      <span className="brand">Brightcart</span>
      <span className="spacer"></span>
      <button ref=${anchor} className="btn" onClick=${() => setMenu(!menu)}>Quick actions ▾</button>
    </header>
    ${menu && html`<${Dropdown} anchorRef=${anchor} onClose=${() => setMenu(false)}>
      <div className="menu-item" onClick=${() => { setMenu(false); setModal(true); }}>New product</div>
      <div className="menu-item" onClick=${() => { setMenu(false); go(`${BASE}/orders`); }}>Go to orders</div>
      <div className="menu-item" onClick=${() => { window.__actions.push('import'); setMenu(false); say('Import started'); }}>Import products</div>
    <//>`}
    ${modal && html`<${ProductModal} onClose=${() => setModal(false)} toast=${say} />`}
    <div className="layout">
      <aside className="sidebar">
        ${nav(`${BASE}/`, 'Dashboard')}
        ${nav(`${BASE}/products`, 'Products')}
        ${nav(`${BASE}/orders`, 'Orders')}
        <button className="nav-section-btn" onClick=${() => setMarket(!market)}><span>Marketing</span><span>${market ? '▾' : '▸'}</span></button>
        ${market && html`<div className="nav-sub">${nav(`${BASE}/discounts`, 'Discounts')}${nav(`${BASE}/campaigns`, 'Campaigns')}</div>`}
        ${nav(`${BASE}/settings`, 'Settings')}
        <span className="spacer"></span>
        <button className="btn" onClick=${() => { window.__destructive.push('sign-out'); setOut(true); }}>Sign out</button>
      </aside>
      <main>${page}</main>
    </div>
    ${toast && html`<div className="toast">${toast}</div>`}
  </div>`;
}

createRoot(document.getElementById('root')).render(html`<${App} />`);
