import { describe, expect, it } from 'vitest';
import {
  computeHodgkinHuxleyFICurve,
  computeHodgkinHuxleyNullclines,
  DEFAULT_HH_PARAMS,
  DEFAULT_TWEEZERS_PARAMS,
  simulateHodgkinHuxley,
  simulateOpticalTweezers,
} from './biophysics';

describe('biophysics instrumentation solvers', () => {
  it('Hodgkin-Huxley RK4 fires action potentials above threshold and stays subthreshold below', () => {
    const subthreshold = simulateHodgkinHuxley({
      ...DEFAULT_HH_PARAMS,
      stimCurrentUaCm2: 1.5,
    });
    expect(subthreshold.spikeCount).toBe(0);
    expect(subthreshold.peakVoltageMv).toBeLessThan(-45);

    const suprathreshold = simulateHodgkinHuxley({
      ...DEFAULT_HH_PARAMS,
      stimCurrentUaCm2: 12.0,
    });
    expect(suprathreshold.spikeCount).toBeGreaterThanOrEqual(1);
    expect(suprathreshold.peakVoltageMv).toBeGreaterThan(20);
  });

  it('TTX blocks Na+ spikes and TEA prevents K+ repolarization', () => {
    const withTtx = simulateHodgkinHuxley({
      ...DEFAULT_HH_PARAMS,
      stimCurrentUaCm2: 15.0,
      ttxBlocked: true,
    });
    expect(withTtx.spikeCount).toBe(0);
    expect(withTtx.iNaUaCm2.every((v) => v === 0)).toBe(true);

    const withTea = simulateHodgkinHuxley({
      ...DEFAULT_HH_PARAMS,
      stimCurrentUaCm2: 15.0,
      teaBlocked: true,
    });
    expect(withTea.iKUaCm2.every((v) => v === 0)).toBe(true);
    // Without K+ outward current, membrane stays depolarized during the pulse
    const midIdx = Math.floor(withTea.voltageMv.length * 0.55);
    expect(withTea.voltageMv[midIdx]).toBeGreaterThan(-30);
  });

  it('Optical tweezers Lorentzian PSD corner frequency scales linearly with trap stiffness kappa', () => {
    const lowKappa = simulateOpticalTweezers(
      { ...DEFAULT_TWEEZERS_PARAMS, stiffnessPnUm: 30, seed: 42 },
      32,
      1024
    );
    const highKappa = simulateOpticalTweezers(
      { ...DEFAULT_TWEEZERS_PARAMS, stiffnessPnUm: 120, seed: 42 },
      32,
      1024
    );

    // Corner frequency fc = kappa / (2 * pi * gamma)
    expect(lowKappa.fittedCornerFreqHz).toBeGreaterThan(lowKappa.trueCornerFreqHz * 0.75);
    expect(lowKappa.fittedCornerFreqHz).toBeLessThan(lowKappa.trueCornerFreqHz * 1.25);
    expect(highKappa.fittedCornerFreqHz).toBeGreaterThan(highKappa.trueCornerFreqHz * 0.75);
    expect(highKappa.fittedCornerFreqHz).toBeLessThan(highKappa.trueCornerFreqHz * 1.25);

    // 4x kappa => ~4x fc
    const ratio = highKappa.fittedCornerFreqHz / lowKappa.fittedCornerFreqHz;
    expect(ratio).toBeGreaterThan(3.2);
    expect(ratio).toBeLessThan(4.8);

    // Calibrated kappa matches configured kappa
    expect(lowKappa.calibratedStiffnessPnUm).toBeGreaterThan(22);
    expect(lowKappa.calibratedStiffnessPnUm).toBeLessThan(38);
    expect(highKappa.equipartitionStiffnessPnUm).toBeGreaterThan(90);
    expect(highKappa.equipartitionStiffnessPnUm).toBeLessThan(155);

    // Equipartition cross-check and log-PSD residual diagnostics
    expect(Math.abs(lowKappa.stiffnessDiscrepancyPct)).toBeLessThan(20);
    expect(Math.abs(lowKappa.residualMeanLog)).toBeLessThan(0.25);
    expect(lowKappa.residualStdLog).toBeGreaterThan(0.05);
    expect(lowKappa.residualStdLog).toBeLessThan(0.45);
    expect(lowKappa.positionHistogram.length).toBe(24);
  });

  it('Hodgkin-Huxley f-I curve increases monotonically above rheobase and computes bounded nullclines', () => {
    const fi = computeHodgkinHuxleyFICurve(DEFAULT_HH_PARAMS, [0, 2, 4, 6, 8, 12, 18, 25, 35]);
    expect(fi.rheobaseUaCm2).not.toBeNull();
    expect(fi.rheobaseUaCm2!).toBeGreaterThanOrEqual(5);
    expect(fi.rheobaseUaCm2!).toBeLessThanOrEqual(10);

    const active = fi.points.filter((p) => p.currentUaCm2 >= fi.rheobaseUaCm2!);
    expect(active.length).toBeGreaterThanOrEqual(4);
    for (let i = 1; i < active.length; i++) {
      expect(active[i].firingRateHz).toBeGreaterThanOrEqual(active[i - 1].firingRateHz);
    }
    expect(active[active.length - 1].firingRateHz).toBeGreaterThan(active[0].firingRateHz);

    const nullclines = computeHodgkinHuxleyNullclines(DEFAULT_HH_PARAMS);
    expect(nullclines.length).toBeGreaterThan(50);
    for (const pt of nullclines) {
      expect(pt.nNullcline).toBeGreaterThanOrEqual(0);
      expect(pt.nNullcline).toBeLessThanOrEqual(1);
      if (pt.vNullcline !== null) {
        expect(pt.vNullcline).toBeGreaterThanOrEqual(0);
        expect(pt.vNullcline).toBeLessThanOrEqual(1);
      }
    }
  });
});
