import {
  clamp,
  computeRadix2FFT,
  createSeededRng,
  parseNumericCsv,
  safeDiv,
  safeExp,
  safeFinite,
  sampleGaussian,
  solveLinearSystem,
} from './mathUtils';

/* ============================================================================
 * Instrument A: Patch-Clamp & Hodgkin-Huxley Neuron (RK4 Solver)
 * ========================================================================== */

export interface HodgkinHuxleyParams {
  durationMs: number; // 20 .. 120 ms
  pulseStartMs: number; // 2 .. 40 ms
  pulseDurationMs: number; // 2 .. 80 ms
  stimCurrentUaCm2: number; // -10 .. 50 uA/cm^2
  ttxBlocked: boolean; // Blocks Na+ channels (g_Na = 0)
  teaBlocked: boolean; // Blocks K+ channels (g_K = 0)
  temperatureC: number; // 6.3 .. 37 C (Q10 = 3 scaling)
}

export const DEFAULT_HH_PARAMS: HodgkinHuxleyParams = {
  durationMs: 50,
  pulseStartMs: 10,
  pulseDurationMs: 25,
  stimCurrentUaCm2: 12.0,
  ttxBlocked: false,
  teaBlocked: false,
  temperatureC: 6.3,
};

export interface HodgkinHuxleyTrace {
  timesMs: number[];
  voltageMv: number[];
  iNaUaCm2: number[];
  iKUaCm2: number[];
  iLeakUaCm2: number[];
  iStimUaCm2: number[];
  mGate: number[];
  hGate: number[];
  nGate: number[];
  spikeCount: number;
  peakVoltageMv: number;
  restingVoltageMv: number;
}

const HH_CM = 1.0; // uF/cm^2
const HH_G_NA = 120.0; // mS/cm^2
const HH_G_K = 36.0; // mS/cm^2
const HH_G_L = 0.3; // mS/cm^2
const HH_E_NA = 50.0; // mV
const HH_E_K = -77.0; // mV
const HH_E_L = -54.387; // mV

function hhRates(V: number) {
  // Guard removable singularities at V = -40 mV (alpha_m) and V = -55 mV (alpha_n)
  const dVm = V + 40;
  const alphaM =
    Math.abs(dVm) < 1e-4
      ? 1.0
      : (0.1 * dVm) / (1 - safeExp(-dVm / 10));
  const betaM = 4.0 * safeExp(-(V + 65) / 18);

  const alphaH = 0.07 * safeExp(-(V + 65) / 20);
  const betaH = 1.0 / (1 + safeExp(-(V + 35) / 10));

  const dVn = V + 55;
  const alphaN =
    Math.abs(dVn) < 1e-4
      ? 0.1
      : (0.01 * dVn) / (1 - safeExp(-dVn / 10));
  const betaN = 0.125 * safeExp(-(V + 65) / 80);

  return { alphaM, betaM, alphaH, betaH, alphaN, betaN };
}

/** Simulate Hodgkin-Huxley neuron membrane dynamics via 4th-order Runge-Kutta */
export function simulateHodgkinHuxley(
  params: HodgkinHuxleyParams,
  dtMs = 0.025
): HodgkinHuxleyTrace {
  const duration = clamp(params.durationMs, 10, 200);
  const dt = clamp(dtMs, 0.005, 0.05);
  const steps = Math.floor(duration / dt);
  const pulseStart = clamp(params.pulseStartMs, 0, duration);
  const pulseEnd = clamp(pulseStart + params.pulseDurationMs, pulseStart, duration);
  const iPulse = clamp(params.stimCurrentUaCm2, -50, 150);

  const gNaMax = params.ttxBlocked ? 0 : HH_G_NA;
  const gKMax = params.teaBlocked ? 0 : HH_G_K;
  const tempC = clamp(params.temperatureC, 4, 40);
  const phi = Math.pow(3.0, (tempC - 6.3) / 10.0);

  // Initialize at resting potential V0 = -65 mV
  let V = -65.0;
  const r0 = hhRates(V);
  let m = r0.alphaM / (r0.alphaM + r0.betaM);
  let h = r0.alphaH / (r0.alphaH + r0.betaH);
  let n = r0.alphaN / (r0.alphaN + r0.betaN);

  const derivs = (v: number, mg: number, hg: number, ng: number, iExt: number) => {
    const r = hhRates(v);
    const iNa = gNaMax * mg ** 3 * hg * (v - HH_E_NA);
    const iK = gKMax * ng ** 4 * (v - HH_E_K);
    const iL = HH_G_L * (v - HH_E_L);
    const dV = (iExt - iNa - iK - iL) / HH_CM;
    const dm = phi * (r.alphaM * (1 - mg) - r.betaM * mg);
    const dh = phi * (r.alphaH * (1 - hg) - r.betaH * hg);
    const dn = phi * (r.alphaN * (1 - ng) - r.betaN * ng);
    return { dV, dm, dh, dn, iNa, iK, iL };
  };

  // Downsample output cleanly to <= 1000 points for rendering, while integrating at full dt
  const stride = Math.max(1, Math.floor(steps / 1000));
  const timesMs: number[] = [];
  const voltageMv: number[] = [];
  const iNaUaCm2: number[] = [];
  const iKUaCm2: number[] = [];
  const iLeakUaCm2: number[] = [];
  const iStimUaCm2: number[] = [];
  const mGate: number[] = [];
  const hGate: number[] = [];
  const nGate: number[] = [];

  let peakVoltageMv = V;
  let spikeCount = 0;
  let aboveThreshold = false;

  for (let step = 0; step <= steps; step++) {
    const t = step * dt;
    const iExt = t >= pulseStart && t <= pulseEnd ? iPulse : 0;
    const d1 = derivs(V, m, h, n, iExt);

    if (step % stride === 0) {
      timesMs.push(safeFinite(t, 0));
      voltageMv.push(safeFinite(V, -65));
      iNaUaCm2.push(safeFinite(d1.iNa, 0));
      iKUaCm2.push(safeFinite(d1.iK, 0));
      iLeakUaCm2.push(safeFinite(d1.iL, 0));
      iStimUaCm2.push(safeFinite(iExt, 0));
      mGate.push(clamp(m, 0, 1));
      hGate.push(clamp(h, 0, 1));
      nGate.push(clamp(n, 0, 1));
    }

    if (V > peakVoltageMv) peakVoltageMv = V;
    if (!aboveThreshold && V > 0) {
      aboveThreshold = true;
      spikeCount++;
    } else if (aboveThreshold && V < -20) {
      aboveThreshold = false;
    }

    if (step === steps) break;

    const iMid = t + 0.5 * dt >= pulseStart && t + 0.5 * dt <= pulseEnd ? iPulse : 0;
    const iNext = t + dt >= pulseStart && t + dt <= pulseEnd ? iPulse : 0;

    const d2 = derivs(
      V + 0.5 * dt * d1.dV,
      m + 0.5 * dt * d1.dm,
      h + 0.5 * dt * d1.dh,
      n + 0.5 * dt * d1.dn,
      iMid
    );
    const d3 = derivs(
      V + 0.5 * dt * d2.dV,
      m + 0.5 * dt * d2.dm,
      h + 0.5 * dt * d2.dh,
      n + 0.5 * dt * d2.dn,
      iMid
    );
    const d4 = derivs(
      V + dt * d3.dV,
      m + dt * d3.dm,
      h + dt * d3.dh,
      n + dt * d3.dn,
      iNext
    );

    V = clamp(V + (dt / 6) * (d1.dV + 2 * d2.dV + 2 * d3.dV + d4.dV), -130, 100);
    m = clamp(m + (dt / 6) * (d1.dm + 2 * d2.dm + 2 * d3.dm + d4.dm), 0, 1);
    h = clamp(h + (dt / 6) * (d1.dh + 2 * d2.dh + 2 * d3.dh + d4.dh), 0, 1);
    n = clamp(n + (dt / 6) * (d1.dn + 2 * d2.dn + 2 * d3.dn + d4.dn), 0, 1);
  }

  return {
    timesMs,
    voltageMv,
    iNaUaCm2,
    iKUaCm2,
    iLeakUaCm2,
    iStimUaCm2,
    mGate,
    hGate,
    nGate,
    spikeCount,
    peakVoltageMv: safeFinite(peakVoltageMv, -65),
    restingVoltageMv: -65.0,
  };
}

export function exportHodgkinHuxleyCsv(trace: HodgkinHuxleyTrace): string {
  const header = 'time_ms,voltage_mv,i_na,i_k,i_leak,i_stim,m,h,n';
  const lines = trace.timesMs.map(
    (t, i) =>
      `${t.toFixed(4)},${trace.voltageMv[i].toFixed(4)},${trace.iNaUaCm2[i].toFixed(4)},${trace.iKUaCm2[i].toFixed(4)},${trace.iLeakUaCm2[i].toFixed(4)},${trace.iStimUaCm2[i].toFixed(4)},${trace.mGate[i].toFixed(5)},${trace.hGate[i].toFixed(5)},${trace.nGate[i].toFixed(5)}`
  );
  return [header, ...lines].join('\n');
}

export interface NullclinePoint {
  voltageMv: number;
  nNullcline: number;
  vNullcline: number | null;
}

/**
 * Compute (V_m, n) phase-plane nullclines for the 2D Rinzel-reduced Hodgkin-Huxley slice:
 *   n-nullcline: n = n_inf(V)
 *   V-nullcline: n = ((I_stim - g_Na * m_inf(V)^3 * h0 * (V - E_Na) - g_L * (V - E_L)) / (g_K * (V - E_K)))^(1/4)
 */
export function computeHodgkinHuxleyNullclines(
  params: HodgkinHuxleyParams,
  vMin = -90,
  vMax = 55,
  numPoints = 150
): NullclinePoint[] {
  const gNaMax = params.ttxBlocked ? 0 : HH_G_NA;
  const gKMax = params.teaBlocked ? 0 : HH_G_K;
  const iStim = clamp(params.stimCurrentUaCm2, -50, 150);

  // Resting inactivation h0 at V = -65 mV
  const rRest = hhRates(-65.0);
  const h0 = rRest.alphaH / (rRest.alphaH + rRest.betaH);

  const count = Math.max(20, Math.floor(numPoints));
  const out: NullclinePoint[] = [];

  for (let i = 0; i < count; i++) {
    const v = vMin + (i / (count - 1)) * (vMax - vMin);
    const r = hhRates(v);
    const mInf = safeDiv(r.alphaM, r.alphaM + r.betaM, 0);
    const nInf = clamp(safeDiv(r.alphaN, r.alphaN + r.betaN, 0), 0, 1);

    let vNull: number | null = null;
    if (gKMax > 0 && Math.abs(v - HH_E_K) > 0.4) {
      const iNaFast = gNaMax * Math.pow(mInf, 3) * h0 * (v - HH_E_NA);
      const iLeak = HH_G_L * (v - HH_E_L);
      const n4 = (iStim - iNaFast - iLeak) / (gKMax * (v - HH_E_K));
      if (Number.isFinite(n4) && n4 >= 0 && n4 <= 1.2) {
        vNull = clamp(Math.pow(n4, 0.25), 0, 1);
      }
    }

    out.push({
      voltageMv: safeFinite(v, -65),
      nNullcline: safeFinite(nInf, 0),
      vNullcline: vNull,
    });
  }
  return out;
}

export interface FICurvePoint {
  currentUaCm2: number;
  firingRateHz: number;
  spikeCount: number;
}

export interface FICurveResult {
  points: FICurvePoint[];
  rheobaseUaCm2: number | null;
}

/**
 * Compute steady-state firing rate f (Hz) vs injected current I_stim (uA/cm^2)
 * using long-pulse RK4 integration and post-transient inter-spike intervals.
 */
export function computeHodgkinHuxleyFICurve(
  params: HodgkinHuxleyParams,
  currentsUaCm2: number[] = [0, 2, 4, 5, 6, 7, 8, 10, 12, 15, 20, 25, 30, 35, 40]
): FICurveResult {
  const points: FICurvePoint[] = [];
  let rheobaseUaCm2: number | null = null;

  for (const rawCurrent of currentsUaCm2) {
    const current = clamp(rawCurrent, -20, 120);
    const durationMs = 200;
    const pulseStartMs = 5;
    const pulseDurationMs = 190;
    const trace = simulateHodgkinHuxley(
      {
        ...params,
        durationMs,
        pulseStartMs,
        pulseDurationMs,
        stimCurrentUaCm2: current,
      },
      0.03
    );

    // Find action potential peaks after initial 30 ms transient
    const peakTimes: number[] = [];
    const vs = trace.voltageMv;
    const ts = trace.timesMs;
    for (let i = 1; i < vs.length - 1; i++) {
      if (ts[i] < 30 || ts[i] > pulseStartMs + pulseDurationMs) continue;
      if (vs[i] > 0 && vs[i] >= vs[i - 1] && vs[i] > vs[i + 1]) {
        if (peakTimes.length === 0 || ts[i] - peakTimes[peakTimes.length - 1] >= 2.0) {
          peakTimes.push(ts[i]);
        }
      }
    }

    let firingRateHz = 0;
    if (peakTimes.length >= 2) {
      let isiSum = 0;
      for (let k = 1; k < peakTimes.length; k++) {
        isiSum += peakTimes[k] - peakTimes[k - 1];
      }
      const meanIsiMs = isiSum / (peakTimes.length - 1);
      firingRateHz = safeDiv(1000, meanIsiMs, 0);
    }

    if (firingRateHz > 0 && rheobaseUaCm2 === null) {
      rheobaseUaCm2 = current;
    }

    points.push({
      currentUaCm2: current,
      firingRateHz: safeFinite(firingRateHz, 0),
      spikeCount: peakTimes.length,
    });
  }

  return { points, rheobaseUaCm2 };
}

/* ============================================================================
 * Instrument B: Optical Tweezers Brownian Calibration (Langevin + FFT PSD)
 * ========================================================================== */

const K_B = 1.380649e-23; // J/K

export interface TweezersParams {
  stiffnessPnUm: number; // trap stiffness kappa in pN/um (5 .. 300)
  beadRadiusUm: number; // polystyrene bead radius in um (0.2 .. 2.5)
  temperatureC: number; // fluid temperature in C (10 .. 45)
  viscosityMpaS: number; // water ~0.89 mPa*s at 25 C (0.5 .. 3.0)
  sampleRateHz: number; // acquisition rate (16384 .. 131072 Hz)
  seed: number;
}

export const DEFAULT_TWEEZERS_PARAMS: TweezersParams = {
  stiffnessPnUm: 50,
  beadRadiusUm: 0.5,
  temperatureC: 25,
  viscosityMpaS: 0.89,
  sampleRateHz: 65536,
  seed: 101,
};

export interface PsdPoint {
  freqHz: number;
  psdNm2Hz: number;
  lorentzianFitNm2Hz: number;
  logResidual?: number;
}

export interface PositionHistogramBin {
  binCenterNm: number;
  empiricalDensity: number;
  boltzmannTheoryDensity: number;
}

export interface TweezersResult {
  timesMs: number[];
  positionsNm: number[];
  psd: PsdPoint[];
  gammaNsM: number; // Stokes drag 6*pi*eta*a in N*s/m
  trueCornerFreqHz: number;
  fittedCornerFreqHz: number;
  fittedS0Nm2Hz: number;
  calibratedStiffnessPnUm: number;
  equipartitionStiffnessPnUm: number;
  rmsDisplacementNm: number;
  stiffnessDiscrepancyPct: number;
  equipartitionAgreement: 'EXCELLENT' | 'GOOD' | 'CHECK';
  residualMeanLog: number;
  residualStdLog: number;
  expectedResidualStdLog: number;
  positionHistogram: PositionHistogramBin[];
}

/**
 * Fit Lorentzian S(f) = S0 / (1 + (f / fc)^2) to averaged PSD points via Gauss-Newton
 * using log-residual weighting (equal relative error across frequency decades).
 */
export function fitLorentzianPsd(
  freqs: number[],
  psd: number[]
): { s0: number; fc: number } {
  const n = Math.min(freqs.length, psd.length);
  if (n < 6) return { s0: 1, fc: 500 };

  // Initial guess: S0 from lowest few bins, fc where PSD drops below S0/2
  let s0 = Math.max(1e-6, (psd[0] + psd[1] + psd[2]) / 3);
  let fc = freqs[Math.floor(n / 4)];
  for (let i = 0; i < n; i++) {
    if (psd[i] <= 0.5 * s0) {
      fc = Math.max(freqs[0], freqs[i]);
      break;
    }
  }

  for (let iter = 0; iter < 30; iter++) {
    const H = [
      [0, 0],
      [0, 0],
    ];
    const g = [0, 0];

    for (let i = 0; i < n; i++) {
      const f = freqs[i];
      const yObs = Math.max(1e-12, psd[i]);
      const u = f / fc;
      const denom = 1 + u * u;
      const yPred = s0 / denom;

      // Minimize sum (ln(yObs) - ln(yPred))^2 because Welch PSD errors are multiplicative!
      const r = Math.log(yObs) - Math.log(Math.max(1e-12, yPred));
      const dLogS0 = 1 / s0;
      const dLogFc = (2 * u * u) / (fc * denom);
      const J = [dLogS0, dLogFc];

      for (let a = 0; a < 2; a++) {
        g[a] += J[a] * r;
        for (let b = 0; b < 2; b++) {
          H[a][b] += J[a] * J[b];
        }
      }
    }

    H[0][0] += 1e-9;
    H[1][1] += 1e-9;
    const step = solveLinearSystem(H, g);
    if (!step) break;

    const nextS0 = clamp(s0 + 0.6 * step[0], 1e-9, 1e12);
    const nextFc = clamp(fc + 0.6 * step[1], 1.0, freqs[n - 1] * 2);
    if (Math.abs(nextFc - fc) / fc < 1e-5 && Math.abs(nextS0 - s0) / s0 < 1e-5) {
      s0 = nextS0;
      fc = nextFc;
      break;
    }
    s0 = nextS0;
    fc = nextFc;
  }

  return { s0: safeFinite(s0, 1), fc: safeFinite(fc, 500) };
}

/**
 * Simulate Brownian motion of a trapped bead via exact Ornstein-Uhlenbeck Langevin update,
 * compute block-averaged Welch FFT Power Spectral Density, and fit Lorentzian to calibrate kappa.
 */
export function simulateOpticalTweezers(
  params: TweezersParams,
  numBlocks = 24,
  blockSize = 1024
): TweezersResult {
  const kappaSi = clamp(params.stiffnessPnUm, 2, 500) * 1e-6; // pN/um -> N/m
  const radiusM = clamp(params.beadRadiusUm, 0.1, 5.0) * 1e-6;
  const tempK = clamp(params.temperatureC, 0, 80) + 273.15;
  const etaSi = clamp(params.viscosityMpaS, 0.2, 5.0) * 1e-3; // mPa*s -> Pa*s
  const fs = clamp(params.sampleRateHz, 4096, 262144);

  const gamma = 6 * Math.PI * etaSi * radiusM; // N*s/m
  const tauTrap = safeDiv(gamma, kappaSi, 1e-4);
  const dt = 1 / fs;
  const phi = safeExp(-dt / tauTrap, -50, 0);
  const sigmaThermM = Math.sqrt(Math.max(0, safeDiv(K_B * tempK, kappaSi, 1e-16)));
  const stepNoiseM = sigmaThermM * Math.sqrt(Math.max(0, 1 - phi * phi));

  const nBlocks = Math.floor(clamp(numBlocks, 4, 64));
  const N = Math.pow(2, Math.floor(Math.log2(clamp(blockSize, 256, 4096))));
  const totalSamples = nBlocks * N;

  const rng = createSeededRng(params.seed);
  let xM = sigmaThermM * sampleGaussian(rng);

  // Accumulate one-sided PSD across blocks
  const halfN = N >> 1;
  const psdAccum = new Float64Array(halfN);
  const real = new Float64Array(N);
  const imag = new Float64Array(N);

  const previewLimit = Math.min(800, totalSamples);
  const timesMs: number[] = [];
  const positionsNm: number[] = [];

  let sumX2Nm2 = 0;
  const allPositionsNm = new Float64Array(totalSamples);

  for (let b = 0; b < nBlocks; b++) {
    for (let i = 0; i < N; i++) {
      xM = phi * xM + stepNoiseM * sampleGaussian(rng);
      const xNm = xM * 1e9;
      real[i] = xNm;
      imag[i] = 0;
      sumX2Nm2 += xNm * xNm;

      const globalIdx = b * N + i;
      allPositionsNm[globalIdx] = xNm;
      if (globalIdx < previewLimit) {
        timesMs.push(globalIdx * dt * 1000);
        positionsNm.push(safeFinite(xNm, 0));
      }
    }

    computeRadix2FFT(real, imag);
    // One-sided PSD normalization: 2 / (N * fs)
    const norm = 2 / (N * fs);
    for (let k = 1; k < halfN; k++) {
      const mag2 = real[k] * real[k] + imag[k] * imag[k];
      psdAccum[k] += mag2 * norm;
    }
  }

  const df = fs / N;
  const freqsRaw: number[] = [];
  const psdRaw: number[] = [];
  // Exclude k=0 (DC) and high-frequency Nyquist rolloff (> 0.42 * fs) from Lorentzian fit
  const fitMaxK = Math.floor(0.4 * N);
  for (let k = 1; k < fitMaxK; k++) {
    freqsRaw.push(k * df);
    psdRaw.push(psdAccum[k] / nBlocks);
  }

  // Log-spaced / block-binned PSD for cleaner visualization & stable fitting across decades
  const { s0, fc } = fitLorentzianPsd(freqsRaw, psdRaw);

  const psd: PsdPoint[] = [];
  let sumLogRes = 0;
  let sumLogRes2 = 0;
  for (let k = 1; k < halfN; k++) {
    const f = k * df;
    if (f > 0.45 * fs) break;
    const val = psdAccum[k] / nBlocks;
    const fitVal = s0 / (1 + (f / fc) ** 2);
    const logRes = Math.log(Math.max(1e-18, val)) - Math.log(Math.max(1e-18, fitVal));
    sumLogRes += logRes;
    sumLogRes2 += logRes * logRes;
    psd.push({
      freqHz: safeFinite(f, 0),
      psdNm2Hz: safeFinite(val, 0),
      lorentzianFitNm2Hz: safeFinite(fitVal, 0),
      logResidual: safeFinite(logRes, 0),
    });
  }

  const trueCornerFreqHz = safeDiv(kappaSi, 2 * Math.PI * gamma, 100);
  const calibratedStiffnessSi = 2 * Math.PI * gamma * fc;
  const calibratedStiffnessPnUm = calibratedStiffnessSi * 1e6;

  const meanX2M2 = (sumX2Nm2 / totalSamples) * 1e-18;
  const equipartitionStiffnessPnUm = safeDiv(K_B * tempK, meanX2M2, kappaSi) * 1e6;
  const rmsDisplacementNm = Math.sqrt(Math.max(0, sumX2Nm2 / totalSamples));

  const stiffnessDiscrepancyPct = safeDiv(
    equipartitionStiffnessPnUm - calibratedStiffnessPnUm,
    calibratedStiffnessPnUm,
    0
  ) * 100;
  const absDisc = Math.abs(stiffnessDiscrepancyPct);
  const equipartitionAgreement: 'EXCELLENT' | 'GOOD' | 'CHECK' =
    absDisc <= 10 ? 'EXCELLENT' : absDisc <= 22 ? 'GOOD' : 'CHECK';

  const psdCount = Math.max(1, psd.length);
  const residualMeanLog = sumLogRes / psdCount;
  const residualVarLog = Math.max(0, sumLogRes2 / psdCount - residualMeanLog * residualMeanLog);
  const residualStdLog = Math.sqrt(residualVarLog);
  const expectedResidualStdLog = 1 / Math.sqrt(nBlocks);

  // Build empirical vs Boltzmann equilibrium position histogram over [-3.5 sigma, +3.5 sigma]
  const nBins = 24;
  const sigmaTheoryNm = Math.max(1, sigmaThermM * 1e9);
  const rangeNm = 3.5 * sigmaTheoryNm;
  const binWidth = (2 * rangeNm) / nBins;
  const histCounts = new Array<number>(nBins).fill(0);
  for (let i = 0; i < totalSamples; i++) {
    const x = allPositionsNm[i];
    if (x < -rangeNm || x > rangeNm) continue;
    const idx = Math.min(nBins - 1, Math.max(0, Math.floor((x + rangeNm) / binWidth)));
    histCounts[idx]++;
  }
  const positionHistogram: PositionHistogramBin[] = histCounts.map((cnt, idx) => {
    const binCenterNm = -rangeNm + (idx + 0.5) * binWidth;
    const empiricalDensity = cnt / (totalSamples * binWidth);
    const boltzmannTheoryDensity =
      (1 / (Math.sqrt(2 * Math.PI) * sigmaTheoryNm)) *
      safeExp(-0.5 * (binCenterNm / sigmaTheoryNm) ** 2);
    return {
      binCenterNm: safeFinite(binCenterNm, 0),
      empiricalDensity: safeFinite(empiricalDensity, 0),
      boltzmannTheoryDensity: safeFinite(boltzmannTheoryDensity, 0),
    };
  });

  return {
    timesMs,
    positionsNm,
    psd,
    gammaNsM: gamma,
    trueCornerFreqHz: safeFinite(trueCornerFreqHz, 0),
    fittedCornerFreqHz: safeFinite(fc, 0),
    fittedS0Nm2Hz: safeFinite(s0, 0),
    calibratedStiffnessPnUm: safeFinite(calibratedStiffnessPnUm, params.stiffnessPnUm),
    equipartitionStiffnessPnUm: safeFinite(equipartitionStiffnessPnUm, params.stiffnessPnUm),
    rmsDisplacementNm: safeFinite(rmsDisplacementNm, 0),
    stiffnessDiscrepancyPct: safeFinite(stiffnessDiscrepancyPct, 0),
    equipartitionAgreement,
    residualMeanLog: safeFinite(residualMeanLog, 0),
    residualStdLog: safeFinite(residualStdLog, 0),
    expectedResidualStdLog: safeFinite(expectedResidualStdLog, 0.2),
    positionHistogram,
  };
}

export function exportTweezersPsdCsv(result: TweezersResult): string {
  const header = 'freq_hz,psd_nm2_hz,lorentzian_fit_nm2_hz';
  const lines = result.psd.map(
    (p) => `${p.freqHz.toFixed(3)},${p.psdNm2Hz.toExponential(5)},${p.lorentzianFitNm2Hz.toExponential(5)}`
  );
  return [header, ...lines].join('\n');
}

export function importTweezersPsdCsv(csvText: string): PsdPoint[] {
  const rows = parseNumericCsv(csvText, 2);
  return rows
    .filter((r) => r[0] > 0 && r[1] > 0)
    .map((r) => ({
      freqHz: r[0],
      psdNm2Hz: r[1],
      lorentzianFitNm2Hz: r[2] ?? r[1],
    }));
}
