import type { CSSProperties } from 'react';
import { Square } from 'lucide-react';
import type { RunProgress } from '../automation/run-control.js';

/**
 * The live state of a run, with the only button that stops it.
 *
 * Shared by the popup and the dashboard, so the styling is inline rather than split across
 * two stylesheets.
 */
export interface RunProgressBarProps {
  progress: RunProgress;
  onStop: () => void;
}

const styles: Record<string, CSSProperties> = {
  wrap: {
    background: '#121a33',
    border: '1px solid #2a3760',
    borderRadius: 10,
    padding: '10px 12px',
    marginBottom: 14
  },
  top: { display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8 },
  label: { fontSize: 12, color: '#a8cbf5', flex: 1, overflow: 'hidden', textOverflow: 'ellipsis' },
  track: { height: 5, borderRadius: 3, background: '#1a2340', overflow: 'hidden' },
  stop: {
    display: 'flex',
    alignItems: 'center',
    gap: 5,
    border: 0,
    borderRadius: 7,
    padding: '5px 10px',
    font: 'inherit',
    fontSize: 12,
    fontWeight: 600,
    flexShrink: 0
  }
};

export function RunProgressBar({ progress, onStop }: RunProgressBarProps) {
  const { stopping, iteration, iterationTotal, stepIndex, stepTotal, completedSteps, totalSteps } = progress;
  const percent = totalSteps > 0 ? Math.min(Math.round((completedSteps / totalSteps) * 100), 100) : 0;
  // A step the user never described still has its action to show
  const what = progress.stepDescription || progress.action;

  const where = [
    iterationTotal > 1 ? `Iteração ${iteration}/${iterationTotal}` : null,
    stepIndex > 0 ? `Passo ${stepIndex}/${stepTotal}` : 'Iniciando'
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <div style={styles.wrap} role="status" aria-live="polite">
      <div style={styles.top}>
        <span style={{ color: stopping ? '#f5c77e' : '#7ef5b8', fontSize: 11 }}>●</span>
        <span style={styles.label}>
          {stopping ? 'Parando após o passo atual…' : where}
          {!stopping && what ? ` — ${what}` : ''}
        </span>
        <button
          type="button"
          onClick={onStop}
          disabled={stopping}
          title="Interromper esta execução"
          style={{
            ...styles.stop,
            background: stopping ? '#3a4675' : '#481622',
            color: stopping ? '#8a95bd' : '#ff9fb2',
            cursor: stopping ? 'default' : 'pointer'
          }}
        >
          <Square size={12} fill="currentColor" /> {stopping ? 'Parando…' : 'Parar'}
        </button>
      </div>
      <div style={styles.track}>
        <div
          style={{
            width: `${percent}%`,
            height: '100%',
            background: stopping ? '#f5c77e' : '#8f9dff',
            transition: 'width 200ms linear'
          }}
        />
      </div>
    </div>
  );
}
