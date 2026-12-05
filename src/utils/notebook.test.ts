import { describe, expect, it } from 'vitest';
import {
  compareNotebookEntries,
  createNotebookEntry,
  formatNotebookMarkdownReport,
  parseModuleFromSearch,
} from './notebook';

describe('lab notebook & deep-link utilities', () => {
  it('parses ?module= deep-link query parameters safely', () => {
    expect(parseModuleFromSearch('?module=muon')).toBe('muon');
    expect(parseModuleFromSearch('?module=spectrometer')).toBe('spectrometer');
    expect(parseModuleFromSearch('?module=solar')).toBe('solar');
    expect(parseModuleFromSearch('?module=biophysics')).toBe('biophysics');
    expect(parseModuleFromSearch('?foo=bar&module=spec')).toBe('spectrometer');
    expect(parseModuleFromSearch('?module=unknown')).toBeNull();
    expect(parseModuleFromSearch('')).toBeNull();
  });

  it('creates entries, compares runs, and exports a structured Markdown lab report', () => {
    const run1 = createNotebookEntry({
      module: 'solar',
      title: 'Si 1000 W/m2',
      summary: 'STC baseline',
      parameters: { irradianceWm2: 1000, material: 'Mono-Si' },
      metrics: { 'Efficiency (%)': '19.50', 'V_oc (V)': '0.6400' },
    });
    const run2 = createNotebookEntry({
      module: 'solar',
      title: 'Si 500 W/m2',
      summary: 'Half-sun sweep',
      parameters: { irradianceWm2: 500, material: 'Mono-Si' },
      metrics: { 'Efficiency (%)': '18.90', 'V_oc (V)': '0.6180' },
    });

    const comparison = compareNotebookEntries([run1, run2]);
    const irrRow = comparison.find((r) => r.key === 'irradianceWm2');
    const matRow = comparison.find((r) => r.key === 'material');
    expect(irrRow?.differs).toBe(true);
    expect(matRow?.differs).toBe(false);

    const md = formatNotebookMarkdownReport([run1, run2]);
    expect(md).toContain('# Applied & Interdisciplinary Physics Lab');
    expect(md).toContain('Si 1000 W/m2');
    expect(md).toContain('Cross-Run Comparison Matrix');
  });
});
