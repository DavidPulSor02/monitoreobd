require('dotenv').config();
const express = require('express');
const http = require('http');
const WebSocket = require('ws');
const cors = require('cors');
const path = require('path');
const { initPostgres } = require('./db/postgres');
const { initMongo } = require('./db/mongo');
const { startScheduler, setBroadcast } = require('./scheduler/jobs');
const routes = require('./api/routes');

const app = express();
const server = http.createServer(app);
const wss = new WebSocket.Server({ server });

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, '../public')));
app.use('/api', routes);

// ─── WebSocket ───────────────────────────────────────────────
const clients = new Set();

wss.on('connection', (ws) => {
  clients.add(ws);
  ws.send(JSON.stringify({ type: 'connected', message: 'Banking Dashboard WS connected' }));
  ws.on('close', () => clients.delete(ws));
});

function broadcast(event) {
  const payload = JSON.stringify(event);
  for (const client of clients) {
    if (client.readyState === WebSocket.OPEN) {
      client.send(payload);
    }
  }
}

setBroadcast(broadcast);

// ─── Boot ──────────────────────────────────────────────────
async function boot() {
  try {
    await initPostgres();
    await initMongo();

    const PORT = process.env.PORT || 3000;
    server.listen(PORT, () => {
      console.log(`\n🏦 Banking Dashboard running at http://localhost:${PORT}`);
      console.log(`📡 WebSocket ready on ws://localhost:${PORT}`);
      console.log(`\n  PostgreSQL: ${process.env.PG_HOST || 'localhost'}:${process.env.PG_PORT || 5432}/${process.env.PG_DB || 'banking_db'}`);
      console.log(`  MongoDB:    ${process.env.MONGO_URI || 'mongodb://localhost:27017/banking_logs'}`);
    });

    startScheduler();
  } catch (err) {
    console.error('❌ Boot failed:', err.message);
    process.exit(1);
  }
}

boot();
