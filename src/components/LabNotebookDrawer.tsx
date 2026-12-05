import { useMemo, useState } from 'react';
import {
  BookOpen,
  CheckSquare,
  Download,
  GitCompare,
  Plus,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { downloadTextFile } from '../utils/ioUtils';
import {
  compareNotebookEntries,
  formatNotebookMarkdownReport,
  MODULE_LABELS,
  type LabModuleId,
  type LabNotebookDraft,
  type LabNotebookEntry,
} from '../utils/notebook';

interface LabNotebookDrawerProps {
  open: boolean;
  onClose: () => void;
  activeModule: LabModuleId;
  entries: LabNotebookEntry[];
  onSaveDraft: (draft: LabNotebookDraft) => void;
  onCaptureActiveRun: (title?: string, notes?: string) => void;
  onUpdateNotes: (id: string, notes: string) => void;
  onDeleteEntry: (id: string) => void;
  onClearAll: () => void;
}

export function LabNotebookDrawer({
  open,
  onClose,
  activeModule,
  entries,
  onCaptureActiveRun,
  onUpdateNotes,
  onDeleteEntry,
  onClearAll,
}: LabNotebookDrawerProps) {
  const [filterModule, setFilterModule] = useState<'all' | LabModuleId>('all');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [compareMode, setCompareMode] = useState<boolean>(false);
  const [runTitle, setRunTitle] = useState<string>('');
  const [runNotes, setRunNotes] = useState<string>('');

  const filteredEntries = useMemo(
    () =>
      filterModule === 'all'
        ? entries
        : entries.filter((entry) => entry.module === filterModule),
    [entries, filterModule]
  );

  const selectedEntries = useMemo(
    () => entries.filter((e) => selectedIds.includes(e.id)),
    [entries, selectedIds]
  );

  const comparisonRows = useMemo(
    () => compareNotebookEntries(selectedEntries),
    [selectedEntries]
  );

  if (!open) return null;

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const handleLogCurrent = () => {
    onCaptureActiveRun(runTitle.trim() || undefined, runNotes.trim() || undefined);
    setRunTitle('');
    setRunNotes('');
  };

  const handleExportMarkdown = (targetEntries: LabNotebookEntry[], filename: string) => {
    const md = formatNotebookMarkdownReport(targetEntries);
    downloadTextFile(filename, md, 'text/markdown;charset=utf-8');
  };

  return (
    <div className="notebook-backdrop" role="dialog" aria-modal="true" aria-label="Lab Notebook">
      <div className="notebook-drawer">
        <div className="notebook-drawer-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.55rem' }}>
            <BookOpen size={18} color="#38bdf8" />
            <div>
              <h2 className="panel-title" style={{ margin: 0 }}>
                Lab Notebook &amp; Run Comparison
              </h2>
              <p className="panel-subtitle" style={{ margin: 0 }}>
                localStorage-backed experimental log · Markdown report export
              </p>
            </div>
          </div>
          <button
            type="button"
            className="btn btn-sm"
            onClick={onClose}
            aria-label="Close Lab Notebook"
          >
            <X size={15} />
          </button>
        </div>

        {/* Capture Active Run Box */}
        <div className="notebook-capture-box">
          <div className="control-label" style={{ marginBottom: '0.45rem' }}>
            <span>Capture Active Instrument ({MODULE_LABELS[activeModule]})</span>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>
            <input
              type="text"
              placeholder="Optional run label (e.g., Hg Calibration 1.4 nm slit)"
              value={runTitle}
              onChange={(e) => setRunTitle(e.target.value)}
            />
            <input
              type="text"
              placeholder="Optional lab observation / calibration note"
              value={runNotes}
              onChange={(e) => setRunNotes(e.target.value)}
            />
            <div className="btn-row">
              <button type="button" className="btn btn-primary btn-sm" onClick={handleLogCurrent}>
                <Plus size={14} />
                Log Current Run
              </button>
              <button
                type="button"
                className="btn btn-sm"
                disabled={entries.length === 0}
                onClick={() =>
                  handleExportMarkdown(
                    selectedEntries.length > 0 ? selectedEntries : filteredEntries,
                    'applied_physics_lab_report.md'
                  )
                }
              >
                <Download size={14} />
                Export Markdown Report ({selectedEntries.length > 0 ? `${selectedEntries.length} selected` : `${filteredEntries.length}`})
              </button>
              {selectedEntries.length >= 2 && (
                <button
                  type="button"
                  className={`btn btn-sm ${compareMode ? 'btn-emerald' : ''}`}
                  onClick={() => setCompareMode((m) => !m)}
                >
                  <GitCompare size={14} />
                  {compareMode ? 'Hide Comparison' : `Compare (${selectedEntries.length})`}
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Comparison Table */}
        {compareMode && selectedEntries.length >= 2 && (
          <div className="notebook-compare-box">
            <div className="panel-header" style={{ marginBottom: '0.5rem' }}>
              <h3 className="panel-title">Side-by-Side Run Comparison</h3>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() =>
                  handleExportMarkdown(selectedEntries, 'applied_physics_comparison_report.md')
                }
              >
                <Download size={13} />
                Export Comparison .md
              </button>
            </div>
            <div className="data-table-wrap" style={{ maxHeight: '220px' }}>
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Field</th>
                    {selectedEntries.map((e) => (
                      <th key={e.id}>{e.title}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {comparisonRows.map((row) => (
                    <tr key={`${row.kind}-${row.key}`}>
                      <td style={{ color: row.kind === 'metric' ? '#38bdf8' : '#94a3b8' }}>
                        {row.key}
                      </td>
                      {row.values.map((val, idx) => (
                        <td
                          key={idx}
                          style={{
                            color: row.differs ? '#fbbf24' : '#e2e8f0',
                            fontWeight: row.differs ? 600 : 400,
                          }}
                        >
                          {val === undefined ? '—' : String(val)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Filter & Bulk Controls */}
        <div className="notebook-toolbar">
          <div className="segmented">
            {(['all', 'muon', 'spectrometer', 'solar', 'biophysics'] as const).map((mod) => (
              <button
                key={mod}
                type="button"
                className={filterModule === mod ? 'active' : ''}
                onClick={() => setFilterModule(mod)}
              >
                {mod === 'all'
                  ? `All (${entries.length})`
                  : mod === 'muon'
                    ? 'Muon'
                    : mod === 'spectrometer'
                      ? 'Spec'
                      : mod === 'solar'
                        ? 'Solar'
                        : 'Bio'}
              </button>
            ))}
          </div>
          {entries.length > 0 && (
            <button
              type="button"
              className="btn btn-sm btn-rose"
              onClick={() => {
                setSelectedIds([]);
                setCompareMode(false);
                onClearAll();
              }}
            >
              <Trash2 size={13} />
              Clear All
            </button>
          )}
        </div>

        {/* Entries List */}
        <div className="notebook-entries-list">
          {filteredEntries.length === 0 ? (
            <div className="notebook-empty">
              No saved runs in this view. Configure any instrument and click{' '}
              <strong>Log Current Run</strong> or <strong>Save to Notebook</strong>.
            </div>
          ) : (
            filteredEntries.map((entry) => {
              const isSelected = selectedIds.includes(entry.id);
              return (
                <div
                  key={entry.id}
                  className={`notebook-entry-card ${isSelected ? 'selected' : ''}`}
                >
                  <div className="notebook-entry-top">
                    <button
                      type="button"
                      className="notebook-check-btn"
                      onClick={() => toggleSelect(entry.id)}
                      title="Select run for comparison or export"
                    >
                      {isSelected ? (
                        <CheckSquare size={16} color="#34d399" />
                      ) : (
                        <Square size={16} color="#64748b" />
                      )}
                    </button>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div className="notebook-entry-title">{entry.title}</div>
                      <div className="notebook-entry-meta">
                        <span>{MODULE_LABELS[entry.module]}</span>
                        <span>·</span>
                        <span>{new Date(entry.timestamp).toLocaleString()}</span>
                      </div>
                    </div>
                    <button
                      type="button"
                      className="btn btn-sm"
                      title="Export single run Markdown"
                      onClick={() =>
                        handleExportMarkdown([entry], `${entry.module}_run_${entry.id}.md`)
                      }
                    >
                      <Download size={12} />
                      .md
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      aria-label="Delete run"
                      onClick={() => {
                        setSelectedIds((prev) => prev.filter((x) => x !== entry.id));
                        onDeleteEntry(entry.id);
                      }}
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>

                  {entry.summary && <div className="notebook-entry-summary">{entry.summary}</div>}

                  <div className="notebook-metrics-grid">
                    {Object.entries(entry.metrics).map(([k, v]) => (
                      <div key={k} className="notebook-metric-chip">
                        <span className="notebook-chip-k">{k}:</span>{' '}
                        <span className="notebook-chip-v">{String(v)}</span>
                      </div>
                    ))}
                  </div>

                  <input
                    type="text"
                    className="notebook-note-input"
                    placeholder="Add lab note..."
                    value={entry.notes}
                    onChange={(e) => onUpdateNotes(entry.id, e.target.value)}
                  />
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
