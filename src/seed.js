require('dotenv').config({ path: require('path').join(__dirname, '../.env') });
const { pool, initPostgres } = require('./db/postgres');
const { initMongo, SystemLog } = require('./db/mongo');

const users = [
  { name: 'Ana García López', email: 'ana@example.com' },
  { name: 'Carlos Martínez Ruiz', email: 'carlos@example.com' },
  { name: 'María Rodríguez Sánchez', email: 'maria@example.com' },
  { name: 'José Hernández Torres', email: 'jose@example.com' },
  { name: 'Laura González Pérez', email: 'laura@example.com' },
  { name: 'Miguel Ramírez Castro', email: 'miguel@example.com' },
  { name: 'Sofía Flores Mendoza', email: 'sofia@example.com' },
  { name: 'Diego López Jiménez', email: 'diego@example.com' },
  { name: 'Valentina Díaz Morales', email: 'valentina@example.com' },
  { name: 'Andrés Núñez Vargas', email: 'andres@example.com' },
];

const categories = ['Electrónica', 'Hogar', 'Deportes', 'Libros', 'Ropa'];

function genProducts() {
  const p = [];
  for (let i = 1; i <= 20; i++) {
    p.push({
      sku: 'SKU-' + String(i).padStart(4, '0'),
      name: `Producto de ${categories[i % categories.length]} ${i}`,
      category: categories[i % categories.length],
      price: parseFloat((Math.random() * 800 + 50).toFixed(2)),
      stock: Math.floor(Math.random() * 100) + 20
    });
  }
  return p;
}

async function seed() {
  await initPostgres();
  await initMongo();
  const client = await pool.connect();

  try {
    console.log('\n🌱 Seeding E-Commerce database...\n');
    const existing = await client.query('SELECT COUNT(*) FROM users');
    if (parseInt(existing.rows[0].count) > 0) {
      console.log('⚠️  Users already exist. Skipping seed. Remove DB to re-seed.');
      return;
    }

    // Seed Users
    const userIds = [];
    for (const u of users) {
      const res = await client.query(
        `INSERT INTO users (name, email) VALUES ($1, $2) RETURNING id`,
        [u.name, u.email]
      );
      userIds.push(res.rows[0].id);
    }
    console.log(`✅ ${userIds.length} usuarios creados`);

    // Seed Products
    const products = genProducts();
    const productIds = [];
    for (const p of products) {
      const res = await client.query(
        `INSERT INTO products (sku, name, category, price, stock) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
        [p.sku, p.name, p.category, p.price, p.stock]
      );
      productIds.push(res.rows[0].id);
    }
    console.log(`✅ ${productIds.length} productos creados`);

    // Seed Orders
    console.log('📝 Creating historical orders...');
    let orderCount = 0;
    for (let i = 0; i < 40; i++) {
      const pCount = Math.floor(Math.random() * 3) + 1;
      let total = 0;
      const oItems = [];
      const prodList = await client.query('SELECT * FROM products ORDER BY RANDOM() LIMIT $1', [pCount]);
      
      for (const prod of prodList.rows) {
        const qty = Math.floor(Math.random() * 2) + 1;
        const oTotal = parseFloat(prod.price) * qty;
        total += oTotal;
        oItems.push({ id: prod.id, price: prod.price, qty, oTotal });
      }

      const uid = userIds[Math.floor(Math.random() * userIds.length)];
      const status = ['pending', 'processing', 'shipped', 'delivered', 'delivered'][Math.floor(Math.random() * 5)];
      const hoursAgo = Math.floor(Math.random() * 240);

      const oRes = await client.query(
        `INSERT INTO orders (user_id, total_amount, status, created_at) VALUES ($1, $2, $3, NOW() - INTERVAL '${hoursAgo} hours') RETURNING id`,
        [uid, total, status]
      );
      
      for (const item of oItems) {
        await client.query(
          `INSERT INTO order_items (order_id, product_id, quantity, unit_price, total_price) VALUES ($1, $2, $3, $4, $5)`,
          [oRes.rows[0].id, item.id, item.qty, item.price, item.oTotal]
        );
      }
      orderCount++;
    }
    console.log(`✅ ${orderCount} pedidos históricos creados`);

    // Seed MongoDB logs
    console.log('\n📋 Creating initial MongoDB logs...');
    await SystemLog.insertMany([
      { level: 'info', message: '📦 Sistema E-Commerce iniciado', source: 'system' },
      { level: 'info', message: '✅ Conexión a PostgreSQL establecida', source: 'db' },
      { level: 'info', message: '✅ Conexión a MongoDB establecida', source: 'db' },
      { level: 'info', message: `📊 Base de datos inicializada correctamente`, source: 'seed' },
    ]);

    console.log('\n✅ Seed complete!\n');
  } finally {
    client.release();
    await pool.end();
    process.exit(0);
  }
}

seed().catch(err => { console.error('Seed failed:', err); process.exit(1); });
