/**
 * Numerical safety helpers, deterministic PRNG, linear algebra, FFT, and CSV parsing.
 * Every helper guards against NaN, Infinity, and division by zero.
 */

export function safeFinite(val: number, fallback = 0): number {
  return Number.isFinite(val) ? val : fallback;
}

export function clamp(val: number, min: number, max: number): number {
  const lo = safeFinite(min, 0);
  const hi = safeFinite(max, lo);
  const v = safeFinite(val, lo);
  if (v < lo) return lo;
  if (v > hi) return hi;
  return v;
}

export function safeDiv(num: number, den: number, fallback = 0): number {
  if (!Number.isFinite(num) || !Number.isFinite(den) || Math.abs(den) < 1e-15) {
    return fallback;
  }
  const res = num / den;
  return Number.isFinite(res) ? res : fallback;
}

export function safeExp(x: number, minExp = -60, maxExp = 60): number {
  const clamped = clamp(x, minExp, maxExp);
  const res = Math.exp(clamped);
  return Number.isFinite(res) ? res : 0;
}

export function safeLog(x: number, minVal = 1e-15): number {
  const v = Number.isFinite(x) ? Math.max(x, minVal) : minVal;
  const res = Math.log(v);
  return Number.isFinite(res) ? res : Math.log(minVal);
}

/** Deterministic Mulberry32 PRNG */
export function createSeededRng(seed: number): () => number {
  let state = (Math.floor(safeFinite(seed, 12345)) >>> 0) || 1;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Standard normal N(0, 1) sample via Box-Muller transform */
export function sampleGaussian(rng: () => number): number {
  const u1 = Math.max(rng(), 1e-12);
  const u2 = rng();
  const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  return Number.isFinite(z) ? z : 0;
}

/**
 * Solve small dense linear system A * x = b via Gaussian elimination with partial pivoting.
 * Returns null if singular or non-finite.
 */
export function solveLinearSystem(A: number[][], b: number[]): number[] | null {
  const n = b.length;
  if (n === 0 || A.length !== n) return null;

  const M = A.map((row, i) => [...row.slice(0, n), safeFinite(b[i], 0)]);

  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    let maxVal = Math.abs(M[col][col]);
    for (let row = col + 1; row < n; row++) {
      const v = Math.abs(M[row][col]);
      if (v > maxVal) {
        maxVal = v;
        pivotRow = row;
      }
    }
    if (!Number.isFinite(maxVal) || maxVal < 1e-14) {
      return null;
    }
    if (pivotRow !== col) {
      const tmp = M[col];
      M[col] = M[pivotRow];
      M[pivotRow] = tmp;
    }

    const pivot = M[col][col];
    for (let row = col + 1; row < n; row++) {
      const factor = M[row][col] / pivot;
      if (!Number.isFinite(factor)) return null;
      for (let k = col; k <= n; k++) {
        M[row][k] -= factor * M[col][k];
      }
    }
  }

  const x = new Array<number>(n).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    let sum = M[i][n];
    for (let j = i + 1; j < n; j++) {
      sum -= M[i][j] * x[j];
    }
    const val = sum / M[i][i];
    if (!Number.isFinite(val)) return null;
    x[i] = val;
  }
  return x;
}

/** Invert small symmetric positive-definite matrix using Gauss-Jordan elimination */
export function invertMatrix(mat: number[][]): number[][] | null {
  const n = mat.length;
  if (n === 0) return null;
  const aug = mat.map((row, i) => {
    const out = new Array<number>(2 * n).fill(0);
    for (let j = 0; j < n; j++) out[j] = safeFinite(row[j], 0);
    out[n + i] = 1;
    return out;
  });

  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    let maxVal = Math.abs(aug[col][col]);
    for (let row = col + 1; row < n; row++) {
      const v = Math.abs(aug[row][col]);
      if (v > maxVal) {
        maxVal = v;
        pivotRow = row;
      }
    }
    if (!Number.isFinite(maxVal) || maxVal < 1e-14) return null;
    if (pivotRow !== col) {
      const tmp = aug[col];
      aug[col] = aug[pivotRow];
      aug[pivotRow] = tmp;
    }
    const pivot = aug[col][col];
    for (let j = 0; j < 2 * n; j++) aug[col][j] /= pivot;
    for (let row = 0; row < n; row++) {
      if (row === col) continue;
      const factor = aug[row][col];
      for (let j = 0; j < 2 * n; j++) {
        aug[row][j] -= factor * aug[col][j];
      }
    }
  }

  return aug.map((row) => row.slice(n));
}

/**
 * In-place iterative Cooley-Tukey radix-2 FFT.
 * Length must be a power of 2.
 */
export function computeRadix2FFT(real: Float64Array, imag: Float64Array): void {
  const n = real.length;
  if (n <= 1 || (n & (n - 1)) !== 0 || imag.length !== n) return;

  let j = 0;
  for (let i = 0; i < n; i++) {
    if (i < j) {
      const tr = real[i];
      real[i] = real[j];
      real[j] = tr;
      const ti = imag[i];
      imag[i] = imag[j];
      imag[j] = ti;
    }
    let m = n >> 1;
    while (m >= 1 && j >= m) {
      j -= m;
      m >>= 1;
    }
    j += m;
  }

  for (let size = 2; size <= n; size <<= 1) {
    const half = size >> 1;
    const theta = (-2 * Math.PI) / size;
    const wStepR = Math.cos(theta);
    const wStepI = Math.sin(theta);

    for (let start = 0; start < n; start += size) {
      let wr = 1;
      let wi = 0;
      for (let k = 0; k < half; k++) {
        const evenIdx = start + k;
        const oddIdx = evenIdx + half;
        const tr = wr * real[oddIdx] - wi * imag[oddIdx];
        const ti = wr * imag[oddIdx] + wi * real[oddIdx];
        real[oddIdx] = real[evenIdx] - tr;
        imag[oddIdx] = imag[evenIdx] - ti;
        real[evenIdx] += tr;
        imag[evenIdx] += ti;

        const nextWr = wr * wStepR - wi * wStepI;
        wi = wr * wStepI + wi * wStepR;
        wr = nextWr;
      }
    }
  }
}

/** Parse numeric 2-column (or multi-column) CSV rows, skipping headers and comment lines */
export function parseNumericCsv(text: string, minColumns = 2): number[][] {
  if (typeof text !== 'string' || text.trim().length === 0) return [];
  const rows: number[][] = [];
  const lines = text.split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith('#') || line.startsWith('//')) continue;
    const parts = line.split(/[,\t;]+/).map((p) => Number(p.trim()));
    if (parts.length >= minColumns && parts.slice(0, minColumns).every((n) => Number.isFinite(n))) {
      rows.push(parts);
    }
  }
  return rows;
}
