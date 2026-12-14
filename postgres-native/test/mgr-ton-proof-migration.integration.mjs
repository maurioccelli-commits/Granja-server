import assert from "node:assert/strict";
import {createPool} from "../db.js";
import {migrate} from "../migrate.js";
const pool=createPool();
try{
 await migrate(pool);
 const versions=await pool.query("SELECT version FROM schema_migrations WHERE version IN (10,11,12) ORDER BY version");
 assert.deepEqual(versions.rows.map(row=>Number(row.version)),[10,11,12]);
 const tables=await pool.query("SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_name IN ('mgr_wallets','mgr_ton_proof_challenges','mgr_runtime_config')");
 assert.deepEqual(tables.rows.map(row=>row.table_name).sort(),["mgr_runtime_config","mgr_ton_proof_challenges","mgr_wallets"]);
 const column=await pool.query("SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name='players' AND column_name='mgr_balance_nano'");
 assert.equal(column.rowCount,1);
 console.log("MGR_POSTGRES_TON_PROOF_MIGRATION_OK");
}finally{await pool.end();}
