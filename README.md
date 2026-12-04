# Applied & Interdisciplinary Physics Lab

A self-contained, offline-capable static web application providing four interactive physics & instrumentation laboratories built with React 19, TypeScript, Vite 6, and Vitest.

- **Live Deployment Target**: `https://subratsahu3.github.io/applied-physics-lab/`
- **Zero External Runtime Dependencies**: All numerical solvers, simulations, and canvas visualizations execute client-side with `NaN`/`Infinity` clamping guards and React `ErrorBoundary` isolation.

## Interactive Modules

1. **Cosmic Ray Muon Detector** (`src/physics/muonDetector.ts`)
   - Virtual dual-paddle plastic scintillator + SiPM coincidence hodoscope with adjustable paddle spacing, zenith angle ($\cos^2\theta$ flux), discrimination threshold, and coincidence window.
   - Live/accelerated decay acquisition stream, CSV import/export of $(\Delta t_{\text{decay}}, E_{\text{dep}})$ events, and Poisson Maximum Likelihood (MLE) & Weighted Least-Squares (WLS) exponential decay fitting ($N(t) = N_0 e^{-t/\tau_\mu} + B$) extracting $\tau_\mu \approx 2.197\,\mu\text{s}$ and Fermi coupling constant $G_F$ with standardized residuals.
2. **Homebuilt Optical Spectrometer** (`src/physics/spectrometer.ts`)
   - Three input modes: Synthetic Calibration & Sample Sources (Hg, H Balmer, Ne, Na D-doublet, Solar Fraunhofer, LED + Chlorophyll-a), Image Strip Upload, and Live Webcam Line-Scan with graceful offline fallback.
   - 2-point linear & quadratic polynomial pixel-to-wavelength ($\text{nm}$) calibration, automated peak detection with Gaussian FWHM fitting, resolving power $R = \lambda / \Delta\lambda$, and Beer-Lambert transmittance/absorbance mode.
3. **Solar Cell Characterization** (`src/physics/solarCell.ts`)
   - Single-diode Shockley solar cell simulator solved at each voltage step via Newton-Raphson with presets for Monocrystalline Si, Perovskite, GaAs, and Organic BHJ.
   - Supports custom $(V, I)$ CSV sweep import and automated KPI extraction ($V_{oc}, I_{sc}, V_{mpp}, I_{mpp}, P_{\max}, FF, \eta$) plotted on dual $I\text{–}V$ and $P\text{–}V$ curves.
4. **Biophysics Instrumentation** (`src/physics/biophysics.ts`)
   - **Patch-Clamp & Hodgkin-Huxley Neuron**: 4th-order Runge-Kutta (RK4) solver for $V_m(t)$, ionic currents ($I_{\text{Na}}, I_{\text{K}}$), gating variables $(m, h, n)$, and TTX/TEA channel blockers.
   - **Optical Tweezers Brownian Calibration**: Exact Ornstein-Uhlenbeck Langevin trajectory simulation + radix-2 FFT Power Spectral Density fitted to a Lorentzian $S_0 / (1 + (f/f_c)^2)$ to calibrate trap stiffness $\kappa = 2\pi\gamma f_c$.

## Development & Verification

```bash
npm install
npm test
npm run build
```
