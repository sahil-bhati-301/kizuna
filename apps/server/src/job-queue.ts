import { PgBoss, type ConstructorOptions } from 'pg-boss';

/** The pg-boss schema (platform §7.5 `pgboss.*`); created empty by migration 0007_kernel_job_queue. */
export const JOB_QUEUE_SCHEMA = 'pgboss';

/**
 * Runtime pg-boss options for the worker, which logs in as `kizuna_worker` (W05-4 Q4a, Q5a). It holds DML
 * only on `pgboss`, so everything that needs DDL or ownership is off: no install or migration
 * (`migrate: false` also keeps the background migrator off), no REINDEX, no cron scheduler (no
 * schedules yet). Maintenance (supervise) runs: it only updates and deletes rows.
 */
export function runtimeBossOptions(connectionString: string): ConstructorOptions {
  return {
    connectionString,
    schema: JOB_QUEUE_SCHEMA,
    application_name: 'kizuna-worker',
    max: 5,
    migrate: false,
    createSchema: false,
    reindex: false,
    schedule: false,
  };
}

/**
 * Installs or migrates the pg-boss schema. Owner connection only, at migrate time, after the
 * Drizzle journal (`migrate:jobs`; W05-4 Q4a). Tables it creates get `kizuna_worker` DML from the
 * default privileges in migration 0007. Resolves once the schema matches this pg-boss version.
 */
export async function installJobQueue(ownerConnectionString: string): Promise<void> {
  const boss = new PgBoss({
    connectionString: ownerConnectionString,
    schema: JOB_QUEUE_SCHEMA,
    application_name: 'kizuna-migrate',
    max: 2,
    migrate: true,
    supervise: false,
    schedule: false,
    reindex: false,
  });
  let failure: unknown;
  boss.on('error', (error) => {
    failure ??= error;
  });
  await boss.start();
  try {
    // Some pg-boss migrations finish in the background (BAM, e.g. concurrent index builds). The
    // runtime worker never runs them (migrate: false), so wait here until none is left.
    const deadline = performance.now() + BAM_TIMEOUT_MS;
    for (;;) {
      const status = await boss.getBamStatus();
      if (status.some((s) => s.status === 'failed' && s.count > 0))
        throw new Error('pg-boss background migration failed; see pgboss.bam');
      if (
        !status.some((s) => (s.status === 'pending' || s.status === 'in_progress') && s.count > 0)
      )
        break;
      if (performance.now() > deadline)
        throw new Error('pg-boss background migrations did not finish in time');
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  } finally {
    await boss.stop({ graceful: false, close: true });
  }
  if (failure !== undefined) throw failure;
}

const BAM_TIMEOUT_MS = 10 * 60_000;
