import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import {
  Camera,
  CameraOff,
  Download,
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
  generateSyntheticSpectrum,
  importSpectrumCsv,
  processSpectrum,
  SPECTROMETER_SOURCES,
  wavelengthToRgb,
  type CalibrationPoint,
  type SpectrometerSourceId,
} from '../physics/spectrometer';
import {
  downloadTextFile,
  exportCanvasPng,
  setupHiDpiCanvas,
  useElementWidth,
} from '../utils/ioUtils';

type InputMode = 'synthetic' | 'image' | 'webcam';
type DisplayMode = 'intensity' | 'transmittance' | 'absorbance';

const DEFAULT_CAL_POINTS: CalibrationPoint[] = [
  { pixel: 140, wavelengthNm: defaultTrueWavelengthForPixel(140, 1024) },
  { pixel: 490, wavelengthNm: defaultTrueWavelengthForPixel(490, 1024) },
  { pixel: 880, wavelengthNm: defaultTrueWavelengthForPixel(880, 1024) },
];

export function SpectrometerPanel() {
  const [inputMode, setInputMode] = useState<InputMode>('synthetic');
  const [displayMode, setDisplayMode] = useState<DisplayMode>('intensity');
  const [sourceId, setSourceId] = useState<SpectrometerSourceId>('mercury');
  const [slitWidthNm, setSlitWidthNm] = useState<number>(1.4);
  const [noiseLevel, setNoiseLevel] = useState<number>(0.006);
  const [calOrder, setCalOrder] = useState<1 | 2>(2);
  const [calPoints, setCalPoints] = useState<CalibrationPoint[]>(DEFAULT_CAL_POINTS);
  const [prominence, setProminence] = useState<number>(0.08);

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

  // Generate synthetic baseline & reference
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

  // Stop webcam cleanly on unmount or mode switch away from webcam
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

  // Webcam live line-scan polling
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

  // Draw Spectrometer Canvas
  useEffect(() => {
    const canvas = specCanvasRef.current;
    if (!canvas) return;
    const height = 350;
    const ctx = setupHiDpiCanvas(canvas, canvasWidth, height);
    if (!ctx) return;

    const pad = { top: 24, right: 24, bottom: 58, left: 56 };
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
          : Math.max(0.5, ...yArr) * 1.12;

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
      ctx.fillText(`${nm}`, x, pad.top + plotH + 34);
    }

    // Visible spectrum rainbow bar underneath plot
    const barY = pad.top + plotH + 6;
    const barH = 12;
    const slices = 160;
    for (let s = 0; s < slices; s++) {
      const nm = minNm + ((s + 0.5) / slices) * (maxNm - minNm);
      const x0 = pad.left + (s / slices) * plotW;
      const sw = plotW / slices + 1;
      ctx.fillStyle = wavelengthToRgb(nm);
      ctx.fillRect(x0, barY, sw, barH);
    }

    // Main spectrum curve with spectral fill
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

    // Overlay Gaussian fits & peak markers in intensity mode
    if (displayMode === 'intensity') {
      for (const pk of spectrum.peaks) {
        const pxX = xOf(pk.centerNm);
        const pxY = yOf(pk.baseline + pk.amplitude);
        const color = wavelengthToRgb(pk.centerNm);

        // Gaussian curve overlay around peak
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

        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(pxX, pxY, 3.5, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = '#f8fafc';
        ctx.font = '10px ui-monospace, monospace';
        ctx.textAlign = 'center';
        ctx.fillText(`${pk.centerNm.toFixed(1)}`, pxX, Math.max(pad.top + 10, pxY - 8));
      }
    }

    ctx.fillStyle = '#94a3b8';
    ctx.font = '11px Inter, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('Wavelength λ (nm)', pad.left + plotW / 2, height - 6);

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
  }, [spectrum, displayMode, canvasWidth]);

  const topPeak = spectrum.peaks[0];
  const bestResolvingPeak = spectrum.peaks.reduce(
    (best, p) => (p.resolvingPower > (best?.resolvingPower ?? 0) ? p : best),
    topPeak
  );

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
            <p className="panel-subtitle">3-mode input + polynomial nm calibration</p>
          </div>
        </div>

        {/* Input Mode Selector */}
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
                onChange={(e) => setSourceId(e.target.value as SpectrometerSourceId)}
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
                JSON.stringify({ calibration, peaks: spectrum.peaks }, null, 2),
                'application/json'
              )
            }
          >
            <Download size={13} />
            JSON
          </button>
        </div>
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
            <h3 className="panel-title">Calibrated Optical Spectrum</h3>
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
            <canvas ref={specCanvasRef} style={{ height: '350px' }} />
          </div>
        </div>

        {/* Peak Table */}
        <div className="panel">
          <div className="panel-header">
            <h3 className="panel-title">Automated Gaussian Peak Table</h3>
          </div>
          <div className="data-table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Center λ₀ (nm)</th>
                  <th>Amplitude</th>
                  <th>FWHM Δλ (nm)</th>
                  <th>Resolving Power (λ/Δλ)</th>
                  <th>Fit R²</th>
                </tr>
              </thead>
              <tbody>
                {spectrum.peaks.length === 0 ? (
                  <tr>
                    <td colSpan={6} style={{ color: '#64748b' }}>
                      No emission peaks detected at current prominence threshold.
                    </td>
                  </tr>
                ) : (
                  spectrum.peaks.map((pk, idx) => (
                    <tr key={idx}>
                      <td>{idx + 1}</td>
                      <td style={{ color: '#38bdf8' }}>{pk.centerNm.toFixed(2)}</td>
                      <td>{pk.amplitude.toFixed(3)}</td>
                      <td>{pk.fwhmNm.toFixed(3)}</td>
                      <td>{pk.resolvingPower.toFixed(1)}</td>
                      <td>{pk.rSquared.toFixed(4)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
