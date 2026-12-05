import { describe, expect, it } from 'vitest';
import {
  analyzeMuonDecayEvents,
  computeDetectorRates,
  computeFermiConstant,
  computeLeadAttenuation,
  DEFAULT_MUON_CONFIG,
  exportMuonEventsCsv,
  fitZenithCosPowerLaw,
  generateSyntheticMuonDataset,
  importMuonEventsCsv,
  simulateZenithSurvey,
  TRUE_MUON_LIFETIME_US,
} from './muonDetector';

describe('muonDetector physics engine', () => {
  it('recovers muon mean lifetime tau_mu and Fermi constant G_F via MLE and WLS on synthetic data', () => {
    const events = generateSyntheticMuonDataset(
      12000,
      { ...DEFAULT_MUON_CONFIG, coincidenceWindowNs: 15, thresholdMev: 1.5 },
      2025
    );
    const result = analyzeMuonDecayEvents(events, 32, 0.2, 16.0);

    expect(result.totalEvents).toBe(12000);
    expect(result.mle.converged).toBe(true);
    expect(result.wls.converged).toBe(true);

    // MLE should recover ~2.197 us within statistical precision (~0.06 us for 12k events)
    expect(Math.abs(result.mle.tauUs - TRUE_MUON_LIFETIME_US)).toBeLessThan(0.12);
    expect(Math.abs(result.wls.tauUs - TRUE_MUON_LIFETIME_US)).toBeLessThan(0.15);
    expect(result.mle.tauErrUs).toBeGreaterThan(0);
    expect(result.mle.tauErrUs).toBeLessThan(0.15);

    // Fermi coupling constant G_F ~ 1.1664 x 10^-5 GeV^-2
    expect(result.mle.fermiGf).toBeCloseTo(1.1664, 1);
  });

  it('obeys cos^2(theta) zenith angular flux scaling', () => {
    const r0 = computeDetectorRates({ ...DEFAULT_MUON_CONFIG, zenithAngleDeg: 0 });
    const r45 = computeDetectorRates({ ...DEFAULT_MUON_CONFIG, zenithAngleDeg: 45 });
    const r60 = computeDetectorRates({ ...DEFAULT_MUON_CONFIG, zenithAngleDeg: 60 });

    expect(r0.cos2Factor).toBeCloseTo(1.0, 5);
    expect(r45.cos2Factor).toBeCloseTo(0.5, 4);
    expect(r60.cos2Factor).toBeCloseTo(0.25, 4);
    expect(r45.coincidenceRateHz / r0.coincidenceRateHz).toBeCloseTo(0.5, 3);
    expect(r60.coincidenceRateHz / r0.coincidenceRateHz).toBeCloseTo(0.25, 3);
  });

  it('computes Fermi constant accurately at PDG lifetime', () => {
    const { gf, gfErr } = computeFermiConstant(TRUE_MUON_LIFETIME_US, 0.02);
    expect(gf).toBeCloseTo(1.1664, 3);
    expect(gfErr).toBeGreaterThan(0);
    expect(gfErr).toBeLessThan(0.02);
  });

  it('supports CSV export/import roundtrip and guards NaN/Infinity inputs', () => {
    const sample = generateSyntheticMuonDataset(50, DEFAULT_MUON_CONFIG, 99);
    const csv = exportMuonEventsCsv(sample);
    const parsed = importMuonEventsCsv(csv);
    expect(parsed.length).toBe(50);
    expect(parsed[0].deltaTUs).toBeCloseTo(sample[0].deltaTUs, 3);

    const safeRates = computeDetectorRates({
      paddleSpacingCm: Number.NaN,
      zenithAngleDeg: Number.POSITIVE_INFINITY,
      thresholdMev: Number.NaN,
      coincidenceWindowNs: -100,
      acquisitionSpeed: 10,
    });
    expect(Number.isFinite(safeRates.coincidenceRateHz)).toBe(true);
    expect(Number.isFinite(safeRates.accidentalRateHz)).toBe(true);
  });

  it('recovers cos^n(theta) exponent n via nonlinear regression and attenuates with Pb thickness', () => {
    const angles = [0, 10, 20, 30, 40, 50, 60, 70, 80];
    const noiseless = angles.map((deg) => {
      const rate = 4.5 * Math.pow(Math.cos((deg * Math.PI) / 180), 2.15);
      return { angleDeg: deg, rateHz: rate, rateErrHz: Math.max(0.02, Math.sqrt(rate) * 0.05) };
    });
    const exactFit = fitZenithCosPowerLaw(noiseless);
    expect(exactFit.converged).toBe(true);
    expect(exactFit.fittedI0Hz).toBeCloseTo(4.5, 3);
    expect(exactFit.fittedExponentN).toBeCloseTo(2.15, 3);
    expect(exactFit.chi2).toBeLessThan(1e-6);

    const survey = simulateZenithSurvey(DEFAULT_MUON_CONFIG, {
      leadThicknessCm: 0,
      exposureSecPerAngle: 300,
      seed: 12345,
    });
    expect(survey.points.length).toBe(9);
    expect(survey.fit.fittedExponentN).toBeGreaterThan(1.75);
    expect(survey.fit.fittedExponentN).toBeLessThan(2.25);
    expect(survey.fit.chi2Reduced).toBeGreaterThan(0);
    expect(survey.fit.chi2Reduced).toBeLessThan(3.5);

    const pb0 = computeLeadAttenuation(0, 0);
    const pb5 = computeLeadAttenuation(5, 0);
    const pb20 = computeLeadAttenuation(20, 0);
    expect(pb0.transmission).toBe(1);
    expect(pb5.transmission).toBeLessThan(pb0.transmission);
    expect(pb20.transmission).toBeLessThan(pb5.transmission);
  });
});
