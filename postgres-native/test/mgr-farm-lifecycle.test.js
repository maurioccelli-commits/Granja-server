import test from "node:test";
import assert from "node:assert/strict";
import { plantMgrFarmTree, harvestMgrFarmTree } from "../domains/mgr-farm/persistence.js";

function farmPool({ seed = 1, parcel = true, tree = null } = {}) {
  const state = { seed, parcel, tree, fruit: 0, ledger: [], statements: [] };
  const client = {
    async query(sql, values = []) {
      const q = sql.replace(/\\s+/g, " ").trim();
      state.statements.push(q);
      if (q.startsWith("BEGIN") || q === "COMMIT" || q === "ROLLBACK") return { rows: [] };
      if (q.startsWith("SELECT player_id::text AS player_id, operation")) {
        const row = state.ledger.find((x) => x.reference === values[0]);
        return { rows: row ? [row] : [] };
      }
      if (q.startsWith("SELECT 1 FROM mgr_farm_parcels")) return { rows: state.parcel ? [{}] : [] };
      if (q.startsWith("SELECT 1 FROM mgr_farm_trees")) return { rows: state.tree ? [{}] : [] };
      if (q.startsWith("SELECT quantity FROM mgr_farm_inventory")) return { rows: state.seed ? [{ quantity: state.seed }] : [] };
      if (q.startsWith("UPDATE mgr_farm_inventory SET quantity = quantity - 1")) {
        if (state.seed < 1) return { rows: [] };
        state.seed -= 1;
        return { rows: [{ quantity: state.seed }] };
      }
      if (q.startsWith("INSERT INTO mgr_farm_trees")) {
        state.tree = { id: "91", player_id: "7", parcel_no: values[1], species_code: values[2], planted_at: values[3], mature_at: values[4], next_harvest_at: null, harvest_count: 0, status: "growing", version: 1 };
        return { rows: [{ id: "91" }] };
      }
      if (q.startsWith("INSERT INTO mgr_farm_ledger")) {
        state.ledger.push({ player_id: String(values[0]), operation: q.includes("'tree_plant'") ? "tree_plant" : "fruit_harvest", item_code: values[1], reference: q.includes("'tree_plant'") ? values[2] : values[3], metadata: JSON.parse(q.includes("'tree_plant'") ? values[4] : values[5]) });
        return { rows: [] };
      }
      if (q.startsWith("SELECT id::text AS id")) return { rows: state.tree ? [{ ...state.tree, id: String(state.tree.id), player_id: "7" }] : [] };
      if (q.startsWith("UPDATE mgr_farm_trees SET status")) {
        if (!state.tree || state.tree.version !== values[2]) return { rows: [] };
        state.tree.status = "producing";
        state.tree.next_harvest_at = values[1];
        state.tree.harvest_count += 1;
        state.tree.version += 1;
        return { rows: [{ version: state.tree.version }] };
      }
      if (q.startsWith("INSERT INTO mgr_farm_inventory")) {
        state.fruit += values[2];
        return { rows: [] };
      }
      throw new Error("Unexpected SQL in test: " + q);
    },
    release() {},
  };
  return { state, connect: async () => client };
}

test("planting consumes only the matching MGR seed and creates its own tree", async () => {
  const pool = farmPool();
  const result = await plantMgrFarmTree(pool, {
    playerId: 7, parcelNo: 2, speciesCode: "papaya_plant",
    maturationMs: 5000, reference: "plant-test-0001", now: 1000,
  });
  assert.equal(result.planted, true);
  assert.equal(result.matureAt, 6000);
  assert.equal(pool.state.seed, 0);
  assert.equal(pool.state.tree.species_code, "papaya_plant");
  assert.equal(pool.state.ledger.length, 1);
});

test("planting refuses a parcel outside MGR ownership or without its seed", async () => {
  const noParcel = farmPool({ parcel: false });
  await assert.rejects(plantMgrFarmTree(noParcel, {
    playerId: 7, parcelNo: 1, speciesCode: "orange_tree",
    maturationMs: 5000, reference: "plant-test-0002", now: 1000,
  }), /comprar esta parcela/);
  const noSeed = farmPool({ seed: 0 });
  await assert.rejects(plantMgrFarmTree(noSeed, {
    playerId: 7, parcelNo: 1, speciesCode: "orange_tree",
    maturationMs: 5000, reference: "plant-test-0003", now: 1000,
  }), /plantín MGR/);
});

test("harvest credits fruit inventory and advances the tree harvest schedule", async () => {
  const pool = farmPool({ tree: {
    id: "91", player_id: "7", parcel_no: 2, species_code: "orange_tree",
    planted_at: 1000, mature_at: 2000, next_harvest_at: null,
    harvest_count: 0, status: "growing", version: 1,
  } });
  const result = await harvestMgrFarmTree(pool, {
    playerId: 7, treeId: 91, yieldQuantity: 4, harvestIntervalMs: 6000,
    reference: "harvest-test-0001", now: 2000,
  });
  assert.equal(result.fruitItemCode, "orange_fruit");
  assert.equal(result.quantity, 4);
  assert.equal(result.nextHarvestAt, 8000);
  assert.equal(pool.state.fruit, 4);
  assert.equal(pool.state.tree.status, "producing");
});

test("harvest cannot occur before maturity", async () => {
  const pool = farmPool({ tree: {
    id: "91", player_id: "7", parcel_no: 2, species_code: "orange_tree",
    planted_at: 1000, mature_at: 5000, next_harvest_at: null,
    harvest_count: 0, status: "growing", version: 1,
  } });
  await assert.rejects(harvestMgrFarmTree(pool, {
    playerId: 7, treeId: 91, yieldQuantity: 4, harvestIntervalMs: 6000,
    reference: "harvest-test-0002", now: 4999,
  }), /todavía no está maduro/);
});
