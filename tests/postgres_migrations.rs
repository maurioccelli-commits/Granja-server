use sqlx::{postgres::PgPoolOptions, PgPool};

// Both integration tests share one disposable CI database; serialize fixtures so
// one test cannot claim or count rows created by the other.
static TEST_DATABASE_LOCK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

async fn test_pool() -> PgPool {
    let url = std::env::var("TEST_DATABASE_URL")
        .expect("TEST_DATABASE_URL must point to an isolated disposable PostgreSQL database");
    PgPoolOptions::new()
        .max_connections(2)
        .connect(&url)
        .await
        .expect("connect to test PostgreSQL")
}

#[tokio::test]
async fn initial_migration_is_repeatable_and_enforces_core_invariants() {
    let _guard = TEST_DATABASE_LOCK.lock().await;
    let pool = test_pool().await;
    sqlx::migrate!("./migrations")
        .run(&pool)
        .await
        .expect("apply initial migration");
    // A second invocation must be safe and must not duplicate catalog data.
    sqlx::migrate!("./migrations")
        .run(&pool)
        .await
        .expect("re-run migrations");

    let ruleset_count: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM agronomy.crop_rulesets r JOIN agronomy.crop_catalog c ON c.id=r.crop_catalog_id WHERE c.crop_code='raspberry' AND r.version=1 AND r.provisional=true"
    )
    .fetch_one(&pool)
    .await
    .expect("read provisional Heritage ruleset");
    assert_eq!(ruleset_count, 1);

    let immutable_trigger_count: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM pg_trigger WHERE NOT tgisinternal AND tgname IN ('ledger_entries_append_only','inventory_movements_append_only','audit_events_append_only')"
    )
    .fetch_one(&pool)
    .await
    .expect("inspect append-only triggers");
    assert_eq!(immutable_trigger_count, 3);

    let mut tx = pool.begin().await.expect("begin invariant test");
    let account_id: uuid::Uuid = sqlx::query_scalar(
        "INSERT INTO identity.telegram_accounts (telegram_user_id) VALUES (9876543210123) RETURNING id"
    )
    .fetch_one(&mut *tx)
    .await
    .expect("create disposable Telegram identity");
    let player_id: uuid::Uuid = sqlx::query_scalar(
        "INSERT INTO game.players (telegram_account_id) VALUES ($1) RETURNING id"
    )
    .bind(account_id)
    .fetch_one(&mut *tx)
    .await
    .expect("create disposable player");
    let farm_id: uuid::Uuid = sqlx::query_scalar(
        "INSERT INTO game.farms (player_id) VALUES ($1) RETURNING id"
    )
    .bind(player_id)
    .fetch_one(&mut *tx)
    .await
    .expect("create disposable farm");

    sqlx::query("SAVEPOINT inventory_grant_check")
        .execute(&mut *tx)
        .await
        .expect("create grant constraint savepoint");
    let forbidden_tool = sqlx::query(
        "INSERT INTO inventory.tool_instances (farm_id,tool_type,origin,transferable,sellable,convertible) VALUES ($1,'starter_tool','starter_grant',true,false,false)"
    )
    .bind(farm_id)
    .execute(&mut *tx)
    .await;
    assert!(forbidden_tool.is_err(), "starter gifts must never be transferable");
    sqlx::query("ROLLBACK TO SAVEPOINT inventory_grant_check")
        .execute(&mut *tx)
        .await
        .expect("recover after rejected starter grant");

    for origin in ["starter_grant", "admin_grant"] {
        for flag in ["transferable", "sellable", "convertible"] {
            sqlx::query("SAVEPOINT inventory_grant_check")
                .execute(&mut *tx)
                .await
                .expect("create grant constraint savepoint");
            let transferable = if flag == "transferable" { "true" } else { "false" };
            let sellable = if flag == "sellable" { "true" } else { "false" };
            let convertible = if flag == "convertible" { "true" } else { "false" };
            let statement = format!(
                "INSERT INTO inventory.tool_instances (farm_id,tool_type,origin,transferable,sellable,convertible) VALUES ($1,'restricted_tool',$2,{transferable},{sellable},{convertible})"
            );
            let invalid_grant = sqlx::query(&statement)
                .bind(farm_id)
                .bind(origin)
                .execute(&mut *tx)
                .await;
            assert!(invalid_grant.is_err(), "{origin} tools must never be {flag}");
            sqlx::query("ROLLBACK TO SAVEPOINT inventory_grant_check")
                .execute(&mut *tx)
                .await
                .expect("recover after rejected grant");
        }
    }

    for origin in ["starter_grant", "admin_grant"] {
        let tool_id: uuid::Uuid = sqlx::query_scalar(
            "INSERT INTO inventory.tool_instances (farm_id,tool_type,origin,transferable,sellable,convertible) VALUES ($1,'valid_gift',$2,false,false,false) RETURNING id"
        )
        .bind(farm_id)
        .bind(origin)
        .fetch_one(&mut *tx)
        .await
        .expect("insert valid restricted gift");

        for flag in ["transferable", "sellable", "convertible"] {
            sqlx::query("SAVEPOINT inventory_tool_update_check")
                .execute(&mut *tx)
                .await
                .expect("create tool update savepoint");
            let statement = format!(
                "UPDATE inventory.tool_instances SET {flag}=true WHERE id=$1"
            );
            let invalid_update = sqlx::query(&statement)
                .bind(tool_id)
                .execute(&mut *tx)
                .await;
            assert!(invalid_update.is_err(), "{origin} tools must remain non-{flag} after creation");
            sqlx::query("ROLLBACK TO SAVEPOINT inventory_tool_update_check")
                .execute(&mut *tx)
                .await
                .expect("recover after rejected gift update");
        }
    }

    let movement_id: uuid::Uuid = sqlx::query_scalar(
        "INSERT INTO inventory.inventory_movements (farm_id,resource_type,resource_id,movement_type,quantity_delta,unit,cause_type,idempotency_key) VALUES ($1,'test',$2,'receipt',1,'unit','test',$3) RETURNING id"
    )
    .bind(farm_id)
    .bind(uuid::Uuid::new_v4())
    .bind(format!("test:inventory-movement:{}", uuid::Uuid::new_v4()))
    .fetch_one(&mut *tx)
    .await
    .expect("insert disposable inventory movement");
    sqlx::query("SAVEPOINT inventory_update_check")
        .execute(&mut *tx)
        .await
        .expect("create update savepoint");
    let update_movement = sqlx::query(
        "UPDATE inventory.inventory_movements SET quantity_delta=2 WHERE id=$1"
    )
    .bind(movement_id)
    .execute(&mut *tx)
    .await;
    assert!(update_movement.is_err(), "inventory movements must be append-only");
    sqlx::query("ROLLBACK TO SAVEPOINT inventory_update_check")
        .execute(&mut *tx)
        .await
        .expect("recover after rejected update");
    sqlx::query("SAVEPOINT inventory_delete_check")
        .execute(&mut *tx)
        .await
        .expect("create delete savepoint");
    let delete_movement = sqlx::query(
        "DELETE FROM inventory.inventory_movements WHERE id=$1"
    )
    .bind(movement_id)
    .execute(&mut *tx)
    .await;
    assert!(delete_movement.is_err(), "inventory movements must not be deletable");
    tx.rollback().await.expect("rollback disposable invariant fixtures");

    // Exercise the durable scheduler with a disposable due event.
    let aggregate_id = uuid::Uuid::new_v4();
    let event_id: uuid::Uuid = sqlx::query_scalar(
        "INSERT INTO operations.scheduled_events (aggregate_type,aggregate_id,event_type,sequence_no,due_at,idempotency_key) VALUES ('test',$1,'test.noop',1,now()-interval '1 second',$2) RETURNING id"
    )
    .bind(aggregate_id)
    .bind(format!("test:{}", uuid::Uuid::new_v4()))
    .fetch_one(&pool)
    .await
    .expect("insert due event");

    let claimed = granja_mgr::worker::claim_due_events(&pool, "worker-a", 10, 30, 3)
        .await
        .expect("claim due event");
    assert_eq!(claimed.len(), 1);
    assert_eq!(claimed[0].id, event_id);
    assert_eq!(claimed[0].attempts, 1);

    let wrong_owner = granja_mgr::worker::complete_event(&pool, event_id, "worker-b").await;
    assert_eq!(wrong_owner, Err(granja_mgr::worker::WorkerError::LeaseLost));

    granja_mgr::worker::retry_event(&pool, event_id, "worker-a", 3, 0)
        .await
        .expect("release event for retry");
    let reclaimed = granja_mgr::worker::claim_due_events(&pool, "worker-b", 10, 30, 3)
        .await
        .expect("reclaim retried event");
    assert_eq!(reclaimed.len(), 1);
    assert_eq!(reclaimed[0].attempts, 2);
    granja_mgr::worker::complete_event(&pool, event_id, "worker-b")
        .await
        .expect("complete event with current lease");

    let final_status: String = sqlx::query_scalar(
        "SELECT status FROM operations.scheduled_events WHERE id=$1"
    )
    .bind(event_id)
    .fetch_one(&pool)
    .await
    .expect("read completed event");
    assert_eq!(final_status, "completed");

    // A configured retry delay must keep the event unavailable until due.
    let delayed_retry_id: uuid::Uuid = sqlx::query_scalar(
        "INSERT INTO operations.scheduled_events (aggregate_type,aggregate_id,event_type,sequence_no,due_at,idempotency_key) VALUES ('test',$1,'test.delayed_retry',1,now()-interval '1 second',$2) RETURNING id"
    )
    .bind(uuid::Uuid::new_v4())
    .bind(format!("test:delayed-retry:{}", uuid::Uuid::new_v4()))
    .fetch_one(&pool)
    .await
    .expect("insert delayed retry event");
    let first_retry_claim = granja_mgr::worker::claim_due_events(&pool, "retry-worker-a", 10, 30, 3)
        .await
        .expect("claim delayed retry fixture");
    assert!(first_retry_claim.iter().any(|event| event.id == delayed_retry_id));
    granja_mgr::worker::retry_event(&pool, delayed_retry_id, "retry-worker-a", 3, 1)
        .await
        .expect("schedule delayed retry");
    let too_early = granja_mgr::worker::claim_due_events(&pool, "retry-worker-b", 10, 30, 3)
        .await
        .expect("check retry is not claimed early");
    assert!(too_early.iter().all(|event| event.id != delayed_retry_id));
    tokio::time::sleep(std::time::Duration::from_millis(1100)).await;
    let after_delay = granja_mgr::worker::claim_due_events(&pool, "retry-worker-b", 10, 30, 3)
        .await
        .expect("claim retry after delay");
    let retried = after_delay.iter().find(|event| event.id == delayed_retry_id)
        .expect("event becomes claimable after retry delay");
    assert_eq!(retried.attempts, 2);
    granja_mgr::worker::complete_event(&pool, delayed_retry_id, "retry-worker-b")
        .await
        .expect("complete delayed retry");

    // A real lease timeout, not just a pre-aged fixture, permits recovery.
    let timed_lease_id: uuid::Uuid = sqlx::query_scalar(
        "INSERT INTO operations.scheduled_events (aggregate_type,aggregate_id,event_type,sequence_no,due_at,idempotency_key) VALUES ('test',$1,'test.timed_lease',1,now()-interval '1 second',$2) RETURNING id"
    )
    .bind(uuid::Uuid::new_v4())
    .bind(format!("test:timed-lease:{}", uuid::Uuid::new_v4()))
    .fetch_one(&pool)
    .await
    .expect("insert timed lease event");
    let timed_claim = granja_mgr::worker::claim_due_events(&pool, "timed-worker-a", 10, 1, 3)
        .await
        .expect("claim timed lease event");
    assert!(timed_claim.iter().any(|event| event.id == timed_lease_id));
    tokio::time::sleep(std::time::Duration::from_millis(1100)).await;
    let timed_reclaim = granja_mgr::worker::claim_due_events(&pool, "timed-worker-b", 10, 30, 3)
        .await
        .expect("recover after actual lease timeout");
    let timed_event = timed_reclaim.iter().find(|event| event.id == timed_lease_id)
        .expect("expired timed lease should be reclaimed");
    assert_eq!(timed_event.attempts, 2);
    let timed_old_owner = granja_mgr::worker::complete_event(&pool, timed_lease_id, "timed-worker-a").await;
    assert_eq!(timed_old_owner, Err(granja_mgr::worker::WorkerError::LeaseLost));
    granja_mgr::worker::complete_event(&pool, timed_lease_id, "timed-worker-b")
        .await
        .expect("new timed lease owner can complete event");

    // A crashed worker's expired lease can be reclaimed, but the old owner
    // cannot complete the event after ownership has changed.
    let expired_lease_id: uuid::Uuid = sqlx::query_scalar(
        "INSERT INTO operations.scheduled_events (aggregate_type,aggregate_id,event_type,sequence_no,due_at,status,lease_owner,lease_until,attempts,idempotency_key) VALUES ('test',$1,'test.expired_lease',1,now()-interval '1 hour','processing','crashed-worker',now()-interval '30 minutes',1,$2) RETURNING id"
    )
    .bind(uuid::Uuid::new_v4())
    .bind(format!("test:expired-lease:{}", uuid::Uuid::new_v4()))
    .fetch_one(&pool)
    .await
    .expect("insert event with expired lease");

    let recovered = granja_mgr::worker::claim_due_events(&pool, "recovery-worker", 10, 30, 3)
        .await
        .expect("recover event with expired lease");
    let recovered_event = recovered.iter().find(|event| event.id == expired_lease_id)
        .expect("expired lease event should be reclaimed");
    assert_eq!(recovered_event.attempts, 2);
    let old_owner = granja_mgr::worker::complete_event(&pool, expired_lease_id, "crashed-worker").await;
    assert_eq!(old_owner, Err(granja_mgr::worker::WorkerError::LeaseLost));
    granja_mgr::worker::complete_event(&pool, expired_lease_id, "recovery-worker")
        .await
        .expect("new lease owner can complete recovered event");

    // A worker crash must not leave an exhausted event reclaimable forever.
    let exhausted_id: uuid::Uuid = sqlx::query_scalar(
        "INSERT INTO operations.scheduled_events (aggregate_type,aggregate_id,event_type,sequence_no,due_at,status,lease_owner,lease_until,attempts,idempotency_key) VALUES ('test',$1,'test.exhausted',1,now()-interval '1 hour','processing','dead-worker',now()-interval '30 minutes',3,$2) RETURNING id"
    )
    .bind(uuid::Uuid::new_v4())
    .bind(format!("test:exhausted:{}", uuid::Uuid::new_v4()))
    .fetch_one(&pool)
    .await
    .expect("insert expired exhausted event");

    let failed_count = granja_mgr::worker::fail_exhausted_events(&pool, 3)
        .await
        .expect("move exhausted expired event to failed");
    assert_eq!(failed_count, 1);
    let exhausted_status: String = sqlx::query_scalar(
        "SELECT status FROM operations.scheduled_events WHERE id=$1"
    )
    .bind(exhausted_id)
    .fetch_one(&pool)
    .await
    .expect("read exhausted event status");
    assert_eq!(exhausted_status, "failed");

    let reclaimed_after_exhaustion = granja_mgr::worker::claim_due_events(&pool, "worker-c", 10, 30, 3)
        .await
        .expect("claim remaining due events");
    assert!(reclaimed_after_exhaustion.iter().all(|event| event.id != exhausted_id));

    // Claiming a batch also terminalizes expired events that have exhausted
    // their retry budget; no separate maintenance call is required.
    let atomic_exhausted_id: uuid::Uuid = sqlx::query_scalar(
        "INSERT INTO operations.scheduled_events (aggregate_type,aggregate_id,event_type,sequence_no,due_at,status,lease_owner,lease_until,attempts,idempotency_key) VALUES ('test',$1,'test.atomic_exhausted',1,now()-interval '1 hour','processing','dead-worker',now()-interval '30 minutes',3,$2) RETURNING id"
    )
    .bind(uuid::Uuid::new_v4())
    .bind(format!("test:atomic-exhausted:{}", uuid::Uuid::new_v4()))
    .fetch_one(&pool)
    .await
    .expect("insert atomically exhausted event");

    let _ = granja_mgr::worker::claim_due_events(&pool, "worker-d", 10, 30, 3)
        .await
        .expect("claim batch and terminalize exhausted events");
    let atomic_exhausted_status: String = sqlx::query_scalar(
        "SELECT status FROM operations.scheduled_events WHERE id=$1"
    )
    .bind(atomic_exhausted_id)
    .fetch_one(&pool)
    .await
    .expect("read atomically exhausted event");
    assert_eq!(atomic_exhausted_status, "failed");

    // Concurrent claimers must receive disjoint leases for a common due batch.
    let mut batch_ids = Vec::new();
    for index in 0..20 {
        let id: uuid::Uuid = sqlx::query_scalar(
            "INSERT INTO operations.scheduled_events (aggregate_type,aggregate_id,event_type,sequence_no,due_at,idempotency_key) VALUES ('test',$1,'test.concurrent',1,now()-interval '1 second',$2) RETURNING id"
        )
        .bind(uuid::Uuid::new_v4())
        .bind(format!("test:concurrent:{}:{}", index, uuid::Uuid::new_v4()))
        .fetch_one(&pool)
        .await
        .expect("insert concurrent claim fixture");
        batch_ids.push(id);
    }

    let (claim_a, claim_b) = tokio::join!(
        granja_mgr::worker::claim_due_events(&pool, "parallel-a", 20, 30, 3),
        granja_mgr::worker::claim_due_events(&pool, "parallel-b", 20, 30, 3)
    );
    let claim_a = claim_a.expect("first concurrent worker claim");
    let claim_b = claim_b.expect("second concurrent worker claim");
    let claimed_ids: std::collections::HashSet<_> = claim_a.iter()
        .chain(claim_b.iter())
        .map(|event| event.id)
        .collect();
    assert_eq!(claim_a.len() + claim_b.len(), 20);
    assert_eq!(claimed_ids.len(), 20);
    assert!(batch_ids.iter().all(|id| claimed_ids.contains(id)));

    pool.close().await;
}


#[tokio::test]
async fn productive_phase_consumer_is_atomic_and_rejects_provisional_rulesets() {
    let _guard = TEST_DATABASE_LOCK.lock().await;
    let pool = test_pool().await;
    sqlx::migrate!("./migrations")
        .run(&pool)
        .await
        .expect("apply migrations");

    let crop_id: uuid::Uuid = sqlx::query_scalar(
        "SELECT id FROM agronomy.crop_catalog WHERE crop_code='raspberry'"
    )
    .fetch_one(&pool)
    .await
    .expect("read Heritage catalog entry");
    let ruleset_id: uuid::Uuid = sqlx::query_scalar(
        "INSERT INTO agronomy.crop_rulesets (crop_catalog_id,version,parameters,source_notes,provisional) VALUES ($1,2,'{}'::jsonb,'integration fixture',true) RETURNING id"
    )
    .bind(crop_id)
    .fetch_one(&pool)
    .await
    .expect("create isolated provisional ruleset");

    let telegram_id: i64 = sqlx::query_scalar(
        "SELECT (extract(epoch FROM clock_timestamp()) * 1000000)::bigint"
    )
    .fetch_one(&pool)
    .await
    .expect("generate unique test identity");
    let account_id: uuid::Uuid = sqlx::query_scalar(
        "INSERT INTO identity.telegram_accounts (telegram_user_id) VALUES ($1) RETURNING id"
    )
    .bind(telegram_id)
    .fetch_one(&pool)
    .await
    .expect("create test identity");
    let player_id: uuid::Uuid = sqlx::query_scalar(
        "INSERT INTO game.players (telegram_account_id) VALUES ($1) RETURNING id"
    )
    .bind(account_id)
    .fetch_one(&pool)
    .await
    .expect("create test player");
    let farm_id: uuid::Uuid = sqlx::query_scalar(
        "INSERT INTO game.farms (player_id) VALUES ($1) RETURNING id"
    )
    .bind(player_id)
    .fetch_one(&pool)
    .await
    .expect("create test farm");
    let parcel_id: uuid::Uuid = sqlx::query_scalar(
        "INSERT INTO game.parcels (farm_id,code,area_m2,status) VALUES ($1,$2,101,'occupied') RETURNING id"
    )
    .bind(farm_id)
    .bind(format!("domain-worker-{}", uuid::Uuid::new_v4()))
    .fetch_one(&pool)
    .await
    .expect("create test parcel");
    let planting_id: uuid::Uuid = sqlx::query_scalar(
        "INSERT INTO game.plantings (parcel_id,crop_ruleset_id,planted_at,status,request_key) VALUES ($1,$2,now(),'active',$3) RETURNING id"
    )
    .bind(parcel_id)
    .bind(ruleset_id)
    .bind(format!("domain-worker:{}", uuid::Uuid::new_v4()))
    .fetch_one(&pool)
    .await
    .expect("create test planting");
    let cohort_id = uuid::Uuid::new_v4();
    sqlx::query(
        "INSERT INTO game.crop_cohorts (id,planting_id,quantity_planted,quantity_active,phase,planted_at,ruleset_id,state_version) VALUES ($1,$2,42,42,'establishment',now(),$3,1)"
    )
    .bind(cohort_id)
    .bind(planting_id)
    .bind(ruleset_id)
    .execute(&pool)
    .await
    .expect("create test cohort");

    let event_id: uuid::Uuid = sqlx::query_scalar(
        "INSERT INTO operations.scheduled_events (aggregate_type,aggregate_id,event_type,sequence_no,due_at,idempotency_key,aggregate_version) VALUES ('crop_cohort',$1,'crop.phase.productive',0,now()-interval '1 second',$2,1) RETURNING id"
    )
    .bind(cohort_id)
    .bind(format!("domain-worker:{}", uuid::Uuid::new_v4()))
    .fetch_one(&pool)
    .await
    .expect("create productive-phase event");

    let claimed = granja_mgr::worker::claim_due_events(&pool, "domain-worker-a", 10, 60, 3)
        .await
        .expect("claim domain event");
    assert!(claimed.iter().any(|event| event.id == event_id));

    let provisional_result = granja_mgr::domain_worker::process_productive_phase_event(
        &pool, event_id, "domain-worker-a"
    ).await;
    assert_eq!(
        provisional_result,
        Err(granja_mgr::domain_worker::DomainWorkerError::ProvisionalRuleset)
    );

    let phase_after_rejection: String = sqlx::query_scalar(
        "SELECT phase FROM game.crop_cohorts WHERE id=$1"
    )
    .bind(cohort_id)
    .fetch_one(&pool)
    .await
    .expect("verify rejected event did not mutate cohort");
    let status_after_rejection: String = sqlx::query_scalar(
        "SELECT status FROM operations.scheduled_events WHERE id=$1"
    )
    .bind(event_id)
    .fetch_one(&pool)
    .await
    .expect("verify provisional event was terminalized");
    let permanent_error_audit: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM audit.audit_events WHERE action='scheduled_event_permanent_error' AND target_id=$1 AND metadata->>'error'='provisional_ruleset'"
    )
    .bind(cohort_id)
    .fetch_one(&pool)
    .await
    .expect("count provisional ruleset audit");
    assert_eq!(phase_after_rejection, "establishment");
    assert_eq!(status_after_rejection, "failed");
    assert_eq!(permanent_error_audit, 1);

    sqlx::query("UPDATE agronomy.crop_rulesets SET provisional=false WHERE id=$1")
        .bind(ruleset_id)
        .execute(&pool)
        .await
        .expect("approve isolated test ruleset");

    // Approval does not revive a terminal event. A new idempotent event is
    // created explicitly after the ruleset becomes valid.
    let approved_event_id: uuid::Uuid = sqlx::query_scalar(
        "INSERT INTO operations.scheduled_events (aggregate_type,aggregate_id,event_type,sequence_no,due_at,idempotency_key,aggregate_version) VALUES ('crop_cohort',$1,'crop.phase.productive',10,now()-interval '1 second',$2,1) RETURNING id"
    )
    .bind(cohort_id)
    .bind(format!("domain-worker:approved:{}", uuid::Uuid::new_v4()))
    .fetch_one(&pool)
    .await
    .expect("create fresh event after ruleset approval");
    let crashed_claim = granja_mgr::worker::claim_due_events(
        &pool, "domain-worker-crashed", 1, 1, 3
    ).await.expect("claim event before simulated process restart");
    assert!(crashed_claim.iter().any(|event| event.id == approved_event_id));

    // Simulate a worker process disappearing: the lease expires in PostgreSQL,
    // a fresh worker instance reclaims the same durable event, and the former
    // owner is no longer allowed to execute it.
    tokio::time::sleep(std::time::Duration::from_millis(1100)).await;
    let restarted_claim = granja_mgr::worker::claim_due_events(
        &pool, "domain-worker-b", 1, 60, 3
    ).await.expect("reclaim durable event after worker restart");
    assert!(restarted_claim.iter().any(|event| event.id == approved_event_id));
    let former_owner_result = granja_mgr::domain_worker::process_productive_phase_event(
        &pool, approved_event_id, "domain-worker-crashed"
    ).await;
    assert_eq!(
        former_owner_result,
        Err(granja_mgr::domain_worker::DomainWorkerError::LeaseLost)
    );
    granja_mgr::domain_worker::process_productive_phase_event(
        &pool, approved_event_id, "domain-worker-b"
    )
    .await
    .expect("new worker completes recovered event");

    let final_phase: String = sqlx::query_scalar(
        "SELECT phase FROM game.crop_cohorts WHERE id=$1"
    )
    .bind(cohort_id)
    .fetch_one(&pool)
    .await
    .expect("read final cohort phase");
    let final_status: String = sqlx::query_scalar(
        "SELECT status FROM operations.scheduled_events WHERE id=$1"
    )
    .bind(approved_event_id)
    .fetch_one(&pool)
    .await
    .expect("read final event status");
    let audit_count: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM audit.audit_events WHERE target_type='crop_cohort' AND target_id=$1 AND action='crop_phase_productive'"
    )
    .bind(cohort_id)
    .fetch_one(&pool)
    .await
    .expect("count domain audit events");
    let final_version: i64 = sqlx::query_scalar(
        "SELECT state_version FROM game.crop_cohorts WHERE id=$1"
    )
    .bind(cohort_id)
    .fetch_one(&pool)
    .await
    .expect("read incremented cohort version");
    assert_eq!(final_phase, "productive");
    assert_eq!(final_version, 2);
    assert_eq!(final_status, "completed");
    assert_eq!(audit_count, 1);

    let replay = granja_mgr::domain_worker::process_productive_phase_event(
        &pool, approved_event_id, "domain-worker-b"
    ).await;
    assert_eq!(replay, Err(granja_mgr::domain_worker::DomainWorkerError::LeaseLost));

    // A transition requested from an already productive cohort is a
    // permanent domain error: fail and audit instead of retrying it.
    let invalid_phase_event_id: uuid::Uuid = sqlx::query_scalar(
        "INSERT INTO operations.scheduled_events (aggregate_type,aggregate_id,event_type,sequence_no,due_at,idempotency_key,aggregate_version) VALUES ('crop_cohort',$1,'crop.phase.productive',11,now()-interval '1 second',$2,2) RETURNING id"
    )
    .bind(cohort_id)
    .bind(format!("domain-worker:invalid-phase:{}", uuid::Uuid::new_v4()))
    .fetch_one(&pool)
    .await
    .expect("insert invalid phase event");
    let invalid_phase_claim = granja_mgr::worker::claim_due_events(
        &pool, "invalid-phase-worker", 1, 60, 3
    ).await.expect("claim invalid phase event");
    assert!(invalid_phase_claim.iter().any(|event| event.id == invalid_phase_event_id));
    let invalid_phase_result = granja_mgr::domain_worker::process_productive_phase_event(
        &pool, invalid_phase_event_id, "invalid-phase-worker"
    ).await;
    assert_eq!(
        invalid_phase_result,
        Err(granja_mgr::domain_worker::DomainWorkerError::InvalidPhase)
    );
    let invalid_phase_status: String = sqlx::query_scalar(
        "SELECT status FROM operations.scheduled_events WHERE id=$1"
    ).bind(invalid_phase_event_id).fetch_one(&pool).await.expect("read invalid phase status");
    let invalid_phase_audit: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM audit.audit_events WHERE action='scheduled_event_permanent_error' AND target_id=$1 AND metadata->>'error'='invalid_phase'"
    ).bind(cohort_id).fetch_one(&pool).await.expect("count invalid phase audit");
    assert_eq!(invalid_phase_status, "failed");
    assert_eq!(invalid_phase_audit, 1);

    // An old event targeting version 1 must be terminalized as superseded
    // after the cohort has already advanced to version 2.
    let stale_event_id: uuid::Uuid = sqlx::query_scalar(
        "INSERT INTO operations.scheduled_events (aggregate_type,aggregate_id,event_type,sequence_no,due_at,idempotency_key,aggregate_version) VALUES ('crop_cohort',$1,'crop.phase.productive',1,now()-interval '1 second',$2,1) RETURNING id"
    )
    .bind(cohort_id)
    .bind(format!("domain-worker:stale:{}", uuid::Uuid::new_v4()))
    .fetch_one(&pool)
    .await
    .expect("insert stale aggregate-version event");
    let stale_claim = granja_mgr::worker::claim_due_events(&pool, "stale-worker", 10, 60, 3)
        .await
        .expect("claim stale aggregate-version event");
    assert!(stale_claim.iter().any(|event| event.id == stale_event_id));
    granja_mgr::domain_worker::process_productive_phase_event(&pool, stale_event_id, "stale-worker")
        .await
        .expect("supersede stale event without retry");
    let stale_status: String = sqlx::query_scalar(
        "SELECT status FROM operations.scheduled_events WHERE id=$1"
    )
    .bind(stale_event_id)
    .fetch_one(&pool)
    .await
    .expect("read stale event status");
    let superseded_audit: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM audit.audit_events WHERE action='scheduled_event_superseded' AND target_id=$1"
    )
    .bind(cohort_id)
    .fetch_one(&pool)
    .await
    .expect("count superseded event audit");
    let version_after_stale: i64 = sqlx::query_scalar(
        "SELECT state_version FROM game.crop_cohorts WHERE id=$1"
    )
    .bind(cohort_id)
    .fetch_one(&pool)
    .await
    .expect("read cohort version after stale event");
    assert_eq!(stale_status, "superseded");
    assert_eq!(superseded_audit, 1);
    assert_eq!(version_after_stale, 2);

    // An event whose cohort was deleted or never existed is terminally
    // superseded and audited instead of cycling through lease retries.
    let orphan_cohort_id = uuid::Uuid::new_v4();
    let orphan_event_id: uuid::Uuid = sqlx::query_scalar(
        "INSERT INTO operations.scheduled_events (aggregate_type,aggregate_id,event_type,sequence_no,due_at,idempotency_key,aggregate_version) VALUES ('crop_cohort',$1,'crop.phase.productive',2,now()-interval '1 second',$2,1) RETURNING id"
    )
    .bind(orphan_cohort_id)
    .bind(format!("domain-worker:orphan:{}", uuid::Uuid::new_v4()))
    .fetch_one(&pool)
    .await
    .expect("insert orphan cohort event");

    // An unknown event type must be moved to failed with an audit record.
    let unsupported_event_id: uuid::Uuid = sqlx::query_scalar(
        "INSERT INTO operations.scheduled_events (aggregate_type,aggregate_id,event_type,sequence_no,due_at,idempotency_key,aggregate_version) VALUES ('crop_cohort',$1,'crop.harvest.execute',3,now()-interval '1 second',$2,2) RETURNING id"
    )
    .bind(cohort_id)
    .bind(format!("domain-worker:unsupported:{}", uuid::Uuid::new_v4()))
    .fetch_one(&pool)
    .await
    .expect("insert unsupported event");

    let batch_report = granja_mgr::worker::run_batch(
        &pool, "terminal-worker", 10, 60, 3, 5
    ).await.expect("dispatch orphan and unsupported events through worker batch");
    assert_eq!(batch_report.claimed, 2);
    assert_eq!(batch_report.handled, 1);
    assert_eq!(batch_report.terminal_failed, 1);
    assert_eq!(batch_report.retry_released, 0);
    assert_eq!(batch_report.lease_lost, 0);

    let orphan_status: String = sqlx::query_scalar(
        "SELECT status FROM operations.scheduled_events WHERE id=$1"
    ).bind(orphan_event_id).fetch_one(&pool).await.expect("read orphan status");
    assert_eq!(orphan_status, "superseded");

    let unsupported_status: String = sqlx::query_scalar(
        "SELECT status FROM operations.scheduled_events WHERE id=$1"
    ).bind(unsupported_event_id).fetch_one(&pool).await.expect("read unsupported status");
    assert_eq!(unsupported_status, "failed");

    let terminal_audit_count: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM audit.audit_events WHERE action IN ('scheduled_event_orphaned','scheduled_event_unsupported') AND metadata->>'event_id' IN ($1, $2)"
    )
    .bind(orphan_event_id.to_string())
    .bind(unsupported_event_id.to_string())
    .fetch_one(&pool)
    .await
    .expect("count terminal event audit records");
    assert_eq!(terminal_audit_count, 2);

    pool.close().await;
}
