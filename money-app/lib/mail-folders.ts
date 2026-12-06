// The Email page's folders (Gmail labels) as a tree: "Parent/Child" labels sit
// under their parent, so the folder row shows one drop-down per parent instead
// of a chip for every sub-folder (Chris, 2026-11-26: "this is confusing. Make
// drop downs and have a way to arrange, rename, edit").
//
// Your order and which folders are hidden are kept in nav_page_settings under
// FOLDER_PREFS_SCOPE (keys = folder paths in your order, hidden = paths left
// out of the row). Gmail itself keeps the names: renaming changes the label.

/** nav_page_settings.scope for the Email page's folder row. */
export const FOLDER_PREFS_SCOPE = "mail_folders";

/** How you've arranged the folder row. Paths are full label names ("Money/Taxes"). */
export type FolderPrefs = { order: string[]; hidden: string[] };
export const NO_FOLDER_PREFS: FolderPrefs = { order: [], hidden: [] };

export type FolderNode = {
  /** The full label name, "Parent/Child". */
  path: string;
  /** Its own part of the name ("Child"). */
  name: string;
  color: string | null;
  /** False when only its sub-folders are labels (the parent was never made in Gmail). */
  isLabel: boolean;
  hidden: boolean;
  children: FolderNode[];
};

const byName = (a: string, b: string) => a.localeCompare(b, "en", { sensitivity: "base", numeric: true });

/** Folder names → a tree: siblings in your order, ones you haven't placed after them A to Z. */
export function buildFolderTree(labels: { name: string; color: string | null }[], prefs: FolderPrefs): FolderNode[] {
  const rank = new Map(prefs.order.map((p, i) => [p, i] as const));
  const hidden = new Set(prefs.hidden);
  const top: FolderNode[] = [];
  const byPath = new Map<string, FolderNode>();
  const node = (path: string): FolderNode => {
    const have = byPath.get(path);
    if (have) return have;
    const cut = path.lastIndexOf("/");
    const made: FolderNode = { path, name: cut < 0 ? path : path.slice(cut + 1), color: null, isLabel: false, hidden: hidden.has(path), children: [] };
    byPath.set(path, made);
    (cut < 0 ? top : node(path.slice(0, cut)).children).push(made);
    return made;
  };
  for (const l of labels) {
    if (!l.name) continue;
    const n = node(l.name);
    if (!n.isLabel) { n.isLabel = true; n.color = l.color; }
  }
  const sort = (list: FolderNode[]) => {
    list.sort((a, b) => {
      const ra = rank.get(a.path), rb = rank.get(b.path);
      if (ra !== undefined && rb !== undefined) return ra - rb;
      if (ra !== undefined) return -1;
      if (rb !== undefined) return 1;
      return byName(a.name, b.name);
    });
    for (const n of list) sort(n.children);
  };
  sort(top);
  return top;
}

/** Every path in the tree, parents before their sub-folders, in the order shown. */
export function flattenFolders(tree: FolderNode[]): string[] {
  const out: string[] = [];
  const walk = (list: FolderNode[]) => { for (const n of list) { out.push(n.path); walk(n.children); } };
  walk(tree);
  return out;
}

/** True when `path` is `root` or one of its sub-folders. */
export const isUnder = (path: string, root: string) => path === root || path.startsWith(`${root}/`);

/** A path after its folder (or a parent of it) was renamed from `from` to `to`. */
export const renamedPath = (path: string, from: string, to: string) => (isUnder(path, from) ? `${to}${path.slice(from.length)}` : path);

/** Your arrangement after a rename: the folder keeps its place and stays hidden or shown. */
export function renamedPrefs(prefs: FolderPrefs, from: string, to: string): FolderPrefs {
  const map = (list: string[]) => [...new Set(list.map((p) => renamedPath(p, from, to)))];
  return { order: map(prefs.order), hidden: map(prefs.hidden) };
}

/** Saved prefs as read from the table, cleaned up. */
export function parseFolderPrefs(row: { keys?: unknown; hidden?: unknown } | null | undefined): FolderPrefs {
  const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && !!x && x.length <= 300).slice(0, 1000) : []);
  return { order: list(row?.keys), hidden: list(row?.hidden) };
}

/** A folder's own name as typed: no slashes (they nest), single spaces. */
export function cleanFolderName(raw: unknown): string {
  return typeof raw === "string" ? raw.replace(/\//g, " ").replace(/\s+/g, " ").trim() : "";
}
