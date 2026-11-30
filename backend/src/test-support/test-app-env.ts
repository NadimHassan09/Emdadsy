import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * Environment for suites that start the whole Nest application (AppModule) outside Docker,
 * e.g. on a CI runner that is not root. Values already set by the caller win.
 * - Redis off: suites run without a Redis server.
 * - Backups off and stored in a temporary folder: the default folder (/var/lib/emdad-wms)
 *   only exists and is writable inside the backend container.
 */
export function prepareTestAppEnvironment(): void {
  process.env.REDIS_ENABLED = process.env.REDIS_ENABLED ?? 'false';
  process.env.BACKUP_ENABLED = process.env.BACKUP_ENABLED ?? 'false';
  process.env.BACKUP_STORAGE_PATH =
    process.env.BACKUP_STORAGE_PATH ?? mkdtempSync(join(tmpdir(), 'emdad-it-backups-'));
}
