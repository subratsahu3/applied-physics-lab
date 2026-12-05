import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import {
  BookmarkPlus,
  Download,
  Image as ImageIcon,
  RotateCcw,
  Sun,
  Upload,
} from 'lucide-react';
import {
  compareSolarMaterials,
  computeShockleyQueisserCurve,
  computeShockleyQueisserLimit,
  DEFAULT_SOLAR_PARAMS,
  exportSolarCsv,
  extractSolarKpisFromSweep,
  importSolarCsv,
  simulateIrradianceFamily,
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
import type { LabNotebookDraft } from '../utils/notebook';

type SolarOverlayMode = 'single' | 'irradiance' | 'materials';
type OverlayCurveKind = 'iv' | 'pv';

interface SolarCellPanelProps {
  onSaveRun?: (draft: LabNotebookDraft) => void;
  registerSnapshot?: (getter: () => LabNotebookDraft) => void;
}

export function SolarCellPanel({ onSaveRun, registerSnapshot }: SolarCellPanelProps) {
  const [params, setParams] = useState<SolarCellParams>(DEFAULT_SOLAR_PARAMS);
  const [importedSweep, setImportedSweep] = useState<IvPoint[] | null>(null);
  const [importMsg, setImportMsg] = useState<string>('');
  const [overlayMode, setOverlayMode] = useState<SolarOverlayMode>('single');
  const [overlayCurveKind, setOverlayCurveKind] = useState<OverlayCurveKind>('iv');
  const [savedNotice, setSavedNotice] = useState<string>('');

  const plotContainerRef = useRef<HTMLDivElement>(null);
  const ivCanvasRef = useRef<HTMLCanvasElement>(null);
  const sqCanvasRef = useRef<HTMLCanvasElement>(null);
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

  const irradianceFamily = useMemo(
    () =>
      overlayMode === 'irradiance'
        ? simulateIrradianceFamily(params, [200, 400, 600, 800, 1000], 140)
        : [],
    [overlayMode, params]
  );

  const materialComparison = useMemo(
    () => (overlayMode === 'materials' ? compareSolarMaterials(params, 140) : []),
    [overlayMode, params]
  );

  const preset = SOLAR_PRESETS[params.material];
  const cellTempK = params.temperatureC + 273.15;
  const sqLimit = useMemo(
    () =>
      computeShockleyQueisserLimit(
        preset.bandgapEv,
        cellTempK,
        activeData.kpis.efficiencyPct
      ),
    [preset.bandgapEv, cellTempK, activeData.kpis.efficiencyPct]
  );
  const sqCurve = useMemo(
    () => computeShockleyQueisserCurve(0.4, 3.0, 65, cellTempK),
    [cellTempK]
  );

  const buildNotebookDraft = (): LabNotebookDraft => ({
    module: 'solar',
    title: `${preset.name} (${params.irradianceWm2} W/m², ${params.temperatureC}°C)`,
    summary: `η = ${activeData.kpis.efficiencyPct.toFixed(2)}% (${sqLimit.measuredToSqPct.toFixed(1)}% of SQ limit ${sqLimit.sqEfficiencyPct.toFixed(1)}%), FF = ${(activeData.kpis.fillFactor * 100).toFixed(1)}%`,
    parameters: {
      material: preset.name,
      bandgapEv: preset.bandgapEv,
      irradianceWm2: params.irradianceWm2,
      temperatureC: params.temperatureC,
      rsOhm: params.rsOhm,
      rshOhm: params.rshOhm,
      idealityFactor: params.idealityFactor,
      areaCm2: params.areaCm2,
    },
    metrics: {
      'Efficiency (%)': activeData.kpis.efficiencyPct.toFixed(2),
      'SQ Limit (%)': sqLimit.sqEfficiencyPct.toFixed(2),
      'SQ Fraction (%)': `${sqLimit.measuredToSqPct.toFixed(1)}%`,
      'Fill Factor (%)': (activeData.kpis.fillFactor * 100).toFixed(2),
      'V_oc (V)': activeData.kpis.vocV.toFixed(4),
      'I_sc (A)': activeData.kpis.iscA.toFixed(3),
      'P_max (W)': activeData.kpis.pMaxW.toFixed(3),
    },
  });

  useEffect(() => {
    registerSnapshot?.(buildNotebookDraft);
  });

  const handleMaterialChange = (matId: SolarMaterialId) => {
    const nextPreset = SOLAR_PRESETS[matId];
    setImportedSweep(null);
    setImportMsg('');
    setParams((p) => ({
      ...p,
      material: matId,
      idealityFactor: nextPreset.defaultIdeality,
      rsOhm: nextPreset.defaultRsOhm,
      rshOhm: nextPreset.defaultRshOhm,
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
        setOverlayMode('single');
        setImportedSweep(pts);
        setImportMsg(`Loaded ${pts.length} (V, I) points from ${file.name}`);
      }
    } catch {
      setImportMsg('Failed to read CSV file.');
    } finally {
      ev.target.value = '';
    }
  };

  // Draw Main I-V / P-V Canvas (Single Sweep OR Multi-Sweep Overlay)
  useEffect(() => {
    const canvas = ivCanvasRef.current;
    if (!canvas) return;
    const height = 370;
    const ctx = setupHiDpiCanvas(canvas, canvasWidth, height);
    if (!ctx) return;

    const pad = { top: 28, right: 64, bottom: 44, left: 60 };
    const plotW = Math.max(100, canvasWidth - pad.left - pad.right);
    const plotH = Math.max(90, height - pad.top - pad.bottom);

    ctx.fillStyle = '#060a12';
    ctx.fillRect(0, 0, canvasWidth, height);

    if (overlayMode === 'single') {
      const pts = activeData.points;
      const kpis = activeData.kpis;
      const vMin = Math.min(0, ...pts.map((p) => p.voltageV));
      const vMax = Math.max(0.5, kpis.vocV * 1.12, ...pts.map((p) => p.voltageV));
      const iMax = Math.max(0.2, kpis.iscA * 1.18, ...pts.map((p) => p.currentA));
      const pMaxAxis = Math.max(0.1, kpis.pMaxW * 1.25, ...pts.map((p) => p.powerW));

      const xOf = (v: number) => pad.left + ((v - vMin) / (vMax - vMin)) * plotW;
      const yOfI = (i: number) => pad.top + plotH - (Math.max(0, i) / iMax) * plotH;
      const yOfP = (p: number) => pad.top + plotH - (Math.max(0, p) / pMaxAxis) * plotH;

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
    } else {
      // Multi-sweep overlay (Irradiance Family or Material Comparison)
      const series =
        overlayMode === 'irradiance'
          ? irradianceFamily.map((item) => ({
              label: `${item.irradianceWm2} W/m² (η=${item.simulation.kpis.efficiencyPct.toFixed(1)}%)`,
              color: item.color,
              points: item.simulation.points,
              kpis: item.simulation.kpis,
            }))
          : materialComparison.map((item) => ({
              label: `${item.preset.name} (η=${item.simulation.kpis.efficiencyPct.toFixed(1)}%)`,
              color: item.color,
              points: item.simulation.points,
              kpis: item.simulation.kpis,
            }));

      const allPts = series.flatMap((s) => s.points);
      const vMin = 0;
      const vMax = Math.max(0.8, ...series.map((s) => s.kpis.vocV * 1.08));
      const yMax =
        overlayCurveKind === 'iv'
          ? Math.max(0.3, ...allPts.map((p) => p.currentA)) * 1.12
          : Math.max(0.2, ...allPts.map((p) => p.powerW)) * 1.15;

      const xOf = (v: number) => pad.left + ((v - vMin) / (vMax - vMin)) * plotW;
      const yOf = (val: number) => pad.top + plotH - (Math.max(0, val) / yMax) * plotH;

      ctx.strokeStyle = '#162033';
      ctx.lineWidth = 1;
      for (let k = 0; k <= 5; k++) {
        const y = pad.top + (k / 5) * plotH;
        ctx.beginPath();
        ctx.moveTo(pad.left, y);
        ctx.lineTo(pad.left + plotW, y);
        ctx.stroke();
        ctx.fillStyle = '#64748b';
        ctx.font = '11px ui-monospace, monospace';
        ctx.textAlign = 'right';
        ctx.fillText((((5 - k) / 5) * yMax).toFixed(2), pad.left - 8, y + 4);
      }

      for (let k = 0; k <= 6; k++) {
        const v = (k / 6) * vMax;
        const x = xOf(v);
        ctx.beginPath();
        ctx.moveTo(x, pad.top);
        ctx.lineTo(x, pad.top + plotH);
        ctx.stroke();
        ctx.fillStyle = '#64748b';
        ctx.textAlign = 'center';
        ctx.fillText(v.toFixed(2), x, pad.top + plotH + 17);
      }

      series.forEach((s, idx) => {
        ctx.strokeStyle = s.color;
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        let started = false;
        for (const pt of s.points) {
          if (pt.voltageV < 0) continue;
          const val = overlayCurveKind === 'iv' ? pt.currentA : pt.powerW;
          if (val < -0.05 * yMax) continue;
          const x = xOf(pt.voltageV);
          const y = yOf(val);
          if (!started) {
            ctx.moveTo(x, y);
            started = true;
          } else {
            ctx.lineTo(x, y);
          }
        }
        ctx.stroke();

        // MPP dot
        const mx = xOf(s.kpis.vmppV);
        const my = yOf(overlayCurveKind === 'iv' ? s.kpis.imppA : s.kpis.pMaxW);
        ctx.fillStyle = s.color;
        ctx.beginPath();
        ctx.arc(mx, my, 4, 0, Math.PI * 2);
        ctx.fill();

        // Legend
        ctx.font = '11px ui-monospace, monospace';
        ctx.textAlign = 'left';
        ctx.fillStyle = s.color;
        ctx.fillText(`● ${s.label}`, pad.left + 10, pad.top + 14 + idx * 16);
      });

      ctx.fillStyle = '#94a3b8';
      ctx.font = '11px Inter, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('Cell Voltage V (V)', pad.left + plotW / 2, height - 8);

      ctx.save();
      ctx.translate(16, pad.top + plotH / 2);
      ctx.rotate(-Math.PI / 2);
      ctx.fillText(overlayCurveKind === 'iv' ? 'Current I (A)' : 'Power P (W)', 0, 0);
      ctx.restore();
    }
  }, [
    overlayMode,
    overlayCurveKind,
    activeData,
    irradianceFamily,
    materialComparison,
    canvasWidth,
  ]);

  // Draw Shockley-Queisser Detailed Balance Limit Canvas
  useEffect(() => {
    const canvas = sqCanvasRef.current;
    if (!canvas) return;
    const height = 200;
    const ctx = setupHiDpiCanvas(canvas, canvasWidth, height);
    if (!ctx) return;

    const pad = { top: 22, right: 24, bottom: 34, left: 56 };
    const plotW = Math.max(100, canvasWidth - pad.left - pad.right);
    const plotH = Math.max(60, height - pad.top - pad.bottom);

    ctx.fillStyle = '#060a12';
    ctx.fillRect(0, 0, canvasWidth, height);

    const minEg = 0.4;
    const maxEg = 3.0;
    const maxEff = 38;
    const xOf = (eg: number) => pad.left + ((eg - minEg) / (maxEg - minEg)) * plotW;
    const yOf = (eff: number) => pad.top + plotH - (Math.max(0, eff) / maxEff) * plotH;

    ctx.strokeStyle = '#162033';
    ctx.lineWidth = 1;
    for (const effTick of [0, 10, 20, 30]) {
      const y = yOf(effTick);
      ctx.beginPath();
      ctx.moveTo(pad.left, y);
      ctx.lineTo(pad.left + plotW, y);
      ctx.stroke();
      ctx.fillStyle = '#64748b';
      ctx.font = '10px ui-monospace, monospace';
      ctx.textAlign = 'right';
      ctx.fillText(`${effTick}%`, pad.left - 8, y + 3);
    }

    for (const egTick of [0.5, 1.0, 1.34, 1.5, 2.0, 2.5, 3.0]) {
      const x = xOf(egTick);
      ctx.beginPath();
      ctx.moveTo(x, pad.top);
      ctx.lineTo(x, pad.top + plotH);
      ctx.stroke();
      ctx.fillStyle = egTick === 1.34 ? '#34d399' : '#64748b';
      ctx.textAlign = 'center';
      ctx.fillText(`${egTick}`, x, pad.top + plotH + 15);
    }

    // Fill area under SQ curve
    ctx.fillStyle = 'rgba(167, 139, 250, 0.1)';
    ctx.beginPath();
    ctx.moveTo(xOf(sqCurve[0].bandgapEv), yOf(0));
    for (const pt of sqCurve) {
      ctx.lineTo(xOf(pt.bandgapEv), yOf(pt.sqEfficiencyPct));
    }
    ctx.lineTo(xOf(sqCurve[sqCurve.length - 1].bandgapEv), yOf(0));
    ctx.closePath();
    ctx.fill();

    // SQ curve line
    ctx.strokeStyle = '#a78bfa';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    sqCurve.forEach((pt, idx) => {
      const x = xOf(pt.bandgapEv);
      const y = yOf(pt.sqEfficiencyPct);
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();

    // Vertical gap bar from measured efficiency to SQ ceiling at active bandgap
    const ax = xOf(preset.bandgapEv);
    const ayMeas = yOf(activeData.kpis.efficiencyPct);
    const aySq = yOf(sqLimit.sqEfficiencyPct);

    ctx.strokeStyle = '#34d399';
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(ax, ayMeas);
    ctx.lineTo(ax, aySq);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.fillStyle = '#a78bfa';
    ctx.beginPath();
    ctx.arc(ax, aySq, 5, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#34d399';
    ctx.beginPath();
    ctx.arc(ax, ayMeas, 5, 0, Math.PI * 2);
    ctx.fill();

    ctx.font = '11px ui-monospace, monospace';
    ctx.textAlign = 'left';
    ctx.fillStyle = '#e2e8f0';
    ctx.fillText(
      `${preset.name}: η=${activeData.kpis.efficiencyPct.toFixed(1)}% vs SQ=${sqLimit.sqEfficiencyPct.toFixed(1)}% (${sqLimit.measuredToSqPct.toFixed(1)}% of limit)`,
      pad.left + 8,
      pad.top + 12
    );

    ctx.fillStyle = '#94a3b8';
    ctx.font = '11px Inter, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('Semiconductor Bandgap E_g (eV)', pad.left + plotW / 2, height - 4);
  }, [sqCurve, preset, activeData.kpis.efficiencyPct, sqLimit, canvasWidth]);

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
              <Sun size={17} color="#fbbf24" />
              Shockley Solar Simulator
            </h2>
            <p className="panel-subtitle">Newton-Raphson solver &amp; SQ detailed balance</p>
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
          {onSaveRun && (
            <button type="button" className="btn btn-sm btn-emerald" onClick={handleSaveNotebook}>
              <BookmarkPlus size={13} />
              Save Run
            </button>
          )}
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
            CSV
          </button>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() =>
              downloadTextFile(
                'solar_kpis.json',
                JSON.stringify({ params, kpis: activeData.kpis, sqLimit }, null, 2),
                'application/json'
              )
            }
          >
            <Download size={13} />
            JSON
          </button>
        </div>
        {(importMsg || savedNotice) && (
          <p className="panel-subtitle" style={{ color: savedNotice ? '#34d399' : undefined }}>
            {savedNotice || importMsg}
          </p>
        )}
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
            <div className="kpi-label">Shockley-Queisser Limit</div>
            <div className="kpi-value" style={{ color: '#a78bfa' }}>
              {sqLimit.sqEfficiencyPct.toFixed(2)}%
            </div>
            <div className="kpi-sub">
              Achieved: {sqLimit.measuredToSqPct.toFixed(1)}% of SQ (V_oc^SQ={sqLimit.sqVocV.toFixed(2)}V)
            </div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">Fill Factor FF</div>
            <div className="kpi-value" style={{ color: '#38bdf8' }}>
              {(activeData.kpis.fillFactor * 100).toFixed(2)}%
            </div>
            <div className="kpi-sub">P_max / (V_oc · I_sc)</div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">V_oc &amp; I_sc</div>
            <div className="kpi-value">
              {activeData.kpis.vocV.toFixed(3)} V / {activeData.kpis.iscA.toFixed(2)} A
            </div>
            <div className="kpi-sub">
              MPP: {activeData.kpis.vmppV.toFixed(3)} V, {activeData.kpis.imppA.toFixed(2)} A
            </div>
          </div>
        </div>

        <div className="canvas-box">
          <div className="panel-header">
            <h3 className="panel-title">
              {overlayMode === 'single'
                ? `Dual I–V & P–V Curves (V_T = ${(activeData.kpis.thermalVoltageV * 1000).toFixed(2)} mV)`
                : overlayMode === 'irradiance'
                  ? 'Multi-Sweep Irradiance Family (200 – 1000 W/m²)'
                  : 'Semiconductor Material Comparison (Si vs GaAs vs Perovskite vs OPV)'}
            </h3>
            <div className="btn-row">
              <div className="segmented">
                <button
                  type="button"
                  className={overlayMode === 'single' ? 'active' : ''}
                  onClick={() => setOverlayMode('single')}
                >
                  Single
                </button>
                <button
                  type="button"
                  className={overlayMode === 'irradiance' ? 'active' : ''}
                  onClick={() => setOverlayMode('irradiance')}
                >
                  G Family
                </button>
                <button
                  type="button"
                  className={overlayMode === 'materials' ? 'active' : ''}
                  onClick={() => setOverlayMode('materials')}
                >
                  Materials
                </button>
              </div>
              {overlayMode !== 'single' && (
                <div className="segmented">
                  <button
                    type="button"
                    className={overlayCurveKind === 'iv' ? 'active' : ''}
                    onClick={() => setOverlayCurveKind('iv')}
                  >
                    I–V
                  </button>
                  <button
                    type="button"
                    className={overlayCurveKind === 'pv' ? 'active' : ''}
                    onClick={() => setOverlayCurveKind('pv')}
                  >
                    P–V
                  </button>
                </div>
              )}
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => exportCanvasPng(ivCanvasRef.current, 'solar_iv_pv_curves.png')}
              >
                <ImageIcon size={13} />
                PNG
              </button>
            </div>
          </div>
          <div className="canvas-wrapper">
            <canvas ref={ivCanvasRef} style={{ height: '370px' }} />
          </div>
        </div>

        {/* Shockley-Queisser Detailed Balance Canvas */}
        <div className="canvas-box">
          <div className="panel-header">
            <h3 className="panel-title">
              Shockley-Queisser Detailed Balance Limit η_SQ(E_g) vs Operating Cell
            </h3>
            <span className="badge badge-ok">Peak ~33% @ Eg ≈ 1.34 eV</span>
          </div>
          <div className="canvas-wrapper">
            <canvas ref={sqCanvasRef} style={{ height: '200px' }} />
          </div>
        </div>
      </div>
    </div>
  );
}
