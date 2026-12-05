import { describe, expect, it } from 'vitest';
import {
  applyCalibration,
  defaultTrueWavelengthForPixel,
  detectAndFitPeaks,
  exportSpectrumCsv,
  extractStripFromRgba,
  fitCalibrationPolynomial,
  fitPlanckTemperature,
  generateSyntheticSpectrum,
  importSpectrumCsv,
  matchPeakToReferenceLines,
  planckSpectralRadianceNormalized,
  processSpectrum,
  wavelengthToRgb,
  wavelengthToRgbComponents,
  WIEN_DISPLACEMENT_NM_K,
} from './spectrometer';

describe('spectrometer physics engine', () => {
  it('fits quadratic and linear pixel-to-wavelength calibration accurately', () => {
    const numPixels = 1024;
    const pts = [100, 350, 650, 920].map((px) => ({
      pixel: px,
      wavelengthNm: defaultTrueWavelengthForPixel(px, numPixels),
    }));

    const quad = fitCalibrationPolynomial(pts, 2);
    expect(quad.valid).toBe(true);
    expect(quad.order).toBe(2);
    expect(quad.rmsResidualNm).toBeLessThan(1e-6);
    expect(applyCalibration(500, quad)).toBeCloseTo(
      defaultTrueWavelengthForPixel(500, numPixels),
      4
    );

    const lin = fitCalibrationPolynomial(pts.slice(0, 2), 1);
    expect(lin.valid).toBe(true);
    expect(lin.order).toBe(1);
    expect(lin.rmsResidualNm).toBeLessThan(1e-6);
  });

  it('detects Mercury lines and recovers Gaussian FWHM and resolving power R', () => {
    const slitWidthNm = 1.6;
    const synth = generateSyntheticSpectrum('mercury', {
      numPixels: 1024,
      slitWidthNm,
      noiseLevel: 0.002,
      seed: 12,
    });

    const pts = [120, 400, 700, 950].map((px) => ({
      pixel: px,
      wavelengthNm: defaultTrueWavelengthForPixel(px, 1024),
    }));
    const cal = fitCalibrationPolynomial(pts, 2);
    const wavelengths = synth.pixels.map((px) => applyCalibration(px, cal));
    const peaks = detectAndFitPeaks(wavelengths, synth.intensities, 0.15, 10);

    // Expect major Hg lines including 404.66, 435.83, 546.07
    const hgGreen = peaks.find((p) => Math.abs(p.centerNm - 546.07) < 0.4);
    const hgBlue = peaks.find((p) => Math.abs(p.centerNm - 435.83) < 0.4);
    expect(hgGreen).toBeDefined();
    expect(hgBlue).toBeDefined();
    expect(hgGreen!.fwhmNm).toBeCloseTo(slitWidthNm, 0.25);
    expect(hgGreen!.resolvingPower).toBeCloseTo(546.07 / slitWidthNm, -1);
    expect(hgGreen!.rSquared).toBeGreaterThan(0.95);
  });

  it('computes Beer-Lambert transmittance and absorbance correctly', () => {
    const cal = fitCalibrationPolynomial(
      [
        { pixel: 0, wavelengthNm: 400 },
        { pixel: 100, wavelengthNm: 700 },
      ],
      1
    );
    const ref = new Array(101).fill(1.0);
    const sample = new Array(101).fill(0.1); // 10% transmittance => absorbance = 1.0
    const spec = processSpectrum(sample, ref, cal);
    expect(spec.transmittance[50]).toBeCloseTo(0.1, 4);
    expect(spec.absorbance[50]).toBeCloseTo(1.0, 4);

    const csv = exportSpectrumCsv(spec);
    const imported = importSpectrumCsv(csv);
    expect(imported).not.toBeNull();
    expect(imported!.intensities.length).toBe(101);
  });

  it('extracts 1D horizontal luminance strip from RGBA image buffer', () => {
    const width = 4;
    const height = 4;
    const rgba = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const idx = (y * width + x) * 4;
        const val = Math.round((x / (width - 1)) * 255);
        rgba[idx] = val;
        rgba[idx + 1] = val;
        rgba[idx + 2] = val;
        rgba[idx + 3] = 255;
      }
    }
    const strip = extractStripFromRgba(rgba, width, height, 0.25, 0.75);
    expect(strip.length).toBe(4);
    expect(strip[0]).toBeCloseTo(0, 3);
    expect(strip[3]).toBeCloseTo(1, 3);
  });

  it('clamps wavelength-to-RGB at 380-750 nm boundaries and guards NaN/Inf', () => {
    expect(wavelengthToRgbComponents(379.5)).toEqual({ r: 0, g: 0, b: 0 });
    expect(wavelengthToRgbComponents(750.5)).toEqual({ r: 0, g: 0, b: 0 });
    expect(wavelengthToRgbComponents(Number.NaN)).toEqual({ r: 0, g: 0, b: 0 });
    expect(wavelengthToRgbComponents(Number.POSITIVE_INFINITY)).toEqual({ r: 0, g: 0, b: 0 });
    expect(wavelengthToRgb(200)).toBe('rgb(0, 0, 0)');

    for (const nm of [380, 440, 490, 546, 589, 656, 750]) {
      const c = wavelengthToRgbComponents(nm);
      expect(c.r).toBeGreaterThanOrEqual(0);
      expect(c.r).toBeLessThanOrEqual(255);
      expect(c.g).toBeGreaterThanOrEqual(0);
      expect(c.g).toBeLessThanOrEqual(255);
      expect(c.b).toBeGreaterThanOrEqual(0);
      expect(c.b).toBeLessThanOrEqual(255);
      expect(c.r + c.g + c.b).toBeGreaterThan(0);
    }
  });

  it('obeys Wien displacement law for Planck blackbody peak and recovers continuum T_eff', () => {
    const T = 5778;
    const expectedPeakNm = WIEN_DISPLACEMENT_NM_K / T; // ~501.5 nm
    expect(planckSpectralRadianceNormalized(expectedPeakNm, T)).toBeCloseTo(1.0, 5);
    expect(planckSpectralRadianceNormalized(expectedPeakNm - 80, T)).toBeLessThan(1.0);
    expect(planckSpectralRadianceNormalized(expectedPeakNm + 80, T)).toBeLessThan(1.0);

    // Recover Tungsten filament ~2900 K and Solar ~5778 K
    const tungsten = generateSyntheticSpectrum('tungsten', { noiseLevel: 0.004, seed: 42 });
    const tungstenFit = fitPlanckTemperature(tungsten.trueWavelengths, tungsten.intensities);
    expect(tungstenFit.valid).toBe(true);
    expect(Math.abs(tungstenFit.temperatureK - 2900)).toBeLessThan(80);

    const solar = generateSyntheticSpectrum('solar', { noiseLevel: 0.003, seed: 42 });
    const solarFit = fitPlanckTemperature(solar.trueWavelengths, solar.intensities);
    expect(solarFit.valid).toBe(true);
    expect(Math.abs(solarFit.temperatureK - 5778)).toBeLessThan(250);
  });

  it('matches observed peaks against reference element lines (H, He, Hg, Ne, Na, Ar)', () => {
    const hgMatch = matchPeakToReferenceLines(546.1, ['H', 'He', 'Hg', 'Ne', 'Na', 'Ar']);
    expect(hgMatch).not.toBeNull();
    expect(hgMatch!.element).toBe('Hg');
    expect(Math.abs(hgMatch!.deltaNm)).toBeLessThan(0.1);

    const hAlpha = matchPeakToReferenceLines(656.25, ['H', 'Ne']);
    expect(hAlpha?.element).toBe('H');
  });
});
