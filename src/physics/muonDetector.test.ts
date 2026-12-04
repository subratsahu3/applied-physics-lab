import { describe, expect, it } from 'vitest';
import {
  analyzeMuonDecayEvents,
  computeDetectorRates,
  computeFermiConstant,
  DEFAULT_MUON_CONFIG,
  exportMuonEventsCsv,
  generateSyntheticMuonDataset,
  importMuonEventsCsv,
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
});
