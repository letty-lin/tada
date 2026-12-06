export function normalizeTags(tags) {
  const result=[];
  for(const tag of tags.map(t=>t.trim()).filter(Boolean))if(!result.some(t=>t.toLowerCase()===tag.toLowerCase()))result.push(tag);
  return result;
}
export function mergePhotos(existing,incoming) {
  const map=new Map(existing.map(p=>[p.id,p]));
  for(const p of incoming)map.set(p.id,{...p,tags:map.get(p.id)?.tags||[]});
  return [...map.values()];
}
export function getSourceViews(sources,collapsed=new Set()) {
  const roots=new Set(sources.map(s=>s.id)),seen=new Set();
  return sources.flatMap(s=>[s,...(collapsed.has(s.id)?[]:s.children||[]).filter(c=>!roots.has(c.id)).map(c=>({...c,child:true}))]).filter(s=>{
    if(seen.has(s.id))return false;
    seen.add(s.id);return true;
  });
}

export function sortGalleryPhotos(photos, sort, filename, useDates = true) {
  if (useDates) photos.sort((a, b) => (b.modifiedTime || '').localeCompare(a.modifiedTime || ''));
  if (sort === 'name') return photos.sort((a, b) => filename(a).localeCompare(filename(b)));
  return sort === 'oldest' ? photos.reverse() : photos;
}

export function getFolderTree(sources, expanded) {
  const roots = new Set(sources.map(source => source.id));
  const seen = new Set();
  const rows = [];
  for (const source of sources) {
    const children = source.children || [];
    const idsByPath = new Map([[source.path || source.name, source.id], ...children.map(folder => [folder.path, folder.id])]);
    const knownIds = new Set([source.id, ...children.map(folder => folder.id)]);
    const branches = new Map();
    for (const folder of children) {
      if (roots.has(folder.id)) continue;
      const path = folder.path || '';
      const separator = path.lastIndexOf(' / ');
      const inferredParent = separator < 0 ? null : idsByPath.get(path.slice(0, separator));
      const parent = folder.parentId || inferredParent;
      const parentId = knownIds.has(parent) && parent !== folder.id ? parent : source.id;
      if (!branches.has(parentId)) branches.set(parentId, []);
      branches.get(parentId).push(folder);
    }
    function visit(folder, depth) {
      if (seen.has(folder.id)) return;
      seen.add(folder.id);
      const nested = branches.get(folder.id) || [];
      rows.push({...folder, depth, hasChildren:nested.length > 0});
      if (expanded.has(folder.id)) nested.forEach(child => visit(child, depth + 1));
    }
    visit(source, 0);
  }
  return rows;
}
