// Consumo de Railway (solo lectura) para Mini Granja.
// Mide únicamente el servicio PostgreSQL que usan los jugadores reales.
// Usa un token de Railway OPCIONAL ya existente en el entorno del servidor (RAILWAY_API_TOKEN o
// RAILWAY_PROJECT_TOKEN). Nunca crea credenciales, nunca escribe en Railway y nunca devuelve ni registra el token.
export const RAILWAY_TARGET = Object.freeze({
  projectId: "f717f75a-e8eb-4bd2-be23-8b9935e55f5b",
  environmentId: "baf76134-fae4-4835-955e-f17175f0cc06",
  services: Object.freeze([
    Object.freeze({ key: "production", label: "Producción · PostgreSQL", name: "Mini-Granja-PostgreSQL", serviceId: "71e8e59d-6d82-4724-a661-4265a9202629" }),
  ]),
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
const METRICS_QUERY = `query($projectId:String!,$environmentId:String!,$serviceId:String!,$startDate:DateTime!,$measurements:[MetricMeasurement!]!,$groupBy:[MetricTag]!,$sampleRateSeconds:Int,$averagingWindowSeconds:Int){
  metrics(projectId:$projectId,environmentId:$environmentId,serviceId:$serviceId,startDate:$startDate,measurements:$measurements,groupBy:$groupBy,sampleRateSeconds:$sampleRateSeconds,averagingWindowSeconds:$averagingWindowSeconds){measurement tags{serviceId volumeId} values{ts value}}}`;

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
  // DISK_USAGE_GB solo se atribuye a almacenamiento persistente cuando Railway incluye volumeId.
  // La capacidad no se infiere: el endpoint de métricas no la devuelve y la relación GraphQL anterior no está documentada.
  const diskTagged = pickSeries(metrics, "DISK_USAGE_GB", svc.serviceId).some((m) => Boolean(m.tags?.volumeId));
  const diskReliable = diskTagged && disk.current != null && disk.current >= 0;
  const volumeId = pickSeries(metrics, "DISK_USAGE_GB", svc.serviceId).find((m) => m.tags?.volumeId)?.tags?.volumeId ?? null;
  const alerts = [];
  const chk = (label, v, lim) => { const l = usageLevel(v, lim); if (l && l !== "ok") alerts.push({ level: l, message: `${label} al ${Math.round((v / lim) * 100)}% del límite` }); };
  chk("CPU", cpu.current, cpuLimit); chk("RAM", mem.current, memLimit);
  return {
    key: svc.key, label: svc.label, name: svc.name,
    cpu: { unit: "vCPU", current: cpu.current, avg: cpu.avg, max: cpu.max, limit: cpuLimit },
    memory: { unit: "GB", current: mem.current, avg: mem.avg, max: mem.max, limit: memLimit },
    volume: { unit: "GB", persistent: true, id: volumeId, capacity: null, used: diskReliable ? disk.current : null, usedReliable: diskReliable,
      note: diskReliable ? "Capacidad no informada por la consulta de métricas" : "Uso de volumen no informado: Railway no devolvió una métrica identificada por volumen" },
    network: { unit: "GB", rx: { current: rx.current, max: rx.max }, tx: { current: tx.current, max: tx.max } },
    lastSampleAt: [cpu, mem, rx, tx, disk].map((s) => s.lastTs).filter((t) => t != null).sort().pop() ?? null,
    alerts,
  };
}

async function gql(fetchImpl, auth, query, variables) {
  const res = await fetchImpl(ENDPOINT, { method: "POST", headers: { "content-type": "application/json", ...auth }, body: JSON.stringify({ query, variables }), signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`Railway API respondió ${res.status}`);
  const body = await res.json();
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
  if (env.RAILWAY_PROJECT_TOKEN) return { "Project-Access-Token": env.RAILWAY_PROJECT_TOKEN };
  if (env.RAILWAY_API_TOKEN) return { authorization: `Bearer ${env.RAILWAY_API_TOKEN}` };
  return null;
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
    const hasProjectToken = Boolean(env.RAILWAY_PROJECT_TOKEN);
    const hasApiToken = Boolean(env.RAILWAY_API_TOKEN);
    // Diagnóstico seguro: solo registra presencia booleana; nunca valores, longitud ni fragmentos.
    console.info("Railway consumo: credencial presente", { projectToken: hasProjectToken, apiToken: hasApiToken });
    const auth = railwayAuthHeaders(env);
    if (!auth) return { ...base, available: false, credentialStatus: { projectToken: hasProjectToken, apiToken: hasApiToken }, reason: "No informado: el proceso de Mini Granja no recibió ninguna variable de credencial Railway", services: RAILWAY_TARGET.services.map((s) => buildServiceReport(s, [], null)) };
    const errors = [];
    const services = await Promise.all(RAILWAY_TARGET.services.map(async (svc) => {
      let metrics = [];
      try {
        const d = await gql(fetchImpl, auth, METRICS_QUERY, { projectId: RAILWAY_TARGET.projectId, environmentId: RAILWAY_TARGET.environmentId, serviceId: svc.serviceId,
          startDate: new Date(t - cfg.ms).toISOString(), measurements: MEASUREMENTS, groupBy: ["SERVICE_ID"], sampleRateSeconds: cfg.sample, averagingWindowSeconds: cfg.window });
        metrics = d?.metrics || [];
      } catch (e) { errors.push(`${svc.label}: ${e.message}`); }
      return buildServiceReport(svc, metrics, null);
    }));
    const data = { ...base, available: errors.length < services.length, reason: errors.length ? errors.join("; ") : null, services };
    if (data.available) cache.set(p, { at: t, data });
    return data;
  };
}
