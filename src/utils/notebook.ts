import { safeFinite } from '../physics/mathUtils';

export type LabModuleId = 'muon' | 'spectrometer' | 'solar' | 'biophysics';

export interface SisterLabLink {
  id: 'quantum' | 'astro' | 'applied' | 'computational';
  label: string;
  shortLabel: string;
  url: string;
  description: string;
}

export const SISTER_LABS: SisterLabLink[] = [
  {
    id: 'quantum',
    label: 'Quantum Matter Lab',
    shortLabel: 'Quantum',
    url: 'https://subratsahu3.github.io/quantum-matter-lab/',
    description: 'Quantum mechanics, band structure & condensed matter',
  },
  {
    id: 'astro',
    label: 'Astro & Gravity Lab',
    shortLabel: 'Astro',
    url: 'https://subratsahu3.github.io/astro-gravity-lab/',
    description: 'Astrophysics, orbital dynamics & relativistic gravity',
  },
  {
    id: 'applied',
    label: 'Applied Physics Lab',
    shortLabel: 'Applied',
    url: 'https://subratsahu3.github.io/applied-physics-lab/',
    description: 'Experimental instrumentation & numerical data fitting',
  },
  {
    id: 'computational',
    label: 'Computational Physics Lab',
    shortLabel: 'Computational',
    url: 'https://subratsahu3.github.io/comp-physics-lab/',
    description: 'PDEs, Monte Carlo & scientific computing solvers',
  },
];

export const MODULE_LABELS: Record<LabModuleId, string> = {
  muon: 'Cosmic Ray Muon Detector',
  spectrometer: 'Homebuilt Optical Spectrometer',
  solar: 'Solar Cell Characterization',
  biophysics: 'Biophysics Instrumentation',
};

export interface LabNotebookEntry {
  id: string;
  timestamp: string;
  module: LabModuleId;
  title: string;
  summary: string;
  notes: string;
  parameters: Record<string, string | number | boolean>;
  metrics: Record<string, string | number>;
}

export type LabNotebookDraft = Omit<LabNotebookEntry, 'id' | 'timestamp' | 'notes'> & {
  notes?: string;
};

const STORAGE_KEY = 'applied-physics-lab-notebook-v2';
const MAX_ENTRIES = 100;

export function parseModuleFromSearch(search: string): LabModuleId | null {
  if (!search) return null;
  try {
    const params = new URLSearchParams(search);
    const raw = params.get('module')?.trim().toLowerCase();
    if (!raw) return null;
    if (raw === 'muon' || raw === 'muon-detector') return 'muon';
    if (raw === 'spectrometer' || raw === 'spec' || raw === 'optics') return 'spectrometer';
    if (raw === 'solar' || raw === 'solar-cell' || raw === 'pv') return 'solar';
    if (raw === 'biophysics' || raw === 'bio' || raw === 'hh' || raw === 'tweezers') {
      return 'biophysics';
    }
    return null;
  } catch {
    return null;
  }
}

export function buildModuleDeepLinkUrl(module: LabModuleId): string {
  if (typeof window === 'undefined') return `?module=${module}`;
  const url = new URL(window.location.href);
  url.searchParams.set('module', module);
  return `${url.pathname}?${url.searchParams.toString()}${url.hash}`;
}

function isRecord(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null && !Array.isArray(val);
}

function sanitizeValueMap(val: unknown): Record<string, string | number | boolean> {
  if (!isRecord(val)) return {};
  const out: Record<string, string | number | boolean> = {};
  for (const [k, v] of Object.entries(val)) {
    if (typeof v === 'string' || typeof v === 'boolean') {
      out[k] = v;
    } else if (typeof v === 'number') {
      out[k] = safeFinite(v, 0);
    }
  }
  return out;
}

function sanitizeMetricMap(val: unknown): Record<string, string | number> {
  if (!isRecord(val)) return {};
  const out: Record<string, string | number> = {};
  for (const [k, v] of Object.entries(val)) {
    if (typeof v === 'string') {
      out[k] = v;
    } else if (typeof v === 'number') {
      out[k] = safeFinite(v, 0);
    }
  }
  return out;
}

export function loadNotebookEntries(): LabNotebookEntry[] {
  if (typeof window === 'undefined' || !window.localStorage) return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const valid: LabNotebookEntry[] = [];
    for (const item of parsed) {
      if (!isRecord(item)) continue;
      const mod = item.module;
      if (mod !== 'muon' && mod !== 'spectrometer' && mod !== 'solar' && mod !== 'biophysics') {
        continue;
      }
      valid.push({
        id: typeof item.id === 'string' && item.id ? item.id : `run-${valid.length + 1}`,
        timestamp:
          typeof item.timestamp === 'string' && item.timestamp
            ? item.timestamp
            : new Date().toISOString(),
        module: mod,
        title: typeof item.title === 'string' && item.title ? item.title : MODULE_LABELS[mod],
        summary: typeof item.summary === 'string' ? item.summary : '',
        notes: typeof item.notes === 'string' ? item.notes : '',
        parameters: sanitizeValueMap(item.parameters),
        metrics: sanitizeMetricMap(item.metrics),
      });
    }
    return valid.slice(0, MAX_ENTRIES);
  } catch {
    return [];
  }
}

export function saveNotebookEntries(entries: LabNotebookEntry[]): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(entries.slice(0, MAX_ENTRIES)));
  } catch {
    // Ignore quota or private browsing storage restrictions
  }
}

export function createNotebookEntry(draft: LabNotebookDraft): LabNotebookEntry {
  const rand = Math.random().toString(36).slice(2, 7);
  return {
    id: `run-${Date.now()}-${rand}`,
    timestamp: new Date().toISOString(),
    module: draft.module,
    title: draft.title.trim() || MODULE_LABELS[draft.module],
    summary: draft.summary.trim(),
    notes: (draft.notes ?? '').trim(),
    parameters: sanitizeValueMap(draft.parameters),
    metrics: sanitizeMetricMap(draft.metrics),
  };
}

export interface ComparisonRow {
  key: string;
  kind: 'parameter' | 'metric';
  values: (string | number | boolean | undefined)[];
  differs: boolean;
}

export function compareNotebookEntries(entries: LabNotebookEntry[]): ComparisonRow[] {
  if (entries.length === 0) return [];
  const paramKeys = new Set<string>();
  const metricKeys = new Set<string>();

  for (const e of entries) {
    Object.keys(e.parameters).forEach((k) => paramKeys.add(k));
    Object.keys(e.metrics).forEach((k) => metricKeys.add(k));
  }

  const rows: ComparisonRow[] = [];

  for (const key of metricKeys) {
    const values = entries.map((e) => e.metrics[key]);
    const serialized = values.map((v) => (v === undefined ? '' : String(v)));
    const differs = new Set(serialized).size > 1;
    rows.push({ key, kind: 'metric', values, differs });
  }

  for (const key of paramKeys) {
    const values = entries.map((e) => e.parameters[key]);
    const serialized = values.map((v) => (v === undefined ? '' : String(v)));
    const differs = new Set(serialized).size > 1;
    rows.push({ key, kind: 'parameter', values, differs });
  }

  return rows;
}

export function formatNotebookMarkdownReport(
  entries: LabNotebookEntry[],
  reportTitle = 'Applied & Interdisciplinary Physics Lab — Experimental Report'
): string {
  const lines: string[] = [
    `# ${reportTitle}`,
    '',
    `- **Generated:** ${new Date().toISOString()}`,
    `- **Logged Runs:** ${entries.length}`,
    '',
  ];

  if (entries.length === 0) {
    lines.push('_No experimental runs logged yet._');
    return lines.join('\n');
  }

  entries.forEach((entry, idx) => {
    lines.push(`## ${idx + 1}. ${entry.title}`);
    lines.push('');
    lines.push(`- **Instrument Module:** ${MODULE_LABELS[entry.module]}`);
    lines.push(`- **Timestamp:** ${entry.timestamp}`);
    if (entry.summary) lines.push(`- **Summary:** ${entry.summary}`);
    if (entry.notes) lines.push(`- **Lab Notes:** ${entry.notes}`);
    lines.push('');

    const metricEntries = Object.entries(entry.metrics);
    if (metricEntries.length > 0) {
      lines.push('### Measured Metrics & Fits');
      lines.push('| Quantity | Value |');
      lines.push('| --- | --- |');
      for (const [k, v] of metricEntries) {
        lines.push(`| ${k} | ${v} |`);
      }
      lines.push('');
    }

    const paramEntries = Object.entries(entry.parameters);
    if (paramEntries.length > 0) {
      lines.push('### Instrument Configuration');
      lines.push('| Parameter | Setting |');
      lines.push('| --- | --- |');
      for (const [k, v] of paramEntries) {
        lines.push(`| ${k} | ${v} |`);
      }
      lines.push('');
    }
  });

  if (entries.length >= 2) {
    const sameModule = entries.every((e) => e.module === entries[0].module);
    if (sameModule) {
      const comparison = compareNotebookEntries(entries);
      if (comparison.length > 0) {
        lines.push('## Cross-Run Comparison Matrix');
        lines.push('');
        const header = `| Field | Type | ${entries.map((e, i) => `Run ${i + 1}: ${e.title}`).join(' | ')} |`;
        const sep = `| --- | --- | ${entries.map(() => '---').join(' | ')} |`;
        lines.push(header, sep);
        for (const row of comparison) {
          const vals = row.values.map((v) => (v === undefined ? '—' : String(v))).join(' | ');
          lines.push(`| ${row.key} | ${row.kind} | ${vals} |`);
        }
        lines.push('');
      }
    }
  }

  return lines.join('\n');
}
