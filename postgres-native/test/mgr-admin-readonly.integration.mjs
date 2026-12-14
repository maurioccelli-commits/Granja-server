import assert from "node:assert/strict";
import {createPool} from "../db.js";
import {migrate} from "../migrate.js";
import {readMgrAdminRoute} from "../application/mgr-admin-readonly.js";

const pool=createPool();
const id=999001,now=Date.UTC(2026,11,14),day=20261214;
const url=(path,query="")=>new URL("http://localhost"+path+query);
try{
 await migrate(pool);
 await pool.query(
  "INSERT INTO players(id,telegram_user_id,name,banned,state,created_at,updated_at) VALUES($1,$1,$2,FALSE,$3::jsonb,$4,$4)",
  [id,"MGR Test Player",JSON.stringify({seeds:[5,2],seedLots:[{eligible:3,excluded:2},{eligible:0,excluded:2}]}),now],
 );
 await pool.query("UPDATE players SET mgr_balance_nano=$2 WHERE id=$1",[id,"1234567890"]);
 await pool.query("INSERT INTO mgr_wallets(player_id,address,network,status,created,updated) VALUES($1,$2,'mainnet','approved',$3,$3)",[id,"0:test-mgr-wallet",now]);
 await pool.query("INSERT INTO mgr_ledger(player_id,kind,seeds_delta,mgr_delta_nano,reference,created,detail) VALUES($1,'convert',-1,1234567890,'mgr-test-convert',$2,'Prueba de lectura')",[id,now]);
 await pool.query("INSERT INTO mgr_withdrawals(id,player_id,amount,amount_nano,wallet_address,status,created,updated) VALUES('mgr-test-withdrawal',$1,0.5,500000000,'0:test-mgr-wallet','pending',$2,$2)",[id,now]);
 await pool.query("INSERT INTO mgr_daily_conversions(player_id,day,amount_nano) VALUES($1,$2,1234567890)",[id,day]);
 await pool.query("UPDATE mgr_meta_nano SET value='1234567890' WHERE key='allocated_total'");

 const call=(path,query="")=>readMgrAdminRoute({pool,path,url:url(path,query),env:{MGR_MIN_CONVERT:"0.001",MGR_DAILY_MAX_CONVERT:"500"},now:()=>now});
 const status=await call("/admin/mgr/readonly-status");
 assert.equal(status.status,200);assert.equal(status.body.accountingAvailable,true);
 assert.equal(status.body.playersWithBalance,1);assert.equal(status.body.ledgerEntries,1);
 assert.equal(status.body.pendingWithdrawals,1);assert.equal(status.body.allocated,"1.23456789");
 assert.equal(status.body.transactionsEnabled,false);

 const dashboard=await call("/admin/mgr/dashboard","?compact=1");
 assert.equal(dashboard.body.dailyConversions.length,1);
 assert.equal(dashboard.body.dailyConversions[0].amount,"1.23456789");
 assert.equal(dashboard.body.distributions.length,5);

 const players=await call("/admin/mgr/players","?q=MGR%20Test&page=1&limit=25");
 assert.equal(players.body.total,1);assert.equal(players.body.items[0].mgrBalance,"1.23456789");
 assert.deepEqual(players.body.items[0].seedProvenance,{eligible:3,excluded:4,tracked:true});
 assert.equal(players.body.items[0].wallet.status,"approved");

 const wallets=await call("/admin/mgr/wallets","?status=approved&page=1&limit=25");
 assert.equal(wallets.body.total,1);assert.equal(wallets.body.items[0].address,"0:test-mgr-wallet");

 const withdrawals=await call("/admin/mgr/withdrawals","?status=pending&page=1&limit=25");
 assert.equal(withdrawals.body.total,1);assert.equal(withdrawals.body.items[0].amount,"0.5");

 const ledger=await call("/admin/mgr/ledger","?kind=convert&page=1&limit=25");
 assert.equal(ledger.body.total,1);assert.equal(ledger.body.items[0].delta,"1.23456789");
 assert.equal(ledger.body.items[0].detail,"Prueba de lectura");
 console.log("MGR_POSTGRES_READONLY_INTEGRATION_OK");
}finally{
 await pool.query("DELETE FROM mgr_daily_conversions WHERE player_id=$1",[id]).catch(()=>{});
 await pool.query("DELETE FROM mgr_withdrawals WHERE id='mgr-test-withdrawal'").catch(()=>{});
 await pool.query("DELETE FROM mgr_ledger WHERE reference='mgr-test-convert'").catch(()=>{});
 await pool.query("DELETE FROM mgr_wallets WHERE player_id=$1",[id]).catch(()=>{});
 await pool.query("DELETE FROM players WHERE id=$1",[id]).catch(()=>{});
 await pool.end();
}
