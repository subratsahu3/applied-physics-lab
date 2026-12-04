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
}

export const DEFAULT_MUON_CONFIG: MuonDetectorConfig = {
  paddleSpacingCm: 25,
  zenithAngleDeg: 0,
  thresholdMev: 1.0,
  coincidenceWindowNs: 30,
  acquisitionSpeed: 50,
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
  coincidenceRateHz: number;
  stoppingDecayRateHz: number;
  accidentalRateHz: number;
  signalToBackground: number;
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

  const coincidenceRateHz = Math.max(
    0.05,
    6.67 * cos2Factor * geometricAcceptance * thresholdEfficiency
  );
  // Roughly 1.5% of through-going muons stop in the lower block/absorber and decay within window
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
