import {
  clamp,
  createSeededRng,
  parseNumericCsv,
  safeDiv,
  safeExp,
  safeFinite,
  sampleGaussian,
  solveLinearSystem,
} from './mathUtils';

export type SpectrometerSourceId =
  | 'mercury'
  | 'hydrogen'
  | 'helium'
  | 'neon'
  | 'sodium'
  | 'argon'
  | 'tungsten'
  | 'solar'
  | 'chlorophyll';

export type ReferenceElementId = 'H' | 'He' | 'Hg' | 'Ne' | 'Na' | 'Ar';

export interface ReferenceElementMeta {
  id: ReferenceElementId;
  name: string;
  color: string;
  lines: SpectralLine[];
}

export interface SpectralLine {
  wavelengthNm: number;
  relativeIntensity: number;
  label?: string;
}

export interface SpectrometerSourceMeta {
  id: SpectrometerSourceId;
  name: string;
  description: string;
  lines: SpectralLine[];
  continuumType: 'none' | 'solar_blackbody' | 'tungsten_blackbody' | 'led_chlorophyll';
}

export const REFERENCE_ELEMENT_LINES: Record<ReferenceElementId, ReferenceElementMeta> = {
  H: {
    id: 'H',
    name: 'Hydrogen (H)',
    color: '#fb7185',
    lines: [
      { wavelengthNm: 397.01, relativeIntensity: 0.16, label: 'Hε' },
      { wavelengthNm: 410.17, relativeIntensity: 0.28, label: 'Hδ' },
      { wavelengthNm: 434.05, relativeIntensity: 0.48, label: 'Hγ' },
      { wavelengthNm: 486.13, relativeIntensity: 0.74, label: 'Hβ' },
      { wavelengthNm: 656.28, relativeIntensity: 1.0, label: 'Hα' },
    ],
  },
  He: {
    id: 'He',
    name: 'Helium (He)',
    color: '#fbbf24',
    lines: [
      { wavelengthNm: 388.86, relativeIntensity: 0.45, label: 'He 389' },
      { wavelengthNm: 402.62, relativeIntensity: 0.35, label: 'He 403' },
      { wavelengthNm: 447.15, relativeIntensity: 0.65, label: 'He 447' },
      { wavelengthNm: 471.31, relativeIntensity: 0.32, label: 'He 471' },
      { wavelengthNm: 492.19, relativeIntensity: 0.42, label: 'He 492' },
      { wavelengthNm: 501.57, relativeIntensity: 0.58, label: 'He 502' },
      { wavelengthNm: 587.56, relativeIntensity: 1.0, label: 'He D3' },
      { wavelengthNm: 667.82, relativeIntensity: 0.62, label: 'He 668' },
      { wavelengthNm: 706.52, relativeIntensity: 0.48, label: 'He 707' },
    ],
  },
  Hg: {
    id: 'Hg',
    name: 'Mercury (Hg)',
    color: '#38bdf8',
    lines: [
      { wavelengthNm: 365.02, relativeIntensity: 0.38, label: 'Hg UV' },
      { wavelengthNm: 404.66, relativeIntensity: 0.72, label: 'Hg h' },
      { wavelengthNm: 435.83, relativeIntensity: 0.92, label: 'Hg g' },
      { wavelengthNm: 546.07, relativeIntensity: 1.0, label: 'Hg e' },
      { wavelengthNm: 576.96, relativeIntensity: 0.56, label: 'Hg 577' },
      { wavelengthNm: 579.07, relativeIntensity: 0.52, label: 'Hg 579' },
    ],
  },
  Ne: {
    id: 'Ne',
    name: 'Neon (Ne)',
    color: '#f97316',
    lines: [
      { wavelengthNm: 540.06, relativeIntensity: 0.22, label: 'Ne 540' },
      { wavelengthNm: 585.25, relativeIntensity: 0.85, label: 'Ne 585' },
      { wavelengthNm: 594.48, relativeIntensity: 0.48, label: 'Ne 594' },
      { wavelengthNm: 609.62, relativeIntensity: 0.62, label: 'Ne 610' },
      { wavelengthNm: 614.31, relativeIntensity: 0.78, label: 'Ne 614' },
      { wavelengthNm: 633.44, relativeIntensity: 0.74, label: 'Ne 633' },
      { wavelengthNm: 640.22, relativeIntensity: 1.0, label: 'Ne 640' },
      { wavelengthNm: 650.65, relativeIntensity: 0.68, label: 'Ne 651' },
      { wavelengthNm: 692.95, relativeIntensity: 0.45, label: 'Ne 693' },
      { wavelengthNm: 703.24, relativeIntensity: 0.58, label: 'Ne 703' },
    ],
  },
  Na: {
    id: 'Na',
    name: 'Sodium (Na)',
    color: '#fde047',
    lines: [
      { wavelengthNm: 568.82, relativeIntensity: 0.14, label: 'Na 569' },
      { wavelengthNm: 588.995, relativeIntensity: 1.0, label: 'Na D2' },
      { wavelengthNm: 589.592, relativeIntensity: 0.56, label: 'Na D1' },
      { wavelengthNm: 615.42, relativeIntensity: 0.12, label: 'Na 615' },
    ],
  },
  Ar: {
    id: 'Ar',
    name: 'Argon (Ar)',
    color: '#a78bfa',
    lines: [
      { wavelengthNm: 415.86, relativeIntensity: 0.55, label: 'Ar 416' },
      { wavelengthNm: 420.07, relativeIntensity: 0.42, label: 'Ar 420' },
      { wavelengthNm: 430.01, relativeIntensity: 0.34, label: 'Ar 430' },
      { wavelengthNm: 451.07, relativeIntensity: 0.36, label: 'Ar 451' },
      { wavelengthNm: 696.54, relativeIntensity: 0.88, label: 'Ar 697' },
      { wavelengthNm: 706.72, relativeIntensity: 0.72, label: 'Ar 707' },
      { wavelengthNm: 738.4, relativeIntensity: 0.64, label: 'Ar 738' },
      { wavelengthNm: 750.39, relativeIntensity: 0.95, label: 'Ar 750' },
    ],
  },
};

export const SPECTROMETER_SOURCES: Record<SpectrometerSourceId, SpectrometerSourceMeta> = {
  mercury: {
    id: 'mercury',
    name: 'Mercury (Hg) Vapor Calibration',
    description: 'Standard Hg emission lines (404.7, 435.8, 546.1, 577.0, 579.1 nm)',
    continuumType: 'none',
    lines: [
      { wavelengthNm: 365.02, relativeIntensity: 0.38, label: 'Hg UV' },
      { wavelengthNm: 404.66, relativeIntensity: 0.72, label: 'Hg h (Violet)' },
      { wavelengthNm: 435.83, relativeIntensity: 0.92, label: 'Hg g (Blue)' },
      { wavelengthNm: 546.07, relativeIntensity: 1.0, label: 'Hg e (Green)' },
      { wavelengthNm: 576.96, relativeIntensity: 0.56, label: 'Hg Yellow-1' },
      { wavelengthNm: 579.07, relativeIntensity: 0.52, label: 'Hg Yellow-2' },
    ],
  },
  hydrogen: {
    id: 'hydrogen',
    name: 'Hydrogen Balmer Series',
    description: 'Atomic H transitions n -> 2 (H-alpha 656.3, H-beta 486.1, H-gamma 434.0 nm)',
    continuumType: 'none',
    lines: [
      { wavelengthNm: 397.01, relativeIntensity: 0.16, label: 'H-epsilon' },
      { wavelengthNm: 410.17, relativeIntensity: 0.28, label: 'H-delta' },
      { wavelengthNm: 434.05, relativeIntensity: 0.48, label: 'H-gamma' },
      { wavelengthNm: 486.13, relativeIntensity: 0.74, label: 'H-beta' },
      { wavelengthNm: 656.28, relativeIntensity: 1.0, label: 'H-alpha' },
    ],
  },
  helium: {
    id: 'helium',
    name: 'Helium (He) Discharge',
    description: 'Neutral He lines (447.2, 501.6, 587.6 D3, 667.8, 706.5 nm)',
    continuumType: 'none',
    lines: REFERENCE_ELEMENT_LINES.He.lines,
  },
  neon: {
    id: 'neon',
    name: 'Neon (Ne) Discharge',
    description: 'Dense orange-red Ne emission multiplet (585 - 703 nm)',
    continuumType: 'none',
    lines: [
      { wavelengthNm: 540.06, relativeIntensity: 0.22, label: 'Ne 540' },
      { wavelengthNm: 585.25, relativeIntensity: 0.85, label: 'Ne 585' },
      { wavelengthNm: 594.48, relativeIntensity: 0.48, label: 'Ne 594' },
      { wavelengthNm: 609.62, relativeIntensity: 0.62, label: 'Ne 610' },
      { wavelengthNm: 614.31, relativeIntensity: 0.78, label: 'Ne 614' },
      { wavelengthNm: 633.44, relativeIntensity: 0.74, label: 'Ne 633' },
      { wavelengthNm: 640.22, relativeIntensity: 1.0, label: 'Ne 640' },
      { wavelengthNm: 650.65, relativeIntensity: 0.68, label: 'Ne 651' },
      { wavelengthNm: 692.95, relativeIntensity: 0.45, label: 'Ne 693' },
      { wavelengthNm: 703.24, relativeIntensity: 0.58, label: 'Ne 703' },
    ],
  },
  sodium: {
    id: 'sodium',
    name: 'Sodium (Na) D-Doublet',
    description: 'Fine-structure doublet D2 (588.995 nm) & D1 (589.592 nm)',
    continuumType: 'none',
    lines: [
      { wavelengthNm: 568.82, relativeIntensity: 0.14, label: 'Na 569' },
      { wavelengthNm: 588.995, relativeIntensity: 1.0, label: 'Na D2' },
      { wavelengthNm: 589.592, relativeIntensity: 0.56, label: 'Na D1' },
      { wavelengthNm: 615.42, relativeIntensity: 0.12, label: 'Na 615' },
    ],
  },
  argon: {
    id: 'argon',
    name: 'Argon (Ar) Calibration Lamp',
    description: 'Near-UV/Red Ar calibration lines (415.9, 696.5, 706.7, 750.4 nm)',
    continuumType: 'none',
    lines: REFERENCE_ELEMENT_LINES.Ar.lines,
  },
  tungsten: {
    id: 'tungsten',
    name: 'Tungsten Halogen Filament (2900 K)',
    description: 'Incandescent 2900 K blackbody continuum for Planck temperature fitting',
    continuumType: 'tungsten_blackbody',
    lines: [],
  },
  solar: {
    id: 'solar',
    name: 'Solar Fraunhofer Absorption',
    description: '5778 K solar continuum with Ca II, H-beta, Mg b, Na D, H-alpha absorption dips',
    continuumType: 'solar_blackbody',
    lines: [
      { wavelengthNm: 393.37, relativeIntensity: 0.62, label: 'Ca II K' },
      { wavelengthNm: 396.85, relativeIntensity: 0.56, label: 'Ca II H' },
      { wavelengthNm: 410.17, relativeIntensity: 0.35, label: 'H-delta' },
      { wavelengthNm: 430.77, relativeIntensity: 0.48, label: 'G-band' },
      { wavelengthNm: 486.13, relativeIntensity: 0.44, label: 'H-beta (F)' },
      { wavelengthNm: 518.36, relativeIntensity: 0.46, label: 'Mg b1' },
      { wavelengthNm: 589.29, relativeIntensity: 0.52, label: 'Na D' },
      { wavelengthNm: 656.28, relativeIntensity: 0.49, label: 'H-alpha (C)' },
      { wavelengthNm: 686.72, relativeIntensity: 0.55, label: 'O2 B-band' },
    ],
  },
  chlorophyll: {
    id: 'chlorophyll',
    name: 'White LED + Chlorophyll-a Fluorescence',
    description: '450 nm blue pump, phosphor broad band, Soret absorption & 683 nm emission',
    continuumType: 'led_chlorophyll',
    lines: [
      { wavelengthNm: 450.0, relativeIntensity: 0.72, label: 'LED Pump' },
      { wavelengthNm: 683.0, relativeIntensity: 0.92, label: 'Chl-a Fl.' },
    ],
  },
};

export interface CalibrationPoint {
  pixel: number;
  wavelengthNm: number;
}

export interface CalibrationResult {
  order: 1 | 2;
  coefficients: [number, number, number]; // c0 + c1*x + c2*x^2
  rmsResidualNm: number;
  valid: boolean;
}

export interface DetectedPeak {
  pixel: number;
  centerNm: number;
  amplitude: number;
  baseline: number;
  sigmaNm: number;
  fwhmNm: number;
  resolvingPower: number;
  rSquared: number;
}

export interface SpectrumData {
  pixels: number[];
  wavelengthsNm: number[];
  intensities: number[];
  referenceIntensities: number[];
  transmittance: number[];
  absorbance: number[];
  peaks: DetectedPeak[];
}

/** True grating mapping with slight realistic quadratic dispersion curvature */
export function defaultTrueWavelengthForPixel(
  pixel: number,
  numPixels = 1024,
  minNm = 350,
  maxNm = 750
): number {
  const u = clamp(safeDiv(pixel, Math.max(1, numPixels - 1), 0), 0, 1);
  // Subtle non-linearity (~3 nm mid-band curvature from flat sensor projection of grating)
  return minNm + (maxNm - minNm) * (0.97 * u + 0.03 * u * u);
}

/** Fit linear (order=1) or quadratic (order=2) polynomial lambda(px) = c0 + c1*px + c2*px^2 */
export function fitCalibrationPolynomial(
  points: CalibrationPoint[],
  requestedOrder: 1 | 2 = 2
): CalibrationResult {
  const validPts = points.filter(
    (p) => Number.isFinite(p.pixel) && Number.isFinite(p.wavelengthNm)
  );
  if (validPts.length < 2) {
    return {
      order: 1,
      coefficients: [350, 0.391, 0],
      rmsResidualNm: 0,
      valid: false,
    };
  }

  const order: 1 | 2 = requestedOrder === 2 && validPts.length >= 3 ? 2 : 1;

  if (order === 1) {
    let sx = 0;
    let sy = 0;
    let sxx = 0;
    let sxy = 0;
    const n = validPts.length;
    for (const p of validPts) {
      sx += p.pixel;
      sy += p.wavelengthNm;
      sxx += p.pixel * p.pixel;
      sxy += p.pixel * p.wavelengthNm;
    }
    const denom = n * sxx - sx * sx;
    if (Math.abs(denom) < 1e-12) {
      return { order: 1, coefficients: [350, 0.391, 0], rmsResidualNm: 0, valid: false };
    }
    const c1 = (n * sxy - sx * sy) / denom;
    const c0 = (sy - c1 * sx) / n;
    let sse = 0;
    for (const p of validPts) {
      const err = p.wavelengthNm - (c0 + c1 * p.pixel);
      sse += err * err;
    }
    return {
      order: 1,
      coefficients: [safeFinite(c0, 350), safeFinite(c1, 0.4), 0],
      rmsResidualNm: Math.sqrt(sse / n),
      valid: true,
    };
  }

  // Quadratic least squares via normal equations (normalized pixel x in [0,1] for conditioning)
  const maxPx = Math.max(
    1,
    ...validPts.map((p) => Math.abs(p.pixel))
  );
  const A = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  const b = [0, 0, 0];
  for (const p of validPts) {
    const u = p.pixel / maxPx;
    const phi = [1, u, u * u];
    for (let i = 0; i < 3; i++) {
      b[i] += phi[i] * p.wavelengthNm;
      for (let j = 0; j < 3; j++) {
        A[i][j] += phi[i] * phi[j];
      }
    }
  }
  const sol = solveLinearSystem(A, b);
  if (!sol) {
    return fitCalibrationPolynomial(validPts, 1);
  }
  const c0 = sol[0];
  const c1 = sol[1] / maxPx;
  const c2 = sol[2] / (maxPx * maxPx);

  let sse = 0;
  for (const p of validPts) {
    const pred = c0 + c1 * p.pixel + c2 * p.pixel * p.pixel;
    const err = p.wavelengthNm - pred;
    sse += err * err;
  }

  return {
    order: 2,
    coefficients: [safeFinite(c0, 350), safeFinite(c1, 0.4), safeFinite(c2, 0)],
    rmsResidualNm: Math.sqrt(sse / validPts.length),
    valid: true,
  };
}

export function applyCalibration(pixel: number, cal: CalibrationResult): number {
  const [c0, c1, c2] = cal.coefficients;
  const nm = c0 + c1 * pixel + c2 * pixel * pixel;
  return clamp(nm, 180, 1400);
}

/** Generate synthetic raw pixel intensity spectrum (and reference white continuum) */
export function generateSyntheticSpectrum(
  sourceId: SpectrometerSourceId,
  options?: {
    numPixels?: number;
    slitWidthNm?: number;
    noiseLevel?: number;
    seed?: number;
  }
): { pixels: number[]; intensities: number[]; reference: number[]; trueWavelengths: number[] } {
  const numPixels = Math.floor(clamp(options?.numPixels ?? 1024, 128, 2048));
  const slitWidthNm = clamp(options?.slitWidthNm ?? 1.2, 0.15, 8.0);
  const sigma = slitWidthNm / 2.35482;
  const noiseLevel = clamp(options?.noiseLevel ?? 0.008, 0, 0.15);
  const rng = createSeededRng(options?.seed ?? 777);

  const meta = SPECTROMETER_SOURCES[sourceId];
  const pixels: number[] = new Array(numPixels);
  const trueWavelengths: number[] = new Array(numPixels);
  const intensities: number[] = new Array(numPixels);
  const reference: number[] = new Array(numPixels);

  for (let i = 0; i < numPixels; i++) {
    pixels[i] = i;
    const nm = defaultTrueWavelengthForPixel(i, numPixels);
    trueWavelengths[i] = nm;

    // Reference broadband white halogen-like continuum (smooth over 380-750 nm)
    const refVal =
      0.15 +
      0.85 * Math.exp(-(((nm - 565) / 135) ** 2) / 2) * (1 - 0.15 * Math.exp(-(((nm - 420) / 40) ** 2)));
    reference[i] = clamp(refVal, 0.05, 1.0);

    let val = 0.015;
    if (meta.continuumType === 'none') {
      for (const line of meta.lines) {
        const dz = (nm - line.wavelengthNm) / sigma;
        if (Math.abs(dz) < 8) {
          val += line.relativeIntensity * safeExp(-0.5 * dz * dz);
        }
      }
    } else if (meta.continuumType === 'solar_blackbody') {
      // Normalized 5778 K Planck curve shape across visible
      const T = 5778;
      const lamM = nm * 1e-9;
      const c2 = 0.01438777; // hc/k_B in m*K
      const rawPlanck = 1 / (lamM ** 5 * (Math.exp(c2 / (lamM * T)) - 1));
      const peakPlanck = 1 / ((501e-9) ** 5 * (Math.exp(c2 / (501e-9 * T)) - 1));
      let continuum = 0.92 * safeDiv(rawPlanck, peakPlanck, 0.5);
      // Apply Fraunhofer absorption dips
      for (const line of meta.lines) {
        const absSigma = Math.max(0.7, sigma * 1.15);
        const dz = (nm - line.wavelengthNm) / absSigma;
        if (Math.abs(dz) < 7) {
          continuum *= 1 - line.relativeIntensity * 0.85 * safeExp(-0.5 * dz * dz);
        }
      }
      val = continuum;
    } else if (meta.continuumType === 'tungsten_blackbody') {
      // Normalized 2900 K Planck continuum across visible (relative to 750 nm)
      const T = 2900;
      const lamM = nm * 1e-9;
      const c2 = 0.01438777;
      const rawPlanck = 1 / (lamM ** 5 * (Math.exp(c2 / (lamM * T)) - 1));
      const refPlanck = 1 / ((750e-9) ** 5 * (Math.exp(c2 / (750e-9 * T)) - 1));
      val = 0.92 * safeDiv(rawPlanck, refPlanck, 0.5);
    } else if (meta.continuumType === 'led_chlorophyll') {
      // Blue LED pump at 450 nm + yellow YAG phosphor broad emission + Chl-a Soret/Q-band absorption + 683 nm fluorescence
      const ledPump = 0.78 * safeExp(-0.5 * ((nm - 450) / 11) ** 2);
      const phosphor = 0.55 * safeExp(-0.5 * ((nm - 555) / 52) ** 2);
      const soretAbs = 1 - 0.58 * safeExp(-0.5 * ((nm - 432) / 14) ** 2);
      const qBandAbs = 1 - 0.65 * safeExp(-0.5 * ((nm - 662) / 10) ** 2);
      const chlFluorescence = 0.88 * safeExp(-0.5 * ((nm - 683) / Math.max(5.5, sigma * 2.5)) ** 2);
      val = (ledPump + phosphor) * soretAbs * qBandAbs + chlFluorescence;
    }

    val += sampleGaussian(rng) * noiseLevel;
    intensities[i] = clamp(val, 0, 1.2);
  }

  return { pixels, intensities, reference, trueWavelengths };
}

/** Fit single Gaussian B + A * exp(-(x - mu)^2 / (2*sigma^2)) around a peak index */
function fitGaussianAroundPeak(
  wavelengths: number[],
  intensities: number[],
  peakIdx: number
): DetectedPeak | null {
  const n = wavelengths.length;
  if (peakIdx <= 1 || peakIdx >= n - 2) return null;

  const yPeak = intensities[peakIdx];
  // Estimate half-width by walking left and right
  let left = peakIdx;
  let right = peakIdx;
  const localMinLeft = Math.min(
    ...intensities.slice(Math.max(0, peakIdx - 25), peakIdx + 1)
  );
  const localMinRight = Math.min(
    ...intensities.slice(peakIdx, Math.min(n, peakIdx + 26))
  );
  let B = Math.max(0, 0.5 * (localMinLeft + localMinRight));
  const halfLevel = B + 0.5 * Math.max(1e-6, yPeak - B);

  while (left > 0 && intensities[left] > halfLevel && peakIdx - left < 30) left--;
  while (right < n - 1 && intensities[right] > halfLevel && right - peakIdx < 30) right++;

  const halfSpan = Math.max(3, Math.min(24, Math.max(peakIdx - left, right - peakIdx) * 2));
  const i0 = Math.max(0, peakIdx - halfSpan);
  const i1 = Math.min(n - 1, peakIdx + halfSpan);

  let A = Math.max(1e-4, yPeak - B);
  let mu = wavelengths[peakIdx];
  const fwhmGuess = Math.max(0.25, Math.abs(wavelengths[right] - wavelengths[left]));
  let sigma = clamp(fwhmGuess / 2.35482, 0.08, 40);

  // Gauss-Newton refinement (15 iterations)
  for (let iter = 0; iter < 15; iter++) {
    const H = [
      [0, 0, 0, 0],
      [0, 0, 0, 0],
      [0, 0, 0, 0],
      [0, 0, 0, 0],
    ];
    const g = [0, 0, 0, 0];

    for (let i = i0; i <= i1; i++) {
      const x = wavelengths[i];
      const dx = x - mu;
      const e = safeExp(-0.5 * (dx / sigma) ** 2);
      const pred = B + A * e;
      const r = intensities[i] - pred;
      const J = [
        1,
        e,
        (A * e * dx) / (sigma * sigma),
        (A * e * dx * dx) / (sigma * sigma * sigma),
      ];
      for (let a = 0; a < 4; a++) {
        g[a] += J[a] * r;
        for (let b = 0; b < 4; b++) {
          H[a][b] += J[a] * J[b];
        }
      }
    }

    for (let d = 0; d < 4; d++) H[d][d] += 1e-4;
    const step = solveLinearSystem(H, g);
    if (!step) break;

    const nextB = clamp(B + 0.7 * step[0], 0, yPeak);
    const nextA = clamp(A + 0.7 * step[1], 1e-4, 5.0);
    const nextMu = clamp(mu + 0.7 * step[2], wavelengths[i0], wavelengths[i1]);
    const nextSigma = clamp(sigma + 0.7 * step[3], 0.05, 40);

    const moved =
      Math.abs(nextMu - mu) + Math.abs(nextSigma - sigma) + Math.abs(nextA - A);
    B = nextB;
    A = nextA;
    mu = nextMu;
    sigma = nextSigma;
    if (moved < 1e-5) break;
  }

  // Compute R^2 inside local window
  let meanY = 0;
  const count = i1 - i0 + 1;
  for (let i = i0; i <= i1; i++) meanY += intensities[i];
  meanY /= count;
  let sst = 0;
  let sse = 0;
  for (let i = i0; i <= i1; i++) {
    const dx = wavelengths[i] - mu;
    const pred = B + A * safeExp(-0.5 * (dx / sigma) ** 2);
    sse += (intensities[i] - pred) ** 2;
    sst += (intensities[i] - meanY) ** 2;
  }
  const rSquared = clamp(1 - safeDiv(sse, sst, 0), 0, 1);
  const fwhmNm = 2.354820045 * sigma;
  const resolvingPower = safeDiv(mu, fwhmNm, 0);

  return {
    pixel: peakIdx,
    centerNm: safeFinite(mu, wavelengths[peakIdx]),
    amplitude: safeFinite(A, 0),
    baseline: safeFinite(B, 0),
    sigmaNm: safeFinite(sigma, 0.5),
    fwhmNm: safeFinite(fwhmNm, 1.0),
    resolvingPower: safeFinite(resolvingPower, 0),
    rSquared,
  };
}

/** Detect prominent local maxima and fit Gaussian FWHMs */
export function detectAndFitPeaks(
  wavelengths: number[],
  intensities: number[],
  minProminenceRatio = 0.08,
  maxPeaks = 12
): DetectedPeak[] {
  const n = Math.min(wavelengths.length, intensities.length);
  if (n < 7) return [];

  let minVal = Infinity;
  let maxVal = -Infinity;
  for (let i = 0; i < n; i++) {
    if (intensities[i] < minVal) minVal = intensities[i];
    if (intensities[i] > maxVal) maxVal = intensities[i];
  }
  const span = Math.max(1e-6, maxVal - minVal);
  const threshold = minVal + clamp(minProminenceRatio, 0.02, 0.9) * span;

  const candidateIndices: number[] = [];
  for (let i = 2; i < n - 2; i++) {
    const v = intensities[i];
    if (
      v >= threshold &&
      v > intensities[i - 1] &&
      v >= intensities[i + 1] &&
      v >= intensities[i - 2] &&
      v >= intensities[i + 2]
    ) {
      candidateIndices.push(i);
    }
  }

  // Sort by intensity descending and enforce minimum pixel separation
  candidateIndices.sort((a, b) => intensities[b] - intensities[a]);
  const selected: number[] = [];
  const minPixelSep = Math.max(3, Math.floor(n / 180));
  for (const idx of candidateIndices) {
    if (selected.every((s) => Math.abs(s - idx) >= minPixelSep)) {
      selected.push(idx);
      if (selected.length >= maxPeaks) break;
    }
  }

  const peaks: DetectedPeak[] = [];
  for (const idx of selected) {
    const fit = fitGaussianAroundPeak(wavelengths, intensities, idx);
    if (fit) peaks.push(fit);
  }
  peaks.sort((a, b) => a.centerNm - b.centerNm);
  return peaks;
}

/** Compute full calibrated spectrum with Beer-Lambert transmission & absorbance */
export function processSpectrum(
  rawIntensities: number[],
  referenceIntensities: number[],
  calibration: CalibrationResult,
  minProminenceRatio = 0.08
): SpectrumData {
  const n = rawIntensities.length;
  const pixels: number[] = new Array(n);
  const wavelengthsNm: number[] = new Array(n);
  const intensities: number[] = new Array(n);
  const reference: number[] = new Array(n);
  const transmittance: number[] = new Array(n);
  const absorbance: number[] = new Array(n);

  for (let i = 0; i < n; i++) {
    pixels[i] = i;
    wavelengthsNm[i] = applyCalibration(i, calibration);
    const val = clamp(safeFinite(rawIntensities[i], 0), 0, 10);
    const ref = clamp(safeFinite(referenceIntensities[i] ?? 1, 1), 1e-4, 10);
    intensities[i] = val;
    reference[i] = ref;
    const T = clamp(safeDiv(val, ref, 1), 1e-4, 1.5);
    transmittance[i] = T;
    absorbance[i] = clamp(-Math.log10(Math.min(T, 1.0)), 0, 4.0);
  }

  const peaks = detectAndFitPeaks(wavelengthsNm, intensities, minProminenceRatio);

  return {
    pixels,
    wavelengthsNm,
    intensities,
    referenceIntensities: reference,
    transmittance,
    absorbance,
    peaks,
  };
}

/**
 * Extract 1D horizontal intensity strip from an RGBA image buffer.
 * Averages vertically over [yStartFrac, yEndFrac] and computes perceptual luminance.
 */
export function extractStripFromRgba(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  yStartFrac = 0.35,
  yEndFrac = 0.65
): number[] {
  if (width <= 0 || height <= 0 || rgba.length < width * height * 4) return [];
  const y0 = Math.floor(clamp(yStartFrac, 0, 0.95) * height);
  const y1 = Math.max(y0 + 1, Math.floor(clamp(yEndFrac, 0.05, 1) * height));
  const rowCount = y1 - y0;
  const strip = new Array<number>(width).fill(0);

  for (let x = 0; x < width; x++) {
    let sum = 0;
    for (let y = y0; y < y1; y++) {
      const idx = (y * width + x) * 4;
      const r = rgba[idx];
      const g = rgba[idx + 1];
      const b = rgba[idx + 2];
      // Luminance normalized to [0, 1]
      sum += (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
    }
    strip[x] = clamp(sum / rowCount, 0, 1);
  }
  return strip;
}

/**
 * Convert wavelength in [380, 750] nm to clamped RGB components in [0, 255].
 * Wavelengths outside [380, 750] nm smoothly clamp to black (0, 0, 0).
 */
export function wavelengthToRgbComponents(nm: number): { r: number; g: number; b: number } {
  if (!Number.isFinite(nm)) return { r: 0, g: 0, b: 0 };
  const w = nm;
  if (w < 380 || w > 750) {
    return { r: 0, g: 0, b: 0 };
  }

  let r = 0;
  let g = 0;
  let b = 0;
  if (w >= 380 && w < 440) {
    r = -(w - 440) / (440 - 380);
    g = 0;
    b = 1;
  } else if (w >= 440 && w < 490) {
    r = 0;
    g = (w - 440) / (490 - 440);
    b = 1;
  } else if (w >= 490 && w < 510) {
    r = 0;
    g = 1;
    b = -(w - 510) / (510 - 490);
  } else if (w >= 510 && w < 580) {
    r = (w - 510) / (580 - 510);
    g = 1;
    b = 0;
  } else if (w >= 580 && w < 645) {
    r = 1;
    g = -(w - 645) / (645 - 580);
    b = 0;
  } else {
    r = 1;
    g = 0;
    b = 0;
  }

  let factor = 1.0;
  if (w < 420) factor = 0.25 + (0.75 * (w - 380)) / (420 - 380);
  else if (w > 700) factor = 0.25 + (0.75 * (750 - w)) / (750 - 700);

  return {
    r: Math.round(clamp(255 * Math.pow(Math.max(0, r * factor), 0.8), 0, 255)),
    g: Math.round(clamp(255 * Math.pow(Math.max(0, g * factor), 0.8), 0, 255)),
    b: Math.round(clamp(255 * Math.pow(Math.max(0, b * factor), 0.8), 0, 255)),
  };
}

/** Convert wavelength (380 - 750 nm) to approximate visible CSS RGB color */
export function wavelengthToRgb(nm: number): string {
  const { r, g, b } = wavelengthToRgbComponents(nm);
  return `rgb(${r}, ${g}, ${b})`;
}

/* ============================================================================
 * Reference Element Line Matching & Planck Blackbody Temperature Fitter (v2)
 * ========================================================================== */

export interface ReferenceLineMatch {
  element: ReferenceElementId;
  lineWavelengthNm: number;
  label: string;
  deltaNm: number;
}

export function matchPeakToReferenceLines(
  peakNm: number,
  elements: ReferenceElementId[],
  toleranceNm = 2.5
): ReferenceLineMatch | null {
  if (!Number.isFinite(peakNm) || elements.length === 0) return null;
  let best: ReferenceLineMatch | null = null;
  let bestAbs = Math.max(0.1, toleranceNm);

  for (const el of elements) {
    const meta = REFERENCE_ELEMENT_LINES[el];
    if (!meta) continue;
    for (const line of meta.lines) {
      const delta = peakNm - line.wavelengthNm;
      if (Math.abs(delta) <= bestAbs) {
        bestAbs = Math.abs(delta);
        best = {
          element: el,
          lineWavelengthNm: line.wavelengthNm,
          label: line.label ?? `${el} ${line.wavelengthNm.toFixed(1)}`,
          deltaNm: delta,
        };
      }
    }
  }
  return best;
}

export const PLANCK_C2_M_K = 0.0143877688; // hc / k_B in m * K
export const WIEN_DISPLACEMENT_NM_K = 2897771.955; // b in nm * K

/**
 * Compute Planck spectral radiance B_lambda(T) normalized to 1.0 at Wien's peak lambda_max = b / T.
 */
export function planckSpectralRadianceNormalized(wavelengthNm: number, temperatureK: number): number {
  const lamNm = clamp(wavelengthNm, 50, 20000);
  const T = clamp(temperatureK, 300, 30000);
  const peakLamNm = WIEN_DISPLACEMENT_NM_K / T;

  const x = clamp(PLANCK_C2_M_K / (lamNm * 1e-9 * T), 1e-4, 80);
  const xPeak = clamp(PLANCK_C2_M_K / (peakLamNm * 1e-9 * T), 1e-4, 80);

  const ratio =
    Math.pow(peakLamNm / lamNm, 5) * safeDiv(Math.exp(xPeak) - 1, Math.exp(x) - 1, 0);
  return clamp(safeFinite(ratio, 0), 0, 1.5);
}

export interface PlanckFitResult {
  temperatureK: number;
  wienPeakNm: number;
  scale: number;
  rSquared: number;
  fittedCurve: number[];
  valid: boolean;
}

/**
 * Fit continuum spectrum to Planck blackbody curve B_lambda(T) over visible/NIR wavelengths.
 * Uses coarse-to-fine golden-section search + asymmetric continuum weighting to ignore
 * narrow Fraunhofer absorption dips while remaining unbiased on smooth blackbody curves.
 */
export function fitPlanckTemperature(
  wavelengthsNm: number[],
  intensities: number[],
  minTempK = 1200,
  maxTempK = 15000
): PlanckFitResult {
  const n = Math.min(wavelengthsNm.length, intensities.length);
  const emptyCurve = new Array<number>(n).fill(0);
  if (n < 10) {
    return {
      temperatureK: 5778,
      wienPeakNm: WIEN_DISPLACEMENT_NM_K / 5778,
      scale: 0,
      rSquared: 0,
      fittedCurve: emptyCurve,
      valid: false,
    };
  }

  const indices: number[] = [];
  for (let i = 0; i < n; i++) {
    const wl = wavelengthsNm[i];
    const y = intensities[i];
    if (Number.isFinite(wl) && Number.isFinite(y) && wl >= 360 && wl <= 1100 && y >= 0) {
      indices.push(i);
    }
  }

  if (indices.length < 10) {
    return {
      temperatureK: 5778,
      wienPeakNm: WIEN_DISPLACEMENT_NM_K / 5778,
      scale: 0,
      rSquared: 0,
      fittedCurve: emptyCurve,
      valid: false,
    };
  }

  const weights = new Float64Array(indices.length).fill(1);

  const evalLossForTemp = (T: number): { sse: number; scale: number } => {
    let sbb = 0;
    let syb = 0;
    const basis = new Float64Array(indices.length);
    for (let k = 0; k < indices.length; k++) {
      const idx = indices[k];
      const b = planckSpectralRadianceNormalized(wavelengthsNm[idx], T);
      basis[k] = b;
      const w = weights[k];
      sbb += w * b * b;
      syb += w * intensities[idx] * b;
    }
    const scale = Math.max(0, safeDiv(syb, sbb, 0));
    let sse = 0;
    for (let k = 0; k < indices.length; k++) {
      const idx = indices[k];
      const r = intensities[idx] - scale * basis[k];
      sse += weights[k] * r * r;
    }
    return { sse, scale };
  };

  const findBestTemp = (): { T: number; scale: number } => {
    const lo = clamp(minTempK, 500, 20000);
    const hi = Math.max(lo + 200, clamp(maxTempK, 600, 25000));
    let bestT = 5000;
    let bestSse = Infinity;

    const steps = 60;
    for (let s = 0; s <= steps; s++) {
      const T = lo + (s / steps) * (hi - lo);
      const res = evalLossForTemp(T);
      if (res.sse < bestSse) {
        bestSse = res.sse;
        bestT = T;
      }
    }

    const span = (hi - lo) / steps;
    let a = Math.max(lo, bestT - span);
    let b = Math.min(hi, bestT + span);
    const phi = (Math.sqrt(5) - 1) / 2;
    let c = b - phi * (b - a);
    let d = a + phi * (b - a);
    let fc = evalLossForTemp(c).sse;
    let fd = evalLossForTemp(d).sse;

    for (let iter = 0; iter < 30; iter++) {
      if (fc < fd) {
        b = d;
        d = c;
        fd = fc;
        c = b - phi * (b - a);
        fc = evalLossForTemp(c).sse;
      } else {
        a = c;
        c = d;
        fc = fd;
        d = a + phi * (b - a);
        fd = evalLossForTemp(d).sse;
      }
    }
    const finalT = 0.5 * (a + b);
    const finalRes = evalLossForTemp(finalT);
    return { T: finalT, scale: finalRes.scale };
  };

  // Pass 1: unweighted fit
  let { T, scale } = findBestTemp();

  // Pass 2: gently downweight sharp absorption dips (> 12% below continuum) so Fraunhofer lines
  // do not bias solar continuum temperature, while keeping smooth noisy Planck spectra untouched.
  let dipCount = 0;
  for (let k = 0; k < indices.length; k++) {
    const idx = indices[k];
    const pred = scale * planckSpectralRadianceNormalized(wavelengthsNm[idx], T);
    if (pred > 0.1 && intensities[idx] < pred * 0.85) {
      weights[k] = 0.15;
      dipCount++;
    }
  }
  if (dipCount > 0 && dipCount < indices.length * 0.35) {
    const refined = findBestTemp();
    T = refined.T;
    scale = refined.scale;
  }

  let meanY = 0;
  for (const idx of indices) meanY += intensities[idx];
  meanY /= indices.length;

  let sse = 0;
  let sst = 0;
  const fittedCurve = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    fittedCurve[i] = safeFinite(scale * planckSpectralRadianceNormalized(wavelengthsNm[i], T), 0);
  }
  for (const idx of indices) {
    sse += (intensities[idx] - fittedCurve[idx]) ** 2;
    sst += (intensities[idx] - meanY) ** 2;
  }

  const rSquared = clamp(1 - safeDiv(sse, sst, 0), 0, 1);

  return {
    temperatureK: safeFinite(T, 5778),
    wienPeakNm: safeFinite(WIEN_DISPLACEMENT_NM_K / T, 501.5),
    scale: safeFinite(scale, 0),
    rSquared,
    fittedCurve,
    valid: rSquared > 0.35,
  };
}

export function exportSpectrumCsv(data: SpectrumData): string {
  const header = 'pixel,wavelength_nm,intensity,reference,transmittance,absorbance';
  const lines = data.pixels.map(
    (px, i) =>
      `${px},${data.wavelengthsNm[i].toFixed(3)},${data.intensities[i].toFixed(5)},${data.referenceIntensities[i].toFixed(5)},${data.transmittance[i].toFixed(5)},${data.absorbance[i].toFixed(5)}`
  );
  return [header, ...lines].join('\n');
}

export function importSpectrumCsv(csvText: string): {
  wavelengthsNm?: number[];
  intensities: number[];
} | null {
  const rows = parseNumericCsv(csvText, 1);
  if (rows.length < 16) return null;
  if (rows[0].length >= 2) {
    // Check if column 0 is pixel and column 1 is wavelength, or column 0 is wavelength and column 1 is intensity
    const has3 = rows[0].length >= 3;
    if (has3) {
      return {
        wavelengthsNm: rows.map((r) => clamp(r[1], 180, 1400)),
        intensities: rows.map((r) => clamp(r[2], 0, 10)),
      };
    }
    return {
      wavelengthsNm: rows.map((r) => clamp(r[0], 180, 1400)),
      intensities: rows.map((r) => clamp(r[1], 0, 10)),
    };
  }
  return {
    intensities: rows.map((r) => clamp(r[0], 0, 10)),
  };
}
