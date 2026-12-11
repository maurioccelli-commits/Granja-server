// Consumo de Railway (solo lectura) para Mini Granja.
// Mide únicamente los dos servicios de Mini Granja del proyecto/entorno fijados abajo.
// Usa un token de Railway OPCIONAL ya existente en el entorno del servidor (RAILWAY_API_TOKEN o
// RAILWAY_PROJECT_TOKEN). Nunca crea credenciales, nunca escribe en Railway y nunca devuelve ni registra el token.
export const RAILWAY_TARGET = Object.freeze({
  projectId: "f717f75a-e8eb-4bd2-be23-8b9935e55f5b",
  environmentId: "baf76134-fae4-4835-955e-f17175f0cc06",
  services: Object.freeze([
    Object.freeze({ key: "production", label: "Producción", name: "Granja-server", serviceId: "e8a01b91-d564-4424-b7ff-a4d88cc3a63e" }),
    Object.freeze({ key: "testnet", label: "Testnet", name: "Granja-MGR-Testnet", serviceId: "33b63833-d7c0-446e-a4fa-23c4eb8e3182" }),
  ]),
});
export const RAILWAY_PERIODS = Object.freeze({
  "1h": { ms: 3600e3, sample: 60, window: 60, label: "1 hora" },
  "24h": { ms: 86400e3, sample: 600, window: 600, label: "24 horas" },
  "7d": { ms: 7 * 86400e3, sample: 3600, window: 3600, label: "7 días" },
});
export const RAILWAY_COST_NOTICE = "Costo exacto no disponible desde API";
export const RAILWAY_THRESHOLDS = Object.freeze({ warn: 0.8, critical: 0.9 });
const ENDPOINT = "https://backboard.railway.com/graphql/v2";
const MEASUREMENTS = ["CPU_USAGE", "CPU_LIMIT", "MEMORY_USAGE_GB", "MEMORY_LIMIT_GB", "NETWORK_RX_GB", "NETWORK_TX_GB", "DISK_USAGE_GB"];
const METRICS_QUERY = `query($projectId:String!,$environmentId:String!,$serviceId:String!,$startDate:DateTime!,$measurements:[MetricMeasurement!]!,$sampleRateSeconds:Int,$averagingWindowSeconds:Int){
  metrics(projectId:$projectId,environmentId:$environmentId,serviceId:$serviceId,startDate:$startDate,measurements:$measurements,sampleRateSeconds:$sampleRateSeconds,averagingWindowSeconds:$averagingWindowSeconds){measurement tags{serviceId volumeId} values{ts value}}}`;
const VOLUMES_QUERY = `query($projectId:String!){project(id:$projectId){volumes{edges{node{id name volumeInstances{edges{node{serviceId environmentId sizeMB}}}}}}}}`;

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
  const capGB = num(volume?.sizeMB) != null ? volume.sizeMB / 1000 : null;
  // El disco solo es fiable si hay etiqueta de volumen persistente y el valor no supera la capacidad.
  const diskTagged = pickSeries(metrics, "DISK_USAGE_GB", svc.serviceId).some((m) => m.tags?.volumeId && (!volume?.id || m.tags.volumeId === volume.id));
  const diskReliable = diskTagged && disk.current != null && capGB != null && disk.current <= capGB * 1.01;
  const alerts = [];
  const chk = (label, v, lim) => { const l = usageLevel(v, lim); if (l && l !== "ok") alerts.push({ level: l, message: `${label} al ${Math.round((v / lim) * 100)}% del límite` }); };
  chk("CPU", cpu.current, cpuLimit); chk("RAM", mem.current, memLimit);
  if (diskReliable) chk("Volumen", disk.current, capGB);
  return {
    key: svc.key, label: svc.label, name: svc.name,
    cpu: { unit: "vCPU", current: cpu.current, avg: cpu.avg, max: cpu.max, limit: cpuLimit },
    memory: { unit: "GB", current: mem.current, avg: mem.avg, max: mem.max, limit: memLimit },
    volume: { unit: "GB", persistent: true, capacity: round(capGB), used: diskReliable ? disk.current : null, usedReliable: diskReliable,
      note: diskReliable ? null : "Uso de volumen no informado: la métrica no es fiable o no hay datos" },
    network: { unit: "GB", rx: { current: rx.current, max: rx.max }, tx: { current: tx.current, max: tx.max } },
    lastSampleAt: [cpu, mem, rx, tx, disk].map((s) => s.lastTs).filter((t) => t != null).sort().pop() ?? null,
    alerts,
  };
}

async function gql(fetchImpl, auth, query, variables) {
  const res = await fetchImpl(ENDPOINT, { method: "POST", headers: { "content-type": "application/json", ...auth }, body: JSON.stringify({ query, variables }), signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`Railway API respondió ${res.status}`);
  const body = await res.json();
  if (body.errors?.length) throw new Error("Railway API rechazó la consulta");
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
        detail: "Railway no expone por API el gasto ni el crédito atribuible a cada servicio; la facturación es global de la cuenta/workspace y no se atribuye a Mini Granja." },
      thresholds: RAILWAY_THRESHOLDS, cached: false,
    };
    const auth = railwayAuthHeaders(env);
    if (!auth) return { ...base, available: false, reason: "No informado: el servidor no tiene un token de Railway de solo lectura configurado", services: RAILWAY_TARGET.services.map((s) => buildServiceReport(s, [], null)) };
    let volumes = [], volErr = false;
    try {
      const d = await gql(fetchImpl, auth, VOLUMES_QUERY, { projectId: RAILWAY_TARGET.projectId });
      for (const e of d?.project?.volumes?.edges || []) for (const i of e.node?.volumeInstances?.edges || [])
        if (i.node?.environmentId === RAILWAY_TARGET.environmentId) volumes.push({ id: e.node.id, serviceId: i.node.serviceId, sizeMB: num(i.node.sizeMB) });
    } catch { volErr = true; }
    const errors = [];
    const services = await Promise.all(RAILWAY_TARGET.services.map(async (svc) => {
      let metrics = [];
      try {
        const d = await gql(fetchImpl, auth, METRICS_QUERY, { projectId: RAILWAY_TARGET.projectId, environmentId: RAILWAY_TARGET.environmentId, serviceId: svc.serviceId,
          startDate: new Date(t - cfg.ms).toISOString(), measurements: MEASUREMENTS, sampleRateSeconds: cfg.sample, averagingWindowSeconds: cfg.window });
        metrics = d?.metrics || [];
      } catch (e) { errors.push(`${svc.label}: ${e.message}`); }
      return buildServiceReport(svc, metrics, volumes.find((v) => v.serviceId === svc.serviceId) || null);
    }));
    const data = { ...base, available: errors.length < services.length, reason: errors.length ? errors.join("; ") : volErr ? "No se pudo leer la capacidad de volumen" : null, services };
    if (data.available) cache.set(p, { at: t, data });
    return data;
  };
}
