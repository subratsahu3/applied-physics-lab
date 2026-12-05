import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookmarkPlus,
  Brain,
  Download,
  Image as ImageIcon,
  Microscope,
  RefreshCw,
} from 'lucide-react';
import {
  computeHodgkinHuxleyFICurve,
  computeHodgkinHuxleyNullclines,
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
import type { LabNotebookDraft } from '../utils/notebook';

type BioInstrument = 'hodgkin-huxley' | 'optical-tweezers';
type HhBottomView = 'currents' | 'gates' | 'phase-plane' | 'fi-curve';
type TwBottomView = 'psd' | 'residuals' | 'boltzmann';

interface BiophysicsPanelProps {
  onSaveRun?: (draft: LabNotebookDraft) => void;
  registerSnapshot?: (getter: () => LabNotebookDraft) => void;
}

export function BiophysicsPanel({ onSaveRun, registerSnapshot }: BiophysicsPanelProps) {
  const [instrument, setInstrument] = useState<BioInstrument>('hodgkin-huxley');

  // Instrument A: Hodgkin-Huxley
  const [hhParams, setHhParams] = useState<HodgkinHuxleyParams>(DEFAULT_HH_PARAMS);
  const [hhBottomView, setHhBottomView] = useState<HhBottomView>('currents');

  // Instrument B: Optical Tweezers
  const [twParams, setTwParams] = useState<TweezersParams>(DEFAULT_TWEEZERS_PARAMS);
  const [twBottomView, setTwBottomView] = useState<TwBottomView>('psd');
  const [savedNotice, setSavedNotice] = useState<string>('');

  const plotContainerRef = useRef<HTMLDivElement>(null);
  const topCanvasRef = useRef<HTMLCanvasElement>(null);
  const bottomCanvasRef = useRef<HTMLCanvasElement>(null);
  const canvasWidth = useElementWidth(plotContainerRef, 760);

  const hhTrace = useMemo(() => simulateHodgkinHuxley(hhParams, 0.025), [hhParams]);
  const hhNullclines = useMemo(
    () => (hhBottomView === 'phase-plane' ? computeHodgkinHuxleyNullclines(hhParams) : []),
    [hhParams, hhBottomView]
  );
  const hhFICurve = useMemo(
    () =>
      hhBottomView === 'fi-curve'
        ? computeHodgkinHuxleyFICurve(hhParams)
        : { points: [], rheobaseUaCm2: null },
    [hhParams, hhBottomView]
  );

  const tweezersRes = useMemo(() => simulateOpticalTweezers(twParams, 28, 1024), [twParams]);

  const buildNotebookDraft = (): LabNotebookDraft => {
    if (instrument === 'hodgkin-huxley') {
      return {
        module: 'biophysics',
        title: `Patch-Clamp HH (I=${hhParams.stimCurrentUaCm2.toFixed(1)} μA/cm², ${hhParams.temperatureC.toFixed(1)}°C)`,
        summary: `${hhTrace.spikeCount} APs, V_peak = ${hhTrace.peakVoltageMv.toFixed(1)} mV${hhParams.ttxBlocked ? ' [TTX]' : ''}${hhParams.teaBlocked ? ' [TEA]' : ''}`,
        parameters: {
          instrument: 'Hodgkin-Huxley Patch Clamp',
          stimCurrentUaCm2: hhParams.stimCurrentUaCm2,
          pulseDurationMs: hhParams.pulseDurationMs,
          temperatureC: hhParams.temperatureC,
          ttxBlocked: hhParams.ttxBlocked,
          teaBlocked: hhParams.teaBlocked,
        },
        metrics: {
          'Action Potentials': hhTrace.spikeCount,
          'Peak Voltage (mV)': hhTrace.peakVoltageMv.toFixed(1),
          'Resting Voltage (mV)': hhTrace.restingVoltageMv.toFixed(1),
        },
      };
    }

    return {
      module: 'biophysics',
      title: `Optical Tweezers (κ=${twParams.stiffnessPnUm} pN/μm, a=${twParams.beadRadiusUm.toFixed(2)} μm)`,
      summary: `κ_PSD = ${tweezersRes.calibratedStiffnessPnUm.toFixed(1)} vs κ_eq = ${tweezersRes.equipartitionStiffnessPnUm.toFixed(1)} pN/μm (${tweezersRes.stiffnessDiscrepancyPct.toFixed(1)}% diff)`,
      parameters: {
        instrument: 'Optical Tweezers Brownian Trap',
        nominalStiffnessPnUm: twParams.stiffnessPnUm,
        beadRadiusUm: twParams.beadRadiusUm,
        temperatureC: twParams.temperatureC,
        viscosityMpaS: twParams.viscosityMpaS,
      },
      metrics: {
        'κ_PSD (pN/μm)': tweezersRes.calibratedStiffnessPnUm.toFixed(2),
        'κ_equipartition (pN/μm)': tweezersRes.equipartitionStiffnessPnUm.toFixed(2),
        'Discrepancy (%)': `${tweezersRes.stiffnessDiscrepancyPct.toFixed(2)}%`,
        'Corner Freq f_c (Hz)': tweezersRes.fittedCornerFreqHz.toFixed(1),
        'Thermal RMS σ_x (nm)': tweezersRes.rmsDisplacementNm.toFixed(2),
        'Log-PSD Residual σ': tweezersRes.residualStdLog.toFixed(3),
      },
    };
  };

  useEffect(() => {
    registerSnapshot?.(buildNotebookDraft);
  });

  // Render Top Canvas (V_m for HH or x(t) Brownian trace for Tweezers)
  useEffect(() => {
    const canvas = topCanvasRef.current;
    if (!canvas) return;
    const height = 240;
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

      const sx0 = xOf(hhParams.pulseStartMs);
      const sx1 = xOf(Math.min(tMax, hhParams.pulseStartMs + hhParams.pulseDurationMs));
      ctx.fillStyle = 'rgba(251, 191, 36, 0.09)';
      ctx.fillRect(sx0, pad.top, Math.max(2, sx1 - sx0), plotH);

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

  // Render Bottom Canvas (HH: currents / gates / phase-plane / f-I; Tweezers: PSD / Residuals / Boltzmann)
  useEffect(() => {
    const canvas = bottomCanvasRef.current;
    if (!canvas) return;
    const height = 275;
    const ctx = setupHiDpiCanvas(canvas, canvasWidth, height);
    if (!ctx) return;

    const pad = { top: 24, right: 24, bottom: 38, left: 58 };
    const plotW = Math.max(80, canvasWidth - pad.left - pad.right);
    const plotH = Math.max(60, height - pad.top - pad.bottom);

    ctx.fillStyle = '#060a12';
    ctx.fillRect(0, 0, canvasWidth, height);

    if (instrument === 'hodgkin-huxley') {
      const tMax = Math.max(10, hhParams.durationMs);
      const xOfTime = (t: number) => pad.left + (t / tMax) * plotW;

      if (hhBottomView === 'currents') {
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

        ctx.strokeStyle = '#fb7185';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        for (let i = 0; i < hhTrace.timesMs.length; i++) {
          const x = xOfTime(hhTrace.timesMs[i]);
          const y = yOf(hhTrace.iNaUaCm2[i]);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();

        ctx.strokeStyle = '#34d399';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        for (let i = 0; i < hhTrace.timesMs.length; i++) {
          const x = xOfTime(hhTrace.timesMs[i]);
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
      } else if (hhBottomView === 'gates') {
        const yOfG = (g: number) => pad.top + plotH - Math.max(0, Math.min(1, g)) * plotH;
        const drawGate = (arr: number[], color: string) => {
          ctx.strokeStyle = color;
          ctx.lineWidth = 1.8;
          ctx.beginPath();
          for (let i = 0; i < hhTrace.timesMs.length; i++) {
            const x = xOfTime(hhTrace.timesMs[i]);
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
      } else if (hhBottomView === 'phase-plane') {
        // (V_m, n) Phase-Plane Portrait + Nullclines
        const vMin = -90;
        const vMax = 55;
        const xOfV = (v: number) => pad.left + ((v - vMin) / (vMax - vMin)) * plotW;
        const yOfN = (nVal: number) => pad.top + plotH - Math.max(0, Math.min(1, nVal)) * plotH;

        ctx.strokeStyle = '#162033';
        ctx.lineWidth = 1;
        for (const nTick of [0, 0.25, 0.5, 0.75, 1.0]) {
          const y = yOfN(nTick);
          ctx.beginPath();
          ctx.moveTo(pad.left, y);
          ctx.lineTo(pad.left + plotW, y);
          ctx.stroke();
          ctx.fillStyle = '#64748b';
          ctx.font = '10px ui-monospace, monospace';
          ctx.textAlign = 'right';
          ctx.fillText(nTick.toFixed(2), pad.left - 8, y + 3);
        }
        for (const vTick of [-80, -60, -40, -20, 0, 20, 40]) {
          const x = xOfV(vTick);
          ctx.beginPath();
          ctx.moveTo(x, pad.top);
          ctx.lineTo(x, pad.top + plotH);
          ctx.stroke();
          ctx.fillStyle = '#64748b';
          ctx.textAlign = 'center';
          ctx.fillText(`${vTick}`, x, pad.top + plotH + 16);
        }

        // n-nullcline (emerald dashed)
        ctx.strokeStyle = '#34d399';
        ctx.lineWidth = 1.6;
        ctx.setLineDash([5, 4]);
        ctx.beginPath();
        hhNullclines.forEach((pt, idx) => {
          const x = xOfV(pt.voltageMv);
          const y = yOfN(pt.nNullcline);
          if (idx === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
        ctx.stroke();

        // V-nullcline (amber dashed)
        ctx.strokeStyle = '#fbbf24';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        let startedVNull = false;
        for (const pt of hhNullclines) {
          if (pt.vNullcline === null) {
            startedVNull = false;
            continue;
          }
          const x = xOfV(pt.voltageMv);
          const y = yOfN(pt.vNullcline);
          if (!startedVNull) {
            ctx.moveTo(x, y);
            startedVNull = true;
          } else {
            ctx.lineTo(x, y);
          }
        }
        ctx.stroke();
        ctx.setLineDash([]);

        // Phase trajectory (V_m(t), n(t))
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 2.0;
        ctx.beginPath();
        for (let i = 0; i < hhTrace.voltageMv.length; i++) {
          const x = xOfV(hhTrace.voltageMv[i]);
          const y = yOfN(hhTrace.nGate[i]);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();

        // Start dot
        if (hhTrace.voltageMv.length > 0) {
          ctx.fillStyle = '#f8fafc';
          ctx.beginPath();
          ctx.arc(xOfV(hhTrace.voltageMv[0]), yOfN(hhTrace.nGate[0]), 4, 0, Math.PI * 2);
          ctx.fill();
        }

        ctx.font = '11px ui-monospace, monospace';
        ctx.textAlign = 'left';
        ctx.fillStyle = '#38bdf8';
        ctx.fillText('Trajectory (V_m, n)', pad.left + 8, pad.top + 14);
        ctx.fillStyle = '#fbbf24';
        ctx.fillText('V-nullcline', pad.left + 165, pad.top + 14);
        ctx.fillStyle = '#34d399';
        ctx.fillText('n-nullcline', pad.left + 265, pad.top + 14);

        ctx.fillStyle = '#94a3b8';
        ctx.font = '11px Inter, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('Membrane Potential V_m (mV)', pad.left + plotW / 2, height - 6);
        ctx.save();
        ctx.translate(15, pad.top + plotH / 2);
        ctx.rotate(-Math.PI / 2);
        ctx.fillText('K⁺ Activation Gate n', 0, 0);
        ctx.restore();
      } else {
        // f-I Firing Rate Curve
        const pts = hhFICurve.points;
        const iMax = Math.max(40, ...pts.map((p) => p.currentUaCm2));
        const fMax = Math.max(80, ...pts.map((p) => p.firingRateHz)) * 1.15;
        const xOfI = (cur: number) => pad.left + (cur / iMax) * plotW;
        const yOfF = (hz: number) => pad.top + plotH - (Math.max(0, hz) / fMax) * plotH;

        ctx.strokeStyle = '#162033';
        ctx.lineWidth = 1;
        for (let k = 0; k <= 4; k++) {
          const y = pad.top + (k / 4) * plotH;
          ctx.beginPath();
          ctx.moveTo(pad.left, y);
          ctx.lineTo(pad.left + plotW, y);
          ctx.stroke();
          ctx.fillStyle = '#64748b';
          ctx.font = '10px ui-monospace, monospace';
          ctx.textAlign = 'right';
          ctx.fillText((((4 - k) / 4) * fMax).toFixed(0), pad.left - 8, y + 3);
        }
        for (let c = 0; c <= iMax; c += 5) {
          const x = xOfI(c);
          ctx.beginPath();
          ctx.moveTo(x, pad.top);
          ctx.lineTo(x, pad.top + plotH);
          ctx.stroke();
          ctx.fillStyle = '#64748b';
          ctx.textAlign = 'center';
          ctx.fillText(`${c}`, x, pad.top + plotH + 16);
        }

        // Rheobase vertical marker
        if (hhFICurve.rheobaseUaCm2 !== null) {
          const rx = xOfI(hhFICurve.rheobaseUaCm2);
          ctx.strokeStyle = '#fb7185';
          ctx.setLineDash([4, 3]);
          ctx.beginPath();
          ctx.moveTo(rx, pad.top);
          ctx.lineTo(rx, pad.top + plotH);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.fillStyle = '#fb7185';
          ctx.font = '10px ui-monospace, monospace';
          ctx.textAlign = 'left';
          ctx.fillText(`Rheobase ~${hhFICurve.rheobaseUaCm2} μA/cm²`, rx + 5, pad.top + 14);
        }

        // f-I curve
        ctx.strokeStyle = '#34d399';
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        pts.forEach((pt, idx) => {
          const x = xOfI(pt.currentUaCm2);
          const y = yOfF(pt.firingRateHz);
          if (idx === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
        ctx.stroke();

        for (const pt of pts) {
          ctx.fillStyle = pt.firingRateHz > 0 ? '#34d399' : '#64748b';
          ctx.beginPath();
          ctx.arc(xOfI(pt.currentUaCm2), yOfF(pt.firingRateHz), 3.5, 0, Math.PI * 2);
          ctx.fill();
        }

        // Active current marker
        const curX = xOfI(hhParams.stimCurrentUaCm2);
        ctx.strokeStyle = '#fbbf24';
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(curX, pad.top);
        ctx.lineTo(curX, pad.top + plotH);
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.fillStyle = '#94a3b8';
        ctx.font = '11px Inter, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('Stimulus Current I_stim (μA/cm²)', pad.left + plotW / 2, height - 6);
        ctx.save();
        ctx.translate(15, pad.top + plotH / 2);
        ctx.rotate(-Math.PI / 2);
        ctx.fillText('Firing Rate f (Hz)', 0, 0);
        ctx.restore();
      }
    } else if (twBottomView === 'psd') {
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
    } else if (twBottomView === 'residuals') {
      // Log-PSD Residuals ln(S_obs / S_fit) vs log10(f)
      const psd = tweezersRes.psd;
      if (psd.length > 2) {
        const fMin = Math.max(1, psd[0].freqHz);
        const fMax = psd[psd.length - 1].freqHz;
        const logFMin = Math.log10(fMin);
        const logFMax = Math.log10(fMax);
        const rLim = Math.max(0.6, tweezersRes.expectedResidualStdLog * 4);
        const xOf = (f: number) =>
          pad.left + ((Math.log10(Math.max(fMin, f)) - logFMin) / (logFMax - logFMin)) * plotW;
        const yOf = (r: number) =>
          pad.top + plotH * 0.5 - (Math.max(-rLim, Math.min(rLim, r)) / rLim) * (plotH * 0.5);

        const twoSig = 2 * tweezersRes.expectedResidualStdLog;
        ctx.fillStyle = 'rgba(52, 211, 153, 0.09)';
        ctx.fillRect(pad.left, yOf(twoSig), plotW, yOf(-twoSig) - yOf(twoSig));

        ctx.strokeStyle = '#334155';
        ctx.beginPath();
        ctx.moveTo(pad.left, yOf(0));
        ctx.lineTo(pad.left + plotW, yOf(0));
        ctx.stroke();

        for (let d = Math.ceil(logFMin); d <= Math.floor(logFMax); d++) {
          const x = xOf(Math.pow(10, d));
          ctx.strokeStyle = '#162033';
          ctx.beginPath();
          ctx.moveTo(x, pad.top);
          ctx.lineTo(x, pad.top + plotH);
          ctx.stroke();
          ctx.fillStyle = '#64748b';
          ctx.font = '10px ui-monospace, monospace';
          ctx.textAlign = 'center';
          ctx.fillText(`10^${d}`, x, pad.top + plotH + 15);
        }

        for (const pt of psd) {
          const res = pt.logResidual ?? 0;
          ctx.fillStyle = Math.abs(res) > twoSig ? '#fb7185' : '#38bdf8';
          ctx.beginPath();
          ctx.arc(xOf(pt.freqHz), yOf(res), 2, 0, Math.PI * 2);
          ctx.fill();
        }

        ctx.fillStyle = '#34d399';
        ctx.font = '11px ui-monospace, monospace';
        ctx.textAlign = 'left';
        ctx.fillText(
          `Mean = ${tweezersRes.residualMeanLog.toFixed(3)} | σ_emp = ${tweezersRes.residualStdLog.toFixed(3)} (Welch theory: ${tweezersRes.expectedResidualStdLog.toFixed(3)})`,
          pad.left + 8,
          pad.top + 12
        );
      }

      ctx.fillStyle = '#94a3b8';
      ctx.font = '11px Inter, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('Frequency f (Hz, log scale) — Log-PSD Residuals ln(S_obs / S_fit)', pad.left + plotW / 2, height - 6);
    } else {
      // Boltzmann Equilibrium Distribution P(x) vs Histogram
      const hist = tweezersRes.positionHistogram;
      if (hist.length > 2) {
        const minX = hist[0].binCenterNm;
        const maxX = hist[hist.length - 1].binCenterNm;
        const maxD = Math.max(
          1e-4,
          ...hist.map((h) => Math.max(h.empiricalDensity, h.boltzmannTheoryDensity))
        ) * 1.15;
        const xOf = (xVal: number) => pad.left + ((xVal - minX) / (maxX - minX)) * plotW;
        const yOf = (d: number) => pad.top + plotH - (Math.max(0, d) / maxD) * plotH;

        const barW = plotW / hist.length;
        hist.forEach((h, idx) => {
          const bx = pad.left + idx * barW + 1;
          const by = yOf(h.empiricalDensity);
          ctx.fillStyle = 'rgba(56, 189, 248, 0.28)';
          ctx.strokeStyle = 'rgba(56, 189, 248, 0.65)';
          ctx.fillRect(bx, by, Math.max(2, barW - 2), pad.top + plotH - by);
          ctx.strokeRect(bx, by, Math.max(2, barW - 2), pad.top + plotH - by);
        });

        ctx.strokeStyle = '#fbbf24';
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        hist.forEach((h, idx) => {
          const x = xOf(h.binCenterNm);
          const y = yOf(h.boltzmannTheoryDensity);
          if (idx === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
        ctx.stroke();

        ctx.fillStyle = '#fbbf24';
        ctx.font = '11px ui-monospace, monospace';
        ctx.textAlign = 'left';
        ctx.fillText(
          `Boltzmann P(x) ∝ exp(-κx² / 2k_BT) | κ_eq=${tweezersRes.equipartitionStiffnessPnUm.toFixed(1)} vs κ_PSD=${tweezersRes.calibratedStiffnessPnUm.toFixed(1)} pN/μm`,
          pad.left + 8,
          pad.top + 12
        );
      }

      ctx.fillStyle = '#94a3b8';
      ctx.font = '11px Inter, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('Bead Displacement x (nm)', pad.left + plotW / 2, height - 6);
    }
  }, [
    instrument,
    hhParams,
    hhTrace,
    hhBottomView,
    hhNullclines,
    hhFICurve,
    tweezersRes,
    twBottomView,
    canvasWidth,
  ]);

  const handleSaveNotebook = () => {
    if (!onSaveRun) return;
    onSaveRun(buildNotebookDraft());
    setSavedNotice('Saved to Lab Notebook');
    window.setTimeout(() => setSavedNotice(''), 2000);
  };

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
              {onSaveRun && (
                <button type="button" className="btn btn-sm btn-emerald" onClick={handleSaveNotebook}>
                  <BookmarkPlus size={13} />
                  Save Run
                </button>
              )}
              <button
                type="button"
                className="btn btn-sm"
                onClick={() =>
                  downloadTextFile('hodgkin_huxley_trace.csv', exportHodgkinHuxleyCsv(hhTrace))
                }
              >
                <Download size={13} />
                CSV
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
              {onSaveRun && (
                <button type="button" className="btn btn-sm btn-emerald" onClick={handleSaveNotebook}>
                  <BookmarkPlus size={13} />
                  Save Run
                </button>
              )}
              <button
                type="button"
                className="btn btn-sm"
                onClick={() =>
                  downloadTextFile('tweezers_psd.csv', exportTweezersPsdCsv(tweezersRes))
                }
              >
                <Download size={13} />
                PSD CSV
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
                        stiffnessDiscrepancyPct: tweezersRes.stiffnessDiscrepancyPct,
                        residualMeanLog: tweezersRes.residualMeanLog,
                        residualStdLog: tweezersRes.residualStdLog,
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
        {savedNotice && (
          <p className="panel-subtitle" style={{ color: '#34d399' }}>
            {savedNotice}
          </p>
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
                <h3 className="panel-title">Membrane Potential V_m(t), Phase Plane &amp; f–I</h3>
                <div className="btn-row">
                  <div className="segmented">
                    <button
                      type="button"
                      className={hhBottomView === 'currents' ? 'active' : ''}
                      onClick={() => setHhBottomView('currents')}
                    >
                      I_Na / I_K
                    </button>
                    <button
                      type="button"
                      className={hhBottomView === 'gates' ? 'active' : ''}
                      onClick={() => setHhBottomView('gates')}
                    >
                      Gates
                    </button>
                    <button
                      type="button"
                      className={hhBottomView === 'phase-plane' ? 'active' : ''}
                      onClick={() => setHhBottomView('phase-plane')}
                    >
                      Phase (V_m, n)
                    </button>
                    <button
                      type="button"
                      className={hhBottomView === 'fi-curve' ? 'active' : ''}
                      onClick={() => setHhBottomView('fi-curve')}
                    >
                      f–I Curve
                    </button>
                  </div>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() =>
                      exportCanvasPng(bottomCanvasRef.current, `hh_${hhBottomView}.png`)
                    }
                  >
                    <ImageIcon size={13} />
                    PNG
                  </button>
                </div>
              </div>
              <div className="canvas-wrapper">
                <canvas ref={topCanvasRef} style={{ height: '240px' }} />
              </div>
              <div className="canvas-wrapper" style={{ marginTop: '0.65rem' }}>
                <canvas ref={bottomCanvasRef} style={{ height: '275px' }} />
              </div>
            </div>
          </>
        ) : (
          <>
            <div className="kpi-grid">
              <div className="kpi-card">
                <div className="kpi-label">PSD Calibrated κ</div>
                <div className="kpi-value" style={{ color: '#fbbf24' }}>
                  {tweezersRes.calibratedStiffnessPnUm.toFixed(1)} pN/μm
                </div>
                <div className="kpi-sub">f_c = {tweezersRes.fittedCornerFreqHz.toFixed(1)} Hz (Th: {tweezersRes.trueCornerFreqHz.toFixed(1)})</div>
              </div>
              <div className="kpi-card">
                <div className="kpi-label">Equipartition Cross-Check</div>
                <div className="kpi-value" style={{ color: '#34d399' }}>
                  {tweezersRes.equipartitionStiffnessPnUm.toFixed(1)} pN/μm
                </div>
                <div className="kpi-sub">
                  Δ = {tweezersRes.stiffnessDiscrepancyPct >= 0 ? '+' : ''}
                  {tweezersRes.stiffnessDiscrepancyPct.toFixed(1)}% ({tweezersRes.equipartitionAgreement})
                </div>
              </div>
              <div className="kpi-card">
                <div className="kpi-label">Log-PSD Residual Diagnostics</div>
                <div className="kpi-value" style={{ color: '#38bdf8' }}>
                  σ = {tweezersRes.residualStdLog.toFixed(3)}
                </div>
                <div className="kpi-sub">
                  Mean: {tweezersRes.residualMeanLog.toFixed(3)} | Welch: {tweezersRes.expectedResidualStdLog.toFixed(3)}
                </div>
              </div>
              <div className="kpi-card">
                <div className="kpi-label">Thermal RMS σ_x</div>
                <div className="kpi-value">{tweezersRes.rmsDisplacementNm.toFixed(2)} nm</div>
                <div className="kpi-sub">
                  γ = {(tweezersRes.gammaNsM * 1e9).toFixed(2)} nN·s/m
                </div>
              </div>
            </div>

            <div className="canvas-box">
              <div className="panel-header">
                <h3 className="panel-title">
                  Langevin Trajectory, Lorentzian PSD &amp; Diagnostics
                </h3>
                <div className="btn-row">
                  <div className="segmented">
                    <button
                      type="button"
                      className={twBottomView === 'psd' ? 'active' : ''}
                      onClick={() => setTwBottomView('psd')}
                    >
                      Lorentzian PSD
                    </button>
                    <button
                      type="button"
                      className={twBottomView === 'residuals' ? 'active' : ''}
                      onClick={() => setTwBottomView('residuals')}
                    >
                      PSD Residuals
                    </button>
                    <button
                      type="button"
                      className={twBottomView === 'boltzmann' ? 'active' : ''}
                      onClick={() => setTwBottomView('boltzmann')}
                    >
                      Boltzmann P(x)
                    </button>
                  </div>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() =>
                      exportCanvasPng(bottomCanvasRef.current, `tweezers_${twBottomView}.png`)
                    }
                  >
                    <ImageIcon size={13} />
                    PNG
                  </button>
                </div>
              </div>
              <div className="canvas-wrapper">
                <canvas ref={topCanvasRef} style={{ height: '240px' }} />
              </div>
              <div className="canvas-wrapper" style={{ marginTop: '0.65rem' }}>
                <canvas ref={bottomCanvasRef} style={{ height: '275px' }} />
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
