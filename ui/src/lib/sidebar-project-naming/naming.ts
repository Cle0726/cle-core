// Control UI module for the K6-26 sidebar project/session naming helpers.
// Migrated from laolao-sidebar.js: uniqueProjectName() (lines 672-678), the
// duplicate-folder-path check inside addFolderProject() (690-695), the
// per-session unique label loop inside createProjectSession() (839-848),
// and the placement-adoption project name generation inside
// adoptPlacements() (2075-2093, including its sameFolder() helper at
// 2080). This module keeps only the pure name/collision-resolution logic
// -- no `state.*` globals, no gwRequest, no localStorage. Callers pass in
// the existing-name/path data to check against.

/** Case-insensitive, trailing-slash-insensitive path equality, used to detect "this is the same folder" regardless of slash style or case. */
export function sameFolder(a: unknown, b: unknown): boolean {
  const normalize = (value: unknown) =>
    String(value || "")
      .replace(/[\\/]+$/, "")
      .toLowerCase();
  return normalize(a) === normalize(b);
}

/**
 * A unique project name derived from `base`, appending " 2", " 3", ... until
 * a name not already in `existingNames` is found. An empty/whitespace-only
 * base falls back to "新项目". Mirrors uniqueProjectName().
 */
export function uniqueProjectName(base: unknown, existingNames: ReadonlySet<string>): string {
  const clean = String(base || "新项目").trim() || "新项目";
  if (!existingNames.has(clean)) {
    return clean;
  }
  let number = 2;
  while (existingNames.has(`${clean} ${number}`)) {
    number += 1;
  }
  return `${clean} ${number}`;
}

/**
 * The name of an existing project whose folder path matches `path` (exact
 * string match, not sameFolder-normalized -- mirrors addFolderProject()'s
 * `path === result.path`), excluding `excludeName` (the project currently
 * being re-pointed to a new folder, if any). Returns null when no other
 * project already owns that exact path.
 */
export function findDuplicateFolderOwner(
  path: string,
  projectFolders: Readonly<Record<string, string>>,
  excludeName?: string,
): string | null {
  const entry = Object.entries(projectFolders).find(
    ([name, folderPath]) => folderPath === path && name !== excludeName,
  );
  return entry ? entry[0] : null;
}

/** The base label for a new session: "<project> · 新会话" when scoped to a project, or plain "新会话" otherwise. Mirrors createProjectSession()'s `base`. */
export function sessionLabelBase(projectName: unknown): string {
  return projectName ? `${projectName} · 新会话` : "新会话";
}

/**
 * A unique session label derived from `base`, appending " 2", " 3", ...
 * until a label not already in `existingLabels` is found. Mirrors the
 * `while(labels.has(label))label=base+' '+(++number)` loop in
 * createProjectSession() -- the untaken `base` itself (unsuffixed) is
 * always tried first.
 */
export function uniqueSessionLabel(base: string, existingLabels: ReadonlySet<string>): string {
  let number = 1;
  let label = base;
  while (existingLabels.has(label)) {
    number += 1;
    label = `${base} ${number}`;
  }
  return label;
}

/**
 * The name of an existing project already bound to a folder matching
 * `folder` (via sameFolder), or null when no project owns that folder yet.
 * Mirrors the `Object.keys(...).find(each => sameFolder(...))` lookup in
 * adoptPlacements().
 */
export function findProjectByFolder(
  folder: unknown,
  projectFolders: Readonly<Record<string, string>>,
): string | null {
  return (
    Object.keys(projectFolders).find((name) => sameFolder(projectFolders[name], folder)) ?? null
  );
}

/**
 * The base name for a newly-adopted placement project: the backend's
 * reported project name, or else the folder's last path segment, or else
 * "项目", capped at 80 characters. Mirrors adoptPlacements()'s `base`.
 */
export function placementProjectNameBase(project: unknown, folder: unknown): string {
  const lastSegment = String(folder || "")
    .split(/[\\/]/)
    .findLast(Boolean);
  return String(project || lastSegment || "项目").slice(0, 80);
}

/**
 * A unique placement project name derived from `base`, appending
 * "（2）", "（3）", ... until a name that owns neither an existing folder
 * path nor a non-empty session list is found. Mirrors the
 * `for (let n = 2; ownerState.projectFolders[name] || ownerState.projects[name]?.length; n++)`
 * loop in adoptPlacements() -- full-width parentheses, and the collision
 * check is folder-or-non-empty-session-list, unlike uniqueProjectName's
 * name-only check.
 */
export function uniquePlacementProjectName(
  base: string,
  projectFolders: Readonly<Record<string, string>>,
  projects: Readonly<Record<string, readonly unknown[] | undefined>>,
): string {
  let name = base;
  for (let n = 2; projectFolders[name] || projects[name]?.length; n += 1) {
    name = `${base}（${n}）`;
  }
  return name;
}
