import {
  clamp,
  createSeededRng,
  invertMatrix,
  parseNumericCsv,
  safeDiv,
  safeExp,
  safeFinite,
  safeLog,
  sampleGaussian,
} from './mathUtils';

export const TRUE_MUON_LIFETIME_US = 2.1969811; // PDG world average (microseconds)
const HBAR_GEV_US = 6.582119569e-19; // hbar in GeV * us
const MUON_MASS_GEV = 0.1056583755; // GeV
const ELECTRON_MASS_GEV = 0.00051099895; // GeV
const ALPHA_EM = 1 / 137.035999;

// Phase space & QED radiative correction for muon decay
const ME_MMU_SQ = (ELECTRON_MASS_GEV / MUON_MASS_GEV) ** 2;
const PHASE_SPACE_F =
  1 -
  8 * ME_MMU_SQ +
  8 * ME_MMU_SQ ** 3 -
  ME_MMU_SQ ** 4 -
  12 * ME_MMU_SQ ** 2 * Math.log(ME_MMU_SQ);
const QED_CORRECTION = 1 + (ALPHA_EM / (2 * Math.PI)) * (25 / 4 - Math.PI * Math.PI);

export interface MuonDetectorConfig {
  paddleSpacingCm: number; // 5 .. 100 cm
  zenithAngleDeg: number; // 0 .. 85 deg
  thresholdMev: number; // 0.3 .. 4.5 MeV
  coincidenceWindowNs: number; // 5 .. 120 ns
  acquisitionSpeed: number; // multiplier 1 .. 500
  leadAbsorberCm?: number; // 0 .. 30 cm Pb absorber thickness
}

export const DEFAULT_MUON_CONFIG: MuonDetectorConfig = {
  paddleSpacingCm: 25,
  zenithAngleDeg: 0,
  thresholdMev: 1.0,
  coincidenceWindowNs: 30,
  acquisitionSpeed: 50,
  leadAbsorberCm: 0,
};

export interface MuonDecayEvent {
  id: number;
  deltaTUs: number; // Decay time dt in microseconds [0.1, 20.0]
  energyMev: number; // Deposited Michel electron / scintillator energy in MeV
  zenithDeg: number;
  isBackground: boolean;
}

export interface DetectorRates {
  cos2Factor: number;
  geometricAcceptance: number;
  pbTransmission: number;
  coincidenceRateHz: number;
  stoppingDecayRateHz: number;
  accidentalRateHz: number;
  signalToBackground: number;
}

/**
 * Compute cosmic-ray transmission through a Lead (Pb) absorber slab of thickness d_Pb (cm).
 * Models the two-component sea-level spectrum:
 *   ~22% soft EM / low-E component (mu_soft = 0.42 cm^-1)
 *   ~78% hard penetrating muon component (mu_hard = 0.016 cm^-1)
 */
export function computeLeadAttenuation(
  leadThicknessCm: number,
  zenithAngleDeg = 0
): {
  transmission: number;
  softComponent: number;
  hardComponent: number;
  effectiveThicknessCm: number;
} {
  const d = clamp(leadThicknessCm, 0, 100);
  if (d <= 0) {
    return {
      transmission: 1,
      softComponent: 0.22,
      hardComponent: 0.78,
      effectiveThicknessCm: 0,
    };
  }
  const cosTheta = Math.max(0.15, Math.cos((clamp(zenithAngleDeg, 0, 85) * Math.PI) / 180));
  const dEff = d / cosTheta;
  const soft = 0.22 * safeExp(-0.42 * dEff);
  const hard = 0.78 * safeExp(-0.016 * dEff);
  const transmission = clamp(soft + hard, 1e-4, 1);
  return {
    transmission: safeFinite(transmission, 1),
    softComponent: safeFinite(soft, 0),
    hardComponent: safeFinite(hard, 0.78),
    effectiveThicknessCm: safeFinite(dEff, d),
  };
}

export interface DecayBin {
  tStart: number;
  tEnd: number;
  tCenter: number;
  count: number;
  mlePredicted: number;
  wlsPredicted: number;
  mleResidual: number; // standardized (obs - pred) / sqrt(max(pred, 1))
  wlsResidual: number;
}

export interface FitMethodResult {
  tauUs: number;
  tauErrUs: number;
  n0: number;
  n0Err: number;
  background: number;
  backgroundErr: number;
  chi2Reduced: number;
  fermiGf: number; // in 1e-5 GeV^-2 units (e.g., 1.166)
  fermiGfErr: number; // in 1e-5 GeV^-2 units
  converged: boolean;
}

export interface MuonAnalysisResult {
  bins: DecayBin[];
  totalEvents: number;
  mle: FitMethodResult;
  wls: FitMethodResult;
}

/** Compute Fermi coupling constant G_F in units of 1e-5 GeV^-2 from muon mean lifetime (us) */
export function computeFermiConstant(
  tauUs: number,
  tauErrUs: number
): { gf: number; gfErr: number } {
  const safeTau = clamp(tauUs, 0.2, 50);
  const gammaGeV = safeDiv(HBAR_GEV_US, safeTau, HBAR_GEV_US / TRUE_MUON_LIFETIME_US);
  const m5 = MUON_MASS_GEV ** 5;
  const gfSq = safeDiv(
    192 * Math.PI ** 3 * gammaGeV,
    m5 * PHASE_SPACE_F * QED_CORRECTION,
    1.36e-10
  );
  const gfGeV2 = Math.sqrt(Math.max(gfSq, 1e-20));
  const gfScaled = gfGeV2 * 1e5; // in 10^-5 GeV^-2
  const gfErrScaled = 0.5 * gfScaled * safeDiv(Math.abs(tauErrUs), safeTau, 0);
  return {
    gf: safeFinite(gfScaled, 1.1664),
    gfErr: safeFinite(gfErrScaled, 0),
  };
}

/** Calculate physical hodoscope rates based on paddle geometry, zenith angle, threshold & window */
export function computeDetectorRates(config: MuonDetectorConfig): DetectorRates {
  const spacing = clamp(config.paddleSpacingCm, 5, 100);
  const thetaRad = (clamp(config.zenithAngleDeg, 0, 85) * Math.PI) / 180;
  const threshold = clamp(config.thresholdMev, 0.3, 4.5);
  const windowNs = clamp(config.coincidenceWindowNs, 5, 120);
  const leadCm = clamp(config.leadAbsorberCm ?? 0, 0, 50);

  // Cosmic muon flux ~ 1/(cm^2 min) at sea level; 20x20 cm^2 paddle = 400 cm^2 => ~6.67 Hz vertical
  const cos2Factor = Math.cos(thetaRad) ** 2;
  // Geometric acceptance of two 20x20 cm paddles separated by spacing d
  const paddleSide = 20;
  const geometricAcceptance = safeDiv(
    paddleSide * paddleSide,
    paddleSide * paddleSide + 0.85 * spacing * spacing,
    0.5
  );
  // Threshold efficiency for MIP muons (peak ~2.2 MeV in 1 cm plastic scintillator)
  const thresholdEfficiency = 1 / (1 + safeExp((threshold - 2.35) * 2.1));
  const pbAtten = computeLeadAttenuation(leadCm, clamp(config.zenithAngleDeg, 0, 85));

  const coincidenceRateHz = Math.max(
    0.02,
    6.67 * cos2Factor * geometricAcceptance * thresholdEfficiency * pbAtten.transmission
  );
  // Roughly 3.2% of through-going muons stop in the lower block/absorber and decay within window
  const stoppingDecayRateHz = Math.max(0.002, coincidenceRateHz * 0.032);

  // Singles rate (noise + low-E gamma + cosmic) drops exponentially with threshold
  const singlesRate = 45 * safeExp(-threshold / 0.55) + 6.7;
  // Accidental rate R_acc = 2 * dt * R1 * R2 (converted from ns to s)
  const accidentalRateHz = Math.max(
    0.0005,
    2 * (windowNs * 1e-9) * singlesRate * singlesRate
  );

  return {
    cos2Factor,
    geometricAcceptance,
    pbTransmission: pbAtten.transmission,
    coincidenceRateHz,
    stoppingDecayRateHz,
    accidentalRateHz,
    signalToBackground: safeDiv(stoppingDecayRateHz, accidentalRateHz, 1),
  };
}

/** Generate a single simulated muon decay (or accidental background) event */
export function generateMuonEvent(
  id: number,
  config: MuonDetectorConfig,
  rng: () => number,
  tMin = 0.2,
  tMax = 16.0
): MuonDecayEvent {
  const rates = computeDetectorRates(config);
  const totalRate = rates.stoppingDecayRateHz + rates.accidentalRateHz;
  const bgProb = clamp(safeDiv(rates.accidentalRateHz, totalRate, 0.05), 0.005, 0.85);
  const isBackground = rng() < bgProb;

  let deltaTUs: number;
  let energyMev: number;

  if (isBackground) {
    deltaTUs = tMin + rng() * (tMax - tMin);
    energyMev = clamp(config.thresholdMev + Math.abs(sampleGaussian(rng)) * 1.4, 0.2, 12.0);
  } else {
    // Truncated exponential over [tMin, tMax] with true lifetime tau_mu
    const eMin = safeExp(-tMin / TRUE_MUON_LIFETIME_US);
    const eMax = safeExp(-tMax / TRUE_MUON_LIFETIME_US);
    const u = rng();
    deltaTUs = -TRUE_MUON_LIFETIME_US * safeLog(eMin - u * (eMin - eMax));
    deltaTUs = clamp(deltaTUs, tMin, tMax);
    // Michel electron deposited energy (peaks around 15-35 MeV, truncated in thin paddle to ~2-40 MeV)
    energyMev = clamp(4.0 + rng() * 34.0 + sampleGaussian(rng) * 2.5, config.thresholdMev, 55.0);
  }

  return {
    id,
    deltaTUs: safeFinite(deltaTUs, 2.2),
    energyMev: safeFinite(energyMev, 12.0),
    zenithDeg: clamp(config.zenithAngleDeg + sampleGaussian(rng) * 6, 0, 89),
    isBackground,
  };
}

/** Generate a synthetic batch of muon decay events */
export function generateSyntheticMuonDataset(
  count: number,
  config: MuonDetectorConfig = DEFAULT_MUON_CONFIG,
  seed = 42,
  tMin = 0.2,
  tMax = 16.0
): MuonDecayEvent[] {
  const n = Math.floor(clamp(count, 10, 50000));
  const rng = createSeededRng(seed);
  const events: MuonDecayEvent[] = [];
  for (let i = 0; i < n; i++) {
    events.push(generateMuonEvent(i + 1, config, rng, tMin, tMax));
  }
  return events;
}

/**
 * Nonlinear Levenberg-Marquardt / Iteratively Reweighted solver for:
 *   f(t) = N0 * exp(-t / tau) + B
 * Supports both 'mle' (Poisson log-likelihood IRLS / Newton-Fisher scoring) and 'wls' (weighted least squares).
 */
function fitExponentialModel(
  tCenters: number[],
  counts: number[],
  mode: 'mle' | 'wls'
): FitMethodResult {
  const m = tCenters.length;
  const totalCounts = counts.reduce((acc, c) => acc + Math.max(0, c), 0);
  if (m < 4 || totalCounts < 10) {
    const gf = computeFermiConstant(TRUE_MUON_LIFETIME_US, 0);
    return {
      tauUs: TRUE_MUON_LIFETIME_US,
      tauErrUs: 0,
      n0: 0,
      n0Err: 0,
      background: 0,
      backgroundErr: 0,
      chi2Reduced: 0,
      fermiGf: gf.gf,
      fermiGfErr: 0,
      converged: false,
    };
  }

  // Initial parameter guesses from tail and early bins
  const tailCount = Math.max(
    0.2,
    counts.slice(Math.max(0, m - 4)).reduce((a, b) => a + b, 0) / Math.min(4, m)
  );
  let B = tailCount * 0.85;
  let tau = 2.2;
  const y0 = Math.max(1, counts[0] - B);
  let N0 = y0 * safeExp(tCenters[0] / tau);
  let lambda = 1e-2;
  let converged = false;

  const evalLoss = (pN0: number, pTau: number, pB: number): number => {
    let loss = 0;
    for (let i = 0; i < m; i++) {
      const mu = Math.max(1e-6, pN0 * safeExp(-tCenters[i] / pTau) + pB);
      const y = counts[i];
      if (mode === 'mle') {
        // Poisson deviance: 2 * (y * ln(y/mu) - (y - mu))
        if (y > 0) {
          loss += 2 * (y * safeLog(y / mu) - (y - mu));
        } else {
          loss += 2 * mu;
        }
      } else {
        const w = 1 / Math.max(y, 1);
        loss += w * (y - mu) ** 2;
      }
    }
    return loss;
  };

  let currentLoss = evalLoss(N0, tau, B);

  for (let iter = 0; iter < 60; iter++) {
    // Build normal equations J^T W J delta = J^T W r
    const H = [
      [0, 0, 0],
      [0, 0, 0],
      [0, 0, 0],
    ];
    const g = [0, 0, 0];

    for (let i = 0; i < m; i++) {
      const t = tCenters[i];
      const e = safeExp(-t / tau);
      const mu = Math.max(1e-6, N0 * e + B);
      const r = counts[i] - mu;

      // Fisher scoring weight for Poisson MLE is 1/mu; WLS weight is 1/max(y, 1)
      const w = mode === 'mle' ? 1 / Math.max(mu, 0.5) : 1 / Math.max(counts[i], 1);

      const j0 = e; // d(mu)/d(N0)
      const j1 = (N0 * e * t) / (tau * tau); // d(mu)/d(tau)
      const j2 = 1; // d(mu)/d(B)
      const J = [j0, j1, j2];

      for (let a = 0; a < 3; a++) {
        g[a] += w * J[a] * r;
        for (let b = 0; b < 3; b++) {
          H[a][b] += w * J[a] * J[b];
        }
      }
    }

    // Damped LM step
    const Hreg = H.map((row, idx) =>
      row.map((val, jdx) => (idx === jdx ? val * (1 + lambda) + 1e-9 : val))
    );

    const inv = invertMatrix(Hreg);
    if (!inv) {
      lambda *= 10;
      continue;
    }

    const delta = [
      inv[0][0] * g[0] + inv[0][1] * g[1] + inv[0][2] * g[2],
      inv[1][0] * g[0] + inv[1][1] * g[1] + inv[1][2] * g[2],
      inv[2][0] * g[0] + inv[2][1] * g[1] + inv[2][2] * g[2],
    ];

    const candN0 = clamp(N0 + delta[0], 0.1, totalCounts * 10);
    const candTau = clamp(tau + delta[1], 0.25, 25.0);
    const candB = clamp(B + delta[2], 0, totalCounts);

    const candLoss = evalLoss(candN0, candTau, candB);
    if (candLoss <= currentLoss + 1e-10) {
      const relStep =
        Math.abs(candTau - tau) / Math.max(tau, 1e-6) +
        Math.abs(candN0 - N0) / Math.max(N0, 1e-6);
      N0 = candN0;
      tau = candTau;
      B = candB;
      currentLoss = candLoss;
      lambda = Math.max(lambda * 0.3, 1e-6);
      if (relStep < 1e-7 && iter > 3) {
        converged = true;
        break;
      }
    } else {
      lambda = Math.min(lambda * 5, 1e6);
    }
  }

  // Compute covariance matrix from undamped Fisher / Hessian matrix at optimum
  const Hfinal = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  let chi2 = 0;
  for (let i = 0; i < m; i++) {
    const t = tCenters[i];
    const e = safeExp(-t / tau);
    const mu = Math.max(1e-6, N0 * e + B);
    const w = mode === 'mle' ? 1 / Math.max(mu, 0.5) : 1 / Math.max(counts[i], 1);
    const J = [e, (N0 * e * t) / (tau * tau), 1];
    for (let a = 0; a < 3; a++) {
      for (let b = 0; b < 3; b++) {
        Hfinal[a][b] += w * J[a] * J[b];
      }
    }
    chi2 += (counts[i] - mu) ** 2 / Math.max(mu, 1);
  }

  const dof = Math.max(1, m - 3);
  const chi2Reduced = safeDiv(chi2, dof, 1);
  const cov = invertMatrix(Hfinal);
  // Scale covariance by max(1, chi2Reduced) only for WLS; for MLE Poisson variance is intrinsic
  const scale = mode === 'wls' ? Math.max(1, chi2Reduced) : 1;

  const n0Err = cov ? Math.sqrt(Math.max(0, cov[0][0] * scale)) : 0;
  const tauErrUs = cov ? Math.sqrt(Math.max(0, cov[1][1] * scale)) : 0;
  const backgroundErr = cov ? Math.sqrt(Math.max(0, cov[2][2] * scale)) : 0;

  const { gf, gfErr } = computeFermiConstant(tau, tauErrUs);

  return {
    tauUs: safeFinite(tau, TRUE_MUON_LIFETIME_US),
    tauErrUs: safeFinite(tauErrUs, 0),
    n0: safeFinite(N0, 0),
    n0Err: safeFinite(n0Err, 0),
    background: safeFinite(B, 0),
    backgroundErr: safeFinite(backgroundErr, 0),
    chi2Reduced: safeFinite(chi2Reduced, 1),
    fermiGf: gf,
    fermiGfErr: gfErr,
    converged: converged || Number.isFinite(tauErrUs),
  };
}

/** Histogram events and perform both MLE and WLS exponential decay fits */
export function analyzeMuonDecayEvents(
  events: MuonDecayEvent[],
  numBins = 32,
  tMin = 0.2,
  tMax = 16.0
): MuonAnalysisResult {
  const nBins = Math.floor(clamp(numBins, 8, 80));
  const lo = safeFinite(tMin, 0.2);
  const hi = Math.max(lo + 1.0, safeFinite(tMax, 16.0));
  const width = (hi - lo) / nBins;

  const counts = new Array<number>(nBins).fill(0);
  const tCenters = new Array<number>(nBins);
  for (let i = 0; i < nBins; i++) {
    tCenters[i] = lo + (i + 0.5) * width;
  }

  let validEvents = 0;
  for (const ev of events) {
    if (!Number.isFinite(ev.deltaTUs)) continue;
    if (ev.deltaTUs < lo || ev.deltaTUs > hi) continue;
    const idx = Math.min(nBins - 1, Math.max(0, Math.floor((ev.deltaTUs - lo) / width)));
    counts[idx]++;
    validEvents++;
  }

  const mle = fitExponentialModel(tCenters, counts, 'mle');
  const wls = fitExponentialModel(tCenters, counts, 'wls');

  const bins: DecayBin[] = tCenters.map((tc, i) => {
    const mlePred = Math.max(0, mle.n0 * safeExp(-tc / mle.tauUs) + mle.background);
    const wlsPred = Math.max(0, wls.n0 * safeExp(-tc / wls.tauUs) + wls.background);
    return {
      tStart: lo + i * width,
      tEnd: lo + (i + 1) * width,
      tCenter: tc,
      count: counts[i],
      mlePredicted: mlePred,
      wlsPredicted: wlsPred,
      mleResidual: safeDiv(counts[i] - mlePred, Math.sqrt(Math.max(mlePred, 1)), 0),
      wlsResidual: safeDiv(counts[i] - wlsPred, Math.sqrt(Math.max(wlsPred, 1)), 0),
    };
  });

  return {
    bins,
    totalEvents: validEvents,
    mle,
    wls,
  };
}

export function exportMuonEventsCsv(events: MuonDecayEvent[]): string {
  const header = 'id,delta_t_us,energy_mev,zenith_deg,is_background';
  const lines = events.map(
    (e) =>
      `${e.id},${e.deltaTUs.toFixed(4)},${e.energyMev.toFixed(3)},${e.zenithDeg.toFixed(2)},${
        e.isBackground ? 1 : 0
      }`
  );
  return [header, ...lines].join('\n');
}

export function importMuonEventsCsv(csvText: string): MuonDecayEvent[] {
  const rows = parseNumericCsv(csvText, 2);
  const events: MuonDecayEvent[] = [];
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    // Support either (delta_t_us, energy_mev) or (id, delta_t_us, energy_mev, ...)
    let deltaTUs: number;
    let energyMev: number;
    let zenithDeg = 0;
    let isBackground = false;
    let id = i + 1;

    if (row.length >= 3 && Number.isInteger(row[0]) && row[0] >= 1 && row[1] <= 30) {
      id = row[0];
      deltaTUs = row[1];
      energyMev = row[2];
      if (row.length >= 4) zenithDeg = row[3];
      if (row.length >= 5) isBackground = row[4] === 1;
    } else {
      deltaTUs = row[0];
      energyMev = row[1];
    }

    if (deltaTUs >= 0 && deltaTUs <= 50) {
      events.push({
        id,
        deltaTUs: clamp(deltaTUs, 0.05, 50),
        energyMev: clamp(energyMev, 0.1, 200),
        zenithDeg: clamp(zenithDeg, 0, 89),
        isBackground,
      });
    }
  }
  return events;
}

/* ============================================================================
 * Zenith-Angle Sky Survey & Lead Absorber Attenuation Lab (v2)
 * ========================================================================== */

export interface ZenithMeasurementInput {
  angleDeg: number;
  rateHz: number;
  rateErrHz: number;
}

export interface ZenithFitResult {
  fittedI0Hz: number;
  fittedI0ErrHz: number;
  fittedExponentN: number;
  fittedExponentNErr: number;
  chi2: number;
  dof: number;
  chi2Reduced: number;
  rSquared: number;
  converged: boolean;
}

export interface ZenithSurveyPoint extends ZenithMeasurementInput {
  cosTheta: number;
  counts: number;
  exposureSec: number;
  pbTransmission: number;
  fittedRateHz: number;
  cos2ReferenceHz: number;
  residualSigma: number;
}

export interface LeadAttenuationPoint {
  thicknessCm: number;
  transmission: number;
  softComponentHz: number;
  hardComponentHz: number;
  measuredRateHz: number;
  rateErrHz: number;
}

export interface ZenithSurveyResult {
  points: ZenithSurveyPoint[];
  fit: ZenithFitResult;
  leadThicknessCm: number;
  exposureSecPerAngle: number;
  attenuationCurve: LeadAttenuationPoint[];
}

function samplePoisson(lambda: number, rng: () => number): number {
  const mu = clamp(lambda, 0, 1e6);
  if (mu <= 0) return 0;
  if (mu < 30) {
    const L = Math.exp(-mu);
    let k = 0;
    let p = 1;
    do {
      k++;
      p *= Math.max(rng(), 1e-12);
    } while (p > L && k < 500);
    return Math.max(0, k - 1);
  }
  return Math.max(0, Math.round(mu + Math.sqrt(mu) * sampleGaussian(rng)));
}

/**
 * Fit I(theta) = I0 * cos^n(theta) via weighted log-linear initialization
 * followed by damped Levenberg-Marquardt nonlinear weighted least squares.
 */
export function fitZenithCosPowerLaw(points: ZenithMeasurementInput[]): ZenithFitResult {
  const valid = points
    .filter(
      (p) =>
        Number.isFinite(p.angleDeg) &&
        Number.isFinite(p.rateHz) &&
        p.angleDeg >= 0 &&
        p.angleDeg < 89 &&
        p.rateHz >= 0
    )
    .map((p) => ({
      angleDeg: p.angleDeg,
      cosT: Math.max(1e-4, Math.cos((p.angleDeg * Math.PI) / 180)),
      y: Math.max(0, p.rateHz),
      sigma: Math.max(1e-4, safeFinite(p.rateErrHz, Math.max(0.01, p.rateHz * 0.1))),
    }));

  const m = valid.length;
  if (m < 2) {
    return {
      fittedI0Hz: 0,
      fittedI0ErrHz: 0,
      fittedExponentN: 2.0,
      fittedExponentNErr: 0,
      chi2: 0,
      dof: 1,
      chi2Reduced: 0,
      rSquared: 0,
      converged: false,
    };
  }

  // Step 1: Weighted linear regression in log space: ln(I) = ln(I0) + n * ln(cos(theta))
  let sw = 0;
  let sx = 0;
  let sy = 0;
  let sxx = 0;
  let sxy = 0;
  for (const p of valid) {
    if (p.y <= 0) continue;
    const x = Math.log(p.cosT);
    const y = Math.log(p.y);
    const relErr = clamp(p.sigma / Math.max(p.y, 1e-4), 1e-3, 2);
    const w = 1 / (relErr * relErr);
    sw += w;
    sx += w * x;
    sy += w * y;
    sxx += w * x * x;
    sxy += w * x * y;
  }

  let I0 = Math.max(1e-3, valid[0].y);
  let n = 2.0;
  const denom = sw * sxx - sx * sx;
  if (sw > 0 && Math.abs(denom) > 1e-12) {
    const nInit = (sw * sxy - sx * sy) / denom;
    const lnI0 = (sy - nInit * sx) / sw;
    n = clamp(nInit, 0.1, 8.0);
    I0 = clamp(Math.exp(clamp(lnI0, -10, 10)), 1e-4, 1e4);
  }

  const evalChi2 = (pI0: number, pN: number): number => {
    let c2 = 0;
    for (const p of valid) {
      const pred = pI0 * Math.pow(p.cosT, pN);
      const r = (p.y - pred) / p.sigma;
      c2 += r * r;
    }
    return c2;
  };

  // Step 2: Levenberg-Marquardt refinement directly in rate space (unbiased at low counts)
  let currentChi2 = evalChi2(I0, n);
  let lambda = 1e-3;
  let converged = false;

  for (let iter = 0; iter < 50; iter++) {
    const H = [
      [0, 0],
      [0, 0],
    ];
    const g = [0, 0];

    for (const p of valid) {
      const cosN = Math.pow(p.cosT, n);
      const pred = I0 * cosN;
      const w = 1 / (p.sigma * p.sigma);
      const r = p.y - pred;
      const j0 = cosN; // d(pred)/d(I0)
      const j1 = pred * Math.log(p.cosT); // d(pred)/d(n)
      const J = [j0, j1];

      for (let a = 0; a < 2; a++) {
        g[a] += w * J[a] * r;
        for (let b = 0; b < 2; b++) {
          H[a][b] += w * J[a] * J[b];
        }
      }
    }

    const Hreg = H.map((row, i) =>
      row.map((val, j) => (i === j ? val * (1 + lambda) + 1e-12 : val))
    );
    const inv = invertMatrix(Hreg);
    if (!inv) {
      lambda *= 10;
      continue;
    }

    const dI0 = inv[0][0] * g[0] + inv[0][1] * g[1];
    const dN = inv[1][0] * g[0] + inv[1][1] * g[1];
    const candI0 = clamp(I0 + dI0, 1e-4, 1e4);
    const candN = clamp(n + dN, 0.05, 10.0);
    const candChi2 = evalChi2(candI0, candN);

    if (candChi2 <= currentChi2 + 1e-10) {
      const relStep =
        Math.abs(candI0 - I0) / Math.max(I0, 1e-6) +
        Math.abs(candN - n) / Math.max(n, 1e-6);
      I0 = candI0;
      n = candN;
      currentChi2 = candChi2;
      lambda = Math.max(lambda * 0.3, 1e-6);
      if (relStep < 1e-7 && iter > 2) {
        converged = true;
        break;
      }
    } else {
      lambda = Math.min(lambda * 5, 1e6);
    }
  }

  // Final covariance & goodness-of-fit
  const Hfinal = [
    [0, 0],
    [0, 0],
  ];
  let meanY = 0;
  for (const p of valid) meanY += p.y;
  meanY /= m;

  let sst = 0;
  let sse = 0;
  for (const p of valid) {
    const cosN = Math.pow(p.cosT, n);
    const pred = I0 * cosN;
    const w = 1 / (p.sigma * p.sigma);
    const J = [cosN, pred * Math.log(p.cosT)];
    for (let a = 0; a < 2; a++) {
      for (let b = 0; b < 2; b++) {
        Hfinal[a][b] += w * J[a] * J[b];
      }
    }
    sse += (p.y - pred) ** 2;
    sst += (p.y - meanY) ** 2;
  }

  const dof = Math.max(1, m - 2);
  const chi2Reduced = safeDiv(currentChi2, dof, 1);
  const cov = invertMatrix(Hfinal);
  const i0ErrHz = cov ? Math.sqrt(Math.max(0, cov[0][0])) : 0;
  const nErr = cov ? Math.sqrt(Math.max(0, cov[1][1])) : 0;
  const rSquared = clamp(1 - safeDiv(sse, sst, 0), 0, 1);

  return {
    fittedI0Hz: safeFinite(I0, 0),
    fittedI0ErrHz: safeFinite(i0ErrHz, 0),
    fittedExponentN: safeFinite(n, 2.0),
    fittedExponentNErr: safeFinite(nErr, 0),
    chi2: safeFinite(currentChi2, 0),
    dof,
    chi2Reduced: safeFinite(chi2Reduced, 1),
    rSquared,
    converged: converged || Number.isFinite(nErr),
  };
}

/**
 * Simulate a zenith-angle sky survey (theta in [0, 80] deg) with optional Lead (Pb) absorber
 * and fit I(theta) = I0 * cos^n(theta), also generating a Lead attenuation curve sweep.
 */
export function simulateZenithSurvey(
  config: MuonDetectorConfig,
  options?: {
    leadThicknessCm?: number;
    exposureSecPerAngle?: number;
    anglesDeg?: number[];
    seed?: number;
  }
): ZenithSurveyResult {
  const leadThicknessCm = clamp(options?.leadThicknessCm ?? config.leadAbsorberCm ?? 0, 0, 30);
  const exposureSec = clamp(options?.exposureSecPerAngle ?? 240, 15, 3600);
  const angles = options?.anglesDeg ?? [0, 10, 20, 30, 40, 50, 60, 70, 80];
  const rng = createSeededRng(options?.seed ?? 31415);

  const verticalRates = computeDetectorRates({
    ...config,
    zenithAngleDeg: 0,
    leadAbsorberCm: 0,
  });

  const rawInputs: (ZenithMeasurementInput & {
    cosTheta: number;
    counts: number;
    pbTransmission: number;
  })[] = [];

  for (const rawAngle of angles) {
    const angleDeg = clamp(rawAngle, 0, 80);
    const cosTheta = Math.cos((angleDeg * Math.PI) / 180);
    const pbAtten = computeLeadAttenuation(leadThicknessCm, angleDeg);
    const expectedRateHz =
      verticalRates.coincidenceRateHz * cosTheta * cosTheta * pbAtten.transmission +
      verticalRates.accidentalRateHz * 0.2;

    const counts = samplePoisson(expectedRateHz * exposureSec, rng);
    const rateHz = safeDiv(counts, exposureSec, 0);
    const rateErrHz = safeDiv(Math.sqrt(Math.max(1, counts)), exposureSec, 0.01);

    rawInputs.push({
      angleDeg,
      cosTheta,
      counts,
      rateHz,
      rateErrHz,
      pbTransmission: pbAtten.transmission,
    });
  }

  const fit = fitZenithCosPowerLaw(rawInputs);
  const points: ZenithSurveyPoint[] = rawInputs.map((item) => {
    const fittedRateHz = fit.fittedI0Hz * Math.pow(item.cosTheta, fit.fittedExponentN);
    const cos2ReferenceHz = fit.fittedI0Hz * item.cosTheta * item.cosTheta;
    return {
      angleDeg: item.angleDeg,
      cosTheta: item.cosTheta,
      counts: item.counts,
      exposureSec,
      rateHz: item.rateHz,
      rateErrHz: item.rateErrHz,
      pbTransmission: item.pbTransmission,
      fittedRateHz,
      cos2ReferenceHz,
      residualSigma: safeDiv(item.rateHz - fittedRateHz, item.rateErrHz, 0),
    };
  });

  // Lead absorber attenuation curve at current zenith angle
  const surveyAngle = clamp(config.zenithAngleDeg, 0, 80);
  const thicknesses = [0, 2, 4, 6, 8, 10, 15, 20, 25, 30];
  const baseAtAngle =
    verticalRates.coincidenceRateHz * Math.cos((surveyAngle * Math.PI) / 180) ** 2;
  const attenuationCurve: LeadAttenuationPoint[] = thicknesses.map((dCm) => {
    const atten = computeLeadAttenuation(dCm, surveyAngle);
    const expectedRate = baseAtAngle * atten.transmission;
    const cnt = samplePoisson(expectedRate * exposureSec, rng);
    return {
      thicknessCm: dCm,
      transmission: atten.transmission,
      softComponentHz: baseAtAngle * atten.softComponent,
      hardComponentHz: baseAtAngle * atten.hardComponent,
      measuredRateHz: safeDiv(cnt, exposureSec, 0),
      rateErrHz: safeDiv(Math.sqrt(Math.max(1, cnt)), exposureSec, 0.01),
    };
  });

  return {
    points,
    fit,
    leadThicknessCm,
    exposureSecPerAngle: exposureSec,
    attenuationCurve,
  };
}

export function exportZenithSurveyCsv(survey: ZenithSurveyResult): string {
  const header = 'angle_deg,cos_theta,counts,exposure_s,rate_hz,rate_err_hz,fit_hz,residual_sigma';
  const lines = survey.points.map(
    (p) =>
      `${p.angleDeg.toFixed(1)},${p.cosTheta.toFixed(5)},${p.counts},${p.exposureSec},${p.rateHz.toFixed(5)},${p.rateErrHz.toFixed(5)},${p.fittedRateHz.toFixed(5)},${p.residualSigma.toFixed(4)}`
  );
  return [header, ...lines].join('\n');
}
