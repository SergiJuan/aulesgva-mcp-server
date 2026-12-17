/**
 * Hides the "General" section (section number 0) of every course, and everything inside it,
 * from all data that leaves the Moodle client. The filter lives in the client so that no tool —
 * including the generic `aules_ws_call` — can reach that content.
 */

/** Everything known about the modules that live in section 0 of the user's courses. */
export interface Blocked {
  /** Course module ids (cmid). Unique across the whole Moodle site. */
  cmids: Set<number>;
  /** `${modname}:${instance}` keys, e.g. `forum:12`, for data that only carries the instance id. */
  instances: Set<string>;
  /** Context ids of the modules' file areas (the number after /pluginfile.php/). */
  contexts: Set<number>;
}

export const emptyBlocked = (): Blocked => ({
  cmids: new Set(),
  instances: new Set(),
  contexts: new Set(),
});

interface RawSection {
  section?: unknown;
  modules?: unknown;
}

/** Remove section 0 from a `core_course_get_contents` response. */
export function stripGeneralSection(secs: unknown): unknown {
  return Array.isArray(secs) ? secs.filter((s) => !isGeneral(s)) : secs;
}

const isGeneral = (s: unknown): boolean => Number((s as RawSection | null)?.section) === 0;

/** Record the modules of section 0 (from the raw `core_course_get_contents` response). */
export function collectBlocked(secs: unknown, into: Blocked): void {
  if (!Array.isArray(secs)) return;
  for (const s of secs) {
    if (!isGeneral(s)) continue;
    const mods = (s as RawSection).modules;
    if (!Array.isArray(mods)) continue;
    for (const m of mods as Array<Record<string, unknown>>) {
      if (typeof m.id === 'number') into.cmids.add(m.id);
      if (typeof m.modname === 'string' && m.instance !== undefined)
        into.instances.add(`${m.modname}:${String(m.instance)}`);
      for (const ctx of String(JSON.stringify(m)).matchAll(/pluginfile\.php\/(\d+)\//g))
        into.contexts.add(Number(ctx[1]));
    }
  }
}

const MOD_URL = /\/mod\/[a-z_]+\/[a-z_]+\.php\?(?:[^"#]*&)?(?:id|cmid)=(\d+)/;

const num = (v: unknown): number | undefined => {
  const n = typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : v;
  return typeof n === 'number' ? n : undefined;
};

/** Does this object (an element of a Moodle response) describe a module of section 0? */
function isBlockedObject(o: Record<string, unknown>, b: Blocked): boolean {
  for (const k of ['cmid', 'coursemodule', 'cm']) {
    const n = num(o[k]);
    if (n !== undefined && b.cmids.has(n)) return true;
  }
  // Modules themselves: { id, modname, instance }.
  if (typeof o.modname === 'string') {
    const id = num(o.id);
    if (id !== undefined && b.cmids.has(id)) return true;
    if (o.instance !== undefined && b.instances.has(`${o.modname}:${String(o.instance)}`))
      return true;
  }
  // Calendar events: { modulename, instance } or { component: 'mod_x', instance }.
  const mod =
    typeof o.modulename === 'string' && o.modulename
      ? o.modulename
      : typeof o.component === 'string' && o.component.startsWith('mod_')
        ? o.component.slice(4)
        : undefined;
  if (mod && o.instance !== undefined && b.instances.has(`${mod}:${String(o.instance)}`))
    return true;
  // Links to the activity: .../mod/assign/view.php?id=<cmid>.
  for (const [k, v] of Object.entries(o)) {
    if (typeof v !== 'string' || !/url|link/i.test(k)) continue;
    const m = MOD_URL.exec(v);
    if (m && b.cmids.has(Number(m[1]))) return true;
  }
  return false;
}

/** Deep-copy `v` without any object that belongs to section 0. */
export function pruneBlocked<T>(v: T, b: Blocked): T {
  if (Array.isArray(v)) {
    return v
      .filter((x) => !(x && typeof x === 'object' && isBlockedObject(x as never, b)))
      .map((x) => pruneBlocked(x, b)) as T;
  }
  if (v && typeof v === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) {
      if (x && typeof x === 'object' && !Array.isArray(x) && isBlockedObject(x as never, b))
        continue;
      out[k] = pruneBlocked(x, b);
    }
    return out as T;
  }
  return v;
}

/** Does an Aules file URL belong to a module of section 0? */
export function isBlockedFileUrl(fileurl: string, b: Blocked): boolean {
  const m = /pluginfile\.php\/(\d+)\//.exec(fileurl);
  return !!m && b.contexts.has(Number(m[1]));
}

/** Request parameters that point at a section-0 module (guards guessing ids by hand). */
export function paramsTouchBlocked(params: Record<string, unknown>, b: Blocked): boolean {
  const byInstance: Record<string, string> = {
    assignid: 'assign',
    forumid: 'forum',
    quizid: 'quiz',
    pageid: 'page',
    urlid: 'url',
    resourceid: 'resource',
    folderid: 'folder',
  };
  for (const [k, v] of Object.entries(params)) {
    const n = num(v);
    if (n === undefined) continue;
    if (k === 'cmid' && b.cmids.has(n)) return true;
    const mod = byInstance[k];
    if (mod && b.instances.has(`${mod}:${n}`)) return true;
  }
  return false;
}
