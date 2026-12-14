// Consumo de Railway (solo lectura) para Mini Granja.
// Mide únicamente el servicio PostgreSQL que usan los jugadores reales.
// Usa el API Token de Railway ya existente. Por compatibilidad, acepta su variable actual
// RAILWAY_PROJECT_TOKEN aunque el valor sea un API Token. Nunca registra ni devuelve el secreto.
export const RAILWAY_TARGET = Object.freeze({
  projectId: "f717f75a-e8eb-4bd2-be23-8b9935e55f5b",
  environmentId: "baf76134-fae4-4835-955e-f17175f0cc06",
  services: Object.freeze([
    Object.freeze({ key: "production", label: "Producción · PostgreSQL", name: "Mini-Granja-PostgreSQL", serviceId: "71e8e59d-6d82-4724-a661-4265a9202629" }),
  ]),
});
// El volumen persistente real pertenece al servicio Postgres, no al contenedor web.
export const RAILWAY_STORAGE_TARGET = Object.freeze({
  serviceId: "bc5b6c8f-44c1-45d5-aea6-de8bb089b1b4",
  serviceName: "Postgres",
  volumeId: "2977b186-b1f1-447c-bd9b-3c9e11ac47f9",
  volumeName: "postgres-volume",
  mountPath: "/var/lib/postgresql/data",
});
export const RAILWAY_PERIODS = Object.freeze({
  "1h": { ms: 3600e3, sample: 60, window: 60, label: "1 hora" },
  "24h": { ms: 86400e3, sample: 600, window: 600, label: "24 horas" },
  "7d": { ms: 7 * 86400e3, sample: 3600, window: 3600, label: "7 días" },
});
export const RAILWAY_COST_NOTICE = "Gasto por servicio no disponible con el token del proyecto";
export const RAILWAY_THRESHOLDS = Object.freeze({ warn: 0.8, critical: 0.9 });
const ENDPOINT = "https://backboard.railway.com/graphql/v2";
const MEASUREMENTS = ["CPU_USAGE", "CPU_LIMIT", "MEMORY_USAGE_GB", "MEMORY_LIMIT_GB", "NETWORK_RX_GB", "NETWORK_TX_GB", "DISK_USAGE_GB"];
const METRICS_QUERY = `query($environmentId:String!,$serviceId:String!,$startDate:DateTime!,$measurements:[MetricMeasurement!]!,$groupBy:[MetricTag!]!,$sampleRateSeconds:Int,$averagingWindowSeconds:Int){
  metrics(environmentId:$environmentId,serviceId:$serviceId,startDate:$startDate,measurements:$measurements,groupBy:$groupBy,sampleRateSeconds:$sampleRateSeconds,averagingWindowSeconds:$averagingWindowSeconds){measurement tags{serviceId deploymentId region} values{ts value}}}`;


const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const round = (v, d = 4) => (v == null ? null : Math.round(v * 10 ** d) / 10 ** d);

// Resume una serie: los puntos nulos/no numéricos se ignoran; sin datos => todo null (nunca 0).
export function summarizeSeries(values) {
  const pts = (Array.isArray(values) ? values : []).map((p) => ({ ts: num(p?.ts), value: num(p?.value) })).filter((p) => p.value != null);
  if (!pts.length) return { current: null, avg: null, max: null, points: 0, lastTs: null };
  const last = pts.reduce((a, b) => ((b.ts ?? 0) >= (a.ts ?? 0) ? b : a));
  return { current: round(last.value), avg: round(pts.reduce((s, p) => s + p.value, 0) / pts.length), max: round(Math.max(...pts.map((p) => p.value))), points: pts.length, lastTs: last.ts };
}
export function usageLevel(value, limit) {
  if (num(value) == null || num(limit) == null || limit <= 0) return null;
  const r = value / limit;
  return r >= RAILWAY_THRESHOLDS.critical ? "critical" : r >= RAILWAY_THRESHOLDS.warn ? "warn" : "ok";
}
const pickSeries = (list, measurement, svcId) => (list || []).filter((m) => m?.measurement === measurement && (!m.tags?.serviceId || m.tags.serviceId === svcId));

// Convierte la respuesta cruda de métricas + volumen en el modelo que consume el panel.
export function buildServiceReport(svc, metrics, volume) {
  const S = (m) => summarizeSeries(pickSeries(metrics, m, svc.serviceId).flatMap((x) => x.values || []));
  const cpu = S("CPU_USAGE"), mem = S("MEMORY_USAGE_GB"), rx = S("NETWORK_RX_GB"), tx = S("NETWORK_TX_GB"), disk = S("DISK_USAGE_GB");
  const cpuLimit = S("CPU_LIMIT").current, memLimit = S("MEMORY_LIMIT_GB").current;
  // El almacenamiento persistente vive en el servicio Postgres dedicado.
  // Su DISK_USAGE_GB se consulta por separado; no confundirlo con el disco efímero del contenedor web.
  const databaseDisk = summarizeSeries(pickSeries(volume || [], "DISK_USAGE_GB", RAILWAY_STORAGE_TARGET.serviceId).flatMap((x) => x.values || []));
  const diskReliable = databaseDisk.current != null && databaseDisk.current >= 0;
  const volumeId = diskReliable ? RAILWAY_STORAGE_TARGET.volumeId : null;
  const alerts = [];
  const chk = (label, v, lim) => { const l = usageLevel(v, lim); if (l && l !== "ok") alerts.push({ level: l, message: `${label} al ${Math.round((v / lim) * 100)}% del límite` }); };
  chk("CPU", cpu.current, cpuLimit); chk("RAM", mem.current, memLimit);
  return {
    key: svc.key, label: svc.label, name: svc.name,
    cpu: { unit: "vCPU", current: cpu.current, avg: cpu.avg, max: cpu.max, limit: cpuLimit },
    memory: { unit: "GB", current: mem.current, avg: mem.avg, max: mem.max, limit: memLimit },
    volume: { unit: "GB", persistent: true, id: volumeId, name: RAILWAY_STORAGE_TARGET.volumeName, mountPath: RAILWAY_STORAGE_TARGET.mountPath, capacity: 0.5, capacityMB: 500, used: diskReliable ? databaseDisk.current : null, usedReliable: diskReliable,
      note: diskReliable ? "Uso del volumen persistente Postgres; capacidad provisionada verificada en la configuración de Railway: 500 MB" : "Railway no devolvió una medición de disco para el servicio Postgres" },
    network: { unit: "GB", rx: { current: rx.current, max: rx.max }, tx: { current: tx.current, max: tx.max } },
    lastSampleAt: [cpu, mem, rx, tx, disk, databaseDisk].map((s) => s.lastTs).filter((t) => t != null).sort().pop() ?? null,
    alerts,
  };
}

async function gql(fetchImpl, auth, query, variables) {
  const res = await fetchImpl(ENDPOINT, { method: "POST", headers: { "content-type": "application/json", ...auth }, body: JSON.stringify({ query, variables }), signal: AbortSignal.timeout(15000) });
  const raw = await res.text();
  let body = {};
  try { body = raw ? JSON.parse(raw) : {}; } catch { body = {}; }
  if (!res.ok) {
    const detail = (body.errors || []).map((e) => String(e?.message || "GraphQL error").slice(0, 240)).join("; ");
    throw new Error(`Railway API respondió ${res.status}${detail ? `: ${detail}` : ""}`);
  }
  if (body.errors?.length) {
    const details = body.errors.map((e) => {
      const code = e?.extensions?.code || "GRAPHQL_ERROR";
      const trace = e?.extensions?.traceId ? ` (traceId ${e.extensions.traceId})` : "";
      return `${code}: ${String(e?.message || "Error GraphQL").slice(0, 240)}${trace}`;
    }).join("; ");
    throw new Error(`Railway API rechazó la consulta: ${details}`);
  }
  return body.data;
}
export function railwayAuthHeaders(env = process.env) {
  const token = env.RAILWAY_API_TOKEN || env.RAILWAY_PROJECT_TOKEN;
  return token ? { authorization: `Bearer ${token}` } : null;
}

// Cache breve por período; "force" (refresco manual) respeta un mínimo entre consultas reales.
const CACHE_TTL_MS = 60e3, FORCE_MIN_MS = 15e3;
export function createRailwayUsage({ env = process.env, fetchImpl = globalThis.fetch, now = Date.now } = {}) {
  const cache = new Map();
  return async function getUsage(period = "1h", { force = false } = {}) {
    const p = RAILWAY_PERIODS[period] ? period : "1h", cfg = RAILWAY_PERIODS[p];
    const c = cache.get(p), t = now();
    if (c && t - c.at < (force ? FORCE_MIN_MS : CACHE_TTL_MS)) return { ...c.data, cached: true };
    const base = {
      period: p, periods: Object.keys(RAILWAY_PERIODS), retention: "Históricos según la retención de Railway; el período mostrado puede tener menos datos.",
      fetchedAt: new Date(t).toISOString(), project: { id: RAILWAY_TARGET.projectId, environmentId: RAILWAY_TARGET.environmentId },
      cost: { exact: false, notice: RAILWAY_COST_NOTICE, estimate: null,
        detail: "El desglose monetario por servicio se consulta en Railway Usage mediante la CLI o el panel del workspace. No se incorpora una credencial de workspace al servidor de Mini Granja; este panel no estima importes ni atribuye el crédito mensual." },
      thresholds: RAILWAY_THRESHOLDS, cached: false,
    };
    const hasApiToken = Boolean(env.RAILWAY_API_TOKEN || env.RAILWAY_PROJECT_TOKEN);
    // Diagnóstico seguro: solo registra presencia booleana; nunca valores, longitud ni fragmentos.
    console.info("Railway consumo: API Token presente", { apiToken: hasApiToken });
    const auth = railwayAuthHeaders(env);
    if (!auth) return { ...base, available: false, credentialStatus: { apiToken: hasApiToken }, reason: "No informado: el proceso de Mini Granja no recibió ninguna variable de credencial Railway", services: RAILWAY_TARGET.services.map((s) => buildServiceReport(s, [], null)) };
    const errors = [];
    const services = await Promise.all(RAILWAY_TARGET.services.map(async (svc) => {
      let metrics = [], storageMetrics = [];
      try {
        const d = await gql(fetchImpl, auth, METRICS_QUERY, { environmentId: RAILWAY_TARGET.environmentId, serviceId: svc.serviceId,
          startDate: new Date(t - cfg.ms).toISOString(), measurements: MEASUREMENTS, groupBy: ["SERVICE_ID"], sampleRateSeconds: cfg.sample, averagingWindowSeconds: cfg.window });
        metrics = d?.metrics || [];
      } catch (e) { errors.push(`${svc.label}: ${e.message}`); }
      if (svc.key === "production") {
        try {
          const storage = await gql(fetchImpl, auth, METRICS_QUERY, { environmentId: RAILWAY_TARGET.environmentId, serviceId: RAILWAY_STORAGE_TARGET.serviceId,
            startDate: new Date(t - cfg.ms).toISOString(), measurements: ["DISK_USAGE_GB"], groupBy: ["SERVICE_ID"], sampleRateSeconds: cfg.sample, averagingWindowSeconds: cfg.window });
          storageMetrics = storage?.metrics || [];
        } catch (e) { errors.push("Almacenamiento PostgreSQL: " + e.message); }
      }
      return buildServiceReport(svc, metrics, storageMetrics);
    }));
    const data = { ...base, available: errors.length < services.length, reason: errors.length ? errors.join("; ") : null, services };
    if (data.available) cache.set(p, { at: t, data });
    return data;
  };
}
