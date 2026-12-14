import {spawn} from "node:child_process";
import {once} from "node:events";

const port=Number(process.env.POSTGRES_SMOKE_PORT||34123);
const child=spawn(process.execPath,["--no-warnings","postgres-native/server.js"],{
  cwd:process.cwd(),
  env:{...process.env,PORT:String(port),BOT_TOKEN:"postgres-runtime-smoke-token",STARS_ENABLED:"false",MARKET_ENABLED:"false"},
  stdio:["ignore","pipe","pipe"],
});
let output="";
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
  const unauthenticated=await fetch(base+"/api/estado");
  if(unauthenticated.status!==401)throw new Error(`/api/estado expected 401 without Telegram initData, got ${unauthenticated.status}`);
  const missing=await fetch(base+"/api/not-a-real-route");
  if(missing.status!==404)throw new Error(`unknown route expected 404, got ${missing.status}`);
  console.log("POSTGRES_RUNTIME_SMOKE_OK: server boot, migrations, readiness, auth guard and 404 dispatch");
}catch(error){
  console.error(error);
  process.exitCode=1;
}finally{
  child.kill("SIGTERM");
  await Promise.race([once(child,"exit"),new Promise(resolve=>setTimeout(resolve,5000))]);
  if(child.exitCode===null)child.kill("SIGKILL");
}
