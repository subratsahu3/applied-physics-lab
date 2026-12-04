import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import {
  Activity,
  Download,
  Image as ImageIcon,
  Pause,
  Play,
  RotateCcw,
  Upload,
  Zap,
} from 'lucide-react';
import {
  analyzeMuonDecayEvents,
  computeDetectorRates,
  DEFAULT_MUON_CONFIG,
  exportMuonEventsCsv,
  generateMuonEvent,
  generateSyntheticMuonDataset,
  importMuonEventsCsv,
  TRUE_MUON_LIFETIME_US,
  type MuonDecayEvent,
  type MuonDetectorConfig,
} from '../physics/muonDetector';
import { createSeededRng } from '../physics/mathUtils';
import {
  downloadTextFile,
  exportCanvasPng,
  setupHiDpiCanvas,
  useElementWidth,
} from '../utils/ioUtils';

export function MuonDetectorPanel() {
  const [config, setConfig] = useState<MuonDetectorConfig>(DEFAULT_MUON_CONFIG);
  const [events, setEvents] = useState<MuonDecayEvent[]>(() =>
    generateSyntheticMuonDataset(2400, DEFAULT_MUON_CONFIG, 2026)
  );
  const [isRunning, setIsRunning] = useState<boolean>(true);
  const [logScale, setLogScale] = useState<boolean>(false);
  const [numBins, setNumBins] = useState<number>(32);
  const [importStatus, setImportStatus] = useState<string>('');

  const rngRef = useRef(createSeededRng(9001));
  const nextIdRef = useRef(2401);
  const configRef = useRef(config);
  configRef.current = config;

  const plotContainerRef = useRef<HTMLDivElement>(null);
  const decayCanvasRef = useRef<HTMLCanvasElement>(null);
  const residualCanvasRef = useRef<HTMLCanvasElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const canvasWidth = useElementWidth(plotContainerRef, 760);

  const rates = useMemo(() => computeDetectorRates(config), [config]);
  const analysis = useMemo(
    () => analyzeMuonDecayEvents(events, numBins, 0.2, 16.0),
    [events, numBins]
  );

  // Live / accelerated event acquisition timer
  useEffect(() => {
    if (!isRunning) return;
    const timer = window.setInterval(() => {
      const cfg = configRef.current;
      const r = computeDetectorRates(cfg);
      const totalRate = r.stoppingDecayRateHz + r.accidentalRateHz;
      // Scale ticks for responsive visual accumulation
      const expectedPerTick = Math.max(1, Math.round(totalRate * cfg.acquisitionSpeed * 0.65));
      const batchCount = Math.min(80, expectedPerTick);

      setEvents((prev) => {
        const cap = 25000;
        const incoming: MuonDecayEvent[] = [];
        for (let i = 0; i < batchCount; i++) {
          incoming.push(generateMuonEvent(nextIdRef.current++, cfg, rngRef.current));
        }
        const merged = prev.concat(incoming);
        return merged.length > cap ? merged.slice(merged.length - cap) : merged;
      });
    }, 180);
    return () => window.clearInterval(timer);
  }, [isRunning]);

  // Draw Decay Histogram + MLE/WLS curves
  useEffect(() => {
    const canvas = decayCanvasRef.current;
    if (!canvas) return;
    const height = 300;
    const ctx = setupHiDpiCanvas(canvas, canvasWidth, height);
    if (!ctx) return;

    const pad = { top: 24, right: 24, bottom: 40, left: 56 };
    const plotW = Math.max(80, canvasWidth - pad.left - pad.right);
    const plotH = Math.max(60, height - pad.top - pad.bottom);

    ctx.fillStyle = '#060a12';
    ctx.fillRect(0, 0, canvasWidth, height);

    const bins = analysis.bins;
    const maxCount = Math.max(
      10,
      ...bins.map((b) => Math.max(b.count, b.mlePredicted, b.wlsPredicted))
    );

    const tMin = 0.2;
    const tMax = 16.0;
    const xOf = (t: number) => pad.left + ((t - tMin) / (tMax - tMin)) * plotW;
    const yOf = (val: number) => {
      if (logScale) {
        const lMin = 0;
        const lMax = Math.log10(Math.max(10, maxCount * 1.15));
        const lVal = Math.log10(Math.max(1, val));
        return pad.top + plotH - ((lVal - lMin) / Math.max(0.1, lMax - lMin)) * plotH;
      }
      return pad.top + plotH - (Math.max(0, val) / (maxCount * 1.12)) * plotH;
    };

    // Grid
    ctx.strokeStyle = '#162033';
    ctx.lineWidth = 1;
    for (let i = 0; i <= 5; i++) {
      const y = pad.top + (i / 5) * plotH;
      ctx.beginPath();
      ctx.moveTo(pad.left, y);
      ctx.lineTo(pad.left + plotW, y);
      ctx.stroke();

      const labelVal = logScale
        ? Math.pow(10, ((5 - i) / 5) * Math.log10(Math.max(10, maxCount * 1.15))).toFixed(0)
        : (((5 - i) / 5) * maxCount * 1.12).toFixed(0);
      ctx.fillStyle = '#64748b';
      ctx.font = '11px ui-monospace, monospace';
      ctx.textAlign = 'right';
      ctx.fillText(labelVal, pad.left - 8, y + 4);
    }

    for (let t = 2; t <= 16; t += 2) {
      const x = xOf(t);
      ctx.beginPath();
      ctx.moveTo(x, pad.top);
      ctx.lineTo(x, pad.top + plotH);
      ctx.stroke();
      ctx.fillStyle = '#64748b';
      ctx.textAlign = 'center';
      ctx.fillText(`${t}`, x, pad.top + plotH + 16);
    }

    // Histogram bars with sqrt(N) error ticks
    const binW = plotW / Math.max(1, bins.length);
    for (const b of bins) {
      const x0 = xOf(b.tStart) + 1;
      const w = Math.max(2, binW - 2);
      const yTop = yOf(b.count);
      const yBase = pad.top + plotH;
      ctx.fillStyle = 'rgba(56, 189, 248, 0.25)';
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.65)';
      ctx.lineWidth = 1;
      ctx.fillRect(x0, yTop, w, Math.max(0, yBase - yTop));
      ctx.strokeRect(x0, yTop, w, Math.max(0, yBase - yTop));

      if (b.count > 0) {
        const err = Math.sqrt(b.count);
        const xc = xOf(b.tCenter);
        const yHi = yOf(b.count + err);
        const yLo = yOf(Math.max(0.5, b.count - err));
        ctx.strokeStyle = '#94a3b8';
        ctx.beginPath();
        ctx.moveTo(xc, yHi);
        ctx.lineTo(xc, yLo);
        ctx.stroke();
      }
    }

    // MLE smooth curve
    ctx.strokeStyle = '#34d399';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    for (let i = 0; i <= 160; i++) {
      const t = tMin + (i / 160) * (tMax - tMin);
      const pred =
        analysis.mle.n0 * Math.exp(-t / analysis.mle.tauUs) + analysis.mle.background;
      const x = xOf(t);
      const y = yOf(pred);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();

    // WLS dashed curve
    ctx.strokeStyle = '#fbbf24';
    ctx.lineWidth = 1.6;
    ctx.setLineDash([5, 4]);
    ctx.beginPath();
    for (let i = 0; i <= 160; i++) {
      const t = tMin + (i / 160) * (tMax - tMin);
      const pred =
        analysis.wls.n0 * Math.exp(-t / analysis.wls.tauUs) + analysis.wls.background;
      const x = xOf(t);
      const y = yOf(pred);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
    ctx.setLineDash([]);

    // Axis titles & legend
    ctx.fillStyle = '#94a3b8';
    ctx.font = '11px Inter, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('Decay Time Δt (μs)', pad.left + plotW / 2, height - 6);

    ctx.save();
    ctx.translate(15, pad.top + plotH / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.fillText(logScale ? 'Counts (log10)' : 'Counts / Bin', 0, 0);
    ctx.restore();

    // Legend box
    ctx.font = '11px ui-monospace, monospace';
    ctx.textAlign = 'left';
    ctx.fillStyle = '#34d399';
    ctx.fillText(
      `MLE: τ = ${analysis.mle.tauUs.toFixed(3)} ± ${analysis.mle.tauErrUs.toFixed(3)} μs`,
      pad.left + plotW - 245,
      pad.top + 16
    );
    ctx.fillStyle = '#fbbf24';
    ctx.fillText(
      `WLS: τ = ${analysis.wls.tauUs.toFixed(3)} ± ${analysis.wls.tauErrUs.toFixed(3)} μs`,
      pad.left + plotW - 245,
      pad.top + 33
    );
  }, [analysis, canvasWidth, logScale]);

  // Draw standardized residuals plot
  useEffect(() => {
    const canvas = residualCanvasRef.current;
    if (!canvas) return;
    const height = 140;
    const ctx = setupHiDpiCanvas(canvas, canvasWidth, height);
    if (!ctx) return;

    const pad = { top: 14, right: 24, bottom: 28, left: 56 };
    const plotW = Math.max(80, canvasWidth - pad.left - pad.right);
    const plotH = Math.max(40, height - pad.top - pad.bottom);

    ctx.fillStyle = '#060a12';
    ctx.fillRect(0, 0, canvasWidth, height);

    const tMin = 0.2;
    const tMax = 16.0;
    const xOf = (t: number) => pad.left + ((t - tMin) / (tMax - tMin)) * plotW;
    const rLim = 4;
    const yOf = (r: number) =>
      pad.top + plotH * 0.5 - (Math.max(-rLim, Math.min(rLim, r)) / rLim) * (plotH * 0.5);

    // +/- 2 sigma band
    const yP2 = yOf(2);
    const yM2 = yOf(-2);
    ctx.fillStyle = 'rgba(52, 211, 153, 0.08)';
    ctx.fillRect(pad.left, yP2, plotW, yM2 - yP2);

    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(pad.left, yOf(0));
    ctx.lineTo(pad.left + plotW, yOf(0));
    ctx.stroke();

    for (const rTick of [-2, 0, 2]) {
      ctx.fillStyle = '#64748b';
      ctx.font = '10px ui-monospace, monospace';
      ctx.textAlign = 'right';
      ctx.fillText(`${rTick}σ`, pad.left - 8, yOf(rTick) + 3);
    }

    for (const b of analysis.bins) {
      const x = xOf(b.tCenter);
      const y = yOf(b.mleResidual);
      ctx.fillStyle = Math.abs(b.mleResidual) > 2.5 ? '#fb7185' : '#38bdf8';
      ctx.beginPath();
      ctx.arc(x, y, 3, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.fillStyle = '#94a3b8';
    ctx.font = '11px Inter, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('MLE Standardized Residuals (Obs - Fit) / √Fit', pad.left + 6, pad.top + 12);
  }, [analysis, canvasWidth]);

  const handleInjectBurst = () => {
    const incoming: MuonDecayEvent[] = [];
    for (let i = 0; i < 1000; i++) {
      incoming.push(generateMuonEvent(nextIdRef.current++, config, rngRef.current));
    }
    setEvents((prev) => prev.concat(incoming).slice(-25000));
  };

  const handleReset = () => {
    nextIdRef.current = 1;
    rngRef.current = createSeededRng(Date.now() & 0xfffffff);
    setEvents(generateSyntheticMuonDataset(500, config, 1234));
    setImportStatus('');
  };

  const handleCsvUpload = async (ev: ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const imported = importMuonEventsCsv(text);
      if (imported.length < 10) {
        setImportStatus('CSV must contain >= 10 valid numeric rows.');
      } else {
        setIsRunning(false);
        setEvents(imported);
        setImportStatus(`Loaded ${imported.length} events from ${file.name}`);
      }
    } catch {
      setImportStatus('Failed to read CSV file.');
    } finally {
      ev.target.value = '';
    }
  };

  // SVG schematic geometry calculations
  const angleRad = (config.zenithAngleDeg * Math.PI) / 180;
  const gapPx = 18 + (config.paddleSpacingCm / 100) * 52;

  return (
    <div className="module-grid">
      {/* Left Control Column */}
      <div className="panel">
        <div className="panel-header">
          <div>
            <h2 className="panel-title">
              <Activity size={17} color="#38bdf8" />
              Hodoscope Controls
            </h2>
            <p className="panel-subtitle">Dual-paddle plastic scintillator + SiPM</p>
          </div>
          <span className={`badge ${isRunning ? 'badge-ok' : 'badge-warn'}`}>
            {isRunning ? 'ACQUIRING' : 'PAUSED'}
          </span>
        </div>

        {/* Live Hodoscope Schematic */}
        <div className="schematic-box">
          <svg viewBox="0 0 280 155" width="100%" height="145" aria-label="Muon hodoscope schematic">
            <line x1="20" y1="142" x2="260" y2="142" stroke="#1e293b" strokeWidth="1" />
            <line
              x1="140"
              y1="14"
              x2="140"
              y2="142"
              stroke="#1e293b"
              strokeDasharray="3 3"
              strokeWidth="1"
            />
            <g transform={`translate(140, 78) rotate(${config.zenithAngleDeg})`}>
              {/* Upper Paddle */}
              <rect
                x="-48"
                y={-gapPx / 2 - 12}
                width="96"
                height="12"
                rx="3"
                fill="rgba(56, 189, 248, 0.25)"
                stroke="#38bdf8"
                strokeWidth="1.5"
              />
              {/* Lower Paddle */}
              <rect
                x="-48"
                y={gapPx / 2}
                width="96"
                height="12"
                rx="3"
                fill="rgba(52, 211, 153, 0.25)"
                stroke="#34d399"
                strokeWidth="1.5"
              />
              {/* SiPM readouts */}
              <rect x="48" y={-gapPx / 2 - 10} width="8" height="8" fill="#fbbf24" rx="1" />
              <rect x="48" y={gapPx / 2 + 2} width="8" height="8" fill="#fbbf24" rx="1" />
              {/* Cosmic muon track */}
              <line
                x1="-12"
                y1={-gapPx / 2 - 28}
                x2="12"
                y2={gapPx / 2 + 24}
                stroke="#fb7185"
                strokeWidth="1.8"
                strokeDasharray="4 2"
              />
              <circle cx="4" cy={gapPx / 2 + 6} r="3.5" fill="#fbbf24" />
            </g>
            <text x="12" y="18" fill="#94a3b8" fontSize="10" fontFamily="monospace">
              θ = {config.zenithAngleDeg}° (cos²θ = {Math.cos(angleRad).toFixed(2)}²)
            </text>
            <text x="12" y="32" fill="#64748b" fontSize="10" fontFamily="monospace">
              d = {config.paddleSpacingCm} cm | Δt = {config.coincidenceWindowNs} ns
            </text>
          </svg>
        </div>

        <div className="control-group">
          <div className="control-label">
            <span>Paddle Spacing d</span>
            <span className="control-value">{config.paddleSpacingCm} cm</span>
          </div>
          <input
            type="range"
            min={5}
            max={100}
            step={1}
            value={config.paddleSpacingCm}
            onChange={(e) =>
              setConfig((c) => ({ ...c, paddleSpacingCm: Number(e.target.value) }))
            }
          />
        </div>

        <div className="control-group">
          <div className="control-label">
            <span>Zenith Tilt Angle θ (cos²θ flux)</span>
            <span className="control-value">{config.zenithAngleDeg}°</span>
          </div>
          <input
            type="range"
            min={0}
            max={85}
            step={1}
            value={config.zenithAngleDeg}
            onChange={(e) =>
              setConfig((c) => ({ ...c, zenithAngleDeg: Number(e.target.value) }))
            }
          />
        </div>

        <div className="control-group">
          <div className="control-label">
            <span>SiPM Discrimination Threshold</span>
            <span className="control-value">{config.thresholdMev.toFixed(2)} MeV</span>
          </div>
          <input
            type="range"
            min={0.3}
            max={4.5}
            step={0.05}
            value={config.thresholdMev}
            onChange={(e) =>
              setConfig((c) => ({ ...c, thresholdMev: Number(e.target.value) }))
            }
          />
        </div>

        <div className="control-group">
          <div className="control-label">
            <span>Coincidence Window Δt</span>
            <span className="control-value">{config.coincidenceWindowNs} ns</span>
          </div>
          <input
            type="range"
            min={5}
            max={120}
            step={1}
            value={config.coincidenceWindowNs}
            onChange={(e) =>
              setConfig((c) => ({ ...c, coincidenceWindowNs: Number(e.target.value) }))
            }
          />
        </div>

        <div className="control-group">
          <div className="control-label">
            <span>Acquisition Acceleration</span>
            <span className="control-value">{config.acquisitionSpeed}×</span>
          </div>
          <input
            type="range"
            min={1}
            max={400}
            step={5}
            value={config.acquisitionSpeed}
            onChange={(e) =>
              setConfig((c) => ({ ...c, acquisitionSpeed: Number(e.target.value) }))
            }
          />
        </div>

        <div className="control-group">
          <div className="control-label">
            <span>Histogram Bins</span>
            <span className="control-value">{numBins}</span>
          </div>
          <input
            type="range"
            min={16}
            max={64}
            step={4}
            value={numBins}
            onChange={(e) => setNumBins(Number(e.target.value))}
          />
        </div>

        <div className="btn-row" style={{ marginBottom: '0.65rem' }}>
          <button
            type="button"
            className={`btn ${isRunning ? 'btn-rose' : 'btn-emerald'}`}
            onClick={() => setIsRunning((r) => !r)}
          >
            {isRunning ? <Pause size={14} /> : <Play size={14} />}
            {isRunning ? 'Pause DAQ' : 'Start DAQ'}
          </button>
          <button type="button" className="btn btn-primary" onClick={handleInjectBurst}>
            <Zap size={14} />
            +1,000 Events
          </button>
          <button type="button" className="btn" onClick={handleReset}>
            <RotateCcw size={14} />
            Reset
          </button>
        </div>

        <hr className="divider" />

        <div className="btn-row">
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => fileInputRef.current?.click()}
          >
            <Upload size={13} />
            Import CSV
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".csv,.txt"
            className="hidden-input"
            onChange={handleCsvUpload}
          />
          <button
            type="button"
            className="btn btn-sm"
            onClick={() =>
              downloadTextFile('muon_decay_events.csv', exportMuonEventsCsv(events))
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
                'muon_analysis.json',
                JSON.stringify({ config, rates, analysis: { mle: analysis.mle, wls: analysis.wls } }, null, 2),
                'application/json'
              )
            }
          >
            <Download size={13} />
            JSON
          </button>
        </div>
        {importStatus && <p className="panel-subtitle">{importStatus}</p>}
      </div>

      {/* Right Visualization & Metrics Column */}
      <div className="canvas-stack" ref={plotContainerRef}>
        <div className="kpi-grid">
          <div className="kpi-card">
            <div className="kpi-label">Muon Lifetime τμ (MLE)</div>
            <div className="kpi-value" style={{ color: '#34d399' }}>
              {analysis.mle.tauUs.toFixed(3)} ± {analysis.mle.tauErrUs.toFixed(3)} μs
            </div>
            <div className="kpi-sub">PDG: {TRUE_MUON_LIFETIME_US.toFixed(3)} μs</div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">Fermi Constant G_F</div>
            <div className="kpi-value" style={{ color: '#38bdf8' }}>
              {analysis.mle.fermiGf.toFixed(4)} ± {analysis.mle.fermiGfErr.toFixed(4)}
            </div>
            <div className="kpi-sub">× 10⁻⁵ GeV⁻²</div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">Coincidence / Decay Rate</div>
            <div className="kpi-value">{rates.coincidenceRateHz.toFixed(2)} Hz</div>
            <div className="kpi-sub">
              Stop: {rates.stoppingDecayRateHz.toFixed(3)} Hz | S/B:{' '}
              {rates.signalToBackground.toFixed(1)}
            </div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">Events &amp; Fit Quality</div>
            <div className="kpi-value">{analysis.totalEvents.toLocaleString()}</div>
            <div className="kpi-sub">
              χ²/ν (MLE): {analysis.mle.chi2Reduced.toFixed(2)} | WLS:{' '}
              {analysis.wls.tauUs.toFixed(3)} μs
            </div>
          </div>
        </div>

        <div className="canvas-box">
          <div className="panel-header">
            <h3 className="panel-title">
              Exponential Decay Spectrum N(t) = N₀ e^(-t/τμ) + B
            </h3>
            <div className="btn-row">
              <button
                type="button"
                className={`btn btn-sm ${logScale ? 'btn-primary' : ''}`}
                onClick={() => setLogScale((v) => !v)}
              >
                {logScale ? 'Log Y' : 'Linear Y'}
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() =>
                  exportCanvasPng(decayCanvasRef.current, 'muon_decay_spectrum.png')
                }
              >
                <ImageIcon size={13} />
                PNG
              </button>
            </div>
          </div>
          <div className="canvas-wrapper">
            <canvas ref={decayCanvasRef} style={{ height: '300px' }} />
          </div>
          <div className="canvas-wrapper" style={{ marginTop: '0.65rem' }}>
            <canvas ref={residualCanvasRef} style={{ height: '140px' }} />
          </div>
        </div>
      </div>
    </div>
  );
}
