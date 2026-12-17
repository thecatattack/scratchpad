import {
  AggregatedPart,
  MAIN_BOM_SUBASSEMBLY_ID,
  Part,
  PartPriority,
  PartStatus,
  Project,
  StoredFileRef,
  Subassembly,
} from '../types';

import { toMillis } from './dateFormat';

export function getPartDrawingPdfs(
  part?: Pick<Part, 'drawingPdf' | 'drawingPdfs'> | null
): StoredFileRef[] {
  if (!part) return [];
  const raw: StoredFileRef[] = [
    ...(Array.isArray(part.drawingPdfs) ? part.drawingPdfs : []),
    ...(part.drawingPdf ? [part.drawingPdf] : []),
  ];
  const seen = new Set<string>();
  const deduped: StoredFileRef[] = [];
  for (const f of raw) {
    if (!f) continue;
    const key = f.storagePath || f.url || `${f.name}_${f.size}`;
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(f);
  }
  return deduped;
}

export function getMainBomName(project?: Project | null): string {
  return project?.mainBomName?.trim() || 'Main BOM';
}

export function getMainBomNumber(project?: Project | null): string {
  return project?.mainBomNumber?.trim() || '';
}

export function formatMainBomLabel(project?: Project | null): string {
  const name = getMainBomName(project);
  const num = getMainBomNumber(project);
  return num ? `${num} · ${name}` : name;
}

export function formatAssemblyLabel(
  subId: string,
  subassemblies: Subassembly[],
  project?: Project | null
): string {
  if (subId === 'main' || subId === MAIN_BOM_SUBASSEMBLY_ID) {
    return formatMainBomLabel(project);
  }
  const sub = subassemblies.find((s) => s.id === subId);
  if (!sub) return subId;
  return sub.assemblyNumber ? `${sub.assemblyNumber} · ${sub.name}` : sub.name;
}

export interface SubassemblyTreeItem {
  subassembly: Subassembly;
  depth: number;
  parentId: string;
  childrenIds: string[];
}

export function getEffectiveParentId(
  sub: Subassembly,
  subMap: Map<string, Subassembly>
): string {
  const raw = (sub.parentSubassemblyId || '').trim();
  if (!raw || raw === sub.id || !subMap.has(raw)) return '';
  return raw;
}

export function buildSubassemblyTreeList(
  subassemblies: Subassembly[]
): SubassemblyTreeItem[] {
  const subMap = new Map(subassemblies.map((s) => [s.id, s]));
  const childrenMap = new Map<string, Subassembly[]>();

  for (const sub of subassemblies) {
    const pid = getEffectiveParentId(sub, subMap);
    const list = childrenMap.get(pid);
    if (list) {
      list.push(sub);
    } else {
      childrenMap.set(pid, [sub]);
    }
  }

  for (const list of childrenMap.values()) {
    list.sort((a, b) => a.assemblyNumber.localeCompare(b.assemblyNumber));
  }

  const out: SubassemblyTreeItem[] = [];
  const visited = new Set<string>();

  const visit = (parentId: string, depth: number) => {
    const children = childrenMap.get(parentId) || [];
    for (const sub of children) {
      if (visited.has(sub.id)) continue;
      visited.add(sub.id);
      const grandChildren = (childrenMap.get(sub.id) || []).map((c) => c.id);
      out.push({
        subassembly: sub,
        depth,
        parentId,
        childrenIds: grandChildren,
      });
      visit(sub.id, depth + 1);
    }
  };

  visit('', 0);

  // Cycle safety fallback: if any cyclic subassemblies remain unvisited, append at root
  for (const sub of subassemblies) {
    if (!visited.has(sub.id)) {
      visited.add(sub.id);
      const grandChildren = (childrenMap.get(sub.id) || []).map((c) => c.id);
      out.push({
        subassembly: sub,
        depth: 0,
        parentId: '',
        childrenIds: grandChildren,
      });
      visit(sub.id, 1);
    }
  }

  return out;
}

export function getDescendantSubassemblyIds(
  rootSubId: string,
  subassemblies: Subassembly[]
): string[] {
  if (rootSubId === 'main' || rootSubId === MAIN_BOM_SUBASSEMBLY_ID) {
    return [MAIN_BOM_SUBASSEMBLY_ID, ...subassemblies.map((s) => s.id)];
  }
  const subMap = new Map(subassemblies.map((s) => [s.id, s]));
  const visited = new Set<string>();
  const queue: string[] = [rootSubId];
  const result: string[] = [];

  while (queue.length > 0) {
    const cur = queue.shift()!;
    if (visited.has(cur)) continue;
    visited.add(cur);
    result.push(cur);
    for (const sub of subassemblies) {
      if (getEffectiveParentId(sub, subMap) === cur && !visited.has(sub.id)) {
        queue.push(sub.id);
      }
    }
  }

  return result;
}

export function getSubassemblyBreadcrumb(
  subId: string,
  subassemblies: Subassembly[]
): Subassembly[] {
  const subMap = new Map(subassemblies.map((s) => [s.id, s]));
  const chain: Subassembly[] = [];
  const visited = new Set<string>();
  let curId = subId;

  while (curId && !visited.has(curId)) {
    const sub = subMap.get(curId);
    if (!sub) break;
    visited.add(curId);
    chain.unshift(sub);
    curId = getEffectiveParentId(sub, subMap);
  }

  return chain;
}

const PRIORITY_RANK: Record<PartPriority, number> = {
  'Low Priority': 1,
  'Regular Priority': 2,
  'High Priority': 3,
  'Critical Priority': 4,
};

function combineStatus(statuses: PartStatus[]): PartStatus {
  if (statuses.length === 0) return 'Not Started';
  const unique = Array.from(new Set(statuses));
  if (unique.length === 1) return unique[0];
  if (unique.includes('Denied')) return 'Denied';
  if (unique.includes('In-Progress')) return 'In-Progress';
  if (unique.includes('Shipping')) return 'Shipping';
  if (unique.includes('Ready for Machine')) return 'Ready for Machine';
  if (unique.includes('Needs CAM')) return 'Needs CAM';
  if (unique.includes('Needs Drawing')) return 'Needs Drawing';
  if (unique.includes('Requested')) return 'Requested';
  if (unique.includes('Obtained') && unique.includes('Not Started')) return 'In-Progress';
  return unique[0];
}

function combinePriority(priorities: PartPriority[]): PartPriority {
  if (priorities.length === 0) return 'Regular Priority';
  return priorities.reduce((highest, current) =>
    PRIORITY_RANK[current] > PRIORITY_RANK[highest] ? current : highest
  );
}

function dedupeFiles(files: StoredFileRef[]): StoredFileRef[] {
  const seen = new Set<string>();
  const result: StoredFileRef[] = [];
  for (const f of files) {
    const key = f.storagePath || f.url || `${f.name}-${f.size}`;
    if (!seen.has(key)) {
      seen.add(key);
      result.push(f);
    }
  }
  return result;
}

export function buildSubassemblyViewParts(
  parts: Part[],
  subassembly: Subassembly | null,
  project?: Project | null
): AggregatedPart[] {
  const mainName = getMainBomName(project);
  const mainNum = getMainBomNumber(project);
  return parts.map((p) => {
    const isMainPart = !subassembly || p.subassemblyId === MAIN_BOM_SUBASSEMBLY_ID;
    return {
      ...p,
      isAggregated: false,
      sourceParts: [
        {
          subassemblyId: isMainPart ? MAIN_BOM_SUBASSEMBLY_ID : subassembly.id,
          subassemblyName: isMainPart ? mainName : subassembly.name,
          assemblyNumber: isMainPart ? mainNum : subassembly.assemblyNumber,
          part: p,
        },
      ],
    };
  });
}

function aggregatePartsList(
  parts: Part[],
  subassemblies: Subassembly[],
  project?: Project | null
): AggregatedPart[] {
  const subMap = new Map(subassemblies.map((s) => [s.id, s]));
  const mainName = getMainBomName(project);
  const mainNumber = getMainBomNumber(project);
  const groups = new Map<string, Part[]>();

  for (const part of parts) {
    const key = part.identicalGroupId
      ? `group:${part.identicalGroupId}`
      : `pn:${part.partNumber.trim().toLowerCase()}::${part.type}::${part.source}`;
    const existing = groups.get(key);
    if (existing) {
      existing.push(part);
    } else {
      groups.set(key, [part]);
    }
  }

  const aggregated: AggregatedPart[] = [];

  for (const group of groups.values()) {
    group.sort(
      (a, b) =>
        (a.sortOrder ?? 0) - (b.sortOrder ?? 0) ||
        a.partNumber.localeCompare(b.partNumber)
    );
    const primary = group[0];
    const sourceParts = group.map((p) => {
      if (p.subassemblyId === MAIN_BOM_SUBASSEMBLY_ID) {
        return {
          subassemblyId: MAIN_BOM_SUBASSEMBLY_ID,
          subassemblyName: mainName,
          assemblyNumber: mainNumber,
          part: p,
        };
      }
      const sub = subMap.get(p.subassemblyId);
      return {
        subassemblyId: p.subassemblyId,
        subassemblyName: sub?.name ?? 'Subassembly',
        assemblyNumber: sub?.assemblyNumber ?? '',
        part: p,
      };
    });

    const totalQty = group.reduce((sum, p) => sum + (p.quantity || 0), 0);
    const totalSparesReq = group.reduce((sum, p) => sum + (p.sparesRequested || 0), 0);
    const totalSparesCount = group.reduce((sum, p) => sum + (p.sparesCount || 0), 0);
    const totalMachined = group.reduce((sum, p) => sum + (p.totalMachined || 0), 0);
    const totalOrdered = group.reduce((sum, p) => sum + (p.totalOrdered || 0), 0);

    const machines = Array.from(new Set(group.flatMap((p) => p.machines || [])));
    const machinesUsed = Array.from(new Set(group.flatMap((p) => p.machinesUsed || [])));
    const attachedFiles = dedupeFiles(group.flatMap((p) => p.attachedFiles || []));
    const drawingPdfs = dedupeFiles(group.flatMap((p) => getPartDrawingPdfs(p)));
    const drawingPdf = drawingPdfs[0] ?? null;
    const pictureUrl = group.find((p) => p.pictureUrl)?.pictureUrl ?? '';
    const notes = Array.from(
      new Set(group.map((p) => p.notes?.trim()).filter(Boolean))
    ).join('\n---\n');
    const machiningNotes = Array.from(
      new Set(group.map((p) => p.machiningNotes?.trim()).filter(Boolean))
    ).join('\n---\n');
    const assignedMachinist = Array.from(
      new Set(group.map((p) => p.assignedMachinist?.trim()).filter(Boolean))
    ).join(', ');
    const revision = Array.from(
      new Set(group.map((p) => p.revision?.trim()).filter(Boolean))
    ).join(', ');
    const vendorLink = group.find((p) => p.vendorLink)?.vendorLink ?? '';
    const priceEntry = group.find(
      (p) => typeof p.price === 'number' && Number.isFinite(p.price)
    );
    const price = priceEntry ? priceEntry.price ?? null : null;

    const earliestCreated = group.reduce((earliest, p) => {
      const eMs = toMillis(earliest.createdAt);
      const pMs = toMillis(p.createdAt);
      if (!eMs) return p;
      if (pMs && pMs < eMs) return p;
      return earliest;
    }, primary);

    const latestUpdated = group.reduce((latest, p) => {
      const lMs = toMillis(latest.updatedAt);
      const pMs = toMillis(p.updatedAt);
      return pMs >= lMs ? p : latest;
    }, primary);

    const requestedGroup = group.filter(
      (p) => Boolean(p.requestedAt) || Boolean(p.requestedByName) || Boolean(p.requestedBy)
    );
    const latestRequested =
      requestedGroup.length > 0
        ? requestedGroup.reduce((latest, p) =>
            toMillis(p.requestedAt) >= toMillis(latest.requestedAt) ? p : latest
          )
        : null;

    aggregated.push({
      ...primary,
      revision,
      quantity: totalQty,
      sparesRequested: totalSparesReq,
      sparesCount: totalSparesCount,
      totalMachined,
      totalOrdered,
      machines,
      machinesUsed,
      attachedFiles,
      drawingPdf,
      drawingPdfs,
      pictureUrl,
      notes,
      machiningNotes,
      assignedMachinist,
      vendorLink,
      price,
      createdBy: earliestCreated.createdBy,
      createdByName: earliestCreated.createdByName,
      createdAt: earliestCreated.createdAt,
      updatedBy: latestUpdated.updatedBy,
      updatedByName: latestUpdated.updatedByName,
      updatedAt: latestUpdated.updatedAt,
      requestedBy: latestRequested?.requestedBy || '',
      requestedByName: latestRequested?.requestedByName || '',
      requestedAt: latestRequested?.requestedAt ?? null,
      sortOrder: Math.min(...group.map((p) => p.sortOrder ?? 0)),
      status: combineStatus(group.map((p) => p.status)),
      priority: combinePriority(group.map((p) => p.priority)),
      costsMoney: group.some((p) => p.costsMoney),
      isAggregated: group.length > 1,
      sourceParts,
    });
  }

  return aggregated.sort(
    (a, b) =>
      (a.sortOrder ?? 0) - (b.sortOrder ?? 0) ||
      a.partNumber.localeCompare(b.partNumber)
  );
}

export function buildFlattenedScopeParts(
  allParts: Part[],
  subassemblies: Subassembly[],
  scopeSubId: 'main' | string,
  project?: Project | null
): AggregatedPart[] {
  if (scopeSubId === 'main' || scopeSubId === MAIN_BOM_SUBASSEMBLY_ID) {
    return aggregatePartsList(allParts, subassemblies, project);
  }
  const descendantIds = new Set(
    getDescendantSubassemblyIds(scopeSubId, subassemblies)
  );
  const scoped = allParts.filter((p) => descendantIds.has(p.subassemblyId));
  return aggregatePartsList(scoped, subassemblies, project);
}

export function buildFlattenedMainParts(
  allParts: Part[],
  subassemblies: Subassembly[],
  project?: Project | null
): AggregatedPart[] {
  return buildFlattenedScopeParts(allParts, subassemblies, 'main', project);
}

export interface StructuredBomNode {
  id: string;
  isMain: boolean;
  name: string;
  assemblyNumber: string;
  description: string;
  drawingPdfs: StoredFileRef[];
  depth: number;
  subassembly: Subassembly | null;
  directParts: AggregatedPart[];
  children: StructuredBomNode[];
}

export function buildStructuredBomTree(
  partsBySub: Record<string, Part[]>,
  subassemblies: Subassembly[],
  rootSubId: 'main' | string,
  project?: Project | null
): StructuredBomNode | null {
  const subMap = new Map(subassemblies.map((s) => [s.id, s]));
  const childrenMap = new Map<string, Subassembly[]>();
  for (const sub of subassemblies) {
    const pid = getEffectiveParentId(sub, subMap);
    const arr = childrenMap.get(pid);
    if (arr) {
      arr.push(sub);
    } else {
      childrenMap.set(pid, [sub]);
    }
  }
  for (const list of childrenMap.values()) {
    list.sort((a, b) => a.assemblyNumber.localeCompare(b.assemblyNumber));
  }

  const visited = new Set<string>();

  const buildChildNode = (
    sub: Subassembly,
    depth: number
  ): StructuredBomNode => {
    visited.add(sub.id);
    const direct = buildSubassemblyViewParts(
      partsBySub[sub.id] || [],
      sub,
      project
    ).sort(
      (a, b) =>
        (a.sortOrder ?? 0) - (b.sortOrder ?? 0) ||
        a.partNumber.localeCompare(b.partNumber)
    );
    const childSubs = (childrenMap.get(sub.id) || []).filter(
      (c) => !visited.has(c.id)
    );
    return {
      id: sub.id,
      isMain: false,
      name: sub.name,
      assemblyNumber: sub.assemblyNumber,
      description: sub.description?.trim() || '',
      drawingPdfs: sub.drawingPdfs || [],
      depth,
      subassembly: sub,
      directParts: direct,
      children: childSubs.map((c) => buildChildNode(c, depth + 1)),
    };
  };

  if (rootSubId === 'main' || rootSubId === MAIN_BOM_SUBASSEMBLY_ID) {
    const direct = buildSubassemblyViewParts(
      partsBySub[MAIN_BOM_SUBASSEMBLY_ID] || [],
      null,
      project
    ).sort(
      (a, b) =>
        (a.sortOrder ?? 0) - (b.sortOrder ?? 0) ||
        a.partNumber.localeCompare(b.partNumber)
    );
    const topSubs = childrenMap.get('') || [];
    const childNodes = topSubs.map((c) => buildChildNode(c, 1));
    return {
      id: MAIN_BOM_SUBASSEMBLY_ID,
      isMain: true,
      name: getMainBomName(project),
      assemblyNumber: getMainBomNumber(project),
      description: project?.mainBomDescription?.trim() || '',
      drawingPdfs: project?.mainBomDrawingPdfs || [],
      depth: 0,
      subassembly: null,
      directParts: direct,
      children: childNodes,
    };
  }

  const target = subMap.get(rootSubId);
  if (!target) return null;
  return buildChildNode(target, 0);
}
