import { Component, type ErrorInfo, type ReactNode } from 'react';

interface Props { children: ReactNode }
interface State { error: Error | null }

/** Catches unexpected render/runtime errors so a map or modal bug never leaves a blank screen. */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[Manhunt] UI error:', error, info.componentStack);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div style={{ minHeight: '100dvh', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 22 }}>
        <div className="card cut" style={{ maxWidth: 440, textAlign: 'center' }}>
          <div className="eyebrow accent">// Oups</div>
          <h2 style={{ marginTop: 8 }}>La traque a bugué</h2>
          <p className="muted small" style={{ marginTop: 10 }}>
            Une erreur inattendue a interrompu l’affichage. Ta partie est conservée côté serveur : recharge l’application pour reprendre.
          </p>
          <p className="tiny faint mono" style={{ marginTop: 10, overflowWrap: 'anywhere' }}>{this.state.error.message}</p>
          <div className="row gap-8" style={{ justifyContent: 'center', marginTop: 18 }}>
            <button type="button" className="btn btn-primary" onClick={() => { this.setState({ error: null }); window.location.reload(); }}>Recharger</button>
            <button type="button" className="btn btn-ghost" onClick={() => { try { localStorage.removeItem('mh_token'); localStorage.removeItem('mh-auth'); } catch { /* ignore */ } window.location.href = '/'; }}>Retour à l’accueil</button>
          </div>
        </div>
      </div>
    );
  }
}
