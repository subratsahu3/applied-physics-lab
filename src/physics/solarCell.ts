import { clamp, parseNumericCsv, safeDiv, safeExp, safeFinite } from './mathUtils';

const K_B_J_K = 1.380649e-23;
const Q_E_C = 1.602176634e-19;
const T_REF_K = 298.15; // 25 C STC

export type SolarMaterialId = 'mono-si' | 'perovskite' | 'gaas' | 'organic';

export interface SolarMaterialPreset {
  id: SolarMaterialId;
  name: string;
  bandgapEv: number;
  jscRefMaCm2: number; // mA/cm^2 at 1000 W/m^2, 25 C
  i0RefPerCm2: number; // saturation current density A/cm^2 at 25 C
  defaultIdeality: number;
  defaultRsOhm: number; // for 100 cm^2 cell
  defaultRshOhm: number;
  alphaTempPerC: number; // relative Jsc temp coeff / C
}

export const SOLAR_PRESETS: Record<SolarMaterialId, SolarMaterialPreset> = {
  'mono-si': {
    id: 'mono-si',
    name: 'Monocrystalline Si',
    bandgapEv: 1.12,
    jscRefMaCm2: 40.2,
    i0RefPerCm2: 1.8e-11,
    defaultIdeality: 1.2,
    defaultRsOhm: 0.014,
    defaultRshOhm: 280,
    alphaTempPerC: 0.0005,
  },
  perovskite: {
    id: 'perovskite',
    name: 'Metal-Halide Perovskite',
    bandgapEv: 1.55,
    jscRefMaCm2: 24.8,
    i0RefPerCm2: 2.5e-16,
    defaultIdeality: 1.35,
    defaultRsOhm: 0.022,
    defaultRshOhm: 450,
    alphaTempPerC: 0.0002,
  },
  gaas: {
    id: 'gaas',
    name: 'Single-Junction GaAs',
    bandgapEv: 1.42,
    jscRefMaCm2: 29.8,
    i0RefPerCm2: 3.5e-18,
    defaultIdeality: 1.1,
    defaultRsOhm: 0.009,
    defaultRshOhm: 750,
    alphaTempPerC: 0.0004,
  },
  organic: {
    id: 'organic',
    name: 'Organic BHJ (OPV)',
    bandgapEv: 1.7,
    jscRefMaCm2: 18.2,
    i0RefPerCm2: 8.0e-12,
    defaultIdeality: 1.55,
    defaultRshOhm: 120,
    defaultRsOhm: 0.055,
    alphaTempPerC: 0.0003,
  },
};

export interface SolarCellParams {
  material: SolarMaterialId;
  irradianceWm2: number; // 50 .. 1500 W/m^2
  temperatureC: number; // -10 .. 85 C
  rsOhm: number; // 0.001 .. 0.35 Ohm
  rshOhm: number; // 5 .. 2000 Ohm
  idealityFactor: number; // 1.0 .. 2.5
  areaCm2: number; // default 100 cm^2 (0.01 m^2)
}

export const DEFAULT_SOLAR_PARAMS: SolarCellParams = {
  material: 'mono-si',
  irradianceWm2: 1000,
  temperatureC: 25,
  rsOhm: SOLAR_PRESETS['mono-si'].defaultRsOhm,
  rshOhm: SOLAR_PRESETS['mono-si'].defaultRshOhm,
  idealityFactor: SOLAR_PRESETS['mono-si'].defaultIdeality,
  areaCm2: 100,
};

export interface IvPoint {
  voltageV: number;
  currentA: number;
  powerW: number;
}

export interface SolarKpis {
  vocV: number;
  iscA: number;
  vmppV: number;
  imppA: number;
  pMaxW: number;
  fillFactor: number; // 0 .. 1
  efficiencyPct: number; // 0 .. 100
  iphA: number;
  i0A: number;
  thermalVoltageV: number;
}

export interface SolarSimulationResult {
  points: IvPoint[];
  kpis: SolarKpis;
}

/**
 * Compute internal Shockley parameters (I_ph, I_0, V_T) from operating conditions.
 */
export function computeShockleyOperatingParams(params: SolarCellParams): {
  iphA: number;
  i0A: number;
  vtV: number;
  n: number;
  rs: number;
  rsh: number;
} {
  const preset = SOLAR_PRESETS[params.material] ?? SOLAR_PRESETS['mono-si'];
  const G = clamp(params.irradianceWm2, 10, 2000);
  const T_C = clamp(params.temperatureC, -40, 120);
  const T_K = T_C + 273.15;
  const area = clamp(params.areaCm2, 0.1, 10000);
  const n = clamp(params.idealityFactor, 0.8, 3.5);
  const rs = clamp(params.rsOhm, 1e-4, 5.0);
  const rsh = clamp(params.rshOhm, 1.0, 1e5);

  const vtV = (K_B_J_K * T_K) / Q_E_C;
  const jscRefA = (preset.jscRefMaCm2 * 1e-3) * area;
  const iphA = Math.max(
    1e-6,
    (G / 1000) * jscRefA * (1 + preset.alphaTempPerC * (T_C - 25))
  );

  // Temperature dependence of dark saturation current I0(T)
  const i0Ref = preset.i0RefPerCm2 * area;
  const bandExp = safeDiv(
    Q_E_C * preset.bandgapEv,
    n * K_B_J_K,
    10000
  ) * (1 / T_REF_K - 1 / T_K);
  const i0A = Math.max(1e-18, i0Ref * (T_K / T_REF_K) ** 3 * safeExp(bandExp, -45, 45));

  return { iphA, i0A, vtV, n, rs, rsh };
}

/**
 * Solve implicit single-diode Shockley equation at voltage V via Newton-Raphson:
 *   f(I) = I_ph - I_0 * (exp((V + I * R_s) / (n * V_T)) - 1) - (V + I * R_s) / R_sh - I = 0
 */
export function solveShockleyCurrent(
  voltageV: number,
  iphA: number,
  i0A: number,
  vtV: number,
  n: number,
  rs: number,
  rsh: number
): number {
  const V = safeFinite(voltageV, 0);
  const nVt = Math.max(1e-6, n * vtV);
  // Initial guess ignoring Rs
  let I = clamp(
    iphA - i0A * (safeExp(V / nVt, -50, 40) - 1) - V / rsh,
    -iphA * 5,
    iphA * 1.5
  );

  for (let iter = 0; iter < 50; iter++) {
    const arg = (V + I * rs) / nVt;
    const expVal = safeExp(arg, -60, 45);
    const f = iphA - i0A * (expVal - 1) - (V + I * rs) / rsh - I;
    const df = -(i0A * rs / nVt) * expVal - rs / rsh - 1;

    if (!Number.isFinite(f) || !Number.isFinite(df) || Math.abs(df) < 1e-15) {
      break;
    }

    let step = f / df;
    // Damping guard if step would overshoot exponent too aggressively
    const maxStep = Math.max(0.25, Math.abs(iphA) * 0.5);
    step = clamp(step, -maxStep, maxStep);
    const nextI = I - step;

    if (Math.abs(nextI - I) < 1e-10) {
      I = nextI;
      break;
    }
    I = nextI;
  }

  return safeFinite(I, 0);
}

/** Extract Voc, Isc, Vmpp, Impp, Pmax, FF, efficiency from any sorted or unsorted (V, I) sweep */
export function extractSolarKpisFromSweep(
  points: IvPoint[],
  irradianceWm2: number,
  areaCm2: number,
  internal?: { iphA: number; i0A: number; thermalVoltageV: number }
): SolarKpis {
  const sorted = [...points]
    .filter((p) => Number.isFinite(p.voltageV) && Number.isFinite(p.currentA))
    .sort((a, b) => a.voltageV - b.voltageV);

  if (sorted.length < 2) {
    return {
      vocV: 0,
      iscA: 0,
      vmppV: 0,
      imppA: 0,
      pMaxW: 0,
      fillFactor: 0,
      efficiencyPct: 0,
      iphA: internal?.iphA ?? 0,
      i0A: internal?.i0A ?? 0,
      thermalVoltageV: internal?.thermalVoltageV ?? 0.02569,
    };
  }

  // Interpolate I_sc at V = 0
  let iscA = sorted[0].currentA;
  for (let i = 0; i < sorted.length - 1; i++) {
    const a = sorted[i];
    const b = sorted[i + 1];
    if (a.voltageV <= 0 && b.voltageV >= 0) {
      const t = safeDiv(0 - a.voltageV, b.voltageV - a.voltageV, 0);
      iscA = a.currentA + t * (b.currentA - a.currentA);
      break;
    }
  }
  iscA = Math.max(0, iscA);

  // Interpolate V_oc where I crosses 0 from positive to negative
  let vocV = sorted[sorted.length - 1].voltageV;
  for (let i = 0; i < sorted.length - 1; i++) {
    const a = sorted[i];
    const b = sorted[i + 1];
    if (a.voltageV >= -0.05 && a.currentA >= 0 && b.currentA <= 0) {
      const t = safeDiv(a.currentA, a.currentA - b.currentA, 0);
      vocV = a.voltageV + t * (b.voltageV - a.voltageV);
      break;
    }
  }
  vocV = Math.max(0, vocV);

  // Find MPP in first quadrant (V >= 0, I >= 0)
  let bestIdx = 0;
  let maxP = -1;
  for (let i = 0; i < sorted.length; i++) {
    const p = sorted[i];
    if (p.voltageV >= 0 && p.currentA >= 0) {
      const pwr = p.voltageV * p.currentA;
      if (pwr > maxP) {
        maxP = pwr;
        bestIdx = i;
      }
    }
  }

  let vmppV = sorted[bestIdx]?.voltageV ?? 0;
  let imppA = sorted[bestIdx]?.currentA ?? 0;
  let pMaxW = Math.max(0, maxP);

  // Parabolic refinement around MPP if interior point
  if (bestIdx > 0 && bestIdx < sorted.length - 1) {
    const p0 = sorted[bestIdx - 1];
    const p1 = sorted[bestIdx];
    const p2 = sorted[bestIdx + 1];
    const y0 = p0.voltageV * p0.currentA;
    const y1 = p1.voltageV * p1.currentA;
    const y2 = p2.voltageV * p2.currentA;
    const denom = 2 * (y0 - 2 * y1 + y2);
    if (Math.abs(denom) > 1e-12) {
      const shift = clamp((y0 - y2) / denom, -0.5, 0.5);
      const dv = 0.5 * (p2.voltageV - p0.voltageV);
      const refinedV = p1.voltageV + shift * dv;
      const t = clamp(
        safeDiv(refinedV - p0.voltageV, p2.voltageV - p0.voltageV, 0.5),
        0,
        1
      );
      const refinedI = p0.currentA + t * (p2.currentA - p0.currentA);
      const refinedP = refinedV * refinedI;
      if (refinedP > pMaxW) {
        vmppV = refinedV;
        imppA = refinedI;
        pMaxW = refinedP;
      }
    }
  }

  const fillFactor = clamp(safeDiv(pMaxW, vocV * iscA, 0), 0, 1);
  const areaM2 = clamp(areaCm2, 0.1, 10000) * 1e-4;
  const pInW = Math.max(1e-6, clamp(irradianceWm2, 10, 2000) * areaM2);
  const efficiencyPct = clamp((pMaxW / pInW) * 100, 0, 100);

  return {
    vocV: safeFinite(vocV, 0),
    iscA: safeFinite(iscA, 0),
    vmppV: safeFinite(vmppV, 0),
    imppA: safeFinite(imppA, 0),
    pMaxW: safeFinite(pMaxW, 0),
    fillFactor: safeFinite(fillFactor, 0),
    efficiencyPct: safeFinite(efficiencyPct, 0),
    iphA: internal?.iphA ?? iscA,
    i0A: internal?.i0A ?? 0,
    thermalVoltageV: internal?.thermalVoltageV ?? 0.02569,
  };
}

/** Run full I-V / P-V sweep simulation for the configured solar cell */
export function simulateSolarCell(
  params: SolarCellParams,
  numPoints = 160
): SolarSimulationResult {
  const { iphA, i0A, vtV, n, rs, rsh } = computeShockleyOperatingParams(params);
  const nPts = Math.floor(clamp(numPoints, 40, 600));

  // Estimate open-circuit voltage analytically to bound the sweep nicely
  const estVoc = Math.max(
    0.2,
    n * vtV * Math.log(Math.max(1, iphA / i0A + 1))
  );
  const vMax = clamp(estVoc * 1.12, 0.4, 2.2);
  const vMin = -0.05;

  const points: IvPoint[] = [];
  for (let i = 0; i < nPts; i++) {
    const v = vMin + (i / (nPts - 1)) * (vMax - vMin);
    const currentA = solveShockleyCurrent(v, iphA, i0A, vtV, n, rs, rsh);
    points.push({
      voltageV: safeFinite(v, 0),
      currentA,
      powerW: safeFinite(v * currentA, 0),
    });
  }

  const kpis = extractSolarKpisFromSweep(points, params.irradianceWm2, params.areaCm2, {
    iphA,
    i0A,
    thermalVoltageV: vtV,
  });

  return { points, kpis };
}

export function exportSolarCsv(points: IvPoint[]): string {
  const header = 'voltage_v,current_a,power_w';
  const lines = points.map(
    (p) => `${p.voltageV.toFixed(5)},${p.currentA.toFixed(6)},${p.powerW.toFixed(6)}`
  );
  return [header, ...lines].join('\n');
}

export function importSolarCsv(csvText: string): IvPoint[] {
  const rows = parseNumericCsv(csvText, 2);
  return rows
    .map((r) => {
      const voltageV = clamp(r[0], -5, 50);
      const currentA = clamp(r[1], -50, 100);
      return {
        voltageV,
        currentA,
        powerW: safeFinite(voltageV * currentA, 0),
      };
    })
    .sort((a, b) => a.voltageV - b.voltageV);
}

/* ============================================================================
 * Multi-Sweep Irradiance Family, Material Comparison & Shockley-Queisser Limit (v2)
 * ========================================================================== */

export interface IrradianceSweepItem {
  irradianceWm2: number;
  color: string;
  simulation: SolarSimulationResult;
}

const IRRADIANCE_COLORS = ['#64748b', '#a78bfa', '#34d399', '#fbbf24', '#38bdf8'];

/** Simulate I-V and P-V curves across a family of irradiance levels (default 200..1000 W/m^2) */
export function simulateIrradianceFamily(
  baseParams: SolarCellParams,
  irradiances: number[] = [200, 400, 600, 800, 1000],
  numPoints = 140
): IrradianceSweepItem[] {
  return irradiances.map((G, idx) => ({
    irradianceWm2: clamp(G, 10, 2000),
    color: IRRADIANCE_COLORS[idx % IRRADIANCE_COLORS.length],
    simulation: simulateSolarCell(
      { ...baseParams, irradianceWm2: clamp(G, 10, 2000) },
      numPoints
    ),
  }));
}

export interface MaterialComparisonItem {
  material: SolarMaterialId;
  preset: SolarMaterialPreset;
  color: string;
  simulation: SolarSimulationResult;
  sqLimit: ShockleyQueisserResult;
}

const MATERIAL_COLORS: Record<SolarMaterialId, string> = {
  'mono-si': '#38bdf8',
  perovskite: '#34d399',
  gaas: '#fbbf24',
  organic: '#fb7185',
};

/** Compare all 4 semiconductor material presets at identical irradiance, temperature, and area */
export function compareSolarMaterials(
  baseParams: SolarCellParams,
  numPoints = 140
): MaterialComparisonItem[] {
  const order: SolarMaterialId[] = ['mono-si', 'gaas', 'perovskite', 'organic'];
  const tempK = clamp(baseParams.temperatureC, -40, 120) + 273.15;
  return order.map((mat) => {
    const preset = SOLAR_PRESETS[mat];
    const sim = simulateSolarCell(
      {
        ...baseParams,
        material: mat,
        idealityFactor: preset.defaultIdeality,
        rsOhm: preset.defaultRsOhm,
        rshOhm: preset.defaultRshOhm,
      },
      numPoints
    );
    const sqLimit = computeShockleyQueisserLimit(
      preset.bandgapEv,
      tempK,
      sim.kpis.efficiencyPct
    );
    return {
      material: mat,
      preset,
      color: MATERIAL_COLORS[mat],
      simulation: sim,
      sqLimit,
    };
  });
}

export interface ShockleyQueisserResult {
  bandgapEv: number;
  sqEfficiencyPct: number;
  sqVocV: number;
  sqJscMaCm2: number;
  sqFillFactor: number;
  measuredToSqPct: number;
}

const H_J_S = 6.62607015e-34;
const C_M_S = 299792458;

/**
 * Exact integral I_2(x_g) = \int_{x_g}^\infty x^2 / (e^x - 1) dx
 * via convergent polylogarithm expansion \sum_{m>=1} e^{-m x_g} (x_g^2/m + 2 x_g/m^2 + 2/m^3).
 */
function boseEinsteinFluxIntegral(xg: number): number {
  const x = clamp(xg, 0.05, 200);
  let sum = 0;
  for (let m = 1; m <= 60; m++) {
    const mx = m * x;
    if (mx > 90) break;
    const term = Math.exp(-mx) * ((x * x) / m + (2 * x) / (m * m) + 2 / (m * m * m));
    sum += term;
    if (term < 1e-16 * Math.max(sum, 1e-30)) break;
  }
  return safeFinite(sum, 0);
}

/**
 * Compute single-junction Shockley-Queisser detailed-balance efficiency limit
 * for a planar cell with back reflector (2*pi hemispherical radiative emission)
 * under 1-sun AM1.5-normalized solar illumination (T_sun_eff = 6000 K, atmospheric
 * spectral window factor accounting for H2O/O2 IR & UV absorption giving ~33.2% peak near 1.34 eV).
 */
export function computeShockleyQueisserLimit(
  bandgapEv: number,
  cellTempK = 298.15,
  measuredEfficiencyPct?: number
): ShockleyQueisserResult {
  const Eg = clamp(bandgapEv, 0.3, 4.0);
  const Tc = clamp(cellTempK, 200, 450);
  const Ts = 6000; // Effective solar photosphere temperature in SQ detailed balance

  const kTsEv = (K_B_J_K * Ts) / Q_E_C;
  const kTcEv = (K_B_J_K * Tc) / Q_E_C;
  const vt = kTcEv;

  // Prefactor 2*pi*(k_B*T)^3 / (h^3 * c^2) in photons / (m^2 s)
  const fluxCoeffS =
    (2 * Math.PI * Math.pow(K_B_J_K * Ts, 3)) / (Math.pow(H_J_S, 3) * C_M_S * C_M_S);
  const fluxCoeffC =
    (2 * Math.PI * Math.pow(K_B_J_K * Tc, 3)) / (Math.pow(H_J_S, 3) * C_M_S * C_M_S);

  // Total 6000 K blackbody irradiance is sigma * Ts^4; AM1.5G 1-sun has P_in = 1000 W/m^2
  // with ~8% higher visible/NIR photon density per watt than unfiltered 6000 K due to IR H2O bands
  const sigmaSB = (2 * Math.pow(Math.PI, 5) * Math.pow(K_B_J_K, 4)) / (15 * Math.pow(H_J_S, 3) * C_M_S * C_M_S);
  const pInSun = 1000; // W/m^2 (AM1.5G STC)
  const dilution = (pInSun / (sigmaSB * Math.pow(Ts, 4))) * 1.07;

  const xgS = Eg / kTsEv;
  const xgC = Eg / kTcEv;

  const jscAm2 = Q_E_C * dilution * fluxCoeffS * boseEinsteinFluxIntegral(xgS);
  // 2*pi hemispherical radiative emission from cell front (ideal back-reflector SQ geometry)
  const j0Am2 = Math.max(1e-35, Q_E_C * fluxCoeffC * boseEinsteinFluxIntegral(xgC));

  const vocV = Math.max(0, vt * Math.log(Math.max(1, jscAm2 / j0Am2 + 1)));

  // Maximize P(V) = V * (J_sc - J_0 * (exp(V / V_T) - 1)) over [0, V_oc] via golden-section search
  const evalPower = (V: number): number => {
    const jRad = j0Am2 * (Math.exp(clamp(V / vt, -50, 80)) - 1);
    return Math.max(0, V * (jscAm2 - jRad));
  };

  let a = 0;
  let b = vocV;
  const phi = (Math.sqrt(5) - 1) / 2;
  let c = b - phi * (b - a);
  let d = a + phi * (b - a);
  let fc = evalPower(c);
  let fd = evalPower(d);
  for (let iter = 0; iter < 45; iter++) {
    if (fc > fd) {
      b = d;
      d = c;
      fd = fc;
      c = b - phi * (b - a);
      fc = evalPower(c);
    } else {
      a = c;
      c = d;
      fc = fd;
      d = a + phi * (b - a);
      fd = evalPower(d);
    }
  }
  const vmpp = 0.5 * (a + b);
  const pMaxWm2 = evalPower(vmpp);
  const sqEfficiencyPct = clamp((pMaxWm2 / pInSun) * 100, 0, 100);
  const sqFillFactor = clamp(safeDiv(pMaxWm2, vocV * jscAm2, 0), 0, 1);
  const sqJscMaCm2 = jscAm2 * 0.1; // A/m^2 -> mA/cm^2

  const measuredToSqPct =
    measuredEfficiencyPct !== undefined
      ? clamp(safeDiv(measuredEfficiencyPct, sqEfficiencyPct, 0) * 100, 0, 100)
      : 0;

  return {
    bandgapEv: Eg,
    sqEfficiencyPct: safeFinite(sqEfficiencyPct, 0),
    sqVocV: safeFinite(vocV, 0),
    sqJscMaCm2: safeFinite(sqJscMaCm2, 0),
    sqFillFactor: safeFinite(sqFillFactor, 0),
    measuredToSqPct: safeFinite(measuredToSqPct, 0),
  };
}

export function computeShockleyQueisserCurve(
  minEg = 0.4,
  maxEg = 3.0,
  steps = 65,
  cellTempK = 298.15
): ShockleyQueisserResult[] {
  const n = Math.max(10, Math.floor(steps));
  const out: ShockleyQueisserResult[] = [];
  for (let i = 0; i < n; i++) {
    const eg = minEg + (i / (n - 1)) * (maxEg - minEg);
    out.push(computeShockleyQueisserLimit(eg, cellTempK));
  }
  return out;
}
