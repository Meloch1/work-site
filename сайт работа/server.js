const express = require("express");
const { Pool } = require("pg");
const path = require("path");
const crypto = require("crypto");

const app = express();
app.use(express.json());

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "3828";
const ADMIN_TOKEN = "admin_token_3828_build_company";

async function initDb() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS orders (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT NOT NULL,
      telegram TEXT,
      service_type TEXT NOT NULL,
      complexity TEXT NOT NULL,
      description TEXT NOT NULL,
      budget INTEGER,
      status TEXT NOT NULL DEFAULT 'new',
      client_token TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS messages (
      id SERIAL PRIMARY KEY,
      order_id INTEGER NOT NULL REFERENCES orders(id),
      sender TEXT NOT NULL,
      text TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  console.log("DB ready");
}

// Admin login
app.post("/api/admin/login", (req, res) => {
  const { password } = req.body;
  if (password === ADMIN_PASSWORD) {
    res.json({ success: true, token: ADMIN_TOKEN });
  } else {
    res.status(401).json({ success: false, message: "Invalid password" });
  }
});

// Admin stats
app.get("/api/admin/stats", async (req, res) => {
  const { token } = req.query;
  if (token !== ADMIN_TOKEN) return res.status(401).json({ error: "Unauthorized" });
  const total = await pool.query("SELECT COUNT(*) FROM orders");
  const newOrders = await pool.query("SELECT COUNT(*) FROM orders WHERE status = 'new'");
  const inProgress = await pool.query("SELECT COUNT(*) FROM orders WHERE status = 'in_progress'");
  const revenue = await pool.query("SELECT COALESCE(SUM(budget),0) FROM orders WHERE status='completed'");
  res.json({
    totalOrders: parseInt(total.rows[0].count),
    newOrders: parseInt(newOrders.rows[0].count),
    inProgressOrders: parseInt(inProgress.rows[0].count),
    totalRevenue: parseInt(revenue.rows[0].coalesce),
  });
});

// List orders (admin)
app.get("/api/orders", async (req, res) => {
  const { token } = req.query;
  if (token !== ADMIN_TOKEN) return res.status(401).json({ error: "Unauthorized" });
  const result = await pool.query("SELECT * FROM orders ORDER BY created_at DESC");
  res.json(result.rows.map(r => ({
    id: r.id, name: r.name, email: r.email, telegram: r.telegram,
    serviceType: r.service_type, complexity: r.complexity, description: r.description,
    budget: r.budget, status: r.status, clientToken: r.client_token, createdAt: r.created_at,
  })));
});

// Create order
app.post("/api/orders", async (req, res) => {
  const { name, email, telegram, serviceType, complexity, description, budget } = req.body;
  const clientToken = crypto.randomBytes(24).toString("hex");
  const result = await pool.query(
    "INSERT INTO orders (name, email, telegram, service_type, complexity, description, budget, client_token) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *",
    [name, email, telegram || null, serviceType, complexity, description, budget || null, clientToken]
  );
  const r = result.rows[0];
  res.status(201).json({ id: r.id, clientToken: r.client_token });
});

// Get single order (client or admin)
app.get("/api/orders/:id", async (req, res) => {
  const { token, clientToken } = req.query;
  const { id } = req.params;
  const result = await pool.query("SELECT * FROM orders WHERE id = $1", [id]);
  if (!result.rows.length) return res.status(404).json({ error: "Not found" });
  const r = result.rows[0];
  if (token !== ADMIN_TOKEN && clientToken !== r.client_token) {
    return res.status(401).json({ error: "Unauthorized" });
  }
  res.json({
    id: r.id, name: r.name, email: r.email, telegram: r.telegram,
    serviceType: r.service_type, complexity: r.complexity, description: r.description,
    budget: r.budget, status: r.status, clientToken: r.client_token, createdAt: r.created_at,
  });
});

// Update order status (admin)
app.patch("/api/orders/:id/status", async (req, res) => {
  const { token } = req.query;
  if (token !== ADMIN_TOKEN) return res.status(401).json({ error: "Unauthorized" });
  const { status } = req.body;
  const { id } = req.params;
  await pool.query("UPDATE orders SET status = $1 WHERE id = $2", [status, id]);
  res.json({ success: true });
});

// List messages
app.get("/api/orders/:id/messages", async (req, res) => {
  const { token, clientToken } = req.query;
  const { id } = req.params;
  const order = await pool.query("SELECT * FROM orders WHERE id = $1", [id]);
  if (!order.rows.length) return res.status(404).json({ error: "Not found" });
  if (token !== ADMIN_TOKEN && clientToken !== order.rows[0].client_token) {
    return res.status(401).json({ error: "Unauthorized" });
  }
  const result = await pool.query("SELECT * FROM messages WHERE order_id = $1 ORDER BY created_at ASC", [id]);
  res.json(result.rows.map(m => ({ id: m.id, orderId: m.order_id, sender: m.sender, text: m.text, createdAt: m.created_at })));
});

// Send message
app.post("/api/orders/:id/messages", async (req, res) => {
  const { id } = req.params;
  const { text, sender, token, clientToken } = req.body;
  const order = await pool.query("SELECT * FROM orders WHERE id = $1", [id]);
  if (!order.rows.length) return res.status(404).json({ error: "Not found" });
  if (token !== ADMIN_TOKEN && clientToken !== order.rows[0].client_token) {
    return res.status(401).json({ error: "Unauthorized" });
  }
  const result = await pool.query(
    "INSERT INTO messages (order_id, sender, text) VALUES ($1,$2,$3) RETURNING *",
    [id, sender, text]
  );
  const m = result.rows[0];
  res.status(201).json({ id: m.id, orderId: m.order_id, sender: m.sender, text: m.text, createdAt: m.created_at });
});

// Serve frontend
const distPath = path.join(__dirname, "dist");
app.use(express.static(distPath));
app.get("*", (req, res) => {
  res.sendFile(path.join(distPath, "index.html"));
});

const PORT = process.env.PORT || 3000;
initDb().then(() => {
  app.listen(PORT, "0.0.0.0", () => console.log(`Server running on port ${PORT}`));
});
