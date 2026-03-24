// ─── Config ───────────────────────────────────────
const API = window.location.origin + '/api';
const WS_URL = `ws://${window.location.host}`;

let ws = null;
let feedCount = 0;
const MAX_FEED = 50;

// ─── Utilities ────────────────────────────────────
function updateClock() {
  document.getElementById('clock').textContent = new Date().toLocaleTimeString('es-MX');
}
setInterval(updateClock, 1000);
updateClock();

function fmtMoney(n) { return parseFloat(n||0).toLocaleString('es-MX', { minimumFractionDigits: 2 }); }
function fmtDate(d) { return d ? new Date(d).toLocaleString('es-MX', { dateStyle:'short', timeStyle:'short' }) : '—'; }
function fmtTime(d) { return d ? new Date(d).toLocaleTimeString('es-MX') : new Date().toLocaleTimeString('es-MX'); }

function statusBadge(status) {
  return `<span class="badge badge-${status || 'pending'}">${(status || 'pending').toUpperCase()}</span>`;
}
function levelBadge(level) {
  return `<span class="badge badge-${level === 'warn' ? 'warn' : 'info'}">${level.toUpperCase()}</span>`;
}

// ─── Status ───────────────────────────────────────
async function checkStatus() {
  try {
    const res = await fetch(`${API}/status`);
    const data = await res.json();
    document.querySelector('#badge-pg .dot').className = `dot ${data.postgresql === 'connected' ? 'connected' : 'error'}`;
    document.querySelector('#badge-mongo .dot').className = `dot ${data.mongodb === 'connected' ? 'connected' : 'error'}`;
  } catch(e) {}
}

// ─── WebSocket ────────────────────────────────────
function connectWS() {
  ws = new WebSocket(WS_URL);
  ws.onopen = () => { document.querySelector('#badge-ws .dot').className = 'dot connected'; };
  ws.onmessage = (e) => {
    try {
      const msg = JSON.parse(e.data);
      if (msg.type === 'connected') return;
      handleEvent(msg);
    } catch(err) {}
  };
  ws.onclose = () => {
    document.querySelector('#badge-ws .dot').className = 'dot error';
    setTimeout(connectWS, 3000);
  };
}

function handleEvent(msg) {
  const { type, data } = msg;
  let text = '', cls = '';

  if (type === 'purchase') {
    text = `🛒 <strong>${data.user}</strong> compró ${data.items} items por <strong style="color:var(--accent-orange)">$${fmtMoney(data.total)}</strong>`;
    cls = 'purchase';
  } else if (type === 'shipping') {
    text = `📦 Pedido ${data.order_id.slice(0,8)}... actualizado a estado <strong>${data.status}</strong> (${data.user})`;
    cls = 'shipping';
  } else if (type === 'restock') {
    text = `🔄 <strong>Restock:</strong> ${data.product} (+${data.added} unid.) Nuevo Stock: ${data.new_stock}`;
    cls = 'restock';
  } else if (type === 'analytics') {
    text = `⚠️ Carrito abandonado detectado para ${data.user}`;
    cls = '';
  }

  if (text) addFeed(text, cls, data.timestamp);
  
  // Refresh visible tab
  loadStats();
  const activeTab = document.querySelector('.tab-content.active')?.id;
  if (activeTab === 'tab-overview') loadRecentOrders();
  if (activeTab === 'tab-postgresql') { loadUsers(); loadProducts(); loadOrders(); }
  if (activeTab === 'tab-mongodb') { loadLogs(); loadAudit(); }
  if (activeTab === 'tab-scheduler') loadJobs();
}

function addFeed(text, cls, ts) {
  const feed = document.getElementById('live-feed');
  const ph = feed.querySelector('.feed-placeholder');
  if (ph) ph.remove();

  const el = document.createElement('div');
  el.className = `feed-item ${cls}`;
  el.innerHTML = `<span>${text}</span><span class="feed-time">${fmtTime(ts)}</span>`;
  feed.insertBefore(el, feed.firstChild);
  if (++feedCount > MAX_FEED) feed.removeChild(feed.lastChild);
}

// ─── Tabs ─────────────────────────────────────────
function switchTab(tab) {
  document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
  document.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));
  document.querySelector(`[data-tab="${tab}"]`).classList.add('active');
  document.getElementById(`tab-${tab}`).classList.add('active');

  switch (tab) {
    case 'overview': loadStats(); loadRecentOrders(); break;
    case 'postgresql': loadUsers(); loadProducts(); loadOrders(); break;
    case 'mongodb': loadLogs(); loadAudit(); break;
    case 'scheduler': loadJobs(); break;
  }
}

// ─── Loaders ──────────────────────────────────────
async function loadStats() {
  try {
    const res = await fetch(`${API}/pg/stats`);
    const { data } = await res.json();
    document.getElementById('kpi-total-users').textContent = data.users;
    document.getElementById('kpi-sales-today').textContent = '$' + fmtMoney(data.today.volume);
    document.getElementById('kpi-orders-today').textContent = data.today.count;
    document.getElementById('kpi-total-products').textContent = data.products.stock;
    document.getElementById('kpi-orders-sub').textContent = `${data.products.total} productos distintos`;

    renderChart(data.by_status || []);
  } catch(e) {}
}

function renderChart(statuses) {
  const container = document.getElementById('bar-chart');
  if (!statuses.length) { container.innerHTML = '<div class="loading">Sin datos</div>'; return; }
  const max = Math.max(...statuses.map(s => parseInt(s.count)));
  const colors = { pending: '#888', processing: '#48a3c6', shipped: '#8162b7', delivered: '#008A00' };
  container.innerHTML = statuses.map(s => {
    const pct = max > 0 ? (s.count / max * 100) : 0;
    return `
      <div class="bar-chart-row">
        <div class="bar-label">${s.status}</div>
        <div class="bar-track"><div class="bar-fill" style="width:${pct}%;background:${colors[s.status]||'#fff'}"></div></div>
        <div class="bar-count">${s.count}</div>
      </div>
    `;
  }).join('');
}

async function loadRecentOrders() {
  try {
    const res = await fetch(`${API}/pg/orders?limit=10`);
    const { data } = await res.json();
    const tbody = document.getElementById('recent-orders-body');
    if (!data?.length) return tbody.innerHTML = '<tr><td colspan="4" class="loading">Sin pedidos recientes</td></tr>';
    tbody.innerHTML = data.map(o => `<tr>
      <td>${o.user_name}</td>
      <td style="color:var(--accent-orange);font-weight:bold">$${fmtMoney(o.total_amount)}</td>
      <td>${statusBadge(o.status)}</td>
      <td class="mono" style="color:var(--text-muted)">${fmtDate(o.created_at)}</td>
    </tr>`).join('');
  } catch(e) {}
}

async function loadUsers() {
  try {
    const res = await fetch(`${API}/pg/users`);
    const { data } = await res.json();
    document.getElementById('users-body').innerHTML = data.map(u => `<tr>
      <td>${u.name}</td><td class="mono" style="color:var(--text-muted)">${u.email}</td><td>${u.order_count} pedidos</td>
    </tr>`).join('');
  } catch(e) {}
}

async function loadProducts() {
  try {
    const res = await fetch(`${API}/pg/products`);
    const { data } = await res.json();
    document.getElementById('products-body').innerHTML = data.map(p => `<tr>
      <td class="mono">${p.sku}</td>
      <td>${p.name}</td>
      <td><span class="badge badge-pending">${p.category}</span></td>
      <td>$${fmtMoney(p.price)}</td>
      <td style="color:${p.stock < 15 ? 'var(--accent-red)' : 'var(--text-primary)'};font-weight:bold">${p.stock}</td>
    </tr>`).join('');
  } catch(e) {}
}

async function loadOrders() {
  try {
    const res = await fetch(`${API}/pg/orders?limit=50`);
    const { data } = await res.json();
    document.getElementById('all-orders-body').innerHTML = data.map(o => `<tr>
      <td class="mono" style="color:var(--text-muted);font-size:0.75rem">${o.id}</td>
      <td>${o.user_name}</td>
      <td style="color:var(--accent-orange);font-weight:bold">$${fmtMoney(o.total_amount)}</td>
      <td>${statusBadge(o.status)}</td>
      <td class="mono" style="color:var(--text-muted)">${fmtDate(o.created_at)}</td>
    </tr>`).join('');
  } catch(e) {}
}

async function loadLogs() {
  try {
    const level = document.getElementById('log-level-filter')?.value;
    const res = await fetch(`${API}/mongo/logs?limit=80${level ? '&level=' + level : ''}`);
    const { data } = await res.json();
    document.getElementById('logs-body').innerHTML = data.map(l => `<tr>
      <td>${levelBadge(l.level)}</td>
      <td>${l.message}</td>
      <td style="color:var(--text-muted)">${l.source}</td>
      <td class="mono" style="color:var(--text-muted);font-size:0.75rem">${fmtDate(l.timestamp)}</td>
    </tr>`).join('');
  } catch(e) {}
}

async function loadAudit() {
  try {
    const res = await fetch(`${API}/mongo/audit?limit=60`);
    const { data } = await res.json();
    document.getElementById('audit-body').innerHTML = data.map(e => `<tr>
      <td><span class="badge badge-warn">${e.action}</span></td>
      <td>${e.entity}</td>
      <td>${e.actor}</td>
      <td class="mono" style="color:var(--text-muted);font-size:0.75rem">${fmtDate(e.timestamp)}</td>
    </tr>`).join('');
  } catch(e) {}
}

async function loadJobs() {
  try {
    const res = await fetch(`${API}/mongo/jobs`);
    const { data } = await res.json();
    const icons = { random_purchase: '🛒', update_order_status: '📦', restock_inventory: '🔄', abandoned_cart: '⚠️' };
    document.getElementById('jobs-grid').innerHTML = data.map(j => `
      <div class="job-card ${j.last_status || ''}">
        <div style="font-size:2rem;margin-bottom:0.5rem">${icons[j.name]||'⚙️'}</div>
        <div class="job-name">${j.description}</div>
        <div class="job-desc mono">${j.name}</div>
        <div class="job-stat"><span>Frecuencia</span><strong>${j.cron_expression}</strong></div>
        <div class="job-stat"><span>Ejecuciones</span><strong>${j.run_count}</strong></div>
        <div class="job-stat"><span>Estado</span><strong style="text-transform:uppercase">${j.last_status || 'idle'}</strong></div>
      </div>
    `).join('');
  } catch(e) {}
}

// ─── Init ─────────────────────────────────────────
async function init() {
  connectWS();
  await checkStatus();
  setInterval(checkStatus, 15000);
  setInterval(() => {
    loadStats();
    const activeTab = document.querySelector('.tab-content.active')?.id;
    if (activeTab === 'tab-overview') loadRecentOrders();
    if (activeTab === 'tab-postgresql') { loadUsers(); loadProducts(); loadOrders(); }
    if (activeTab === 'tab-mongodb') { loadLogs(); loadAudit(); }
    if (activeTab === 'tab-scheduler') loadJobs();
  }, 30000);

  await loadStats();
  await loadRecentOrders();
}

init();
