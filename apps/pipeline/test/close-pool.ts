import type pg from 'pg';

/**
 * Ends the pool and waits until every connection is closed. `pool.end()` alone resolves earlier, so
 * stopping the container straight after it can kill a connection and fail the run with
 * "terminating connection due to administrator command".
 */
export async function closePool(pool: pg.Pool): Promise<void> {
  let open = pool.totalCount;
  const closed = new Promise<void>((resolve) => {
    if (open === 0) resolve();
    pool.on('remove', () => {
      open -= 1;
      if (open === 0) resolve();
    });
  });
  await pool.end();
  await closed;
}
