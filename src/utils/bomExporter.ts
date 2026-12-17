import {
  AggregatedPart,
  BomHierarchyMode,
  MAIN_BOM_SUBASSEMBLY_ID,
  Project,
  ProjectTab,
} from '../types';
import {
  StructuredBomNode,
  formatAssemblyLabel,
  formatMainBomLabel,
} from './bomAggregator';
import { Subassembly } from '../types';

export interface BomExportTable {
  headers: string[];
  rows: string[][];
}

function sanitizeFormulaPrefix(raw: string): string {
  const trimmedStart = raw.replace(/^[\s\u00A0]+/, '');
  if (trimmedStart.length > 0 && /^[=+\-@\t\r]/.test(trimmedStart)) {
    return `'${raw}`;
  }
  return raw;
}

export function sanitizeCsvCell(value: unknown): string {
  const str = value === null || value === undefined ? '' : String(value);
  const safe = sanitizeFormulaPrefix(str);
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function sanitizeTsvCell(value: unknown): string {
  const str = value === null || value === undefined ? '' : String(value);
  const singleLine = str.replace(/[\t\r\n]+/g, ' ').trim();
  return sanitizeFormulaPrefix(singleLine);
}

function formatCurrencyCell(price: number | null | undefined): string {
  if (typeof price !== 'number' || !Number.isFinite(price)) return '';
  return `$${price.toFixed(2)}`;
}

function formatMaterialOrVendor(p: AggregatedPart): string {
  if (p.type === 'COTS') {
    return p.vendor || '';
  }
  if (p.materialCategory === 'Stock Material') {
    const parts: string[] = [];
    if (p.materialName) parts.push(p.materialName);
    if (p.stockShape) parts.push(p.stockShape);
    const dims = p.dimensions || {};
    const dimEntries = [
      dims.length ? `L:${dims.length}` : '',
      dims.width ? `W:${dims.width}` : '',
      dims.height ? `H:${dims.height}` : '',
      dims.thickness ? `T:${dims.thickness}` : '',
      dims.innerDiameter ? `ID:${dims.innerDiameter}` : '',
      dims.outerDiameter ? `OD:${dims.outerDiameter}` : '',
    ].filter(Boolean);
    if (dimEntries.length > 0) {
      parts.push(`(${dimEntries.join(' × ')})`);
    }
    return parts.join(' ');
  }
  return p.materialName || '';
}

function formatDimensions(p: AggregatedPart): string {
  const dims = p.dimensions || {};
  return [
    dims.length ? `L:${dims.length}` : '',
    dims.width ? `W:${dims.width}` : '',
    dims.height ? `H:${dims.height}` : '',
    dims.thickness ? `T:${dims.thickness}` : '',
    dims.innerDiameter ? `ID:${dims.innerDiameter}` : '',
    dims.outerDiameter ? `OD:${dims.outerDiameter}` : '',
  ]
    .filter(Boolean)
    .join(' x ');
}

function formatSubassemblyNames(p: AggregatedPart): string {
  const labels = Array.from(
    new Set(
      p.sourceParts.map((ref) =>
        ref.assemblyNumber
          ? `${ref.subassemblyName} · ${ref.assemblyNumber}`
          : ref.subassemblyName
      )
    )
  );
  return labels.join('; ');
}

function getHeadersForTab(
  tab: ProjectTab,
  includeStructuredCols: boolean,
  includeSubassemblyCol: boolean
): string[] {
  const prefix = includeStructuredCols
    ? ['Assembly', 'Level', 'Part Name']
    : includeSubassemblyCol
    ? ['Part Name', 'Subassembly']
    : ['Part Name'];

  switch (tab) {
    case 'in-house':
      return [
        ...prefix,
        'Part Number',
        'Rev',
        'Qty',
        'Spares Req',
        'Material',
        'Stock Shape',
        'Dimensions',
        'Machines',
        'Priority',
        'Status',
        'Assigned Machinist',
        'Total Machined',
        'Notes',
      ];
    case 'purchased':
      return [
        ...prefix,
        'Part Number',
        'Qty',
        'Spares Req',
        'Source',
        'Vendor',
        'Unit Price',
        'Total Ordered',
        'Priority',
        'Status',
        'Vendor Link',
        'Notes',
      ];
    case 'outsourced':
      return [
        ...prefix,
        'Part Number',
        'Rev',
        'Qty',
        'Spares Req',
        'Material',
        'Pathway / Manufacturer',
        'Costs Money',
        'Unit Price',
        'Priority',
        'Status',
        'Notes',
      ];
    case 'spares':
      return [
        ...prefix,
        'Part Number',
        'Rev',
        'Qty of Spares',
        'Spares Req',
        'Type',
        'Source',
        'Material / Vendor',
        'Status',
        'Notes',
      ];
    case 'bom':
    default:
      return [
        ...prefix,
        'Part Number',
        'Rev',
        'Qty',
        'Spares Req',
        'Spares On Hand',
        'Type',
        'Source',
        'Material / Vendor',
        'Manufacturer',
        'Unit Price',
        'Priority',
        'Status',
        'Machines',
        'Vendor Link',
        'Notes',
      ];
  }
}

function buildRowCellsForPart(
  p: AggregatedPart,
  tab: ProjectTab,
  structuredInfo: { assemblyLabel: string; depth: number } | null,
  includeSubassemblyCol: boolean
): string[] {
  const prefix = structuredInfo
    ? [structuredInfo.assemblyLabel, String(structuredInfo.depth), p.name]
    : includeSubassemblyCol
    ? [p.name, formatSubassemblyNames(p)]
    : [p.name];

  switch (tab) {
    case 'in-house':
      return [
        ...prefix,
        p.partNumber,
        p.revision || '',
        String(p.quantity),
        String(p.sparesRequested || 0),
        p.materialName || '',
        p.stockShape || '',
        formatDimensions(p),
        (p.machines || []).join(', '),
        p.priority,
        p.status,
        p.assignedMachinist || '',
        String(p.totalMachined || 0),
        p.notes || '',
      ];
    case 'purchased':
      return [
        ...prefix,
        p.partNumber,
        String(p.quantity),
        String(p.sparesRequested || 0),
        p.source,
        p.vendor || '',
        formatCurrencyCell(p.price),
        String(p.totalOrdered || 0),
        p.priority,
        p.status,
        p.vendorLink || '',
        p.notes || '',
      ];
    case 'outsourced':
      return [
        ...prefix,
        p.partNumber,
        p.revision || '',
        String(p.quantity),
        String(p.sparesRequested || 0),
        p.materialName || '',
        p.manufacturer || '',
        p.costsMoney ? 'Yes' : 'No',
        formatCurrencyCell(p.price),
        p.priority,
        p.status,
        p.notes || '',
      ];
    case 'spares':
      return [
        ...prefix,
        p.partNumber,
        p.type === 'Custom' ? p.revision || '' : '',
        String(p.sparesCount || 0),
        String(p.sparesRequested || 0),
        p.type,
        p.source,
        formatMaterialOrVendor(p),
        p.status,
        p.notes || '',
      ];
    case 'bom':
    default:
      return [
        ...prefix,
        p.partNumber,
        p.type === 'Custom' ? p.revision || '' : '',
        String(p.quantity),
        String(p.sparesRequested || 0),
        String(p.sparesCount || 0),
        p.type,
        p.source,
        formatMaterialOrVendor(p),
        p.manufacturer || '',
        formatCurrencyCell(p.price),
        p.priority,
        p.status,
        (p.machines || []).join(', '),
        p.vendorLink || '',
        p.notes || '',
      ];
  }
}

export function buildBomExportTable(params: {
  tab: ProjectTab;
  bomMode: BomHierarchyMode;
  flattenedParts: AggregatedPart[];
  structuredRoot: StructuredBomNode | null;
  partMatchesFilter?: (part: AggregatedPart) => boolean;
  includeSubassemblyCol: boolean;
}): BomExportTable {
  const {
    tab,
    bomMode,
    flattenedParts,
    structuredRoot,
    partMatchesFilter,
    includeSubassemblyCol,
  } = params;

  const isStructured = bomMode === 'structured' && structuredRoot !== null;
  const headers = getHeadersForTab(tab, isStructured, includeSubassemblyCol);
  const rows: string[][] = [];

  if (isStructured && structuredRoot) {
    const walk = (node: StructuredBomNode) => {
      const assemblyLabel = node.assemblyNumber
        ? `${node.name} · ${node.assemblyNumber}`
        : node.name;
      for (const p of node.directParts) {
        if (partMatchesFilter && !partMatchesFilter(p)) continue;
        rows.push(
          buildRowCellsForPart(
            p,
            tab,
            { assemblyLabel, depth: node.depth },
            false
          )
        );
      }
      for (const child of node.children) {
        walk(child);
      }
    };
    walk(structuredRoot);
  } else {
    for (const p of flattenedParts) {
      if (partMatchesFilter && !partMatchesFilter(p)) continue;
      rows.push(buildRowCellsForPart(p, tab, null, includeSubassemblyCol));
    }
  }

  return { headers, rows };
}

export function serializeBomCsv(table: BomExportTable): string {
  const headerLine = table.headers.map(sanitizeCsvCell).join(',');
  const dataLines = table.rows.map((r) => r.map(sanitizeCsvCell).join(','));
  return `\uFEFF${[headerLine, ...dataLines].join('\r\n')}`;
}

export function serializeBomTsv(table: BomExportTable): string {
  const headerLine = table.headers.map(sanitizeTsvCell).join('\t');
  const dataLines = table.rows.map((r) => r.map(sanitizeTsvCell).join('\t'));
  return [headerLine, ...dataLines].join('\n');
}

function slugifyFileSegment(raw: string): string {
  return raw
    .trim()
    .replace(/[^\w\-.]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 50);
}

export function buildBomExportFilename(params: {
  project: Project;
  selectedSubId: 'main' | string;
  subassemblies: Subassembly[];
  tab: ProjectTab;
  bomMode: BomHierarchyMode;
  fullScope?: boolean;
}): string {
  const { project, selectedSubId, subassemblies, tab, bomMode, fullScope } =
    params;
  const projectSlug = slugifyFileSegment(project.name) || 'Project';
  const scopeLabel =
    selectedSubId === 'main' || selectedSubId === MAIN_BOM_SUBASSEMBLY_ID
      ? formatMainBomLabel(project)
      : formatAssemblyLabel(selectedSubId, subassemblies, project);
  const scopeSlug = slugifyFileSegment(scopeLabel) || 'BOM';
  const tabLabelMap: Record<ProjectTab, string> = {
    bom: 'BOM_Table',
    'in-house': 'In_House_Parts',
    purchased: 'Purchased_Parts',
    outsourced: 'Outsourced_Parts',
    spares: 'Spare_Parts',
  };
  const viewSlug = fullScope ? 'Full_BOM' : tabLabelMap[tab];
  const modeSlug = bomMode === 'structured' ? 'Structured' : 'Flattened';
  const dateStamp = new Date().toISOString().slice(0, 10);
  return `${projectSlug}_${scopeSlug}_${viewSlug}_${modeSlug}_${dateStamp}.csv`;
}

export function triggerCsvDownload(filename: string, csvContent: string): void {
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1500);
}
