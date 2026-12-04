import { useEffect, useMemo, useRef, useState } from 'react';
import { Brain, Download, Image as ImageIcon, Microscope, RefreshCw } from 'lucide-react';
import {
  DEFAULT_HH_PARAMS,
  DEFAULT_TWEEZERS_PARAMS,
  exportHodgkinHuxleyCsv,
  exportTweezersPsdCsv,
  simulateHodgkinHuxley,
  simulateOpticalTweezers,
  type HodgkinHuxleyParams,
  type TweezersParams,
} from '../physics/biophysics';
import {
  downloadTextFile,
  exportCanvasPng,
  setupHiDpiCanvas,
  useElementWidth,
} from '../utils/ioUtils';

type BioInstrument = 'hodgkin-huxley' | 'optical-tweezers';

export function BiophysicsPanel() {
  const [instrument, setInstrument] = useState<BioInstrument>('hodgkin-huxley');

  // Instrument A: Hodgkin-Huxley
  const [hhParams, setHhParams] = useState<HodgkinHuxleyParams>(DEFAULT_HH_PARAMS);
  const [bottomView, setBottomView] = useState<'currents' | 'gates'>('currents');

  // Instrument B: Optical Tweezers
  const [twParams, setTwParams] = useState<TweezersParams>(DEFAULT_TWEEZERS_PARAMS);

  const plotContainerRef = useRef<HTMLDivElement>(null);
  const topCanvasRef = useRef<HTMLCanvasElement>(null);
  const bottomCanvasRef = useRef<HTMLCanvasElement>(null);
  const canvasWidth = useElementWidth(plotContainerRef, 760);

  const hhTrace = useMemo(() => simulateHodgkinHuxley(hhParams, 0.025), [hhParams]);
  const tweezersRes = useMemo(() => simulateOpticalTweezers(twParams, 28, 1024), [twParams]);

  // Render Top Canvas (V_m for HH or x(t) Brownian trace for Tweezers)
  useEffect(() => {
    const canvas = topCanvasRef.current;
    if (!canvas) return;
    const height = 250;
    const ctx = setupHiDpiCanvas(canvas, canvasWidth, height);
    if (!ctx) return;

    const pad = { top: 22, right: 24, bottom: 34, left: 58 };
    const plotW = Math.max(80, canvasWidth - pad.left - pad.right);
    const plotH = Math.max(60, height - pad.top - pad.bottom);

    ctx.fillStyle = '#060a12';
    ctx.fillRect(0, 0, canvasWidth, height);

    if (instrument === 'hodgkin-huxley') {
      const tMax = Math.max(10, hhParams.durationMs);
      const vMin = -90;
      const vMax = 55;
      const xOf = (t: number) => pad.left + (t / tMax) * plotW;
      const yOf = (v: number) => pad.top + plotH - ((v - vMin) / (vMax - vMin)) * plotH;

      // Grid
      ctx.strokeStyle = '#162033';
      ctx.lineWidth = 1;
      for (const vTick of [-80, -65, -40, 0, 40]) {
        const y = yOf(vTick);
        ctx.beginPath();
        ctx.moveTo(pad.left, y);
        ctx.lineTo(pad.left + plotW, y);
        ctx.stroke();
        ctx.fillStyle = '#64748b';
        ctx.font = '11px ui-monospace, monospace';
        ctx.textAlign = 'right';
        ctx.fillText(`${vTick}`, pad.left - 8, y + 4);
      }

      // Stimulus pulse shaded window
      const sx0 = xOf(hhParams.pulseStartMs);
      const sx1 = xOf(Math.min(tMax, hhParams.pulseStartMs + hhParams.pulseDurationMs));
      ctx.fillStyle = 'rgba(251, 191, 36, 0.09)';
      ctx.fillRect(sx0, pad.top, Math.max(2, sx1 - sx0), plotH);

      // Membrane potential V_m(t)
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      for (let i = 0; i < hhTrace.timesMs.length; i++) {
        const x = xOf(hhTrace.timesMs[i]);
        const y = yOf(hhTrace.voltageMv[i]);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();

      ctx.fillStyle = '#94a3b8';
      ctx.font = '11px Inter, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('Time (ms)', pad.left + plotW / 2, height - 6);

      ctx.save();
      ctx.translate(15, pad.top + plotH / 2);
      ctx.rotate(-Math.PI / 2);
      ctx.fillText('Membrane V_m (mV)', 0, 0);
      ctx.restore();
    } else {
      // Optical Tweezers Brownian Position x(t)
      const times = tweezersRes.timesMs;
      const xs = tweezersRes.positionsNm;
      const tMax = Math.max(0.1, times[times.length - 1] ?? 10);
      const maxAbs = Math.max(15, ...xs.map((v) => Math.abs(v))) * 1.15;

      const xOf = (t: number) => pad.left + (t / tMax) * plotW;
      const yOf = (xVal: number) => pad.top + plotH * 0.5 - (xVal / maxAbs) * (plotH * 0.5);

      ctx.strokeStyle = '#162033';
      ctx.lineWidth = 1;
      for (const frac of [-0.8, -0.4, 0, 0.4, 0.8]) {
        const val = frac * maxAbs;
        const y = yOf(val);
        ctx.beginPath();
        ctx.moveTo(pad.left, y);
        ctx.lineTo(pad.left + plotW, y);
        ctx.stroke();
        ctx.fillStyle = '#64748b';
        ctx.font = '11px ui-monospace, monospace';
        ctx.textAlign = 'right';
        ctx.fillText(val.toFixed(0), pad.left - 8, y + 4);
      }

      // +/- sigma_x thermal band
      const ySigHi = yOf(tweezersRes.rmsDisplacementNm);
      const ySigLo = yOf(-tweezersRes.rmsDisplacementNm);
      ctx.fillStyle = 'rgba(52, 211, 153, 0.1)';
      ctx.fillRect(pad.left, ySigHi, plotW, ySigLo - ySigHi);

      ctx.strokeStyle = '#34d399';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      for (let i = 0; i < times.length; i++) {
        const x = xOf(times[i]);
        const y = yOf(xs[i]);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();

      ctx.fillStyle = '#94a3b8';
      ctx.font = '11px Inter, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('Time (ms) — Brownian Thermal Trajectory', pad.left + plotW / 2, height - 6);

      ctx.save();
      ctx.translate(15, pad.top + plotH / 2);
      ctx.rotate(-Math.PI / 2);
      ctx.fillText('Position x (nm)', 0, 0);
      ctx.restore();
    }
  }, [instrument, hhParams, hhTrace, tweezersRes, canvasWidth]);

  // Render Bottom Canvas (Ionic currents/gates for HH, or Log-Log Lorentzian PSD for Tweezers)
  useEffect(() => {
    const canvas = bottomCanvasRef.current;
    if (!canvas) return;
    const height = 250;
    const ctx = setupHiDpiCanvas(canvas, canvasWidth, height);
    if (!ctx) return;

    const pad = { top: 22, right: 24, bottom: 36, left: 58 };
    const plotW = Math.max(80, canvasWidth - pad.left - pad.right);
    const plotH = Math.max(60, height - pad.top - pad.bottom);

    ctx.fillStyle = '#060a12';
    ctx.fillRect(0, 0, canvasWidth, height);

    if (instrument === 'hodgkin-huxley') {
      const tMax = Math.max(10, hhParams.durationMs);
      const xOf = (t: number) => pad.left + (t / tMax) * plotW;

      if (bottomView === 'currents') {
        const maxMag = Math.max(
          50,
          ...hhTrace.iNaUaCm2.map((v) => Math.abs(v)),
          ...hhTrace.iKUaCm2.map((v) => Math.abs(v))
        );
        const yOf = (val: number) =>
          pad.top + plotH * 0.5 - (val / (maxMag * 1.15)) * (plotH * 0.5);

        ctx.strokeStyle = '#1e293b';
        ctx.beginPath();
        ctx.moveTo(pad.left, yOf(0));
        ctx.lineTo(pad.left + plotW, yOf(0));
        ctx.stroke();

        // I_Na (rose)
        ctx.strokeStyle = '#fb7185';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        for (let i = 0; i < hhTrace.timesMs.length; i++) {
          const x = xOf(hhTrace.timesMs[i]);
          const y = yOf(hhTrace.iNaUaCm2[i]);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();

        // I_K (emerald)
        ctx.strokeStyle = '#34d399';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        for (let i = 0; i < hhTrace.timesMs.length; i++) {
          const x = xOf(hhTrace.timesMs[i]);
          const y = yOf(hhTrace.iKUaCm2[i]);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();

        ctx.font = '11px ui-monospace, monospace';
        ctx.fillStyle = '#fb7185';
        ctx.textAlign = 'left';
        ctx.fillText('I_Na (inward < 0)', pad.left + 8, pad.top + 14);
        ctx.fillStyle = '#34d399';
        ctx.fillText('I_K (outward > 0)', pad.left + 150, pad.top + 14);
      } else {
        const yOfG = (g: number) => pad.top + plotH - Math.max(0, Math.min(1, g)) * plotH;
        const drawGate = (arr: number[], color: string) => {
          ctx.strokeStyle = color;
          ctx.lineWidth = 1.8;
          ctx.beginPath();
          for (let i = 0; i < hhTrace.timesMs.length; i++) {
            const x = xOf(hhTrace.timesMs[i]);
            const y = yOfG(arr[i]);
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.stroke();
        };
        drawGate(hhTrace.mGate, '#fb7185');
        drawGate(hhTrace.hGate, '#fbbf24');
        drawGate(hhTrace.nGate, '#34d399');

        ctx.font = '11px ui-monospace, monospace';
        ctx.textAlign = 'left';
        ctx.fillStyle = '#fb7185';
        ctx.fillText('m (Na act)', pad.left + 8, pad.top + 14);
        ctx.fillStyle = '#fbbf24';
        ctx.fillText('h (Na inact)', pad.left + 98, pad.top + 14);
        ctx.fillStyle = '#34d399';
        ctx.fillText('n (K act)', pad.left + 205, pad.top + 14);
      }
    } else {
      // Log-Log FFT Power Spectral Density + Lorentzian fit
      const psd = tweezersRes.psd;
      if (psd.length > 2) {
        const fMin = Math.max(1, psd[0].freqHz);
        const fMax = psd[psd.length - 1].freqHz;
        const logFMin = Math.log10(fMin);
        const logFMax = Math.log10(fMax);

        const vals = psd.flatMap((p) => [p.psdNm2Hz, p.lorentzianFitNm2Hz]);
        const pMin = Math.max(1e-6, Math.min(...vals) * 0.5);
        const pMax = Math.max(pMin * 100, Math.max(...vals) * 2.0);
        const logPMin = Math.log10(pMin);
        const logPMax = Math.log10(pMax);

        const xOf = (f: number) =>
          pad.left + ((Math.log10(Math.max(fMin, f)) - logFMin) / (logFMax - logFMin)) * plotW;
        const yOf = (s: number) =>
          pad.top +
          plotH -
          ((Math.log10(Math.max(pMin, s)) - logPMin) / (logPMax - logPMin)) * plotH;

        // Log grid decades
        ctx.strokeStyle = '#162033';
        ctx.lineWidth = 1;
        for (let d = Math.ceil(logFMin); d <= Math.floor(logFMax); d++) {
          const x = xOf(Math.pow(10, d));
          ctx.beginPath();
          ctx.moveTo(x, pad.top);
          ctx.lineTo(x, pad.top + plotH);
          ctx.stroke();
          ctx.fillStyle = '#64748b';
          ctx.font = '10px ui-monospace, monospace';
          ctx.textAlign = 'center';
          ctx.fillText(`10^${d}`, x, pad.top + plotH + 15);
        }

        // Empirical FFT PSD
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.72)';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        for (let i = 0; i < psd.length; i++) {
          const x = xOf(psd[i].freqHz);
          const y = yOf(psd[i].psdNm2Hz);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();

        // Fitted Lorentzian curve
        ctx.strokeStyle = '#fbbf24';
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        for (let i = 0; i < psd.length; i++) {
          const x = xOf(psd[i].freqHz);
          const y = yOf(psd[i].lorentzianFitNm2Hz);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();

        // Corner frequency f_c vertical marker
        const fcX = xOf(tweezersRes.fittedCornerFreqHz);
        ctx.strokeStyle = '#34d399';
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(fcX, pad.top);
        ctx.lineTo(fcX, pad.top + plotH);
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.fillStyle = '#34d399';
        ctx.font = '11px ui-monospace, monospace';
        ctx.textAlign = 'left';
        ctx.fillText(
          `f_c = ${tweezersRes.fittedCornerFreqHz.toFixed(1)} Hz`,
          Math.min(pad.left + plotW - 135, fcX + 6),
          pad.top + 16
        );
      }

      ctx.fillStyle = '#94a3b8';
      ctx.font = '11px Inter, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('Frequency f (Hz, log scale)', pad.left + plotW / 2, height - 6);

      ctx.save();
      ctx.translate(15, pad.top + plotH / 2);
      ctx.rotate(-Math.PI / 2);
      ctx.fillText('PSD S_x(f) (nm²/Hz)', 0, 0);
      ctx.restore();
    }
  }, [instrument, hhParams, hhTrace, bottomView, tweezersRes, canvasWidth]);

  return (
    <div className="module-grid">
      {/* Left Control Panel */}
      <div className="panel">
        <div className="panel-header">
          <div>
            <h2 className="panel-title">
              {instrument === 'hodgkin-huxley' ? (
                <Brain size={17} color="#fb7185" />
              ) : (
                <Microscope size={17} color="#34d399" />
              )}
              Biophysics Suite
            </h2>
            <p className="panel-subtitle">Electrophysiology &amp; Optical Trap</p>
          </div>
        </div>

        <div className="control-group">
          <div className="segmented" style={{ width: '100%', justifyContent: 'space-between' }}>
            <button
              type="button"
              className={instrument === 'hodgkin-huxley' ? 'active' : ''}
              onClick={() => setInstrument('hodgkin-huxley')}
            >
              Patch-Clamp HH
            </button>
            <button
              type="button"
              className={instrument === 'optical-tweezers' ? 'active' : ''}
              onClick={() => setInstrument('optical-tweezers')}
            >
              Optical Tweezers
            </button>
          </div>
        </div>

        {instrument === 'hodgkin-huxley' ? (
          <>
            <div className="control-group">
              <div className="control-label">
                <span>Step Current Clamp I_stim</span>
                <span className="control-value">{hhParams.stimCurrentUaCm2.toFixed(1)} μA/cm²</span>
              </div>
              <input
                type="range"
                min={0}
                max={40}
                step={0.5}
                value={hhParams.stimCurrentUaCm2}
                onChange={(e) =>
                  setHhParams((p) => ({ ...p, stimCurrentUaCm2: Number(e.target.value) }))
                }
              />
            </div>

            <div className="control-group">
              <div className="control-label">
                <span>Pulse Duration</span>
                <span className="control-value">{hhParams.pulseDurationMs} ms</span>
              </div>
              <input
                type="range"
                min={2}
                max={60}
                step={1}
                value={hhParams.pulseDurationMs}
                onChange={(e) =>
                  setHhParams((p) => ({ ...p, pulseDurationMs: Number(e.target.value) }))
                }
              />
            </div>

            <div className="control-group">
              <div className="control-label">
                <span>Bath Temperature (Q10 = 3)</span>
                <span className="control-value">{hhParams.temperatureC.toFixed(1)} °C</span>
              </div>
              <input
                type="range"
                min={6.3}
                max={37}
                step={0.5}
                value={hhParams.temperatureC}
                onChange={(e) =>
                  setHhParams((p) => ({ ...p, temperatureC: Number(e.target.value) }))
                }
              />
            </div>

            <div className="toggle-row">
              <span>TTX (Blocks Voltage-Gated Na⁺)</span>
              <input
                type="checkbox"
                checked={hhParams.ttxBlocked}
                onChange={(e) =>
                  setHhParams((p) => ({ ...p, ttxBlocked: e.target.checked }))
                }
              />
            </div>

            <div className="toggle-row">
              <span>TEA (Blocks Voltage-Gated K⁺)</span>
              <input
                type="checkbox"
                checked={hhParams.teaBlocked}
                onChange={(e) =>
                  setHhParams((p) => ({ ...p, teaBlocked: e.target.checked }))
                }
              />
            </div>

            <div className="btn-row" style={{ marginTop: '0.75rem' }}>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() =>
                  setHhParams({ ...DEFAULT_HH_PARAMS, stimCurrentUaCm2: 2.0 })
                }
              >
                Subthreshold (2 μA)
              </button>
              <button
                type="button"
                className="btn btn-sm btn-primary"
                onClick={() => setHhParams(DEFAULT_HH_PARAMS)}
              >
                Spike Train (12 μA)
              </button>
            </div>

            <hr className="divider" />

            <div className="btn-row">
              <button
                type="button"
                className="btn btn-sm"
                onClick={() =>
                  downloadTextFile('hodgkin_huxley_trace.csv', exportHodgkinHuxleyCsv(hhTrace))
                }
              >
                <Download size={13} />
                Export CSV
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() =>
                  downloadTextFile(
                    'hodgkin_huxley.json',
                    JSON.stringify({ params: hhParams, spikeCount: hhTrace.spikeCount }, null, 2),
                    'application/json'
                  )
                }
              >
                <Download size={13} />
                JSON
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="control-group">
              <div className="control-label">
                <span>Nominal Trap Stiffness κ</span>
                <span className="control-value">{twParams.stiffnessPnUm} pN/μm</span>
              </div>
              <input
                type="range"
                min={5}
                max={250}
                step={5}
                value={twParams.stiffnessPnUm}
                onChange={(e) =>
                  setTwParams((p) => ({ ...p, stiffnessPnUm: Number(e.target.value) }))
                }
              />
            </div>

            <div className="control-group">
              <div className="control-label">
                <span>Bead Radius a</span>
                <span className="control-value">{twParams.beadRadiusUm.toFixed(2)} μm</span>
              </div>
              <input
                type="range"
                min={0.2}
                max={2.0}
                step={0.05}
                value={twParams.beadRadiusUm}
                onChange={(e) =>
                  setTwParams((p) => ({ ...p, beadRadiusUm: Number(e.target.value) }))
                }
              />
            </div>

            <div className="control-group">
              <div className="control-label">
                <span>Fluid Temperature T</span>
                <span className="control-value">{twParams.temperatureC} °C</span>
              </div>
              <input
                type="range"
                min={10}
                max={45}
                step={1}
                value={twParams.temperatureC}
                onChange={(e) =>
                  setTwParams((p) => ({ ...p, temperatureC: Number(e.target.value) }))
                }
              />
            </div>

            <div className="control-group">
              <div className="control-label">
                <span>Fluid Viscosity η</span>
                <span className="control-value">{twParams.viscosityMpaS.toFixed(2)} mPa·s</span>
              </div>
              <input
                type="range"
                min={0.5}
                max={2.5}
                step={0.05}
                value={twParams.viscosityMpaS}
                onChange={(e) =>
                  setTwParams((p) => ({ ...p, viscosityMpaS: Number(e.target.value) }))
                }
              />
            </div>

            <div className="btn-row" style={{ marginBottom: '0.65rem' }}>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() =>
                  setTwParams((p) => ({ ...p, seed: (p.seed + 17) % 100000 }))
                }
              >
                <RefreshCw size={14} />
                Re-Acquire Brownian Run
              </button>
            </div>

            <hr className="divider" />

            <div className="btn-row">
              <button
                type="button"
                className="btn btn-sm"
                onClick={() =>
                  downloadTextFile('tweezers_psd.csv', exportTweezersPsdCsv(tweezersRes))
                }
              >
                <Download size={13} />
                Export PSD CSV
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() =>
                  downloadTextFile(
                    'tweezers_calibration.json',
                    JSON.stringify(
                      {
                        params: twParams,
                        fittedCornerFreqHz: tweezersRes.fittedCornerFreqHz,
                        calibratedStiffnessPnUm: tweezersRes.calibratedStiffnessPnUm,
                        equipartitionStiffnessPnUm: tweezersRes.equipartitionStiffnessPnUm,
                      },
                      null,
                      2
                    ),
                    'application/json'
                  )
                }
              >
                <Download size={13} />
                JSON
              </button>
            </div>
          </>
        )}
      </div>

      {/* Right Visualization Column */}
      <div className="canvas-stack" ref={plotContainerRef}>
        {instrument === 'hodgkin-huxley' ? (
          <>
            <div className="kpi-grid">
              <div className="kpi-card">
                <div className="kpi-label">Action Potentials</div>
                <div className="kpi-value" style={{ color: '#38bdf8' }}>
                  {hhTrace.spikeCount}
                </div>
                <div className="kpi-sub">
                  {hhTrace.spikeCount > 0 ? 'Suprathreshold firing' : 'Subthreshold response'}
                </div>
              </div>
              <div className="kpi-card">
                <div className="kpi-label">Peak Voltage V_peak</div>
                <div className="kpi-value" style={{ color: '#fb7185' }}>
                  {hhTrace.peakVoltageMv.toFixed(1)} mV
                </div>
                <div className="kpi-sub">V_rest = -65.0 mV</div>
              </div>
              <div className="kpi-card">
                <div className="kpi-label">Channel Pharmacology</div>
                <div className="kpi-value" style={{ color: '#34d399' }}>
                  {hhParams.ttxBlocked
                    ? 'TTX (Na⁺ OFF)'
                    : hhParams.teaBlocked
                      ? 'TEA (K⁺ OFF)'
                      : 'Native Channels'}
                </div>
                <div className="kpi-sub">RK4 dt = 0.025 ms</div>
              </div>
            </div>

            <div className="canvas-box">
              <div className="panel-header">
                <h3 className="panel-title">Membrane Potential V_m(t) &amp; Ionic Dynamics</h3>
                <div className="btn-row">
                  <div className="segmented">
                    <button
                      type="button"
                      className={bottomView === 'currents' ? 'active' : ''}
                      onClick={() => setBottomView('currents')}
                    >
                      I_Na / I_K
                    </button>
                    <button
                      type="button"
                      className={bottomView === 'gates' ? 'active' : ''}
                      onClick={() => setBottomView('gates')}
                    >
                      Gates (m,h,n)
                    </button>
                  </div>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() =>
                      exportCanvasPng(topCanvasRef.current, 'hodgkin_huxley_voltage.png')
                    }
                  >
                    <ImageIcon size={13} />
                    PNG
                  </button>
                </div>
              </div>
              <div className="canvas-wrapper">
                <canvas ref={topCanvasRef} style={{ height: '250px' }} />
              </div>
              <div className="canvas-wrapper" style={{ marginTop: '0.65rem' }}>
                <canvas ref={bottomCanvasRef} style={{ height: '250px' }} />
              </div>
            </div>
          </>
        ) : (
          <>
            <div className="kpi-grid">
              <div className="kpi-card">
                <div className="kpi-label">Calibrated Stiffness κ</div>
                <div className="kpi-value" style={{ color: '#fbbf24' }}>
                  {tweezersRes.calibratedStiffnessPnUm.toFixed(1)} pN/μm
                </div>
                <div className="kpi-sub">
                  Equipartition: {tweezersRes.equipartitionStiffnessPnUm.toFixed(1)} pN/μm
                </div>
              </div>
              <div className="kpi-card">
                <div className="kpi-label">Corner Frequency f_c</div>
                <div className="kpi-value" style={{ color: '#34d399' }}>
                  {tweezersRes.fittedCornerFreqHz.toFixed(1)} Hz
                </div>
                <div className="kpi-sub">
                  Theory: {tweezersRes.trueCornerFreqHz.toFixed(1)} Hz
                </div>
              </div>
              <div className="kpi-card">
                <div className="kpi-label">Thermal RMS σ_x</div>
                <div className="kpi-value" style={{ color: '#38bdf8' }}>
                  {tweezersRes.rmsDisplacementNm.toFixed(2)} nm
                </div>
                <div className="kpi-sub">
                  γ = {(tweezersRes.gammaNsM * 1e9).toFixed(2)} nN·s/m
                </div>
              </div>
            </div>

            <div className="canvas-box">
              <div className="panel-header">
                <h3 className="panel-title">
                  Langevin Trajectory &amp; Lorentzian FFT Power Spectral Density
                </h3>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() =>
                    exportCanvasPng(bottomCanvasRef.current, 'tweezers_lorentzian_psd.png')
                  }
                >
                  <ImageIcon size={13} />
                  PSD PNG
                </button>
              </div>
              <div className="canvas-wrapper">
                <canvas ref={topCanvasRef} style={{ height: '250px' }} />
              </div>
              <div className="canvas-wrapper" style={{ marginTop: '0.65rem' }}>
                <canvas ref={bottomCanvasRef} style={{ height: '250px' }} />
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
