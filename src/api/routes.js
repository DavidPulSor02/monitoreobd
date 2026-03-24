const express = require('express');
const router = express.Router();
const { pool } = require('../db/postgres');
const { SystemLog, AuditEvent, ScheduledJob } = require('../db/mongo');

const pgQuery = (sql, params) => pool.query(sql, params);

// ═══════════════════════════════════════════════════════════
//  POSTGRESQL ENDPOINTS (E-COMMERCE)
// ═══════════════════════════════════════════════════════════

router.get('/pg/users', async (req, res) => {
  try {
    const result = await pgQuery(
      `SELECT u.*,
              (SELECT COUNT(*) FROM orders o WHERE o.user_id = u.id) AS order_count
       FROM users u
       ORDER BY u.created_at DESC`
    );
    res.json({ success: true, data: result.rows });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

router.get('/pg/products', async (req, res) => {
  try {
    const result = await pgQuery(`SELECT * FROM products ORDER BY stock ASC`);
    res.json({ success: true, data: result.rows });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

router.get('/pg/orders', async (req, res) => {
  try {
    const limit = Math.min(parseInt(req.query.limit) || 50, 200);
    const result = await pgQuery(
      `SELECT o.*, u.name as user_name, u.email as user_email
       FROM orders o
       JOIN users u ON u.id = o.user_id
       ORDER BY o.created_at DESC LIMIT $1`,
      [limit]
    );
    res.json({ success: true, data: result.rows });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

router.get('/pg/stats', async (req, res) => {
  try {
    const [users, products, ordersToday, volumeToday, byStatus] = await Promise.all([
      pgQuery(`SELECT COUNT(*) AS total FROM users`),
      pgQuery(`SELECT COUNT(*) AS total, SUM(stock) as total_stock FROM products`),
      pgQuery(`SELECT COUNT(*) AS count FROM orders WHERE created_at >= CURRENT_DATE`),
      pgQuery(`SELECT SUM(total_amount) AS volume FROM orders WHERE created_at >= CURRENT_DATE`),
      pgQuery(`SELECT status, COUNT(*) AS count, SUM(total_amount) AS total FROM orders GROUP BY status`),
    ]);
    res.json({
      success: true,
      data: {
        users: parseInt(users.rows[0].total),
        products: { total: parseInt(products.rows[0].total), stock: parseInt(products.rows[0].total_stock) },
        today: { count: parseInt(ordersToday.rows[0].count), volume: parseFloat(volumeToday.rows[0].volume || 0) },
        by_status: byStatus.rows,
      }
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// ═══════════════════════════════════════════════════════════
//  MONGODB ENDPOINTS
// ═══════════════════════════════════════════════════════════

router.get('/mongo/logs', async (req, res) => {
  try {
    const limit = Math.min(parseInt(req.query.limit) || 50, 200);
    const level = req.query.level;
    const filter = level ? { level } : {};
    const logs = await SystemLog.find(filter).sort({ timestamp: -1 }).limit(limit).lean();
    res.json({ success: true, data: logs });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

router.get('/mongo/audit', async (req, res) => {
  try {
    const limit = Math.min(parseInt(req.query.limit) || 50, 200);
    const events = await AuditEvent.find().sort({ timestamp: -1 }).limit(limit).lean();
    res.json({ success: true, data: events });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

router.get('/mongo/jobs', async (req, res) => {
  try {
    const jobs = await ScheduledJob.find().sort({ name: 1 }).lean();
    res.json({ success: true, data: jobs });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

router.get('/status', async (req, res) => {
  let pgOk = false;
  let mongoOk = false;
  try { await pgQuery('SELECT 1'); pgOk = true; } catch (_) {}
  mongoOk = require('mongoose').connection.readyState === 1;

  res.json({
    success: true,
    postgresql: pgOk ? 'connected' : 'error',
    mongodb: mongoOk ? 'connected' : 'error',
    timestamp: new Date().toISOString(),
    uptime: process.uptime(),
  });
});

module.exports = router;
