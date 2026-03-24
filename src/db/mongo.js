require('dotenv').config({ path: require('path').join(__dirname, '../../.env') });
const mongoose = require('mongoose');

const systemLogSchema = new mongoose.Schema({
  level: { type: String, enum: ['info', 'warn', 'error', 'debug'], default: 'info' },
  message: { type: String, required: true },
  source: { type: String, default: 'system' },
  metadata: { type: mongoose.Schema.Types.Mixed, default: {} },
  timestamp: { type: Date, default: Date.now },
});

const auditEventSchema = new mongoose.Schema({
  action: { type: String, required: true },
  entity: { type: String, required: true },
  entity_id: { type: String },
  actor: { type: String, default: 'system' },
  details: { type: mongoose.Schema.Types.Mixed },
  timestamp: { type: Date, default: Date.now },
});

const scheduledJobSchema = new mongoose.Schema({
  name: { type: String, required: true, unique: true },
  description: { type: String },
  cron_expression: { type: String },
  last_run: { type: Date },
  next_run: { type: Date },
  run_count: { type: Number, default: 0 },
  last_status: { type: String, enum: ['running', 'success', 'failed', 'idle'], default: 'idle' },
  last_result: { type: mongoose.Schema.Types.Mixed },
});

const SystemLog = mongoose.model('SystemLog', systemLogSchema);
const AuditEvent = mongoose.model('AuditEvent', auditEventSchema);
const ScheduledJob = mongoose.model('ScheduledJob', scheduledJobSchema);

async function initMongo() {
  await mongoose.connect(process.env.MONGO_URI || 'mongodb://localhost:27017/ecommerce_logs');
  console.log('[MongoDB] ✅ Connected to ecommerce_logs');

  const jobs = [
    { name: 'random_purchase', description: 'Simula a un usuario comprando 1-3 productos', cron_expression: '*/3 * * * *' },
    { name: 'update_order_status', description: 'Avanza pedidos pendientes a enviados/entregados', cron_expression: '*/5 * * * *' },
    { name: 'restock_inventory', description: 'Reabastece productos con bajo inventario (< 10)', cron_expression: '*/10 * * * *' },
    { name: 'abandoned_cart', description: 'Registra eventos analíticos de carritos abandonados', cron_expression: '*/15 * * * *' },
  ];

  for (const job of jobs) {
    await ScheduledJob.updateOne({ name: job.name }, { $setOnInsert: job }, { upsert: true });
  }
}

module.exports = { SystemLog, AuditEvent, ScheduledJob, initMongo };
