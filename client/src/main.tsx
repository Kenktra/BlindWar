import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App.js';
import './styles.css';

interface ErrorBoundaryState {
  readonly error: Error | null;
}

class AppErrorBoundary extends React.Component<
  { readonly children: React.ReactNode },
  ErrorBoundaryState
> {
  override state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  override componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('[BLIND WAR] Erreur d’interface interceptée par AppErrorBoundary :', error, info);
  }

  override render(): React.ReactNode {
    if (this.state.error) {
      return (
        <div
          style={{
            minHeight: '100vh',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '1.5rem',
            background: '#090b10',
            color: '#f8fafc',
            fontFamily: 'system-ui, -apple-system, sans-serif',
          }}
        >
          <div
            style={{
              maxWidth: '520px',
              width: '100%',
              padding: '1.5rem',
              borderRadius: '12px',
              background: '#141824',
              border: '2px solid #ef4444',
              boxShadow: '0 16px 40px rgba(0,0,0,0.65)',
              textAlign: 'center',
            }}
          >
            <h2 style={{ margin: '0 0 0.6rem', color: '#fca5a5' }}>
              ⚠️ Récupération automatique de l’interface
            </h2>
            <p style={{ margin: '0 0 1rem', fontSize: '0.92rem', color: '#cbd5e1' }}>
              Une anomalie d’affichage a été interceptée pour éviter un écran noir (
              <code>{this.state.error.message}</code>).
            </p>
            <div style={{ display: 'flex', gap: '0.65rem', justifyContent: 'center', flexWrap: 'wrap' }}>
              <button
                type="button"
                onClick={() => this.setState({ error: null })}
                style={{
                  padding: '0.55rem 1.1rem',
                  borderRadius: '8px',
                  border: '1px solid #f87171',
                  background: '#b91c1c',
                  color: '#ffffff',
                  fontWeight: 800,
                  cursor: 'pointer',
                }}
              >
                ↺ Reprendre sans recharger
              </button>
              <button
                type="button"
                onClick={() => window.location.reload()}
                style={{
                  padding: '0.55rem 1.1rem',
                  borderRadius: '8px',
                  border: '1px solid #475569',
                  background: '#1e293b',
                  color: '#f8fafc',
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                🔄 Recharger BLIND WAR
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error('Root element #root introuvable');
}

ReactDOM.createRoot(rootElement).render(
  <React.StrictMode>
    <AppErrorBoundary>
      <App />
    </AppErrorBoundary>
  </React.StrictMode>,
);

if (
  typeof window !== 'undefined' &&
  'serviceWorker' in navigator &&
  (window.location.protocol === 'https:' || window.location.protocol === 'http:')
) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('/sw.js').catch(() => {
      // Ignore registration error in restricted environments
    });
  });
}
