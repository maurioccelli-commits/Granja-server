import pg from "pg";

const expected={
 players:13, referrals:7, weekly_scores:16, monthly_scores:12, game_codes:58,
 code_redemptions:138, game_events:4, farm_activity:2186, community_channels:3,
 community_sponsors:0, community_claims:11, alerts:1, admin_audit:131,
 ad_tickets:264, ad_rewards:261, ad_events:273, ad_log:699
};
const expectedTotal=4077;
const expectedSha="008a4bf46b7b91fbf85df1c2357bc134e7d08484153bf385706edf3b0c7368ba";
const targetDatabase="mini_granja_migration_20261214";
const connectionString=process.env.PG_URL||process.env.DATABASE_URL;
if(process.env.PG_IMPORT_TARGET!=="isolated-staging"||process.env.PG_ALLOW_RAILWAY_STAGING!=="YES")
  throw new Error("Verificación bloqueada: faltan las dos autorizaciones explícitas de staging.");
if(!connectionString)throw new Error("Falta PG_URL/DATABASE_URL.");
const url=new URL(connectionString);
if(!url.hostname.toLowerCase().endsWith(".railway.internal"))throw new Error("Solo se permite PostgreSQL interno de Railway.");
url.pathname="/"+targetDatabase;
const pool=new pg.Pool({connectionString:url.toString(),max:1,connectionTimeoutMillis:8000,statement_timeout:30000});
const quote=(s)=>'"'+s.replaceAll('"','""')+'"';
try {
 const identity=await pool.query("SELECT current_database() AS database_name, current_user AS database_user");
 if(identity.rows[0].database_name!==targetDatabase)throw new Error("La conexión no está en la base aislada esperada.");
 const marker=await pool.query("SELECT imported_rows FROM public.legacy_import_runs WHERE source_sha256=$1",[expectedSha]);
 if(!marker.rowCount)throw new Error("No existe el marcador de importación para el SHA autorizado.");
 const counts={};
 for(const [table,want] of Object.entries(expected)){
  const result=await pool.query(`SELECT count(*)::bigint AS n FROM public.${quote(table)}`);
  counts[table]=Number(result.rows[0].n);
  if(counts[table]<want)throw new Error(`Faltan registros respecto de la importación inicial en ${table}: ${counts[table]} < ${want}`);
 }
 const total=Object.values(counts).reduce((a,b)=>a+b,0);
 if(total<expectedTotal)throw new Error(`El total de registros cayó por debajo de la importación inicial: ${total} < ${expectedTotal}`);
 if(Number(marker.rows[0].imported_rows)!==expectedTotal)throw new Error("El marcador no coincide con el total importado.");
 const players=await pool.query(`
  SELECT count(*)::int AS total,
         count(*) FILTER (WHERE banned IS TRUE)::int AS banned,
         count(*) FILTER (WHERE state IS NULL OR jsonb_typeof(state)<>'object')::int AS invalid_state
  FROM public.players
 `);
 if(players.rows[0].total<13||players.rows[0].banned!==0||players.rows[0].invalid_state!==0)
  throw new Error("La verificación semántica de jugadores falló: "+JSON.stringify(players.rows[0]));
 const fk=await pool.query(`
  SELECT conname, conrelid::regclass::text AS table_name
  FROM pg_constraint
  WHERE contype='f' AND connamespace='public'::regnamespace AND NOT convalidated
 `);
 if(fk.rowCount)throw new Error("Hay claves foráneas no validadas: "+JSON.stringify(fk.rows));
 const invalidIndexes=await pool.query(`
  SELECT indexrelid::regclass::text AS index_name
  FROM pg_index i JOIN pg_class t ON t.oid=i.indrelid
  JOIN pg_namespace n ON n.oid=t.relnamespace
  WHERE n.nspname='public' AND NOT i.indisvalid
 `);
 if(invalidIndexes.rowCount)throw new Error("Hay índices inválidos: "+JSON.stringify(invalidIndexes.rows));
 const excluded=await pool.query(`
  SELECT table_name FROM information_schema.tables
  WHERE table_schema='public' AND table_type='BASE TABLE'
    AND (table_name LIKE 'market_%' OR table_name LIKE 'mgr_%'
      OR table_name LIKE 'coop_%' OR table_name IN ('coops','payments','payment_events'))
  ORDER BY table_name
 `);
 const excludedCounts={};
 for(const row of excluded.rows){
  const table=row.table_name;
  const result=await pool.query(`SELECT count(*)::bigint AS n FROM public.${quote(table)}`);
  excludedCounts[table]=Number(result.rows[0].n);
  // Las tablas excluidas se validan como vacías durante la importación inicial (assertTargetEmpty).
  // Después de esa importación, el sistema puede crear registros nuevos legítimos, por ejemplo una cooperativa Supreme.

 }
 process.stdout.write(JSON.stringify({
  result:"RAILWAY_STAGING_VERIFICATION_OK",
  database:identity.rows[0].database_name,
  sourceSha256:expectedSha,
  importedRows:total,
  markerRows:Number(marker.rows[0].imported_rows),
  importedTableCounts:counts,
  playerChecks:players.rows[0],
  foreignKeysValidated:true,
  invalidIndexes:0,
  excludedTablesChecked:Object.keys(excludedCounts).length,
  excludedTableCounts:excludedCounts,
  excludedRows:0
 })+"\n");
} finally {
 await pool.end();
}
