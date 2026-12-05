import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import {
  BookmarkPlus,
  Camera,
  CameraOff,
  Download,
  Flame,
  Image as ImageIcon,
  Plus,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  defaultTrueWavelengthForPixel,
  exportSpectrumCsv,
  extractStripFromRgba,
  fitCalibrationPolynomial,
  fitPlanckTemperature,
  generateSyntheticSpectrum,
  importSpectrumCsv,
  matchPeakToReferenceLines,
  processSpectrum,
  REFERENCE_ELEMENT_LINES,
  SPECTROMETER_SOURCES,
  wavelengthToRgb,
  wavelengthToRgbComponents,
  type CalibrationPoint,
  type ReferenceElementId,
  type SpectrometerSourceId,
} from '../physics/spectrometer';
import {
  downloadTextFile,
  exportCanvasPng,
  setupHiDpiCanvas,
  useElementWidth,
} from '../utils/ioUtils';
import type { LabNotebookDraft } from '../utils/notebook';

type InputMode = 'synthetic' | 'image' | 'webcam';
type DisplayMode = 'intensity' | 'transmittance' | 'absorbance';

const DEFAULT_CAL_POINTS: CalibrationPoint[] = [
  { pixel: 140, wavelengthNm: defaultTrueWavelengthForPixel(140, 1024) },
  { pixel: 490, wavelengthNm: defaultTrueWavelengthForPixel(490, 1024) },
  { pixel: 880, wavelengthNm: defaultTrueWavelengthForPixel(880, 1024) },
];

const REFERENCE_ELEMENTS: ReferenceElementId[] = ['H', 'He', 'Hg', 'Ne', 'Na', 'Ar'];

interface SpectrometerPanelProps {
  onSaveRun?: (draft: LabNotebookDraft) => void;
  registerSnapshot?: (getter: () => LabNotebookDraft) => void;
}

export function SpectrometerPanel({ onSaveRun, registerSnapshot }: SpectrometerPanelProps) {
  const [inputMode, setInputMode] = useState<InputMode>('synthetic');
  const [displayMode, setDisplayMode] = useState<DisplayMode>('intensity');
  const [sourceId, setSourceId] = useState<SpectrometerSourceId>('mercury');
  const [slitWidthNm, setSlitWidthNm] = useState<number>(1.4);
  const [noiseLevel, setNoiseLevel] = useState<number>(0.006);
  const [calOrder, setCalOrder] = useState<1 | 2>(2);
  const [calPoints, setCalPoints] = useState<CalibrationPoint[]>(DEFAULT_CAL_POINTS);
  const [prominence, setProminence] = useState<number>(0.08);

  // v2 overlays & Planck blackbody fitter
  const [enabledElements, setEnabledElements] = useState<ReferenceElementId[]>(['Hg']);
  const [showPlanckFit, setShowPlanckFit] = useState<boolean>(true);
  const [savedNotice, setSavedNotice] = useState<string>('');

  // Image mode state
  const [imageInfo, setImageInfo] = useState<string>('');
  const [imageStrip, setImageStrip] = useState<number[] | null>(null);
  const [bandYStart, setBandYStart] = useState<number>(0.35);
  const [bandYEnd, setBandYEnd] = useState<number>(0.65);
  const uploadedImageRef = useRef<HTMLImageElement | null>(null);

  // Webcam mode state
  const [camStatus, setCamStatus] = useState<'idle' | 'active' | 'unavailable'>('idle');
  const [camMessage, setCamMessage] = useState<string>(
    'Camera not started. Safe offline fallback active.'
  );
  const [webcamStrip, setWebcamStrip] = useState<number[] | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const offscreenCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const plotContainerRef = useRef<HTMLDivElement>(null);
  const specCanvasRef = useRef<HTMLCanvasElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const csvInputRef = useRef<HTMLInputElement>(null);
  const canvasWidth = useElementWidth(plotContainerRef, 760);

  const synthetic = useMemo(
    () =>
      generateSyntheticSpectrum(sourceId, {
        numPixels: 1024,
        slitWidthNm,
        noiseLevel,
        seed: 777,
      }),
    [sourceId, slitWidthNm, noiseLevel]
  );

  const stopWebcam = () => {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  };

  useEffect(() => {
    if (inputMode !== 'webcam') {
      stopWebcam();
      if (camStatus === 'active') setCamStatus('idle');
    }
    return () => stopWebcam();
  }, [inputMode]);

  useEffect(() => {
    if (inputMode !== 'webcam' || camStatus !== 'active') return;
    const id = window.setInterval(() => {
      const video = videoRef.current;
      if (!video || video.readyState < 2 || video.videoWidth === 0) return;
      if (!offscreenCanvasRef.current) {
        offscreenCanvasRef.current = document.createElement('canvas');
      }
      const off = offscreenCanvasRef.current;
      const w = Math.min(1024, video.videoWidth);
      const h = Math.min(240, video.videoHeight);
      off.width = w;
      off.height = h;
      const octx = off.getContext('2d');
      if (!octx) return;
      octx.drawImage(video, 0, 0, w, h);
      const imgData = octx.getImageData(0, 0, w, h);
      const strip = extractStripFromRgba(imgData.data, w, h, bandYStart, bandYEnd);
      setWebcamStrip(strip);
    }, 120);
    return () => window.clearInterval(id);
  }, [inputMode, camStatus, bandYStart, bandYEnd]);

  const startWebcam = async () => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setCamStatus('unavailable');
      setCamMessage('WebRTC MediaDevices API unavailable in this browser/context.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment', width: { ideal: 1024 } },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => undefined);
      }
      setCamStatus('active');
      setCamMessage('Live camera line-scan streaming.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Permission denied or no camera';
      setCamStatus('unavailable');
      setCamMessage(`Camera unavailable (${msg}). Using synthetic fallback.`);
    }
  };

  const reExtractImageStrip = (img: HTMLImageElement, y0: number, y1: number) => {
    const off = document.createElement('canvas');
    const w = Math.min(1280, Math.max(128, img.naturalWidth));
    const h = Math.min(720, Math.max(32, img.naturalHeight));
    off.width = w;
    off.height = h;
    const octx = off.getContext('2d');
    if (!octx) return;
    octx.drawImage(img, 0, 0, w, h);
    const data = octx.getImageData(0, 0, w, h);
    setImageStrip(extractStripFromRgba(data.data, w, h, y0, y1));
  };

  const handleImageUpload = (ev: ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    if (!file) return;
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      uploadedImageRef.current = img;
      reExtractImageStrip(img, bandYStart, bandYEnd);
      setImageInfo(`Extracted ${img.naturalWidth}px strip from ${file.name}`);
      URL.revokeObjectURL(url);
    };
    img.onerror = () => {
      setImageInfo('Could not decode image file.');
      URL.revokeObjectURL(url);
    };
    img.src = url;
    ev.target.value = '';
  };

  const handleCsvUpload = async (ev: ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = importSpectrumCsv(text);
      if (!parsed) {
        setImageInfo('CSV needs at least 16 numeric rows.');
      } else {
        setInputMode('image');
        setImageStrip(parsed.intensities);
        setImageInfo(`Imported ${parsed.intensities.length} points from ${file.name}`);
      }
    } catch {
      setImageInfo('Failed to parse spectrum CSV.');
    } finally {
      ev.target.value = '';
    }
  };

  const activeRawIntensities = useMemo(() => {
    if (inputMode === 'image' && imageStrip && imageStrip.length > 16) return imageStrip;
    if (inputMode === 'webcam' && webcamStrip && webcamStrip.length > 16) return webcamStrip;
    return synthetic.intensities;
  }, [inputMode, imageStrip, webcamStrip, synthetic.intensities]);

  const calibration = useMemo(
    () => fitCalibrationPolynomial(calPoints, calOrder),
    [calPoints, calOrder]
  );

  const spectrum = useMemo(() => {
    const ref =
      activeRawIntensities.length === synthetic.reference.length
        ? synthetic.reference
        : new Array(activeRawIntensities.length).fill(1.0);
    return processSpectrum(activeRawIntensities, ref, calibration, prominence);
  }, [activeRawIntensities, synthetic.reference, calibration, prominence]);

  const planckFit = useMemo(
    () => fitPlanckTemperature(spectrum.wavelengthsNm, spectrum.intensities),
    [spectrum.wavelengthsNm, spectrum.intensities]
  );

  const toggleElement = (el: ReferenceElementId) => {
    setEnabledElements((prev) =>
      prev.includes(el) ? prev.filter((item) => item !== el) : [...prev, el]
    );
  };

  const bestResolvingPeak = spectrum.peaks.reduce(
    (best, p) => (p.resolvingPower > (best?.resolvingPower ?? 0) ? p : best),
    spectrum.peaks[0]
  );

  const buildNotebookDraft = (): LabNotebookDraft => ({
    module: 'spectrometer',
    title:
      inputMode === 'synthetic'
        ? `${SPECTROMETER_SOURCES[sourceId].name}`
        : `Spectrometer (${inputMode} capture)`,
    summary: planckFit.valid
      ? `Blackbody T_eff = ${planckFit.temperatureK.toFixed(0)} K (R²=${planckFit.rSquared.toFixed(3)}), ${spectrum.peaks.length} peaks`
      : `${spectrum.peaks.length} detected peaks, R_max = ${bestResolvingPeak ? bestResolvingPeak.resolvingPower.toFixed(0) : '—'}`,
    parameters: {
      inputMode,
      source: inputMode === 'synthetic' ? sourceId : inputMode,
      slitWidthNm,
      calibrationOrder: calibration.order,
      calibrationRmsNm: Number(calibration.rmsResidualNm.toFixed(4)),
      referenceElements: enabledElements.join(', ') || 'None',
    },
    metrics: {
      'Detected Peaks': spectrum.peaks.length,
      'Max Resolving Power R': bestResolvingPeak
        ? Math.round(bestResolvingPeak.resolvingPower)
        : 0,
      'Top Peak (nm)': bestResolvingPeak ? bestResolvingPeak.centerNm.toFixed(2) : '—',
      'Planck T_eff (K)': planckFit.valid ? `${planckFit.temperatureK.toFixed(0)} K` : 'Line source',
      'Planck R^2': planckFit.rSquared.toFixed(3),
    },
  });

  useEffect(() => {
    registerSnapshot?.(buildNotebookDraft);
  });

  // Draw Spectrometer Canvas with aligned dual rainbow strip + element overlays + Planck curve
  useEffect(() => {
    const canvas = specCanvasRef.current;
    if (!canvas) return;
    const height = 385;
    const ctx = setupHiDpiCanvas(canvas, canvasWidth, height);
    if (!ctx) return;

    const pad = { top: 24, right: 24, bottom: 76, left: 56 };
    const plotW = Math.max(100, canvasWidth - pad.left - pad.right);
    const plotH = Math.max(80, height - pad.top - pad.bottom);

    ctx.fillStyle = '#060a12';
    ctx.fillRect(0, 0, canvasWidth, height);

    const wls = spectrum.wavelengthsNm;
    const yArr =
      displayMode === 'transmittance'
        ? spectrum.transmittance
        : displayMode === 'absorbance'
          ? spectrum.absorbance
          : spectrum.intensities;

    const minNm = Math.min(...wls);
    const maxNm = Math.max(minNm + 10, ...wls);
    const maxY =
      displayMode === 'transmittance'
        ? 1.15
        : displayMode === 'absorbance'
          ? Math.max(1.2, ...yArr)
          : Math.max(0.5, ...yArr, ...(showPlanckFit && planckFit.valid ? planckFit.fittedCurve : [0])) * 1.12;

    const xOf = (nm: number) => pad.left + ((nm - minNm) / (maxNm - minNm)) * plotW;
    const yOf = (val: number) => pad.top + plotH - (Math.max(0, val) / maxY) * plotH;

    // Grid
    ctx.strokeStyle = '#162033';
    ctx.lineWidth = 1;
    for (let i = 0; i <= 5; i++) {
      const y = pad.top + (i / 5) * plotH;
      ctx.beginPath();
      ctx.moveTo(pad.left, y);
      ctx.lineTo(pad.left + plotW, y);
      ctx.stroke();
      ctx.fillStyle = '#64748b';
      ctx.font = '11px ui-monospace, monospace';
      ctx.textAlign = 'right';
      ctx.fillText((((5 - i) / 5) * maxY).toFixed(2), pad.left - 8, y + 4);
    }

    const tickStep = maxNm - minNm > 300 ? 50 : 25;
    const startTick = Math.ceil(minNm / tickStep) * tickStep;
    for (let nm = startTick; nm <= maxNm; nm += tickStep) {
      const x = xOf(nm);
      ctx.beginPath();
      ctx.moveTo(x, pad.top);
      ctx.lineTo(x, pad.top + plotH);
      ctx.stroke();
      ctx.fillStyle = '#64748b';
      ctx.textAlign = 'center';
      ctx.fillText(`${nm}`, x, pad.top + plotH + 50);
    }

    // Reference Element Spectral Line Overlays
    if (enabledElements.length > 0) {
      for (const elId of enabledElements) {
        const meta = REFERENCE_ELEMENT_LINES[elId];
        if (!meta) continue;
        for (const line of meta.lines) {
          if (line.wavelengthNm < minNm || line.wavelengthNm > maxNm) continue;
          const x = xOf(line.wavelengthNm);
          ctx.strokeStyle = meta.color;
          ctx.globalAlpha = 0.45 + 0.4 * line.relativeIntensity;
          ctx.lineWidth = 1.1;
          ctx.setLineDash([3, 3]);
          ctx.beginPath();
          ctx.moveTo(x, pad.top);
          ctx.lineTo(x, pad.top + plotH);
          ctx.stroke();
          ctx.setLineDash([]);

          ctx.globalAlpha = 0.9;
          ctx.fillStyle = meta.color;
          ctx.font = '9px ui-monospace, monospace';
          ctx.textAlign = 'center';
          ctx.fillText(line.label ?? elId, x, pad.top + 10);
          ctx.globalAlpha = 1.0;
        }
      }
    }

    // 1) Live Observed Spectrograph Strip (intensity-modulated 380-750 nm aligned with plot)
    const obsStripY = pad.top + plotH + 6;
    const obsStripH = 16;
    const peakSignal = Math.max(0.1, ...yArr);
    const colSamples = Math.max(120, Math.min(600, Math.floor(plotW)));
    for (let s = 0; s < colSamples; s++) {
      const frac = (s + 0.5) / colSamples;
      const nm = minNm + frac * (maxNm - minNm);
      const dataIdx = Math.min(wls.length - 1, Math.max(0, Math.round(frac * (wls.length - 1))));
      const rel = Math.max(0, Math.min(1, yArr[dataIdx] / peakSignal));
      const { r, g, b } = wavelengthToRgbComponents(nm);
      const x0 = pad.left + (s / colSamples) * plotW;
      const sw = plotW / colSamples + 0.8;
      // Enhance faint lines subtly while preserving dark absorption gaps
      const brightness = Math.pow(rel, 0.72);
      ctx.fillStyle = `rgb(${Math.round(r * brightness)}, ${Math.round(g * brightness)}, ${Math.round(b * brightness)})`;
      ctx.fillRect(x0, obsStripY, sw, obsStripH);
    }
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 1;
    ctx.strokeRect(pad.left, obsStripY, plotW, obsStripH);

    // 2) Calibrated 380 - 750 nm Continuous Reference Rainbow Strip directly aligned
    const refBarY = obsStripY + obsStripH + 4;
    const refBarH = 10;
    const slices = 200;
    for (let s = 0; s < slices; s++) {
      const nm = minNm + ((s + 0.5) / slices) * (maxNm - minNm);
      const x0 = pad.left + (s / slices) * plotW;
      const sw = plotW / slices + 0.8;
      ctx.fillStyle = wavelengthToRgb(nm);
      ctx.fillRect(x0, refBarY, sw, refBarH);
    }
    ctx.strokeStyle = '#1e293b';
    ctx.strokeRect(pad.left, refBarY, plotW, refBarH);

    // Mark 380 nm and 750 nm visible bounds on the rainbow strip
    for (const boundNm of [380, 750]) {
      if (boundNm >= minNm && boundNm <= maxNm) {
        const bx = xOf(boundNm);
        ctx.strokeStyle = '#94a3b8';
        ctx.beginPath();
        ctx.moveTo(bx, obsStripY);
        ctx.lineTo(bx, refBarY + refBarH);
        ctx.stroke();
      }
    }

    // Main spectrum curve
    ctx.beginPath();
    for (let i = 0; i < wls.length; i++) {
      const x = xOf(wls[i]);
      const y = yOf(yArr[i]);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 1.8;
    ctx.stroke();

    // Planck Blackbody Fit Curve Overlay in intensity mode
    if (displayMode === 'intensity' && showPlanckFit && planckFit.valid) {
      ctx.strokeStyle = '#f472b6';
      ctx.lineWidth = 2.0;
      ctx.setLineDash([6, 4]);
      ctx.beginPath();
      for (let i = 0; i < wls.length; i++) {
        const x = xOf(wls[i]);
        const y = yOf(planckFit.fittedCurve[i]);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.fillStyle = '#f472b6';
      ctx.font = '11px ui-monospace, monospace';
      ctx.textAlign = 'right';
      ctx.fillText(
        `Planck Fit: T_eff = ${planckFit.temperatureK.toFixed(0)} K (λ_max = ${planckFit.wienPeakNm.toFixed(0)} nm, R²=${planckFit.rSquared.toFixed(3)})`,
        pad.left + plotW - 8,
        pad.top + 24
      );
    }

    // Overlay Gaussian fits & peak markers in intensity mode
    if (displayMode === 'intensity') {
      for (const pk of spectrum.peaks) {
        const pxX = xOf(pk.centerNm);
        const pxY = yOf(pk.baseline + pk.amplitude);
        const color = wavelengthToRgb(pk.centerNm);

        ctx.strokeStyle = '#fbbf24';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        const span = Math.max(3, pk.sigmaNm * 3.5);
        for (let k = 0; k <= 30; k++) {
          const nm = pk.centerNm - span + (k / 30) * 2 * span;
          const gVal =
            pk.baseline +
            pk.amplitude * Math.exp(-0.5 * ((nm - pk.centerNm) / pk.sigmaNm) ** 2);
          const gx = xOf(nm);
          const gy = yOf(gVal);
          if (k === 0) ctx.moveTo(gx, gy);
          else ctx.lineTo(gx, gy);
        }
        ctx.stroke();

        ctx.fillStyle = color === 'rgb(0, 0, 0)' ? '#38bdf8' : color;
        ctx.beginPath();
        ctx.arc(pxX, pxY, 3.5, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = '#f8fafc';
        ctx.font = '10px ui-monospace, monospace';
        ctx.textAlign = 'center';
        ctx.fillText(`${pk.centerNm.toFixed(1)}`, pxX, Math.max(pad.top + 18, pxY - 8));
      }
    }

    ctx.fillStyle = '#94a3b8';
    ctx.font = '11px Inter, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(
      'Wavelength λ (nm) — Observed Spectrograph Strip & Calibrated 380–750 nm Rainbow',
      pad.left + plotW / 2,
      height - 6
    );

    ctx.save();
    ctx.translate(15, pad.top + plotH / 2);
    ctx.rotate(-Math.PI / 2);
    const yLabel =
      displayMode === 'transmittance'
        ? 'Transmittance T = I / I₀'
        : displayMode === 'absorbance'
          ? 'Absorbance A = -log₁₀(T)'
          : 'Relative Intensity (a.u.)';
    ctx.fillText(yLabel, 0, 0);
    ctx.restore();
  }, [spectrum, displayMode, canvasWidth, enabledElements, showPlanckFit, planckFit]);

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
              <Sparkles size={17} color="#a78bfa" />
              Diffraction Spectrometer
            </h2>
            <p className="panel-subtitle">Rainbow strip, element ID &amp; Planck fitter</p>
          </div>
        </div>

        <div className="control-group">
          <div className="control-label">
            <span>Input Source Mode</span>
          </div>
          <div className="segmented" style={{ width: '100%', justifyContent: 'space-between' }}>
            <button
              type="button"
              className={inputMode === 'synthetic' ? 'active' : ''}
              onClick={() => setInputMode('synthetic')}
            >
              Synthetic
            </button>
            <button
              type="button"
              className={inputMode === 'image' ? 'active' : ''}
              onClick={() => setInputMode('image')}
            >
              Image Strip
            </button>
            <button
              type="button"
              className={inputMode === 'webcam' ? 'active' : ''}
              onClick={() => setInputMode('webcam')}
            >
              Webcam
            </button>
          </div>
        </div>

        {inputMode === 'synthetic' && (
          <>
            <div className="control-group">
              <div className="control-label">
                <span>Spectral Calibration / Sample</span>
              </div>
              <select
                value={sourceId}
                onChange={(e) => {
                  const next = e.target.value as SpectrometerSourceId;
                  setSourceId(next);
                  // Auto-highlight matching reference element for convenience
                  if (next === 'mercury') setEnabledElements(['Hg']);
                  else if (next === 'hydrogen') setEnabledElements(['H']);
                  else if (next === 'helium') setEnabledElements(['He']);
                  else if (next === 'neon') setEnabledElements(['Ne']);
                  else if (next === 'sodium') setEnabledElements(['Na']);
                  else if (next === 'argon') setEnabledElements(['Ar']);
                  else if (next === 'solar') setEnabledElements(['H', 'Na']);
                  else setEnabledElements([]);
                }}
              >
                {Object.values(SPECTROMETER_SOURCES).map((src) => (
                  <option key={src.id} value={src.id}>
                    {src.name}
                  </option>
                ))}
              </select>
              <p className="panel-subtitle">{SPECTROMETER_SOURCES[sourceId].description}</p>
            </div>

            <div className="control-group">
              <div className="control-label">
                <span>Entrance Slit FWHM</span>
                <span className="control-value">{slitWidthNm.toFixed(2)} nm</span>
              </div>
              <input
                type="range"
                min={0.3}
                max={6.0}
                step={0.1}
                value={slitWidthNm}
                onChange={(e) => setSlitWidthNm(Number(e.target.value))}
              />
            </div>

            <div className="control-group">
              <div className="control-label">
                <span>Sensor Readout Noise σ</span>
                <span className="control-value">{(noiseLevel * 100).toFixed(1)}%</span>
              </div>
              <input
                type="range"
                min={0}
                max={0.06}
                step={0.002}
                value={noiseLevel}
                onChange={(e) => setNoiseLevel(Number(e.target.value))}
              />
            </div>
          </>
        )}

        {inputMode === 'image' && (
          <div className="control-group">
            <div className="btn-row" style={{ marginBottom: '0.5rem' }}>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => imageInputRef.current?.click()}
              >
                <Upload size={14} />
                Upload Grating Photo
              </button>
              <input
                ref={imageInputRef}
                type="file"
                accept="image/*"
                className="hidden-input"
                onChange={handleImageUpload}
              />
            </div>
            <div className="control-label">
              <span>Strip Band Y-Range</span>
              <span className="control-value">
                {Math.round(bandYStart * 100)}% – {Math.round(bandYEnd * 100)}%
              </span>
            </div>
            <input
              type="range"
              min={0.05}
              max={0.85}
              step={0.05}
              value={bandYStart}
              onChange={(e) => {
                const y0 = Number(e.target.value);
                const y1 = Math.max(y0 + 0.1, bandYEnd);
                setBandYStart(y0);
                setBandYEnd(y1);
                if (uploadedImageRef.current) reExtractImageStrip(uploadedImageRef.current, y0, y1);
              }}
            />
            <p className="panel-subtitle">
              {imageInfo || 'Upload a PNG/JPG photo of a diffraction spectrum to extract 1D profile.'}
            </p>
          </div>
        )}

        {inputMode === 'webcam' && (
          <div className="control-group">
            <div className="btn-row" style={{ marginBottom: '0.5rem' }}>
              {camStatus !== 'active' ? (
                <button type="button" className="btn btn-emerald" onClick={startWebcam}>
                  <Camera size={14} />
                  Start Camera Line-Scan
                </button>
              ) : (
                <button
                  type="button"
                  className="btn btn-rose"
                  onClick={() => {
                    stopWebcam();
                    setCamStatus('idle');
                    setCamMessage('Camera stopped. Last frame preserved.');
                  }}
                >
                  <CameraOff size={14} />
                  Stop Camera
                </button>
              )}
              <span
                className={`badge ${
                  camStatus === 'active'
                    ? 'badge-ok'
                    : camStatus === 'unavailable'
                      ? 'badge-err'
                      : 'badge-warn'
                }`}
              >
                {camStatus.toUpperCase()}
              </span>
            </div>
            <video
              ref={videoRef}
              muted
              playsInline
              style={{
                width: '100%',
                borderRadius: '8px',
                background: '#060a12',
                border: '1px solid #1e293b',
                display: camStatus === 'active' ? 'block' : 'none',
              }}
            />
            <p className="panel-subtitle">{camMessage}</p>
          </div>
        )}

        <hr className="divider" />

        {/* Reference Element Line Overlay Selector */}
        <div className="control-group">
          <div className="control-label">
            <span>Reference Element Line Overlay</span>
            <span className="control-value">{enabledElements.length} active</span>
          </div>
          <div className="chip-grid">
            {REFERENCE_ELEMENTS.map((el) => {
              const meta = REFERENCE_ELEMENT_LINES[el];
              const active = enabledElements.includes(el);
              return (
                <button
                  key={el}
                  type="button"
                  className={`chip-toggle ${active ? 'active' : ''}`}
                  style={active ? { borderColor: meta.color } : undefined}
                  onClick={() => toggleElement(el)}
                  title={meta.name}
                >
                  <span
                    style={{
                      width: '7px',
                      height: '7px',
                      borderRadius: '50%',
                      background: meta.color,
                    }}
                  />
                  {el}
                </button>
              );
            })}
          </div>
        </div>

        <div className="toggle-row">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}>
            <Flame size={14} color="#f472b6" />
            Planck Blackbody Continuum Fit
          </span>
          <input
            type="checkbox"
            checked={showPlanckFit}
            onChange={(e) => setShowPlanckFit(e.target.checked)}
          />
        </div>

        <hr className="divider" />

        {/* Calibration Section */}
        <div className="panel-header" style={{ marginBottom: '0.5rem' }}>
          <h3 className="panel-title">Pixel-to-Wavelength Calibration</h3>
          <div className="segmented">
            <button
              type="button"
              className={calOrder === 1 ? 'active' : ''}
              onClick={() => setCalOrder(1)}
            >
              2-Pt Linear
            </button>
            <button
              type="button"
              className={calOrder === 2 ? 'active' : ''}
              onClick={() => setCalOrder(2)}
            >
              Quadratic
            </button>
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem', marginBottom: '0.6rem' }}>
          {calPoints.map((pt, idx) => (
            <div
              key={idx}
              style={{ display: 'grid', gridTemplateColumns: '1fr 1fr auto', gap: '0.35rem' }}
            >
              <input
                type="number"
                aria-label={`Calibration pixel ${idx + 1}`}
                value={pt.pixel}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  setCalPoints((arr) =>
                    arr.map((p, i) => (i === idx ? { ...p, pixel: val } : p))
                  );
                }}
                placeholder="px"
              />
              <input
                type="number"
                step="0.1"
                aria-label={`Calibration wavelength ${idx + 1}`}
                value={Number(pt.wavelengthNm.toFixed(2))}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  setCalPoints((arr) =>
                    arr.map((p, i) => (i === idx ? { ...p, wavelengthNm: val } : p))
                  );
                }}
                placeholder="nm"
              />
              <button
                type="button"
                className="btn btn-sm"
                disabled={calPoints.length <= 2}
                onClick={() => setCalPoints((arr) => arr.filter((_, i) => i !== idx))}
                aria-label="Remove calibration point"
              >
                <Trash2 size={12} />
              </button>
            </div>
          ))}
        </div>

        <div className="btn-row" style={{ marginBottom: '0.65rem' }}>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() =>
              setCalPoints((arr) => [
                ...arr,
                { pixel: 600, wavelengthNm: defaultTrueWavelengthForPixel(600, 1024) },
              ])
            }
          >
            <Plus size={12} />
            Add Point
          </button>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setCalPoints(DEFAULT_CAL_POINTS)}
          >
            Reset Cal
          </button>
        </div>

        <div className="control-group">
          <div className="control-label">
            <span>Peak Prominence Threshold</span>
            <span className="control-value">{(prominence * 100).toFixed(0)}%</span>
          </div>
          <input
            type="range"
            min={0.03}
            max={0.45}
            step={0.01}
            value={prominence}
            onChange={(e) => setProminence(Number(e.target.value))}
          />
        </div>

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
            onClick={() => csvInputRef.current?.click()}
          >
            <Upload size={13} />
            Import CSV
          </button>
          <input
            ref={csvInputRef}
            type="file"
            accept=".csv,.txt"
            className="hidden-input"
            onChange={handleCsvUpload}
          />
          <button
            type="button"
            className="btn btn-sm"
            onClick={() =>
              downloadTextFile('spectrum_data.csv', exportSpectrumCsv(spectrum))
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
                'spectrum_analysis.json',
                JSON.stringify({ calibration, planckFit: { temperatureK: planckFit.temperatureK, wienPeakNm: planckFit.wienPeakNm, rSquared: planckFit.rSquared }, peaks: spectrum.peaks }, null, 2),
                'application/json'
              )
            }
          >
            <Download size={13} />
            JSON
          </button>
        </div>
        {savedNotice && (
          <p className="panel-subtitle" style={{ color: '#34d399' }}>
            {savedNotice}
          </p>
        )}
      </div>

      {/* Right Visualization Column */}
      <div className="canvas-stack" ref={plotContainerRef}>
        <div className="kpi-grid">
          <div className="kpi-card">
            <div className="kpi-label">Detected Peaks</div>
            <div className="kpi-value">{spectrum.peaks.length}</div>
            <div className="kpi-sub">Gaussian FWHM fit</div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">Max Resolving Power R</div>
            <div className="kpi-value" style={{ color: '#38bdf8' }}>
              {bestResolvingPeak ? bestResolvingPeak.resolvingPower.toFixed(0) : '—'}
            </div>
            <div className="kpi-sub">
              {bestResolvingPeak
                ? `λ=${bestResolvingPeak.centerNm.toFixed(1)} nm, Δλ=${bestResolvingPeak.fwhmNm.toFixed(2)} nm`
                : 'No peak above threshold'}
            </div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">Planck Blackbody T_eff</div>
            <div className="kpi-value" style={{ color: '#f472b6' }}>
              {planckFit.valid ? `${planckFit.temperatureK.toFixed(0)} K` : 'Line / Non-BB'}
            </div>
            <div className="kpi-sub">
              {planckFit.valid
                ? `λ_max = ${planckFit.wienPeakNm.toFixed(0)} nm | R²=${planckFit.rSquared.toFixed(3)}`
                : `Continuum R² = ${planckFit.rSquared.toFixed(2)}`}
            </div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">Calibration RMS</div>
            <div className="kpi-value" style={{ color: '#34d399' }}>
              {calibration.rmsResidualNm.toFixed(4)} nm
            </div>
            <div className="kpi-sub">
              Order {calibration.order} ({calPoints.length} pts)
            </div>
          </div>
        </div>

        <div className="canvas-box">
          <div className="panel-header">
            <h3 className="panel-title">Calibrated Optical Spectrum &amp; Spectral Strip</h3>
            <div className="btn-row">
              <div className="segmented">
                <button
                  type="button"
                  className={displayMode === 'intensity' ? 'active' : ''}
                  onClick={() => setDisplayMode('intensity')}
                >
                  Intensity
                </button>
                <button
                  type="button"
                  className={displayMode === 'transmittance' ? 'active' : ''}
                  onClick={() => setDisplayMode('transmittance')}
                >
                  Transmittance
                </button>
                <button
                  type="button"
                  className={displayMode === 'absorbance' ? 'active' : ''}
                  onClick={() => setDisplayMode('absorbance')}
                >
                  Absorbance
                </button>
              </div>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => exportCanvasPng(specCanvasRef.current, 'optical_spectrum.png')}
              >
                <ImageIcon size={13} />
                PNG
              </button>
            </div>
          </div>
          <div className="canvas-wrapper">
            <canvas ref={specCanvasRef} style={{ height: '385px' }} />
          </div>
        </div>

        {/* Peak Table with Element Identification */}
        <div className="panel">
          <div className="panel-header">
            <h3 className="panel-title">Automated Gaussian Peak &amp; Element Identification Table</h3>
          </div>
          <div className="data-table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Center λ₀ (nm)</th>
                  <th>Nearest Ref Match</th>
                  <th>Amplitude</th>
                  <th>FWHM Δλ (nm)</th>
                  <th>R (λ/Δλ)</th>
                  <th>Fit R²</th>
                </tr>
              </thead>
              <tbody>
                {spectrum.peaks.length === 0 ? (
                  <tr>
                    <td colSpan={7} style={{ color: '#64748b' }}>
                      No emission peaks detected at current prominence threshold.
                    </td>
                  </tr>
                ) : (
                  spectrum.peaks.map((pk, idx) => {
                    const searchSet =
                      enabledElements.length > 0 ? enabledElements : REFERENCE_ELEMENTS;
                    const match = matchPeakToReferenceLines(pk.centerNm, searchSet, 3.0);
                    return (
                      <tr key={idx}>
                        <td>{idx + 1}</td>
                        <td style={{ color: '#38bdf8' }}>{pk.centerNm.toFixed(2)}</td>
                        <td style={{ color: match ? REFERENCE_ELEMENT_LINES[match.element].color : '#64748b' }}>
                          {match
                            ? `${match.label} (${match.deltaNm >= 0 ? '+' : ''}${match.deltaNm.toFixed(2)} nm)`
                            : 'Unmatched'}
                        </td>
                        <td>{pk.amplitude.toFixed(3)}</td>
                        <td>{pk.fwhmNm.toFixed(3)}</td>
                        <td>{pk.resolvingPower.toFixed(1)}</td>
                        <td>{pk.rSquared.toFixed(4)}</td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
