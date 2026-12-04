import { useState } from 'react';
import { Activity, Atom, Brain, Sparkles, Sun } from 'lucide-react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { MuonDetectorPanel } from './components/MuonDetectorPanel';
import { SpectrometerPanel } from './components/SpectrometerPanel';
import { SolarCellPanel } from './components/SolarCellPanel';
import { BiophysicsPanel } from './components/BiophysicsPanel';

type TabId = 'muon' | 'spectrometer' | 'solar' | 'biophysics';

const TABS: { id: TabId; label: string; shortLabel: string; icon: typeof Activity }[] = [
  { id: 'muon', label: 'Cosmic Ray Muon Detector', shortLabel: 'Muon Detector', icon: Activity },
  { id: 'spectrometer', label: 'Homebuilt Optical Spectrometer', shortLabel: 'Spectrometer', icon: Sparkles },
  { id: 'solar', label: 'Solar Cell Characterization', shortLabel: 'Solar Cell', icon: Sun },
  { id: 'biophysics', label: 'Biophysics Instrumentation', shortLabel: 'Biophysics', icon: Brain },
];

export function App() {
  const [activeTab, setActiveTab] = useState<TabId>('muon');
  const [resetCounter, setResetCounter] = useState<number>(0);

  return (
    <ErrorBoundary moduleName="Applied Physics Lab" onReset={() => setResetCounter((c) => c + 1)}>
      <div className="app-shell">
        <header className="app-header">
          <div className="header-inner">
            <div className="brand">
              <div className="brand-icon">
                <Atom size={22} />
              </div>
              <div>
                <h1 className="brand-title">Applied &amp; Interdisciplinary Physics Lab</h1>
                <p className="brand-subtitle">
                  Self-contained offline numerical &amp; instrumentation workbench
                </p>
              </div>
            </div>
            <div className="status-pill" title="Zero external runtime dependencies">
              <span className="status-dot" />
              24/7 OFFLINE READY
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
              <MuonDetectorPanel />
            </ErrorBoundary>
          )}
          {activeTab === 'spectrometer' && (
            <ErrorBoundary
              key={`spec-${resetCounter}`}
              moduleName="Optical Spectrometer"
              onReset={() => setResetCounter((c) => c + 1)}
            >
              <SpectrometerPanel />
            </ErrorBoundary>
          )}
          {activeTab === 'solar' && (
            <ErrorBoundary
              key={`solar-${resetCounter}`}
              moduleName="Solar Cell Characterization"
              onReset={() => setResetCounter((c) => c + 1)}
            >
              <SolarCellPanel />
            </ErrorBoundary>
          )}
          {activeTab === 'biophysics' && (
            <ErrorBoundary
              key={`bio-${resetCounter}`}
              moduleName="Biophysics Instrumentation"
              onReset={() => setResetCounter((c) => c + 1)}
            >
              <BiophysicsPanel />
            </ErrorBoundary>
          )}
        </main>

        <footer className="app-footer">
          Applied &amp; Interdisciplinary Physics Lab · Client-side TypeScript solvers (MLE/WLS,
          Gaussian FWHM, Newton-Raphson Shockley, RK4 Hodgkin-Huxley, FFT Lorentzian)
        </footer>
      </div>
    </ErrorBoundary>
  );
}

export default App;
