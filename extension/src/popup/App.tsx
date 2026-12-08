import { createRoot } from 'react-dom/client';
import { useEffect, useState } from 'react';
import {
  Activity,
  ArrowUpRight,
  Camera,
  Circle,
  Cpu,
  Pause,
  Play,
  Radio,
  Settings2,
  ShieldCheck,
  Sparkles,
  Square,
  CheckCircle2
} from 'lucide-react';
import { requestId, generateUUID } from '../shared/messages.js';
import { STATUS_LABELS } from '../shared/constants.js';
import { storage } from '../storage/storage.js';
import { collectSecretRequests, type SecretRequest } from '../automation/secrets.js';
import { SecretPrompt } from '../ui/SecretPrompt.js';
import { RunProgressBar } from '../ui/RunProgressBar.js';
import { useRunProgress } from '../ui/useRunProgress.js';
import type { Automation, AutomationStep, ExecutionStatus, RecordingSession, UserSettings } from '../shared/types.js';
import './popup.css';

function App() {
  const [goal, setGoal] = useState('');
  const [status, setStatus] = useState<ExecutionStatus>('idle');
  const [error, setError] = useState('');
  const [successInfo, setSuccessInfo] = useState('');
  const [tab, setTab] = useState('Detecting active tab…');
  const [session, setSession] = useState<RecordingSession | null>(null);
  const [savedAutomations, setSavedAutomations] = useState<Automation[]>([]);
  const [runningAutoId, setRunningAutoId] = useState<string | null>(null);
  const [settings, setSettings] = useState<UserSettings | null>(null);
  const [pendingRun, setPendingRun] = useState<{ automation: Automation; requests: SecretRequest[] } | null>(
    null
  );
  const { progress: runProgress, stop: stopRun } = useRunProgress();

  const loadAutomations = async () => {
    try {
      const list = await storage.listAutomations();
      setSavedAutomations(list);
    } catch {
      setSavedAutomations([]);
    }
  };

  useEffect(() => {
    chrome.tabs?.query({ active: true, currentWindow: true })
      .then((tabs) => setTab(tabs[0]?.title ?? 'Current tab'))
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));

    chrome.runtime
      .sendMessage({ type: 'GET_RECORDING_STATUS', requestId: requestId() })
      .then((result) => setSession((result as { session?: RecordingSession })?.session ?? null))
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));

    void loadAutomations();
    storage.getSettings().then(setSettings).catch(() => null);
  }, []);

  const sendRecord = async (type: 'START_RECORDING' | 'PAUSE_RECORDING' | 'STOP_RECORDING') => {
    setError('');
    setSuccessInfo('');
    try {
      const result = await chrome.runtime.sendMessage({ type, requestId: requestId() });
      if ((result as { success?: boolean; error?: string }).success === false) {
        throw new Error(
          (result as { error?: string; diagnostic?: string }).error +
            ' ' +
            ((result as { diagnostic?: string }).diagnostic ?? '')
        );
      }
      setSession((result as { session?: RecordingSession }).session ?? null);
      if (type === 'STOP_RECORDING') {
        // Refresh saved automations
        setTimeout(loadAutomations, 200);
        setSuccessInfo('Gravação finalizada e automação salva com sucesso!');
      }
    } catch (e: unknown) {
      setStatus('error');
      setError(`Gravação falhou: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const runTextAutomation = async () => {
    if (!goal.trim()) return;
    setError('');
    setSuccessInfo('');
    try {
      setStatus('analyzing_page');
      const contextResponse = (await chrome.runtime.sendMessage({
        type: 'GET_PAGE_CONTEXT',
        requestId: requestId()
      })) as { success?: boolean; error?: string; diagnostic?: string; context?: unknown };

      if (contextResponse?.success === false) {
        throw new Error(contextResponse.error + ' ' + (contextResponse.diagnostic ?? ''));
      }

      setStatus('loading_model');
      const plan = (await chrome.runtime.sendMessage({
        type: 'AI_PLAN_REQUEST',
        requestId: requestId(),
        goal,
        context: contextResponse.context
      })) as { type?: string; message?: string; action?: AutomationStep };

      if (plan?.type === 'error') {
        throw new Error(`Planejamento de IA: ${plan.message}`);
      }

      const action = plan?.action;
      if (action) {
        setStatus('running');
        const result = (await chrome.runtime.sendMessage({
          type: 'EXECUTE_ACTION',
          requestId: requestId(),
          action
        })) as { success?: boolean; error?: string; diagnostic?: string };

        if (result?.success === false) {
          throw new Error(`Falha na ação: ${result.error} ${result.diagnostic ?? ''}`);
        }
        setStatus('completed');
        setSuccessInfo(`Ação executada: ${action.description || action.action}`);
      } else {
        throw new Error('Nenhuma ação executável pôde ser planejada para este comando.');
      }
    } catch (e: unknown) {
      setStatus('error');
      setError(`Automação falhou: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  /**
   * A protected field is asked for here, right before the run, and handed to the worker in
   * the message that starts it — never stored.
   */
  const runSavedAutomation = (auto: Automation) => {
    const requests = collectSecretRequests(auto.steps, auto.loop?.enabled ? auto.loop.variables : []);
    if (requests.length > 0) {
      setPendingRun({ automation: auto, requests });
      return;
    }
    void startSavedAutomation(auto);
  };

  const startSavedAutomation = async (auto: Automation, secrets?: Record<string, string>) => {
    setError('');
    setSuccessInfo('');
    setRunningAutoId(auto.id);
    setStatus('running');
    try {
      const response = (await chrome.runtime.sendMessage({
        type: 'RUN_AUTOMATION',
        requestId: generateUUID(),
        automationId: auto.id,
        steps: auto.steps,
        // Run in the tab the user is already on, but let a loop return to the start page
        restartUrl: auto.startUrl,
        loop: auto.loop,
        goal: auto.name,
        secrets
      })) as { success?: boolean; error?: string; diagnostic?: string };

      if (response?.success) {
        setStatus('completed');
        setSuccessInfo(`Automação "${auto.name}" executada com sucesso!`);
      } else if (response?.diagnostic === 'CANCELLED') {
        setStatus('idle');
        setSuccessInfo(`Execução de "${auto.name}" interrompida.`);
      } else {
        setStatus('error');
        setError(`Falha ao executar "${auto.name}": ${response?.error || 'Erro na execução'}`);
      }
    } catch (e: unknown) {
      setStatus('error');
      setError(`Erro: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setRunningAutoId(null);
    }
  };

  const captureScreenshot = async () => {
    setError('');
    setSuccessInfo('');
    try {
      setStatus('running');
      const result = (await chrome.runtime.sendMessage({
        type: 'EXECUTE_ACTION',
        requestId: requestId(),
        action: {
          id: generateUUID(),
          action: 'screenshot',
          filename: `captura-${Date.now()}.png`,
          saveAs: true,
          description: 'Capturar tela visível'
        }
      })) as { success?: boolean; error?: string };

      if (result?.success) {
        setStatus('completed');
        setSuccessInfo('Screenshot capturado e pronto para download!');
      } else {
        throw new Error(result?.error || 'Falha ao capturar screenshot');
      }
    } catch (e: unknown) {
      setStatus('error');
      setError(`Screenshot falhou: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const recordingActive = session?.status === 'recording' || session?.status === 'paused';

  const modelLabel =
    settings?.provider === 'litert_gemma'
      ? 'LiteRT (Gemma)'
      : settings?.provider === 'litellm_api'
        ? 'Ollama / LiteLLM'
        : 'Smart Local NLP';

  return (
    <main>
      {pendingRun && (
        <SecretPrompt
          automationName={pendingRun.automation.name}
          requests={pendingRun.requests}
          onCancel={() => setPendingRun(null)}
          onRun={(secrets) => {
            const { automation } = pendingRun;
            // Closing the dialog is what discards the values
            setPendingRun(null);
            void startSavedAutomation(automation, secrets);
          }}
        />
      )}
      <header>
        <div className="brand">
          <div className="logo">
            <Sparkles size={18} />
          </div>
          <div>
            <strong>LocalPilot</strong>
            <span>LOCAL AI AUTOMATION</span>
          </div>
        </div>
        <button
          className="icon-btn"
          onClick={() => chrome.runtime.openOptionsPage()}
          aria-label="Abrir configurações e dashboard"
          title="Abrir dashboard"
        >
          <Settings2 size={18} />
        </button>
      </header>

      {runProgress && (
        <div style={{ padding: '0 14px' }}>
          <RunProgressBar progress={runProgress} onStop={stopRun} />
        </div>
      )}

      <section className="hero">
        <div className="eyebrow">
          <ShieldCheck size={14} /> PRIVACIDADE TOTAL LOCAL
        </div>
        <h1>
          O que deseja<br />
          <em>automatizar?</em>
        </h1>
        <p>Descreva uma tarefa em linguagem natural ou execute uma automação gravada.</p>
      </section>

      <section className="composer">
        <textarea
          value={goal}
          onChange={(e) => setGoal(e.target.value)}
          placeholder='Ex: "Clique em Entrar", "Rolar para baixo", "Preencher admin no campo de busca"...'
        />
        <button className="run" onClick={runTextAutomation} disabled={status === 'running'}>
          <Play size={16} fill="currentColor" /> {status === 'running' ? 'Executando...' : 'Executar por texto'}
        </button>

        {recordingActive ? (
          <div style={{ display: 'flex', gap: 7, marginTop: 6 }}>
            <button
              className="record"
              onClick={() =>
                sendRecord(session?.status === 'paused' ? 'START_RECORDING' : 'PAUSE_RECORDING')
              }
            >
              <Pause size={16} /> {session?.status === 'paused' ? 'Retomar' : 'Pausar'} ·{' '}
              {session.steps.length}
            </button>
            <button className="record" onClick={() => sendRecord('STOP_RECORDING')}>
              <Square size={15} /> Finalizar
            </button>
          </div>
        ) : (
          <button className="record" onClick={() => sendRecord('START_RECORDING')}>
            <Radio size={16} /> Gravar interações na tela
          </button>
        )}

        <button
          className="record"
          onClick={captureScreenshot}
          style={{ marginTop: 6, background: '#1d2645' }}
          disabled={status === 'running'}
        >
          <Camera size={16} /> Capturar Tela
        </button>
      </section>

      {error && (
        <div
          style={{
            marginTop: 12,
            padding: 10,
            borderRadius: 8,
            background: '#4b1d28',
            color: '#ff9fb2',
            fontSize: 11,
            lineHeight: 1.4
          }}
        >
          {error}
        </div>
      )}

      {successInfo && (
        <div
          style={{
            marginTop: 12,
            padding: 10,
            borderRadius: 8,
            background: '#123d27',
            color: '#65f1a7',
            fontSize: 11,
            lineHeight: 1.4,
            display: 'flex',
            alignItems: 'center',
            gap: 7
          }}
        >
          <CheckCircle2 size={16} />
          {successInfo}
        </div>
      )}

      {/* SAVED AUTOMATIONS SECTION */}
      <section className="saved-section">
        <div className="saved-header">
          <span>Automações Salvas ({savedAutomations.length})</span>
          <button
            onClick={() => chrome.runtime.openOptionsPage()}
            style={{ border: 0, background: 'none', color: '#9dacff', cursor: 'pointer', fontSize: 10 }}
          >
            Gerenciar →
          </button>
        </div>

        {savedAutomations.length === 0 ? (
          <div style={{ textAlign: 'center', padding: '12px 0', color: '#7280a8', fontSize: 11 }}>
            Nenhuma automação gravada ainda. Clique em "Gravar interações" acima!
          </div>
        ) : (
          savedAutomations.slice(0, 4).map((auto) => (
            <div className="saved-item" key={auto.id}>
              <div className="saved-meta">
                <strong>{auto.name}</strong>
                <span>{auto.steps.length} passos</span>
              </div>
              <button
                className="btn-mini-play"
                disabled={runningAutoId === auto.id || Boolean(runProgress)}
                onClick={() => runSavedAutomation(auto)}
                title="Executar nesta aba"
              >
                <Play size={12} fill="currentColor" />
                {runningAutoId === auto.id ? '...' : 'Rodar'}
              </button>
            </div>
          ))
        )}
      </section>

      {/* STATUS CARD */}
      <section className="status-card">
        <div className="status-top">
          <span className="label">
            <Activity size={14} /> STATUS DE EXECUÇÃO
          </span>
          <span className={`pill ${status}`}>
            {recordingActive
              ? `${session.status === 'paused' ? 'Pausado' : 'Gravando'} · ${session.steps.length} ações`
              : STATUS_LABELS[status]}
          </span>
        </div>
        <div className="status-row">
          <Cpu size={16} />
          <span>Motor IA</span>
          <b>{modelLabel}</b>
          <Circle size={9} fill="currentColor" className="live" />
        </div>
        <div className="status-row">
          <ArrowUpRight size={16} />
          <span>Aba atual</span>
          <b className="truncate">{tab}</b>
        </div>
      </section>

      <footer>
        <span>v0.1.0 · Sem envio externo de dados</span>
        <button onClick={() => chrome.runtime.openOptionsPage()}>
          Abrir dashboard completo <ArrowUpRight size={13} />
        </button>
      </footer>
    </main>
  );
}

const root = document.getElementById('root');
if (root) createRoot(root).render(<App />);
