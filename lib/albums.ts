export type AlbumNode = {
  id: string;
  title: string;
  parent_id?: string | null;
  cover?: { id: string; rotation: number }[];
  stats?: { count: number }[];
};

function indexById<T extends AlbumNode>(albums: T[]) {
  return new Map(albums.map((a) => [a.id, a]));
}

export function albumChain<T extends AlbumNode>(albums: T[], id: string): T[] {
  const byId = indexById(albums);
  const chain: T[] = [];
  const seen = new Set<string>();
  let current = byId.get(id);
  while (current && !seen.has(current.id)) {
    seen.add(current.id);
    chain.push(current);
    current = current.parent_id ? byId.get(current.parent_id) : undefined;
  }
  return chain.reverse();
}

export function albumAncestors<T extends AlbumNode>(albums: T[], id: string): T[] {
  const chain = albumChain(albums, id);
  return chain.slice(0, -1);
}

export function albumPath<T extends AlbumNode>(albums: T[], id: string): string {
  return albumChain(albums, id)
    .map((a) => a.title)
    .join(" / ");
}

export function albumChildren<T extends AlbumNode>(
  albums: T[],
  parentId: string,
): T[] {
  if (!parentId) {
    const byId = indexById(albums);
    return albums.filter((a) => !a.parent_id || !byId.has(a.parent_id));
  }
  return albums.filter((a) => a.parent_id === parentId);
}

export function albumDescendants<T extends AlbumNode>(
  albums: T[],
  parentId: string,
): Set<string> {
  const result = new Set<string>();
  const queue = [parentId];
  while (queue.length) {
    const current = queue.shift()!;
    for (const child of albums) {
      if (child.parent_id === current && !result.has(child.id)) {
        result.add(child.id);
        queue.push(child.id);
      }
    }
  }
  return result;
}

export function treeOrderAlbums<T extends AlbumNode>(
  albums: T[],
): { album: T; depth: number; path: string }[] {
  const ordered: { album: T; depth: number; path: string }[] = [];
  const visited = new Set<string>();
  function visit(node: T, depth: number, prefix: string) {
    if (visited.has(node.id)) return;
    visited.add(node.id);
    const path = prefix ? prefix + " / " + node.title : node.title;
    ordered.push({ album: node, depth, path });
    for (const child of albumChildren(albums, node.id)) {
      visit(child, depth + 1, path);
    }
  }
  for (const root of albumChildren(albums, "")) {
    visit(root, 0, "");
  }
  return ordered;
}

export function albumStats<T extends AlbumNode>(
  albums: T[],
  id: string,
  seen = new Set<string>(),
): {
  directPhotos: number;
  totalPhotos: number;
  childCount: number;
  cover?: { id: string; rotation: number };
} {
  const node = albums.find((a) => a.id === id);
  if (!node || seen.has(id)) {
    return { directPhotos: 0, totalPhotos: 0, childCount: 0 };
  }
  seen.add(id);
  const directPhotos = node.stats?.[0]?.count ?? 0;
  let totalPhotos = directPhotos;
  let cover = node.cover?.[0];
  const children = albumChildren(albums, id);
  for (const child of children) {
    const childInfo = albumStats(albums, child.id, seen);
    totalPhotos += childInfo.totalPhotos;
    if (!cover && childInfo.cover) cover = childInfo.cover;
  }
  return { directPhotos, totalPhotos, childCount: children.length, cover };
}
