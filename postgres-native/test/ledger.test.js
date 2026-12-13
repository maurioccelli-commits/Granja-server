import test from "node:test";
import assert from "node:assert/strict";
import { appendGameLedger } from "../application/ledger.js";

test("game ledger appends signed resource deltas with request-scoped unique references",async()=>{
 const writes=[],client={query:async(sql,params)=>{writes.push({sql,params});return {rows:[]};}};
 const count=await appendGameLedger(client,"123","00000000-0000-4000-8000-000000000001","cosechar",[
  {resource:"harvest",delta:120,metadata:{plot:0}},
  {resource:"seed:0",delta:-1,metadata:{source:"eligible"}},
 ],123456);
 assert.equal(count,2);assert.equal(writes.length,2);
 assert.equal(writes[0].params[4],"00000000-0000-4000-8000-000000000001:0");
 assert.equal(writes[1].params[4],"00000000-0000-4000-8000-000000000001:1");
 assert.equal(writes[0].params[3],120);assert.equal(writes[1].params[3],-1);
});
test("game ledger rejects malformed entries before issuing SQL",async()=>{
 let writes=0;const client={query:async()=>{writes++;}};
 await assert.rejects(()=>appendGameLedger(client,"123","req","stake",[{resource:"seed",delta:0}],1),/Asiento de ledger inválido/);
 assert.equal(writes,0);
});
