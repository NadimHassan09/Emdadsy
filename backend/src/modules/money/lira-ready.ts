/**
 * D-161: false until members A and B have both finished and tested the lira. While it is false, production refuses to
 * switch new orders to lira. The joint finish sets it to true.
 */
export const LIRA_RELEASE_READY = false;

/**
 * Staging must be able to make lira orders before the release, and it runs with NODE_ENV=production like production
 * itself. Its own name (BACKUP_ENV_ID in the server's backend.env) tells the two apart. Only the exact word `staging`
 * opens the switch: a missing or misspelled name keeps it closed.
 */
export function liraReleased(ready: boolean, env: { NODE_ENV?: string; BACKUP_ENV_ID?: string } = process.env): boolean {
  return ready || env.NODE_ENV !== 'production' || env.BACKUP_ENV_ID?.trim() === 'staging';
}
