import { describe, expect, it } from 'vitest';
import {
  compareSolarMaterials,
  computeShockleyOperatingParams,
  computeShockleyQueisserCurve,
  computeShockleyQueisserLimit,
  DEFAULT_SOLAR_PARAMS,
  exportSolarCsv,
  extractSolarKpisFromSweep,
  importSolarCsv,
  simulateIrradianceFamily,
  simulateSolarCell,
  solveShockleyCurrent,
} from './solarCell';
import { safeExp } from './mathUtils';

describe('solarCell Shockley Newton-Raphson solver', () => {
  it('satisfies the implicit Shockley diode equation to < 1e-8 A residual', () => {
    const { iphA, i0A, vtV, n, rs, rsh } = computeShockleyOperatingParams(DEFAULT_SOLAR_PARAMS);
    for (const V of [0, 0.25, 0.5, 0.62, 0.7]) {
      const I = solveShockleyCurrent(V, iphA, i0A, vtV, n, rs, rsh);
      const residual =
        iphA - i0A * (safeExp((V + I * rs) / (n * vtV)) - 1) - (V + I * rs) / rsh - I;
      expect(Math.abs(residual)).toBeLessThan(1e-8);
    }
  });

  it('reproduces Voc, Isc, Fill Factor, and efficiency conservation', () => {
    const res = simulateSolarCell(DEFAULT_SOLAR_PARAMS, 200);
    const { kpis } = res;

    // Monocrystalline Si 100 cm^2 at 1000 W/m^2 (10 W incident)
    expect(kpis.iscA).toBeGreaterThan(3.8);
    expect(kpis.iscA).toBeLessThan(4.2);
    expect(kpis.vocV).toBeGreaterThan(0.58);
    expect(kpis.vocV).toBeLessThan(0.75);

    // FF = Pmax / (Voc * Isc) conservation
    expect(kpis.fillFactor).toBeCloseTo(kpis.pMaxW / (kpis.vocV * kpis.iscA), 4);
    expect(kpis.fillFactor).toBeGreaterThan(0.7);
    expect(kpis.fillFactor).toBeLessThan(0.88);

    // eta = Pmax / (G * Area_m2) * 100%
    const pIn = DEFAULT_SOLAR_PARAMS.irradianceWm2 * (DEFAULT_SOLAR_PARAMS.areaCm2 * 1e-4);
    expect(kpis.efficiencyPct).toBeCloseTo((kpis.pMaxW / pIn) * 100, 4);
  });

  it('shows physical degradation under increased series resistance and reduced irradiance', () => {
    const baseline = simulateSolarCell(DEFAULT_SOLAR_PARAMS);
    const highRs = simulateSolarCell({ ...DEFAULT_SOLAR_PARAMS, rsOhm: 0.12 });
    const halfSun = simulateSolarCell({ ...DEFAULT_SOLAR_PARAMS, irradianceWm2: 500 });

    expect(highRs.kpis.fillFactor).toBeLessThan(baseline.kpis.fillFactor);
    expect(highRs.kpis.pMaxW).toBeLessThan(baseline.kpis.pMaxW);
    expect(halfSun.kpis.iscA).toBeCloseTo(baseline.kpis.iscA * 0.5, 1);
    expect(halfSun.kpis.vocV).toBeLessThan(baseline.kpis.vocV);
  });

  it('roundtrips CSV sweep and extracts matching KPIs', () => {
    const sim = simulateSolarCell({ ...DEFAULT_SOLAR_PARAMS, material: 'perovskite' }, 160);
    const csv = exportSolarCsv(sim.points);
    const imported = importSolarCsv(csv);
    const kpis = extractSolarKpisFromSweep(
      imported,
      DEFAULT_SOLAR_PARAMS.irradianceWm2,
      DEFAULT_SOLAR_PARAMS.areaCm2
    );
    expect(kpis.vocV).toBeCloseTo(sim.kpis.vocV, 3);
    expect(kpis.iscA).toBeCloseTo(sim.kpis.iscA, 3);
    expect(kpis.pMaxW).toBeCloseTo(sim.kpis.pMaxW, 3);
  });

  it('computes Shockley-Queisser detailed balance limit peaking near Eg ~ 1.34 eV (~33%)', () => {
    const sqPeak = computeShockleyQueisserLimit(1.34, 298.15);
    expect(sqPeak.sqEfficiencyPct).toBeGreaterThan(31.0);
    expect(sqPeak.sqEfficiencyPct).toBeLessThan(35.0);

    const curve = computeShockleyQueisserCurve(0.5, 2.8, 70, 298.15);
    const maxPt = curve.reduce((best, p) =>
      p.sqEfficiencyPct > best.sqEfficiencyPct ? p : best
    );
    expect(maxPt.bandgapEv).toBeGreaterThan(1.18);
    expect(maxPt.bandgapEv).toBeLessThan(1.48);
    expect(maxPt.sqEfficiencyPct).toBeGreaterThan(31.5);
    expect(maxPt.sqEfficiencyPct).toBeLessThan(35.0);
  });

  it('generates multi-sweep irradiance family and 4-material comparison below SQ ceiling', () => {
    const family = simulateIrradianceFamily(DEFAULT_SOLAR_PARAMS, [200, 400, 600, 800, 1000]);
    expect(family.length).toBe(5);
    for (let i = 1; i < family.length; i++) {
      expect(family[i].simulation.kpis.iscA).toBeGreaterThan(
        family[i - 1].simulation.kpis.iscA
      );
    }

    const comparison = compareSolarMaterials(DEFAULT_SOLAR_PARAMS);
    expect(comparison.length).toBe(4);
    for (const item of comparison) {
      expect(item.simulation.kpis.efficiencyPct).toBeLessThan(item.sqLimit.sqEfficiencyPct);
      expect(item.sqLimit.measuredToSqPct).toBeGreaterThan(0);
      expect(item.sqLimit.measuredToSqPct).toBeLessThan(100);
    }
  });
});
