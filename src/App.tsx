import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  Atom,
  BookOpen,
  Brain,
  ExternalLink,
  Sparkles,
  Sun,
} from 'lucide-react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { LabNotebookDrawer } from './components/LabNotebookDrawer';
import { MuonDetectorPanel } from './components/MuonDetectorPanel';
import { SpectrometerPanel } from './components/SpectrometerPanel';
import { SolarCellPanel } from './components/SolarCellPanel';
import { BiophysicsPanel } from './components/BiophysicsPanel';
import {
  buildModuleDeepLinkUrl,
  createNotebookEntry,
  loadNotebookEntries,
  MODULE_LABELS,
  parseModuleFromSearch,
  saveNotebookEntries,
  SISTER_LABS,
  type LabModuleId,
  type LabNotebookDraft,
  type LabNotebookEntry,
} from './utils/notebook';

const TABS: { id: LabModuleId; label: string; shortLabel: string; icon: typeof Activity }[] = [
  { id: 'muon', label: 'Cosmic Ray Muon Detector', shortLabel: 'Muon Detector', icon: Activity },
  { id: 'spectrometer', label: 'Homebuilt Optical Spectrometer', shortLabel: 'Spectrometer', icon: Sparkles },
  { id: 'solar', label: 'Solar Cell Characterization', shortLabel: 'Solar Cell', icon: Sun },
  { id: 'biophysics', label: 'Biophysics Instrumentation', shortLabel: 'Biophysics', icon: Brain },
];

export function App() {
  const [activeTab, setActiveTab] = useState<LabModuleId>(() => {
    if (typeof window !== 'undefined') {
      return parseModuleFromSearch(window.location.search) ?? 'muon';
    }
    return 'muon';
  });
  const [resetCounter, setResetCounter] = useState<number>(0);
  const [notebookOpen, setNotebookOpen] = useState<boolean>(false);
  const [notebookEntries, setNotebookEntries] = useState<LabNotebookEntry[]>(() =>
    loadNotebookEntries()
  );

  const snapshotProviderRef = useRef<(() => LabNotebookDraft) | null>(null);

  const registerSnapshot = useCallback((getter: () => LabNotebookDraft) => {
    snapshotProviderRef.current = getter;
  }, []);

  useEffect(() => {
    saveNotebookEntries(notebookEntries);
  }, [notebookEntries]);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.history?.replaceState) return;
    const nextUrl = buildModuleDeepLinkUrl(activeTab);
    window.history.replaceState(null, '', nextUrl);
  }, [activeTab]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onPopState = () => {
      const mod = parseModuleFromSearch(window.location.search);
      if (mod) setActiveTab(mod);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const handleSaveDraft = useCallback((draft: LabNotebookDraft) => {
    const entry = createNotebookEntry(draft);
    setNotebookEntries((prev) => [entry, ...prev].slice(0, 100));
  }, []);

  const handleCaptureActiveRun = useCallback(
    (customTitle?: string, customNotes?: string) => {
      const provider = snapshotProviderRef.current;
      const draft: LabNotebookDraft = provider
        ? provider()
        : {
            module: activeTab,
            title: MODULE_LABELS[activeTab],
            summary: 'Snapshot captured',
            parameters: {},
            metrics: {},
          };
      handleSaveDraft({
        ...draft,
        title: customTitle || draft.title,
        notes: customNotes ?? draft.notes,
      });
    },
    [activeTab, handleSaveDraft]
  );

  const handleUpdateNotes = useCallback((id: string, notes: string) => {
    setNotebookEntries((prev) => prev.map((e) => (e.id === id ? { ...e, notes } : e)));
  }, []);

  const handleDeleteEntry = useCallback((id: string) => {
    setNotebookEntries((prev) => prev.filter((e) => e.id !== id));
  }, []);

  const handleClearAll = useCallback(() => {
    setNotebookEntries([]);
  }, []);

  return (
    <ErrorBoundary moduleName="Applied Physics Lab" onReset={() => setResetCounter((c) => c + 1)}>
      <div className="app-shell">
        {/* Cross-Lab Suite Bar */}
        <div className="suite-bar" aria-label="Physics Lab Suite">
          <div className="suite-bar-inner">
            <span className="suite-bar-label">Physics Simulation Suite</span>
            <div className="suite-links">
              {SISTER_LABS.map((lab) => {
                const isCurrent = lab.id === 'applied';
                return (
                  <a
                    key={lab.id}
                    href={lab.url}
                    target={isCurrent ? undefined : '_blank'}
                    rel={isCurrent ? undefined : 'noopener noreferrer'}
                    className={`suite-link ${isCurrent ? 'active' : ''}`}
                    title={lab.description}
                    aria-current={isCurrent ? 'page' : undefined}
                  >
                    <span>{lab.shortLabel}</span>
                    {!isCurrent && <ExternalLink size={11} />}
                  </a>
                );
              })}
            </div>
          </div>
        </div>

        <header className="app-header">
          <div className="header-inner">
            <div className="brand">
              <div className="brand-icon">
                <Atom size={22} />
              </div>
              <div>
                <h1 className="brand-title">Applied &amp; Interdisciplinary Physics Lab</h1>
                <p className="brand-subtitle">
                  Self-contained offline numerical &amp; instrumentation workbench · v2
                </p>
              </div>
            </div>
            <div className="header-actions">
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => setNotebookOpen(true)}
              >
                <BookOpen size={14} />
                Lab Notebook ({notebookEntries.length})
              </button>
              <div className="status-pill" title="Zero external runtime dependencies">
                <span className="status-dot" />
                24/7 OFFLINE READY
              </div>
            </div>
          </div>
        </header>

        <nav className="nav-tabs" aria-label="Laboratory Modules">
          <div className="nav-tabs-inner">
            {TABS.map((tab) => {
              const Icon = tab.icon;
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  className={`nav-tab ${isActive ? 'active' : ''}`}
                  onClick={() => setActiveTab(tab.id)}
                >
                  <Icon size={16} />
                  {tab.label}
                </button>
              );
            })}
          </div>
        </nav>

        <main className="main-content">
          {activeTab === 'muon' && (
            <ErrorBoundary
              key={`muon-${resetCounter}`}
              moduleName="Cosmic Ray Muon Detector"
              onReset={() => setResetCounter((c) => c + 1)}
            >
              <MuonDetectorPanel
                onSaveRun={handleSaveDraft}
                registerSnapshot={registerSnapshot}
              />
            </ErrorBoundary>
          )}
          {activeTab === 'spectrometer' && (
            <ErrorBoundary
              key={`spec-${resetCounter}`}
              moduleName="Optical Spectrometer"
              onReset={() => setResetCounter((c) => c + 1)}
            >
              <SpectrometerPanel
                onSaveRun={handleSaveDraft}
                registerSnapshot={registerSnapshot}
              />
            </ErrorBoundary>
          )}
          {activeTab === 'solar' && (
            <ErrorBoundary
              key={`solar-${resetCounter}`}
              moduleName="Solar Cell Characterization"
              onReset={() => setResetCounter((c) => c + 1)}
            >
              <SolarCellPanel
                onSaveRun={handleSaveDraft}
                registerSnapshot={registerSnapshot}
              />
            </ErrorBoundary>
          )}
          {activeTab === 'biophysics' && (
            <ErrorBoundary
              key={`bio-${resetCounter}`}
              moduleName="Biophysics Instrumentation"
              onReset={() => setResetCounter((c) => c + 1)}
            >
              <BiophysicsPanel
                onSaveRun={handleSaveDraft}
                registerSnapshot={registerSnapshot}
              />
            </ErrorBoundary>
          )}
        </main>

        <footer className="app-footer">
          Applied &amp; Interdisciplinary Physics Lab v2 · Client-side TypeScript solvers (MLE/WLS,
          cos^n(θ) Survey, Gaussian FWHM &amp; Planck Fit, Newton-Raphson Shockley &amp; SQ Limit,
          RK4 Hodgkin-Huxley &amp; Phase Plane, FFT Lorentzian)
        </footer>

        <LabNotebookDrawer
          open={notebookOpen}
          onClose={() => setNotebookOpen(false)}
          activeModule={activeTab}
          entries={notebookEntries}
          onSaveDraft={handleSaveDraft}
          onCaptureActiveRun={handleCaptureActiveRun}
          onUpdateNotes={handleUpdateNotes}
          onDeleteEntry={handleDeleteEntry}
          onClearAll={handleClearAll}
        />
      </div>
    </ErrorBoundary>
  );
}

export default App;
