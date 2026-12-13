import test from "node:test";
import assert from "node:assert/strict";
import { canonicalPayloadHash,isValidPlayerId } from "../player-actions.js";
import { withTransaction } from "../db.js";

test("canonicalPayloadHash ignora el orden de las claves de objetos", () => {
  assert.deepEqual(
    canonicalPayloadHash({ b: 2, a: { y: 1, x: 0 } }),
    canonicalPayloadHash({ a: { x: 0, y: 1 }, b: 2 }),
  );
});

test("canonicalPayloadHash conserva el orden de arrays", () => {
  assert.notDeepEqual(canonicalPayloadHash([1, 2]), canonicalPayloadHash([2, 1]));
});

test("player IDs are exact positive PostgreSQL BIGINT values",()=>{
  assert.equal(isValidPlayerId("9007199254740993"),true);
  assert.equal(isValidPlayerId("9223372036854775807"),true);
  assert.equal(isValidPlayerId("9223372036854775808"),false);
  assert.equal(isValidPlayerId("0"),false);
  assert.equal(isValidPlayerId("01"),false);
  assert.equal(isValidPlayerId(Number.MAX_SAFE_INTEGER+1),false);
});
test("transaction isolation level is allow-listed before opening a connection",async()=>{
  let connected=false;
  const pool={connect:async()=>{connected=true;throw new Error("should not connect");}};
  await assert.rejects(withTransaction(pool,async()=>null,{isolation:"READ COMMITTED; DROP TABLE players"}),/Nivel de aislamiento/);
  assert.equal(connected,false);
});
test("transaction wrapper commits and always releases a client",async()=>{
  const calls=[];let released=false;
  const pool={connect:async()=>({query:async sql=>{calls.push(sql);return {rows:[]};},release:()=>{released=true;}})};
  const result=await withTransaction(pool,async client=>{await client.query("SELECT 1");return 42;});
  assert.equal(result,42);assert.equal(calls[0],"BEGIN ISOLATION LEVEL READ COMMITTED");assert.equal(calls.at(-1),"COMMIT");assert.equal(released,true);
});
