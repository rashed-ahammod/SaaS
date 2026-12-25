import { defineConfig } from 'vitest/config';

/**
 * Integration tests: real PostgreSQL (the PG_TEST_DATABASE from .env).
 *   npm run test:int
 * The test database is migrated automatically before the tests start.
 *
 * Why the worker cap. Each file gets its own fork, and each fork builds the
 * whole Nest application -- around 460 modules, a Kysely pool and a scheduler.
 * Left uncapped, vitest starts one per core and the suite dies: on a 12-core
 * machine with 7.7 GB of memory, 48 files produced "Failed to start forks
 * worker" and "Timeout waiting for worker to respond", and the run took 50
 * minutes to fail. The limit is memory, not cores, which is why the cap is not
 * derived from the core count.
 *
 * Measured on that machine, 49 files and 606 tests:
 *   uncapped (12 workers)  9 files and 33 tests failed to start, 2996 s
 *   --no-file-parallelism  all pass, 705 s
 *   maxWorkers 4           all pass, 346 s
 * Four is therefore not a compromise between the two: it is twice as fast as
 * running the files one after another, and unlike the uncapped run it finishes.
 */
export default defineConfig({
  test: {
    globals: true,
    root: './',
    include: ['test/integration/**/*.int-spec.ts'],
    setupFiles: ['test/integration/setup-env.ts'],
    globalSetup: ['test/integration/global-setup.ts'],
    testTimeout: 30_000,
    hookTimeout: 60_000,
    /** Memory, not cores: see the note above before raising this. */
    maxWorkers: 4,
  },
});
