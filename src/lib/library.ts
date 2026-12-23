import type { Project } from '../types';
import { conflictCopy, msOf, sameScript } from './cloud';

export interface LibraryUpdate {
  projects: Project[];
  /** Scripts whose content was replaced by a newer version from elsewhere. */
  replaced: string[];
  /** Incoming versions set aside because the script was being edited here. */
  copies: Project[];
}

/**
 * Fold a freshly loaded library into the one on screen. Loading can take
 * seconds, so anything edited, created or deleted meanwhile (`touched`, or
 * missing now but present at the `start`) wins over the loaded state.
 */
export function mergeLoaded(
  start: Project[],
  now: Project[],
  loaded: Project[],
  touched: (id: string) => boolean,
): LibraryUpdate {
  const startById = new Map(start.map((p) => [p.id, p]));
  const nowById = new Map(now.map((p) => [p.id, p]));
  const loadedIds = new Set(loaded.map((p) => p.id));
  const projects: Project[] = now.filter((p) => !loadedIds.has(p.id) && touched(p.id));
  const replaced: string[] = [];
  const copies: Project[] = [];

  for (const incoming of loaded) {
    const before = startById.get(incoming.id);
    const mine = nowById.get(incoming.id);
    if (!mine) {
      if (!before) projects.push(incoming); // else: deleted here while loading
      continue;
    }
    const changedElsewhere =
      !before || (msOf(incoming.updatedAt) > msOf(before.updatedAt) && !sameScript(incoming, before));
    if (touched(incoming.id)) {
      if (changedElsewhere && !sameScript(incoming, mine)) copies.push(conflictCopy(incoming));
      projects.push(mine);
      continue;
    }
    if (changedElsewhere) replaced.push(incoming.id);
    projects.push(changedElsewhere ? incoming : mine);
  }
  projects.push(...copies);
  projects.sort((a, b) => msOf(b.updatedAt) - msOf(a.updatedAt));
  return { projects, replaced, copies };
}
