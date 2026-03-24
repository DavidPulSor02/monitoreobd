const cron = require('node-cron');
const { pool } = require('../db/postgres');
const { SystemLog, AuditEvent, ScheduledJob } = require('../db/mongo');

let broadcast = null;

function setBroadcast(fn) {
  broadcast = fn;
}

function emit(event) {
  if (broadcast) broadcast(event);
}

// ─── Helpers ────────────────────────────────────────────────
async function updateJobStatus(name, status, result) {
  await ScheduledJob.findOneAndUpdate(
    { name },
    {
      last_run: new Date(),
      last_status: status,
      last_result: result,
      $inc: { run_count: 1 },
      next_run: new Date(Date.now() + 5 * 60 * 1000), // Default offset, can be refined
    }
  );
}

// ═══════════════════════════════════════════════════════════
//  JOB 1 — Random Purchase (cada 3 min)
// ═══════════════════════════════════════════════════════════
async function runRandomPurchase() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const userRes = await client.query('SELECT * FROM users ORDER BY RANDOM() LIMIT 1');
    if (!userRes.rows.length) throw new Error('No users found');
    const user = userRes.rows[0];

    const prodCount = Math.floor(Math.random() * 3) + 1;
    const prodRes = await client.query('SELECT * FROM products WHERE stock > 0 ORDER BY RANDOM() LIMIT $1', [prodCount]);
    if (!prodRes.rows.length) throw new Error('No products in stock');
    
    let total = 0;
    const items = [];
    
    // Calculate total and prepare items
    for (const p of prodRes.rows) {
      const qty = Math.min(Math.floor(Math.random() * 3) + 1, p.stock);
      const rowTotal = parseFloat(p.price) * qty;
      total += rowTotal;
      items.push({ id: p.id, name: p.name, qty, price: p.price, rowTotal });
      
      // Reduce stock
      await client.query('UPDATE products SET stock = stock - $1 WHERE id = $2', [qty, p.id]);
    }

    // Create Order
    const orderRes = await client.query(
      `INSERT INTO orders (user_id, total_amount, status) VALUES ($1, $2, 'pending') RETURNING id`,
      [user.id, total]
    );
    const orderId = orderRes.rows[0].id;

    // Create Order Items
    for (const item of items) {
      await client.query(
        `INSERT INTO order_items (order_id, product_id, quantity, unit_price, total_price) VALUES ($1, $2, $3, $4, $5)`,
        [orderId, item.id, item.qty, item.price, item.rowTotal]
      );
    }
    await client.query('COMMIT');

    const logMsg = `🛒 Nueva compra de ${user.name} por $${total.toLocaleString()}`;
    await SystemLog.create({ level: 'info', message: logMsg, source: 'scheduler', metadata: { order: orderId, total, items: items.length } });
    await AuditEvent.create({ action: 'purchase', entity: 'order', entity_id: orderId, actor: user.email, details: { total, items } });
    await updateJobStatus('random_purchase', 'success', { orderId, total, user: user.name });

    emit({ type: 'purchase', data: { user: user.name, total, items: items.length, timestamp: new Date().toISOString() } });
    console.log(`[JOB] random_purchase: ${logMsg}`);
  } catch (err) {
    await client.query('ROLLBACK');
    await SystemLog.create({ level: 'error', message: `random_purchase failed: ${err.message}`, source: 'scheduler' });
    await updateJobStatus('random_purchase', 'failed', { error: err.message });
  } finally {
    client.release();
  }
}

// ═══════════════════════════════════════════════════════════
//  JOB 2 — Update Order Status (cada 5 min)
// ═══════════════════════════════════════════════════════════
async function runUpdateOrderStatus() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const pending = await client.query(`SELECT o.*, u.name as user_name FROM orders o JOIN users u ON u.id = o.user_id WHERE o.status IN ('pending', 'processing') LIMIT 5 FOR UPDATE SKIP LOCKED`);
    if (!pending.rows.length) { await client.query('COMMIT'); return; }

    let count = 0;
    for (const order of pending.rows) {
      const nextStatus = order.status === 'pending' ? 'processing' : (Math.random() > 0.2 ? 'shipped' : 'delivered');
      await client.query('UPDATE orders SET status = $1, updated_at = NOW() WHERE id = $2', [nextStatus, order.id]);
      count++;
      
      const logMsg = `📦 Pedido ${order.id.slice(0,8)}... actualizado a '${nextStatus}' (${order.user_name})`;
      await SystemLog.create({ level: 'info', message: logMsg, source: 'scheduler' });
      emit({ type: 'shipping', data: { order_id: order.id, status: nextStatus, user: order.user_name, timestamp: new Date().toISOString() } });
    }
    await client.query('COMMIT');

    await updateJobStatus('update_order_status', 'success', { updated: count });
  } catch (err) {
    await client.query('ROLLBACK');
    await SystemLog.create({ level: 'error', message: `update_order_status failed: ${err.message}`, source: 'scheduler' });
    await updateJobStatus('update_order_status', 'failed', { error: err.message });
  } finally {
    client.release();
  }
}

// ═══════════════════════════════════════════════════════════
//  JOB 3 — Restock Inventory (cada 10 min)
// ═══════════════════════════════════════════════════════════
async function runRestockInventory() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const lowStock = await client.query(`SELECT * FROM products WHERE stock < 15 LIMIT 3 FOR UPDATE`);
    if (!lowStock.rows.length) { await client.query('COMMIT'); return; }

    for (const prod of lowStock.rows) {
      const added = Math.floor(Math.random() * 50) + 20;
      await client.query('UPDATE products SET stock = stock + $1 WHERE id = $2', [added, prod.id]);
      
      const logMsg = `🔄 Restock: ${prod.name} (Añadidas ${added} unid. Stock actual: ${prod.stock + added})`;
      await SystemLog.create({ level: 'info', message: logMsg, source: 'inventory' });
      emit({ type: 'restock', data: { product: prod.name, added, new_stock: prod.stock + added, timestamp: new Date().toISOString() } });
    }
    await client.query('COMMIT');

    await updateJobStatus('restock_inventory', 'success', { items_restocked: lowStock.rows.length });
  } catch (err) {
    await client.query('ROLLBACK');
    await SystemLog.create({ level: 'error', message: `restock_inventory failed: ${err.message}`, source: 'scheduler' });
    await updateJobStatus('restock_inventory', 'failed', { error: err.message });
  } finally {
    client.release();
  }
}

// ═══════════════════════════════════════════════════════════
//  JOB 4 — Abandoned Cart (cada 15 min - Mongo solo)
// ═══════════════════════════════════════════════════════════
async function runAbandonedCart() {
  try {
    const users = await pool.query('SELECT name, email FROM users ORDER BY RANDOM() LIMIT 1');
    if (!users.rows.length) return;
    const user = users.rows[0];

    const logMsg = `🛒 Carrito abandonado detectado para ${user.name} (${user.email})`;
    await SystemLog.create({ level: 'warn', message: logMsg, source: 'analytics' });
    await AuditEvent.create({ action: 'abandoned_cart', entity: 'user', entity_id: user.email, actor: 'system' });
    
    await updateJobStatus('abandoned_cart', 'success', { user: user.email });
    emit({ type: 'analytics', data: { event: 'abandoned_cart', user: user.name, timestamp: new Date().toISOString() } });
  } catch (err) {
    await updateJobStatus('abandoned_cart', 'failed', { error: err.message });
  }
}

// ─── Start All Cron Jobs ────────────────────────────────────
function startScheduler() {
  setTimeout(() => {
    runRandomPurchase();
    setTimeout(runUpdateOrderStatus, 3000);
    setTimeout(runRestockInventory, 6000);
    setTimeout(runAbandonedCart, 9000);
  }, 5000);

  cron.schedule('*/3 * * * *', runRandomPurchase);
  cron.schedule('*/5 * * * *', runUpdateOrderStatus);
  cron.schedule('*/10 * * * *', runRestockInventory);
  cron.schedule('*/15 * * * *', runAbandonedCart);

  console.log('[Scheduler] ✅ All e-commerce jobs scheduled');
}

module.exports = { startScheduler, setBroadcast };
