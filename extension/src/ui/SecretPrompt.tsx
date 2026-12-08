import { useEffect, useRef, useState, type CSSProperties } from 'react';
import type { SecretRequest } from '../automation/secrets.js';

/**
 * Asks for the values of the protected fields a run is about to fill.
 *
 * The values live in this component's state until the run starts and are gone with it —
 * they are never saved, which is the whole point of asking here instead of in the editor.
 * Shared by the popup and the dashboard, so the styling is inline rather than split across
 * two stylesheets.
 */
export interface SecretPromptProps {
  automationName: string;
  requests: SecretRequest[];
  busy?: boolean;
  onRun: (secrets: Record<string, string>) => void;
  onCancel: () => void;
}

const styles: Record<string, CSSProperties> = {
  backdrop: {
    position: 'fixed',
    inset: 0,
    background: '#060a16d9',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 16,
    zIndex: 60
  },
  card: {
    background: '#121a33',
    border: '1px solid #2a3760',
    borderRadius: 12,
    padding: 18,
    width: '100%',
    maxWidth: 420,
    boxShadow: '0 20px 50px #0009'
  },
  title: { margin: '0 0 6px', fontSize: 15, color: '#eef2ff' },
  note: { margin: '0 0 14px', fontSize: 12, lineHeight: 1.6, color: '#f5c77e' },
  label: { display: 'block', fontSize: 12, color: '#a8cbf5', marginBottom: 4 },
  field: { marginBottom: 12 },
  actions: { display: 'flex', gap: 8, justifyContent: 'flex-end' }
};

const inputStyle: CSSProperties = {
  width: '100%',
  boxSizing: 'border-box',
  background: '#0b1124',
  border: '1px solid #2a3760',
  borderRadius: 7,
  padding: '8px 10px',
  color: '#eef2ff',
  font: 'inherit'
};

const buttonStyle: CSSProperties = {
  border: 0,
  borderRadius: 7,
  padding: '8px 14px',
  cursor: 'pointer',
  font: 'inherit',
  fontWeight: 600
};

export function SecretPrompt({ automationName, requests, busy, onRun, onCancel }: SecretPromptProps) {
  const [values, setValues] = useState<Record<string, string>>({});
  const first = useRef<HTMLInputElement>(null);

  useEffect(() => {
    first.current?.focus();
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onCancel]);

  const complete = requests.every((request) => (values[request.key] ?? '').length > 0);

  return (
    <div style={styles.backdrop} role="dialog" aria-modal="true" aria-label="Valores protegidos">
      <form
        style={styles.card}
        onSubmit={(event) => {
          event.preventDefault();
          if (complete && !busy) onRun(values);
        }}
      >
        <h3 style={styles.title}>
          🔒 {automationName} precisa de {requests.length === 1 ? 'um valor protegido' : 'valores protegidos'}
        </h3>
        <p style={styles.note}>
          Usados somente nesta execução e descartados no fim. Não são salvos no navegador nem
          incluídos no histórico ou na exportação.
        </p>

        {requests.map((request, index) => (
          <div key={request.key} style={styles.field}>
            <label style={styles.label} htmlFor={`secret-${request.key}`}>
              {request.label}
            </label>
            <input
              id={`secret-${request.key}`}
              ref={index === 0 ? first : undefined}
              type="password"
              autoComplete="new-password"
              spellCheck={false}
              style={inputStyle}
              value={values[request.key] ?? ''}
              onChange={(event) => setValues({ ...values, [request.key]: event.target.value })}
            />
          </div>
        ))}

        <div style={styles.actions}>
          <button
            type="button"
            onClick={onCancel}
            style={{ ...buttonStyle, background: '#26365d', color: '#eaf0ff' }}
          >
            Cancelar
          </button>
          <button
            type="submit"
            disabled={!complete || busy}
            style={{
              ...buttonStyle,
              background: complete && !busy ? '#8f9dff' : '#3a4675',
              color: complete && !busy ? '#10152d' : '#8a95bd',
              cursor: complete && !busy ? 'pointer' : 'not-allowed'
            }}
          >
            {busy ? 'Executando…' : 'Executar'}
          </button>
        </div>
      </form>
    </div>
  );
}
