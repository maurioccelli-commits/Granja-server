import {spawn} from "node:child_process";
import {once} from "node:events";
import crypto from "node:crypto";
import pg from "pg";
import {legacyPlayerRowToRecord} from "../application/legacy-player-state.js";

const port=Number(process.env.POSTGRES_SMOKE_PORT||34123);
const smokePool=new pg.Pool({connectionString:process.env.DATABASE_URL,max:1});
const child=spawn(process.execPath,["--no-warnings","postgres-native/server.js"],{
  cwd:process.cwd(),
  env:{...process.env,PORT:String(port),BOT_TOKEN:"postgres-runtime-smoke-token",MGR_ADMIN_SECRET:"postgres-admin-smoke-secret",STARS_ENABLED:"false",MARKET_ENABLED:"false"},
  stdio:["ignore","pipe","pipe"],
});
let output="",smokeEventId=null;
child.stdout.on("data",chunk=>{output+=chunk.toString();});
child.stderr.on("data",chunk=>{output+=chunk.toString();});
const base=`http://127.0.0.1:${port}`;
async function waitForReady(){
  const deadline=Date.now()+20000;
  let lastError;
  while(Date.now()<deadline){
    if(child.exitCode!==null)throw new Error(`PostgreSQL server exited early (${child.exitCode}):\n${output}`);
    try{
      const response=await fetch(base+"/ready");
      const body=await response.json();
      if(response.status===200&&body.ok===true&&body.database==="postgresql"&&body.lifecycle===true)return;
      lastError=new Error(`/ready returned ${response.status}: ${JSON.stringify(body)}`);
    }catch(error){lastError=error;}
    await new Promise(resolve=>setTimeout(resolve,250));
  }
  throw new Error(`PostgreSQL server did not become ready: ${lastError?.message||"timeout"}\n${output}`);
}
try{
  await waitForReady();
  const health=await fetch(base+"/health");
  if(health.status!==200)throw new Error(`/health returned ${health.status}`);
  const home=await fetch(base+"/");
  if(home.status!==200||!(await home.text()).includes("<html"))throw new Error(`Mini App static entry failed: ${home.status}`);
  const admin=await fetch(base+"/admin");
  if(admin.status!==200||!(await admin.text()).includes("<html"))throw new Error(`Admin static entry failed: ${admin.status}`);
  const manifest=await fetch(base+"/tonconnect-manifest.json");
  if(manifest.status!==200||!String(manifest.headers.get("content-type")).includes("application/json"))throw new Error(`TON Connect manifest failed: ${manifest.status}`);
  const traversal=await fetch(base+"/..%2F..%2Fpackage.json");
  if(traversal.status!==404)throw new Error(`Static path traversal was not blocked: ${traversal.status}`);
  const unauthenticated=await fetch(base+"/api/estado");
  if(unauthenticated.status!==401)throw new Error(`/api/estado expected 401 without Telegram initData, got ${unauthenticated.status}`);
  const now=Date.now(),playerId="900000001";
  const legacyRow={id:playerId,created:now,last_seen:now,collect_t:0,nt_at:0,extra:JSON.stringify({dc:["girasoles"]}),seeds:JSON.stringify(Array(25).fill(0)),stakes:JSON.stringify(Array(25).fill(0)),earned:JSON.stringify(Array(25).fill(0)),plots:JSON.stringify([null,null,null]),collects:"[]",animals:null,harv:10000,stake_t:0,seed:0,stake:0,stake_earned:0,name:"Runtime smoke",banned:0};
  const player=legacyPlayerRowToRecord(legacyRow);
  await smokePool.query("INSERT INTO players(id,telegram_user_id,name,banned,state,created_at,updated_at) VALUES($1,$1,$2,FALSE,$3::jsonb,$4,$5) ON CONFLICT(id) DO UPDATE SET telegram_user_id=EXCLUDED.telegram_user_id,name=EXCLUDED.name,banned=FALSE,state=EXCLUDED.state,created_at=EXCLUDED.created_at,updated_at=EXCLUDED.updated_at",[playerId,player.name,JSON.stringify(player.state),player.created_at,player.updated_at]);
  const eventInsert=await smokePool.query("INSERT INTO game_events(type,title,description,params,status,duration_ms,ends_at,remaining_ms,starts_at,created_at,updated_at) VALUES('regalo','Runtime smoke','Gift smoke',$1::jsonb,'active',86400000,$2,86400000,$3,$3,$3) RETURNING id",[JSON.stringify({crop:0,qty:2,harv:100}),now+86400000,now]);
  smokeEventId=String(eventInsert.rows[0].id);
  const botToken="postgres-runtime-smoke-token";
  const params=new URLSearchParams({auth_date:String(Math.floor(now/1000)),user:JSON.stringify({id:Number(playerId),first_name:"Runtime smoke"})});
  const checkString=[...params.entries()].sort(([a],[b])=>a<b?-1:a>b?1:0).map(([key,value])=>`${key}=${value}`).join("\n");
  const secret=crypto.createHmac("sha256","WebAppData").update(botToken).digest();
  params.set("hash",crypto.createHmac("sha256",secret).update(checkString).digest("hex"));
  const adminDenied=await fetch(base+"/admin/stats");
  if(adminDenied.status!==401)throw new Error(`Admin API must reject missing secret, got ${adminDenied.status}`);
  const adminStatsResponse=await fetch(base+"/admin/stats",{headers:{"x-mgr-admin-secret":"postgres-admin-smoke-secret"}});
  const adminStats=await adminStatsResponse.json();
  if(adminStatsResponse.status!==200||!adminStats.jugadores||!adminStats.economia)throw new Error(`Authenticated admin stats failed ${adminStatsResponse.status}: ${JSON.stringify(adminStats)}`);
  const adminCommunityResponse=await fetch(base+"/admin/community",{headers:{"x-mgr-admin-secret":"postgres-admin-smoke-secret"}});
  const adminCommunity=await adminCommunityResponse.json();
  if(adminCommunityResponse.status!==200||!Array.isArray(adminCommunity.channels)||!Array.isArray(adminCommunity.sponsors))throw new Error("Admin community list did not return PostgreSQL collections");
  const adminEventsResponse=await fetch(base+"/admin/eventos",{headers:{"x-mgr-admin-secret":"postgres-admin-smoke-secret"}});
  const adminEvents=await adminEventsResponse.json();
  if(adminEventsResponse.status!==200||!adminEvents.tipos?.regalo||!Array.isArray(adminEvents.eventos))throw new Error("Admin event list did not return PostgreSQL data");
  const adminCodesResponse=await fetch(base+"/admin/codigos",{headers:{"x-mgr-admin-secret":"postgres-admin-smoke-secret"}});
  const adminCodes=await adminCodesResponse.json();
  if(adminCodesResponse.status!==200||!Array.isArray(adminCodes.codigos)||typeof adminCodes.auto!=="boolean")throw new Error("Admin code list did not return PostgreSQL data");
  const adminMarketResponse=await fetch(base+"/admin/mercado",{headers:{"x-mgr-admin-secret":"postgres-admin-smoke-secret"}});
  const adminMarket=await adminMarketResponse.json();
  if(adminMarketResponse.status!==200||!Array.isArray(adminMarket.listings)||!Array.isArray(adminMarket.risks)||!Array.isArray(adminMarket.restrictions))throw new Error("Admin market snapshot did not return PostgreSQL data");
  const stateResponse=await fetch(base+"/api/estado",{headers:{"x-telegram-init-data":params.toString()}});
  const stateBody=await stateResponse.json();
  if(stateResponse.status!==200)throw new Error(`Authenticated /api/estado failed ${stateResponse.status}: ${JSON.stringify(stateBody)}`);
  if(!stateBody||typeof stateBody!=="object"||!Array.isArray(stateBody.plots)||!Array.isArray(stateBody.animals))throw new Error("Authenticated /api/estado returned an incomplete player projection");
  const authHeaders={"x-telegram-init-data":params.toString(),"content-type":"application/json"};
  const mgrStatusResponse=await fetch(base+"/api/ton/status",{method:"POST",headers:authHeaders,body:"{}"});
  const mgrStatus=await mgrStatusResponse.json();
  if(mgrStatusResponse.status!==200||mgrStatus.activo!==false||mgrStatus.transactionsEnabled!==false||mgrStatus.mgrBalance!=="0")throw new Error("MGR status is not explicitly read-only");
  const mgrBlocked=await fetch(base+"/api/ton/convertir",{method:"POST",headers:authHeaders,body:JSON.stringify({crop:0,qty:1})});
  if(mgrBlocked.status!==423)throw new Error(`MGR conversion should be locked, got ${mgrBlocked.status}`);
  const mgrTrialResponse=await fetch(base+"/api/exchange/mgr/trial-status",{method:"POST",headers:authHeaders,body:"{}"});
  const mgrTrial=await mgrTrialResponse.json();
  if(mgrTrialResponse.status!==200||mgrTrial.trialEnabled!==false||mgrTrial.authorized!==false)throw new Error("MGR exchange trial was not disabled");
  const rankingResponse=await fetch(base+"/api/ranking",{method:"POST",headers:authHeaders,body:"{}"});
  const rankingBody=await rankingResponse.json();
  if(rankingResponse.status!==200||!Array.isArray(rankingBody.weekly?.top)||!Array.isArray(rankingBody.monthly?.top)||!Array.isArray(rankingBody.staked?.top))throw new Error(`Authenticated ranking failed ${rankingResponse.status}: ${JSON.stringify(rankingBody)}`);
  const eventClaim=await fetch(base+"/api/evento/reclamar",{method:"POST",headers:authHeaders,body:JSON.stringify({id:Number(smokeEventId)})});
  const eventResult=await eventClaim.json();
  if(eventClaim.status!==200||eventResult.actionResult?.ok!==true||eventResult.actionResult?.seedQty!==2)throw new Error(`Event gift claim failed ${eventClaim.status}: ${JSON.stringify(eventResult)}`);
  const buyId="00000000-0000-4000-8000-000000000101";
  const buy=await fetch(base+"/api/comprar-semilla",{method:"POST",headers:{...authHeaders,"x-request-id":buyId},body:JSON.stringify({crop:0,qty:2})});
  const bought=await buy.json();
  if(buy.status!==200||bought.actionResult?.ok!==true)throw new Error(`Authenticated seed purchase failed ${buy.status}: ${JSON.stringify(bought)}`);
  const farmerTrial=await fetch(base+"/api/granjero/prueba",{method:"POST",headers:{...authHeaders,"x-request-id":"00000000-0000-4000-8000-000000000103"},body:"{}"});
  const farmerTrialBody=await farmerTrial.json();
  if(farmerTrial.status!==200||farmerTrialBody.actionResult?.ok!==true||!farmerTrialBody.farmer?.active)throw new Error("Farmer free trial did not activate");
  const farmerConfig=await fetch(base+"/api/granjero/config",{method:"POST",headers:{...authHeaders,"x-request-id":"00000000-0000-4000-8000-000000000104"},body:JSON.stringify({crop:0,on:{pl:false,co:false,re:false,al:false,cu:false}})});
  if(farmerConfig.status!==200)throw new Error(`Farmer configuration failed: ${farmerConfig.status}`);
  const farmerSeeds=await fetch(base+"/api/granjero/semillas",{method:"POST",headers:{...authHeaders,"x-request-id":"00000000-0000-4000-8000-000000000105"},body:JSON.stringify({crop:0,qty:1})});
  if(farmerSeeds.status!==200)throw new Error(`Farmer seed transfer failed: ${farmerSeeds.status}`);
  const water=await fetch(base+"/api/agua/comprar",{method:"POST",headers:{...authHeaders,"x-request-id":"00000000-0000-4000-8000-000000000106"},body:JSON.stringify({hours:12})});
  if(water.status!==200)throw new Error(`Water stock purchase failed: ${water.status}`);
  const notices=await fetch(base+"/api/avisos",{method:"POST",headers:{...authHeaders,"x-request-id":"00000000-0000-4000-8000-000000000107"},body:JSON.stringify({on:false})});
  if(notices.status!==200)throw new Error(`Notification preference update failed: ${notices.status}`);
  const themeBuy=await fetch(base+"/api/tema/comprar",{method:"POST",headers:{...authHeaders,"x-request-id":"00000000-0000-4000-8000-000000000108"},body:JSON.stringify({theme:"otono"})});
  if(themeBuy.status!==200)throw new Error(`Theme purchase failed: ${themeBuy.status}`);
  const themeUse=await fetch(base+"/api/tema/usar",{method:"POST",headers:{...authHeaders,"x-request-id":"00000000-0000-4000-8000-000000000109"},body:JSON.stringify({theme:"pradera"})});
  if(themeUse.status!==200)throw new Error(`Theme activation failed: ${themeUse.status}`);
  const decorPlace=await fetch(base+"/api/adorno/colocar",{method:"POST",headers:{...authHeaders,"x-request-id":"00000000-0000-4000-8000-000000000110"},body:JSON.stringify({slot:0,did:"girasoles"})});
  if(decorPlace.status!==200)throw new Error(`Decoration placement failed: ${decorPlace.status}`);
  const decorRemove=await fetch(base+"/api/adorno/retirar",{method:"POST",headers:{...authHeaders,"x-request-id":"00000000-0000-4000-8000-000000000111"},body:JSON.stringify({slot:0})});
  if(decorRemove.status!==200)throw new Error(`Decoration removal failed: ${decorRemove.status}`);
  const plantId="00000000-0000-4000-8000-000000000102";
  const plant=await fetch(base+"/api/sembrar",{method:"POST",headers:{...authHeaders,"x-request-id":plantId},body:JSON.stringify({plot:0,crop:0})});
  const planted=await plant.json();
  if(plant.status!==200||planted.actionResult?.ok!==true||!planted.plots?.[0])throw new Error(`Authenticated sow action failed ${plant.status}: ${JSON.stringify(planted)}`);
  const replay=await fetch(base+"/api/sembrar",{method:"POST",headers:{...authHeaders,"x-request-id":plantId},body:JSON.stringify({plot:0,crop:0})});
  const replayed=await replay.json();
  if(replay.status!==200||!replayed.plots?.[0])throw new Error(`Idempotent sow replay failed ${replay.status}: ${JSON.stringify(replayed)}`);
  if(JSON.stringify(replayed.plots[0])!==JSON.stringify(planted.plots[0]))throw new Error("Idempotent sow replay changed the planted crop");
  const missing=await fetch(base+"/api/not-a-real-route");
  if(missing.status!==404)throw new Error(`unknown route expected 404, got ${missing.status}`);
  console.log("POSTGRES_RUNTIME_SMOKE_OK: boot, migrations, static Mini App/admin, TON manifest, traversal guard, authenticated admin stats/community/events/codes/market moderation, MGR read-only and locked transactions, Telegram auth, public state and ranking, event gift claim, seed purchase, farmer trial/config/seed transfer, water inventory, notification preference, themes, decorations, sowing, idempotent replay and 404 dispatch");
}catch(error){
  console.error(error);
  process.exitCode=1;
}finally{
  child.kill("SIGTERM");
  await Promise.race([once(child,"exit"),new Promise(resolve=>setTimeout(resolve,5000))]);
  if(child.exitCode===null)child.kill("SIGKILL");
  if(smokeEventId)await smokePool.query("DELETE FROM game_events WHERE id=$1",[smokeEventId]).catch(()=>{});
  await smokePool.query("DELETE FROM players WHERE id=$1",[ "900000001" ]).catch(()=>{});
  await smokePool.end();
}
