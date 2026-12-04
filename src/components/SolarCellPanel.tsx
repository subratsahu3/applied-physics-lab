import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { Download, Image as ImageIcon, RotateCcw, Sun, Upload } from 'lucide-react';
import {
  DEFAULT_SOLAR_PARAMS,
  exportSolarCsv,
  extractSolarKpisFromSweep,
  importSolarCsv,
  simulateSolarCell,
  SOLAR_PRESETS,
  type IvPoint,
  type SolarCellParams,
  type SolarMaterialId,
} from '../physics/solarCell';
import {
  downloadTextFile,
  exportCanvasPng,
  setupHiDpiCanvas,
  useElementWidth,
} from '../utils/ioUtils';

export function SolarCellPanel() {
  const [params, setParams] = useState<SolarCellParams>(DEFAULT_SOLAR_PARAMS);
  const [importedSweep, setImportedSweep] = useState<IvPoint[] | null>(null);
  const [importMsg, setImportMsg] = useState<string>('');

  const plotContainerRef = useRef<HTMLDivElement>(null);
  const ivCanvasRef = useRef<HTMLCanvasElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const canvasWidth = useElementWidth(plotContainerRef, 760);

  const simulation = useMemo(() => simulateSolarCell(params, 180), [params]);

  const activeData = useMemo(() => {
    if (importedSweep && importedSweep.length >= 5) {
      const kpis = extractSolarKpisFromSweep(
        importedSweep,
        params.irradianceWm2,
        params.areaCm2
      );
      return { points: importedSweep, kpis, isImported: true };
    }
    return { points: simulation.points, kpis: simulation.kpis, isImported: false };
  }, [importedSweep, simulation, params.irradianceWm2, params.areaCm2]);

  const handleMaterialChange = (matId: SolarMaterialId) => {
    const preset = SOLAR_PRESETS[matId];
    setImportedSweep(null);
    setImportMsg('');
    setParams((p) => ({
      ...p,
      material: matId,
      idealityFactor: preset.defaultIdeality,
      rsOhm: preset.defaultRsOhm,
      rshOhm: preset.defaultRshOhm,
    }));
  };

  const handleCsvUpload = async (ev: ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const pts = importSolarCsv(text);
      if (pts.length < 5) {
        setImportMsg('CSV must have at least 5 valid (V, I) pairs.');
      } else {
        setImportedSweep(pts);
        setImportMsg(`Loaded ${pts.length} (V, I) points from ${file.name}`);
      }
    } catch {
      setImportMsg('Failed to read CSV file.');
    } finally {
      ev.target.value = '';
    }
  };

  // Draw dual I-V and P-V Canvas
  useEffect(() => {
    const canvas = ivCanvasRef.current;
    if (!canvas) return;
    const height = 390;
    const ctx = setupHiDpiCanvas(canvas, canvasWidth, height);
    if (!ctx) return;

    const pad = { top: 28, right: 64, bottom: 44, left: 60 };
    const plotW = Math.max(100, canvasWidth - pad.left - pad.right);
    const plotH = Math.max(90, height - pad.top - pad.bottom);

    ctx.fillStyle = '#060a12';
    ctx.fillRect(0, 0, canvasWidth, height);

    const pts = activeData.points;
    const kpis = activeData.kpis;
    const vMin = Math.min(0, ...pts.map((p) => p.voltageV));
    const vMax = Math.max(0.5, kpis.vocV * 1.12, ...pts.map((p) => p.voltageV));
    const iMax = Math.max(0.2, kpis.iscA * 1.18, ...pts.map((p) => p.currentA));
    const pMaxAxis = Math.max(0.1, kpis.pMaxW * 1.25, ...pts.map((p) => p.powerW));

    const xOf = (v: number) => pad.left + ((v - vMin) / (vMax - vMin)) * plotW;
    const yOfI = (i: number) => pad.top + plotH - (Math.max(0, i) / iMax) * plotH;
    const yOfP = (p: number) => pad.top + plotH - (Math.max(0, p) / pMaxAxis) * plotH;

    // Grid
    ctx.strokeStyle = '#162033';
    ctx.lineWidth = 1;
    for (let k = 0; k <= 5; k++) {
      const y = pad.top + (k / 5) * plotH;
      ctx.beginPath();
      ctx.moveTo(pad.left, y);
      ctx.lineTo(pad.left + plotW, y);
      ctx.stroke();

      ctx.fillStyle = '#38bdf8';
      ctx.font = '11px ui-monospace, monospace';
      ctx.textAlign = 'right';
      ctx.fillText((((5 - k) / 5) * iMax).toFixed(2), pad.left - 8, y + 4);

      ctx.fillStyle = '#fbbf24';
      ctx.textAlign = 'left';
      ctx.fillText((((5 - k) / 5) * pMaxAxis).toFixed(2), pad.left + plotW + 8, y + 4);
    }

    for (let k = 0; k <= 6; k++) {
      const v = vMin + (k / 6) * (vMax - vMin);
      const x = xOf(v);
      ctx.strokeStyle = '#162033';
      ctx.beginPath();
      ctx.moveTo(x, pad.top);
      ctx.lineTo(x, pad.top + plotH);
      ctx.stroke();
      ctx.fillStyle = '#64748b';
      ctx.textAlign = 'center';
      ctx.fillText(v.toFixed(2), x, pad.top + plotH + 17);
    }

    // Fill Factor rectangle (0..Vmpp x 0..Impp)
    if (kpis.vmppV > 0 && kpis.imppA > 0) {
      const rx0 = xOf(0);
      const ryTop = yOfI(kpis.imppA);
      const rw = xOf(kpis.vmppV) - rx0;
      const rh = yOfI(0) - ryTop;
      ctx.fillStyle = 'rgba(52, 211, 153, 0.08)';
      ctx.strokeStyle = 'rgba(52, 211, 153, 0.45)';
      ctx.setLineDash([4, 4]);
      ctx.fillRect(rx0, ryTop, rw, rh);
      ctx.strokeRect(rx0, ryTop, rw, rh);
      ctx.setLineDash([]);
    }

    // I-V Curve (cyan)
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    let startedI = false;
    for (const pt of pts) {
      if (pt.currentA < -0.1 * iMax) continue;
      const x = xOf(pt.voltageV);
      const y = yOfI(pt.currentA);
      if (!startedI) {
        ctx.moveTo(x, y);
        startedI = true;
      } else {
        ctx.lineTo(x, y);
      }
    }
    ctx.stroke();

    // P-V Curve (amber)
    ctx.strokeStyle = '#fbbf24';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    let startedP = false;
    for (const pt of pts) {
      if (pt.voltageV < 0 || pt.powerW < -0.05 * pMaxAxis) continue;
      const x = xOf(pt.voltageV);
      const y = yOfP(pt.powerW);
      if (!startedP) {
        ctx.moveTo(x, y);
        startedP = true;
      } else {
        ctx.lineTo(x, y);
      }
    }
    ctx.stroke();

    // MPP markers
    if (kpis.pMaxW > 0) {
      const mx = xOf(kpis.vmppV);
      const myI = yOfI(kpis.imppA);
      const myP = yOfP(kpis.pMaxW);

      ctx.fillStyle = '#34d399';
      ctx.beginPath();
      ctx.arc(mx, myI, 5, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#fbbf24';
      ctx.beginPath();
      ctx.arc(mx, myP, 5, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#f8fafc';
      ctx.font = '11px ui-monospace, monospace';
      ctx.textAlign = 'left';
      ctx.fillText(
        `MPP (${kpis.vmppV.toFixed(3)} V, ${kpis.pMaxW.toFixed(2)} W)`,
        Math.min(pad.left + plotW - 190, mx + 8),
        Math.max(pad.top + 14, myP - 8)
      );
    }

    // Labels
    ctx.fillStyle = '#94a3b8';
    ctx.font = '11px Inter, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('Cell Voltage V (V)', pad.left + plotW / 2, height - 8);

    ctx.save();
    ctx.translate(16, pad.top + plotH / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.fillStyle = '#38bdf8';
    ctx.fillText('Current I (A)', 0, 0);
    ctx.restore();

    ctx.save();
    ctx.translate(canvasWidth - 14, pad.top + plotH / 2);
    ctx.rotate(Math.PI / 2);
    ctx.fillStyle = '#fbbf24';
    ctx.fillText('Power P (W)', 0, 0);
    ctx.restore();
  }, [activeData, canvasWidth]);

  const preset = SOLAR_PRESETS[params.material];

  return (
    <div className="module-grid">
      {/* Left Control Panel */}
      <div className="panel">
        <div className="panel-header">
          <div>
            <h2 className="panel-title">
              <Sun size={17} color="#fbbf24" />
              Shockley Solar Simulator
            </h2>
            <p className="panel-subtitle">Single-diode Newton-Raphson solver</p>
          </div>
          {activeData.isImported && <span className="badge badge-warn">CSV SWEEP</span>}
        </div>

        <div className="control-group">
          <div className="control-label">
            <span>Bandgap / Material Preset</span>
            <span className="control-value">Eg = {preset.bandgapEv} eV</span>
          </div>
          <select
            value={params.material}
            onChange={(e) => handleMaterialChange(e.target.value as SolarMaterialId)}
          >
            {Object.values(SOLAR_PRESETS).map((m) => (
              <option key={m.id} value={m.id}>
                {m.name} ({m.bandgapEv} eV)
              </option>
            ))}
          </select>
        </div>

        <div className="control-group">
          <div className="control-label">
            <span>Irradiance G</span>
            <span className="control-value">{params.irradianceWm2} W/m²</span>
          </div>
          <input
            type="range"
            min={50}
            max={1500}
            step={10}
            value={params.irradianceWm2}
            onChange={(e) =>
              setParams((p) => ({ ...p, irradianceWm2: Number(e.target.value) }))
            }
          />
        </div>

        <div className="control-group">
          <div className="control-label">
            <span>Cell Temperature T</span>
            <span className="control-value">{params.temperatureC} °C</span>
          </div>
          <input
            type="range"
            min={-10}
            max={85}
            step={1}
            value={params.temperatureC}
            onChange={(e) =>
              setParams((p) => ({ ...p, temperatureC: Number(e.target.value) }))
            }
          />
        </div>

        <div className="control-group">
          <div className="control-label">
            <span>Series Resistance R_s</span>
            <span className="control-value">{params.rsOhm.toFixed(3)} Ω</span>
          </div>
          <input
            type="range"
            min={0.002}
            max={0.25}
            step={0.002}
            value={params.rsOhm}
            onChange={(e) => setParams((p) => ({ ...p, rsOhm: Number(e.target.value) }))}
          />
        </div>

        <div className="control-group">
          <div className="control-label">
            <span>Shunt Resistance R_sh</span>
            <span className="control-value">{params.rshOhm} Ω</span>
          </div>
          <input
            type="range"
            min={5}
            max={1200}
            step={5}
            value={params.rshOhm}
            onChange={(e) => setParams((p) => ({ ...p, rshOhm: Number(e.target.value) }))}
          />
        </div>

        <div className="control-group">
          <div className="control-label">
            <span>Diode Ideality Factor n</span>
            <span className="control-value">{params.idealityFactor.toFixed(2)}</span>
          </div>
          <input
            type="range"
            min={1.0}
            max={2.4}
            step={0.02}
            value={params.idealityFactor}
            onChange={(e) =>
              setParams((p) => ({ ...p, idealityFactor: Number(e.target.value) }))
            }
          />
        </div>

        <div className="control-group">
          <div className="control-label">
            <span>Active Cell Area</span>
            <span className="control-value">{params.areaCm2} cm²</span>
          </div>
          <input
            type="range"
            min={1}
            max={250}
            step={1}
            value={params.areaCm2}
            onChange={(e) => setParams((p) => ({ ...p, areaCm2: Number(e.target.value) }))}
          />
        </div>

        <div className="btn-row" style={{ marginBottom: '0.6rem' }}>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => {
              setImportedSweep(null);
              setImportMsg('');
              setParams(DEFAULT_SOLAR_PARAMS);
            }}
          >
            <RotateCcw size={14} />
            STC Reset (25°C, 1000 W/m²)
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
            Import (V,I) CSV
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
              downloadTextFile('solar_iv_sweep.csv', exportSolarCsv(activeData.points))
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
                'solar_kpis.json',
                JSON.stringify({ params, kpis: activeData.kpis }, null, 2),
                'application/json'
              )
            }
          >
            <Download size={13} />
            JSON
          </button>
        </div>
        {importMsg && <p className="panel-subtitle">{importMsg}</p>}
      </div>

      {/* Right Visualization & KPI Column */}
      <div className="canvas-stack" ref={plotContainerRef}>
        <div className="kpi-grid">
          <div className="kpi-card">
            <div className="kpi-label">Efficiency η</div>
            <div className="kpi-value" style={{ color: '#34d399' }}>
              {activeData.kpis.efficiencyPct.toFixed(2)}%
            </div>
            <div className="kpi-sub">P_max = {activeData.kpis.pMaxW.toFixed(3)} W</div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">Fill Factor FF</div>
            <div className="kpi-value" style={{ color: '#38bdf8' }}>
              {(activeData.kpis.fillFactor * 100).toFixed(2)}%
            </div>
            <div className="kpi-sub">P_max / (V_oc · I_sc)</div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">Open-Circuit V_oc</div>
            <div className="kpi-value">{activeData.kpis.vocV.toFixed(4)} V</div>
            <div className="kpi-sub">V_mpp = {activeData.kpis.vmppV.toFixed(4)} V</div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">Short-Circuit I_sc</div>
            <div className="kpi-value">{activeData.kpis.iscA.toFixed(3)} A</div>
            <div className="kpi-sub">I_mpp = {activeData.kpis.imppA.toFixed(3)} A</div>
          </div>
        </div>

        <div className="canvas-box">
          <div className="panel-header">
            <h3 className="panel-title">
              Dual I–V &amp; P–V Characteristic Curves (V_T ={' '}
              {(activeData.kpis.thermalVoltageV * 1000).toFixed(2)} mV)
            </h3>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => exportCanvasPng(ivCanvasRef.current, 'solar_iv_pv_curves.png')}
            >
              <ImageIcon size={13} />
              PNG
            </button>
          </div>
          <div className="canvas-wrapper">
            <canvas ref={ivCanvasRef} style={{ height: '390px' }} />
          </div>
        </div>
      </div>
    </div>
  );
}
