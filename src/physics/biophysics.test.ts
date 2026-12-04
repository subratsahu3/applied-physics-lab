import { describe, expect, it } from 'vitest';
import {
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
  });
});
