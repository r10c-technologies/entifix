/**
 * Restarts the running services a sync changed, for as long as `local` runs.
 *
 * It polls the synced versions rather than watching files: the sync writes each
 * copy file by file into a store with thousands of entries, and what marks a
 * finished copy is the `<release>-dev.<timestamp>` version it stamps. A change
 * is acted on only once the versions have held still for one settle interval,
 * so a sync still in progress restarts nothing, and one burst of saves restarts
 * each service once.
 *
 * The reloader reads the current versions as its baseline when it is made, so a
 * checkout that is already synced is not restarted on launch.
 */
import {
  affectedPackages,
  changedPackages,
  entifixDependencies,
  formatRestart,
  servicesToRestart,
  syncedVersions,
  touch,
  workspaceManifests,
} from './consumers.js';

export interface ReloaderOptions {
  readonly root: string;
  /** How long the synced versions must hold still before a restart, in ms. */
  readonly settleMs: number;
  readonly now: () => number;
  readonly log: (line: string) => void;
}

/** One poll: call `tick` on an interval. */
export function makeReloader({ root, settleMs, now, log }: ReloaderOptions): {
  readonly tick: () => void;
} {
  let applied = syncedVersions(root);
  let pending = applied;
  let pendingSince = 0;

  const tick = () => {
    let current: Map<string, string>;
    try {
      current = syncedVersions(root);
    } catch {
      // A manifest caught mid-write reads as invalid JSON; the next poll sees it whole.
      return;
    }
    if (changedPackages(pending, current).length > 0) {
      pending = current;
      pendingSince = now();
      return;
    }
    const changed = changedPackages(applied, pending);
    if (changed.length === 0 || now() - pendingSince < settleMs) return;

    const affected = affectedPackages(changed, entifixDependencies(root));
    const services = servicesToRestart(workspaceManifests(root), affected);
    touch(root, services, new Date(now()));
    applied = pending;
    log(formatRestart(changed, services));
  };

  return { tick };
}
