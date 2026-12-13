import http from "node:http";
import { createPool } from "./db.js";
import { migrate } from "./migrate.js";

const pool = createPool();
const port = Number(process.env.PORT || 3000);
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || "/", "http://localhost");
  if (req.method === "GET" && url.pathname === "/health") {
    res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
    return res.end(JSON.stringify({ ok: true, service: "mini-granja-postgresql", database: "not_checked" }));
  }
  if (req.method === "GET" && url.pathname === "/ready") {
    try {
      const q = await pool.query("SELECT 1 AS ok");
      res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
      return res.end(JSON.stringify({ ok: q.rows[0].ok === 1, database: "postgresql" }));
    } catch {
      res.writeHead(503, { "content-type": "application/json", "cache-control": "no-store" });
      return res.end(JSON.stringify({ ok: false, database: "unavailable" }));
    }
  }
  res.writeHead(404, { "content-type": "application/json" });
  res.end(JSON.stringify({ error: "Ruta no implementada" }));
});

async function shutdown(signal) {
  console.log(`Recibida señal ${signal}; cerrando servidor y pool`);
  server.close(async () => {
    await pool.end();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}

process.once("SIGTERM", () => shutdown("SIGTERM"));
process.once("SIGINT", () => shutdown("SIGINT"));

try {
  await migrate(pool);
  server.listen(port, "0.0.0.0", () => console.log(`Mini Granja PostgreSQL escuchando en ${port}`));
} catch (error) {
  console.error("No se pudo iniciar el backend PostgreSQL:", error);
  await pool.end();
  process.exit(1);
}
