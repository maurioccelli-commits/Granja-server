

/**
 * Durable singleton-job leases for multi-instance scheduling.
 * Fencing tokens must be checked by the job before committing side effects.
 */

async function withPgTransaction(pool, work) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    try { await client.query("ROLLBACK"); } catch {}
    throw error;
  } finally {
    client.release();
  }
}

function validateLeaseInput({ jobKey, ownerId, leaseMs }) {
  if (typeof jobKey !== "string" || !jobKey.trim() || jobKey.length > 200) throw new TypeError("jobKey inválido");
  if (typeof ownerId !== "string" || !ownerId.trim() || ownerId.length > 200) throw new TypeError("ownerId inválido");
  if (!Number.isSafeInteger(leaseMs) || leaseMs < 1000 || leaseMs > 24 * 60 * 60 * 1000) {
    throw new TypeError("leaseMs inválido");
  }
}

function leaseResult(row) {
  return row ? {
    jobKey: row.job_key,
    ownerId: row.owner_id,
    fencingToken: String(row.fencing_token),
    expiresAt: row.lease_expires_at,
  } : null;
}

export async function acquireJobLease(client, { jobKey, ownerId, leaseMs }) {
  validateLeaseInput({ jobKey, ownerId, leaseMs });
  const result = await client.query(
    `INSERT INTO job_leases(job_key,owner_id,fencing_token,lease_expires_at,heartbeat_at,updated_at)
     VALUES($1,$2,1,clock_timestamp()+($3::bigint * interval '1 millisecond'),clock_timestamp(),clock_timestamp())
     ON CONFLICT(job_key) DO UPDATE
       SET owner_id=EXCLUDED.owner_id,
           fencing_token=job_leases.fencing_token+1,
           lease_expires_at=clock_timestamp()+($3::bigint * interval '1 millisecond'),
           heartbeat_at=clock_timestamp(),
           updated_at=clock_timestamp()
     WHERE job_leases.lease_expires_at <= clock_timestamp()
        OR job_leases.owner_id=EXCLUDED.owner_id
     RETURNING job_key,owner_id,fencing_token,lease_expires_at`,
    [jobKey, ownerId, leaseMs],
  );
  return leaseResult(result.rows[0]);
}

export async function renewJobLease(client, { jobKey, ownerId, fencingToken, leaseMs }) {
  validateLeaseInput({ jobKey, ownerId, leaseMs });
  if (!/^\d+$/.test(String(fencingToken))) throw new TypeError("fencingToken inválido");
  const result = await client.query(
    `UPDATE job_leases
        SET lease_expires_at=clock_timestamp()+($4::bigint * interval '1 millisecond'),
            heartbeat_at=clock_timestamp(),updated_at=clock_timestamp()
      WHERE job_key=$1 AND owner_id=$2 AND fencing_token=$3::bigint
        AND lease_expires_at > clock_timestamp()
      RETURNING job_key,owner_id,fencing_token,lease_expires_at`,
    [jobKey, ownerId, String(fencingToken), leaseMs],
  );
  return leaseResult(result.rows[0]);
}

export async function releaseJobLease(client, { jobKey, ownerId, fencingToken }) {
  if (typeof jobKey !== "string" || !jobKey.trim()) throw new TypeError("jobKey inválido");
  if (typeof ownerId !== "string" || !ownerId.trim()) throw new TypeError("ownerId inválido");
  if (!/^\d+$/.test(String(fencingToken))) throw new TypeError("fencingToken inválido");
  const result = await client.query(
    `UPDATE job_leases
        SET owner_id=NULL,lease_expires_at=clock_timestamp(),
            heartbeat_at=clock_timestamp(),updated_at=clock_timestamp()
      WHERE job_key=$1 AND owner_id=$2 AND fencing_token=$3::bigint
      RETURNING job_key,fencing_token`,
    [jobKey, ownerId, String(fencingToken)],
  );
  return result.rowCount === 1;
}

export async function isCurrentJobLease(client, { jobKey, ownerId, fencingToken }) {
  if (!/^\d+$/.test(String(fencingToken))) return false;
  const result = await client.query(
    `SELECT 1 FROM job_leases
      WHERE job_key=$1 AND owner_id=$2 AND fencing_token=$3::bigint
        AND lease_expires_at > clock_timestamp()`,
    [jobKey, ownerId, String(fencingToken)],
  );
  return result.rowCount === 1;
}

/**
 * Execute one scheduled job under a renewable fenced lease.
 * Work should call assertCurrent immediately before each external side effect.
 */
export async function withPgJobLease(pool, { jobKey, ownerId, leaseMs = 60_000 }, work) {
  if (typeof work !== "function") throw new TypeError("work debe ser una función");
  validateLeaseInput({ jobKey, ownerId, leaseMs });
  const lease = await withPgTransaction(pool, (client) =>
    acquireJobLease(client, { jobKey, ownerId, leaseMs }));
  if (!lease) return { acquired: false };

  let lost = false;
  let renewing = false;
  let renewPromise = Promise.resolve();
  const assertCurrent = async () => {
    if (lost) throw new Error(`Se perdió el lease del trabajo ${jobKey}`);
    const current = await withPgTransaction(pool, (client) =>
      isCurrentJobLease(client, lease));
    if (!current) {
      lost = true;
      throw new Error(`Se perdió el lease del trabajo ${jobKey}`);
    }
    return true;
  };
  const heartbeat = setInterval(() => {
    if (renewing || lost) return;
    renewing = true;
    renewPromise = withPgTransaction(pool, (client) =>
      renewJobLease(client, { ...lease, leaseMs }))
      .then((renewed) => { if (!renewed) lost = true; })
      .catch(() => { lost = true; })
      .finally(() => { renewing = false; });
  }, Math.max(1000, Math.floor(leaseMs / 3)));
  heartbeat.unref?.();

  try {
    await assertCurrent();
    const result = await work({ ...lease, assertCurrent });
    await assertCurrent();
    return { acquired: true, result, fencingToken: lease.fencingToken };
  } finally {
    clearInterval(heartbeat);
    await renewPromise;
    await withPgTransaction(pool, (client) =>
      releaseJobLease(client, lease));
  }
}
