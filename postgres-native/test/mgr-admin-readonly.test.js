import test from "node:test";
import assert from "node:assert/strict";
import {readMgrAdminRoute} from "../application/mgr-admin-readonly.js";

function makePool(){
 const calls=[];
 return {calls,async query(sql,args=[]){
  calls.push({sql,args});
  if(sql.includes("schema_migrations"))return {rowCount:1,rows:[{version:10}]};
  if(sql.includes("mgr_meta_nano"))return {rowCount:1,rows:[{value:"0"}]};
  if(sql.includes("players_with_balance"))return {rowCount:1,rows:[{players_with_balance:0,ledger_entries:0,pending_withdrawals:0,wallets:0}]};
  if(sql.includes("AS players,"))return {rowCount:1,rows:[{players:3,wallets:0,wallets_pending:0,withdrawals_pending:0,ledger_entries:0}]};
  if(sql.includes("mgr_daily_conversions"))return {rowCount:0,rows:[]};
  if(sql.includes("COUNT(*)::int AS total"))return {rowCount:1,rows:[{total:0}]};
  if(sql.includes("GROUP BY status"))return {rowCount:0,rows:[]};
  if(sql.includes("FROM players p LEFT JOIN mgr_wallets"))return {rowCount:0,rows:[]};
  if(sql.includes("FROM mgr_wallets w LEFT JOIN"))return {rowCount:0,rows:[]};
  if(sql.includes("FROM mgr_withdrawals"))return {rowCount:0,rows:[]};
  if(sql.includes("FROM mgr_ledger l LEFT JOIN"))return {rowCount:0,rows:[]};
  return {rowCount:0,rows:[]};
 }};
}
const url=(path,query="")=>new URL("http://localhost"+path+query);

test("MGR status exposes empty PostgreSQL accounting without enabling transactions",async()=>{
 const pool=makePool(),result=await readMgrAdminRoute({pool,path:"/admin/mgr/readonly-status",url:url("/admin/mgr/readonly-status"),env:{}});
 assert.equal(result.status,200);
 assert.equal(result.body.accountingAvailable,true);
 assert.equal(result.body.playersWithBalance,0);
 assert.equal(result.body.allocated,"0");
 assert.equal(result.body.transactionsEnabled,false);
});
test("MGR dashboard separates external allocation and empty player accounting",async()=>{
 const pool=makePool(),result=await readMgrAdminRoute({pool,path:"/admin/mgr/dashboard",url:url("/admin/mgr/dashboard?compact=1"),env:{},now:()=>Date.UTC(2026,11,14)});
 assert.equal(result.status,200);
 assert.equal(result.body.accountingAvailable,true);
 assert.equal(result.body.totals.players,3);
 assert.equal(result.body.distributions.length,5);
 assert.equal(result.body.dailyConversions.length,0);
 assert.equal(result.body.transactionsEnabled,false);
});
test("MGR player and wallet searches return safe empty read-only pages",async()=>{
 const pool=makePool();
 const players=await readMgrAdminRoute({pool,path:"/admin/mgr/players",url:url("/admin/mgr/players?q=xy&page=1&limit=25")});
 const wallets=await readMgrAdminRoute({pool,path:"/admin/mgr/wallets",url:url("/admin/mgr/wallets?status=approved&page=1&limit=25")});
 assert.equal(players.status,200);assert.deepEqual(players.body.items,[]);
 assert.equal(wallets.status,200);assert.deepEqual(wallets.body.items,[]);
});
test("MGR withdrawals and ledger remain read-only and empty",async()=>{
 const pool=makePool();
 const withdrawals=await readMgrAdminRoute({pool,path:"/admin/mgr/withdrawals",url:url("/admin/mgr/withdrawals?page=1&limit=25")});
 const ledger=await readMgrAdminRoute({pool,path:"/admin/mgr/ledger",url:url("/admin/mgr/ledger?page=1&limit=25")});
 assert.equal(withdrawals.status,200);assert.deepEqual(withdrawals.body.items,[]);
 assert.equal(ledger.status,200);assert.deepEqual(ledger.body.items,[]);
});
test("MGR routes fail closed if migration is missing",async()=>{
 const pool={async query(){return {rowCount:0,rows:[]};}};
 const result=await readMgrAdminRoute({pool,path:"/admin/mgr/dashboard",url:url("/admin/mgr/dashboard")});
 assert.equal(result.status,503);
 assert.equal(result.body.accountingAvailable,false);
});
