import { createRoot } from 'react-dom/client';
import { useEffect, useState } from 'react';
import {
  Bot,
  Clock3,
  FilePenLine,
  FolderKanban,
  Play,
  Plus,
  Settings,
  Trash2,
  Cpu,
  CheckCircle2,
  AlertCircle,
  Save,
  ArrowLeft,
  Sparkles,
  Repeat,
  Wand2,
  Copy,
  ArrowUp,
  ArrowDown,
  Download,
  Upload,
  Table2
} from 'lucide-react';
import { storage } from '../storage/storage.js';
import { generateUUID } from '../shared/uuid.js';
import type {
  ActionType,
  Automation,
  AutomationStep,
  ExecutionLog,
  LoopConfig,
  UserSettings
} from '../shared/types.js';
import { loopRows } from '../automation/loop.js';
import { composeAutomation, type ComposedAutomation } from '../automation/composer.js';
import { duplicateStep, moveStep } from '../automation/steps.js';
import { collectPlaceholders, reportVariables, withDetectedVariables } from '../automation/variables.js';
import { parseDataset } from '../automation/dataset.js';
import { collectSecretRequests, type SecretRequest } from '../automation/secrets.js';
import { SecretPrompt } from '../ui/SecretPrompt.js';
import { RunProgressBar } from '../ui/RunProgressBar.js';
import { useRunProgress } from '../ui/useRunProgress.js';
import {
  duplicateAutomation,
  exportAutomations,
  exportFilename,
  parseImport
} from '../automation/transfer.js';

const DATASET_EXAMPLE = [
  'cliente,centro_custo',
  'ACME,1001',
  'Globex,1002',
  'Initech,1003'
].join('\n');

const COMPOSE_EXAMPLE = [
  'Acessar https://portal.exemplo.com/pedidos',
  'Para cada cliente em [ACME, Globex, Initech]',
  'Preencher cliente com {{cliente}}',
  'Clicar em Buscar',
  'Aguardar 2 segundos',
  'Na linha do {{cliente}} clicar em Editar',
  'Tirar print da tela como pedido-{{cliente}}.png'
].join('\n');

/** Actions that act on the page as a whole rather than on one element. */
const TARGETLESS_ACTIONS: ActionType[] = ['wait', 'screenshot', 'reload', 'go_back', 'go_forward', 'navigate'];

const EMPTY_LOOP: LoopConfig = {
  enabled: false,
  variables: ['valor'],
  rows: [['']],
  continueOnError: false,
  restartEachIteration: true
};
import './options.css';

function OptionsApp() {
  const [items, setItems] = useState<Automation[]>([]);
  const [page, setPage] = useState<'Automations' | 'Compose' | 'Editor' | 'History' | 'Settings'>(
    'Automations'
  );
  const [composeText, setComposeText] = useState('');
  const [composed, setComposed] = useState<ComposedAutomation | null>(null);
  const [datasetText, setDatasetText] = useState('');
  const [datasetNote, setDatasetNote] = useState<string | null>(null);
  const [selectedAutomation, setSelectedAutomation] = useState<Automation | null>(null);
  const [logs, setLogs] = useState<ExecutionLog[]>([]);
  const [settings, setSettings] = useState<UserSettings | null>(null);
  const [webGPUSupported, setWebGPUSupported] = useState<boolean | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [executingId, setExecutingId] = useState<string | null>(null);
  const [pendingRun, setPendingRun] = useState<{ automation: Automation; requests: SecretRequest[] } | null>(
    null
  );
  const { progress: runProgress, stop: stopRun } = useRunProgress();

  const loadData = async () => {
    try {
      const [autos, allLogs, savedSettings] = await Promise.all([
        storage.listAutomations(),
        storage.listLogs(),
        storage.getSettings()
      ]);
      setItems(autos);
      setLogs(allLogs);
      setSettings(savedSettings);
    } catch {
      // Keep state resilient
    }
  };

  useEffect(() => {
    void loadData();

    // Check WebGPU availability
    if (typeof navigator !== 'undefined' && 'gpu' in navigator) {
      (navigator as unknown as { gpu: { requestAdapter: () => Promise<unknown> } }).gpu
        .requestAdapter()
        .then((adapter) => setWebGPUSupported(Boolean(adapter)))
        .catch(() => setWebGPUSupported(false));
    } else {
      setWebGPUSupported(false);
    }
  }, []);

  const notify = (type: 'success' | 'error', message: string) => {
    setFeedback({ type, message });
    setTimeout(() => setFeedback(null), 4000);
  };

  const create = async () => {
    const now = Date.now();
    const a: Automation = {
      id: generateUUID(),
      name: 'Nova Automação',
      goal: 'Descreva a automação aqui',
      startUrl: '',
      steps: [
        {
          id: generateUUID(),
          action: 'click',
          selector: 'button',
          description: 'Clique no botão principal'
        }
      ],
      variables: [],
      createdAt: now,
      updatedAt: now
    };
    await storage.saveAutomation(a);
    await loadData();
    setSelectedAutomation(a);
    setPage('Editor');
    notify('success', 'Nova automação criada! Edite os passos abaixo.');
  };

  const remove = async (id: string) => {
    await storage.deleteAutomation(id);
    if (selectedAutomation?.id === id) {
      setSelectedAutomation(null);
    }
    await loadData();
    notify('success', 'Automação excluída.');
  };

  /**
   * Protected fields are asked for right before the run and handed straight to the worker,
   * so the value exists in this page for as long as the dialog is open and nowhere else.
   */
  const runAutomation = (a: Automation) => {
    const requests = collectSecretRequests(a.steps, a.loop?.enabled ? a.loop.variables : []);
    if (requests.length > 0) {
      setPendingRun({ automation: a, requests });
      return;
    }
    void startRun(a);
  };

  const startRun = async (a: Automation, secrets?: Record<string, string>) => {
    setExecutingId(a.id);
    try {
      const response = (await chrome.runtime.sendMessage({
        type: 'RUN_AUTOMATION',
        requestId: generateUUID(),
        automationId: a.id,
        steps: a.steps,
        startUrl: a.startUrl,
        loop: a.loop,
        goal: a.name,
        secrets
      })) as { success?: boolean; error?: string; diagnostic?: string };

      if (response?.success) {
        notify('success', `Automação "${a.name}" executada com sucesso na aba ativa!`);
      } else if (response?.diagnostic === 'CANCELLED') {
        notify('success', `Execução de "${a.name}" interrompida. O histórico guarda o que já rodou.`);
      } else {
        notify('error', `Falha ao executar "${a.name}": ${response?.error || 'Erro desconhecido'}`);
      }
    } catch (err: unknown) {
      notify('error', `Erro de execução: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setExecutingId(null);
      void loadData();
    }
  };

  const saveEditedAutomation = async () => {
    if (!selectedAutomation) return;
    const updated: Automation = {
      ...selectedAutomation,
      updatedAt: Date.now()
    };
    await storage.saveAutomation(updated);
    setSelectedAutomation(updated);
    await loadData();
    notify('success', 'Alterações salvas com sucesso!');
  };

  const addStepToSelected = () => {
    if (!selectedAutomation) return;
    const newStep: AutomationStep = {
      id: generateUUID(),
      action: 'click',
      selector: '',
      description: 'Novo passo'
    };
    setSelectedAutomation({
      ...selectedAutomation,
      steps: [...selectedAutomation.steps, newStep]
    });
  };

  const removeStepFromSelected = (index: number) => {
    if (!selectedAutomation) return;
    const nextSteps = [...selectedAutomation.steps];
    nextSteps.splice(index, 1);
    setSelectedAutomation({
      ...selectedAutomation,
      steps: nextSteps
    });
  };

  const moveStepInSelected = (index: number, direction: -1 | 1) => {
    if (!selectedAutomation) return;
    setSelectedAutomation({ ...selectedAutomation, steps: moveStep(selectedAutomation.steps, index, direction) });
  };

  const duplicateStepInSelected = (index: number) => {
    if (!selectedAutomation) return;
    setSelectedAutomation({ ...selectedAutomation, steps: duplicateStep(selectedAutomation.steps, index) });
  };

  const updateStepInSelected = (index: number, patch: Partial<AutomationStep>) => {
    if (!selectedAutomation) return;
    const nextSteps = [...selectedAutomation.steps];
    nextSteps[index] = { ...nextSteps[index], ...patch };
    setSelectedAutomation({
      ...selectedAutomation,
      steps: nextSteps
    });
  };

  /** Switching action keeps a sensible default so the new fields are not born empty. */
  const changeStepAction = (index: number, action: ActionType) => {
    const patch: Partial<AutomationStep> = { action };
    if (action === 'wait' && !selectedAutomation?.steps[index]?.durationMs) patch.durationMs = 2000;
    if (action === 'screenshot' && !selectedAutomation?.steps[index]?.filename) patch.filename = 'captura.png';
    updateStepInSelected(index, patch);
  };

  const loop = selectedAutomation?.loop ?? EMPTY_LOOP;
  const loopRowCount = loopRows({ ...loop, enabled: true }).length;

  const updateLoop = (patch: Partial<LoopConfig>) => {
    if (!selectedAutomation) return;
    setSelectedAutomation({ ...selectedAutomation, loop: { ...loop, ...patch } });
  };

  const detectedVariables = selectedAutomation ? collectPlaceholders(selectedAutomation.steps) : [];
  const variableReport = selectedAutomation
    ? reportVariables(selectedAutomation.steps, selectedAutomation.loop)
    : { bound: [], missing: [], unused: [] };

  const createDetectedColumns = () => {
    if (!selectedAutomation) return;
    const next = withDetectedVariables(selectedAutomation.steps, selectedAutomation.loop);
    setSelectedAutomation({ ...selectedAutomation, loop: { ...next, enabled: true } });
    notify('success', `Colunas criadas: ${variableReport.missing.join(', ')}.`);
  };

  const applyDataset = () => {
    if (!selectedAutomation) return;

    const result = parseDataset(datasetText, {
      existing: selectedAutomation.loop,
      placeholders: collectPlaceholders(selectedAutomation.steps)
    });

    if (!result.loop) {
      setDatasetNote(null);
      notify('error', result.warnings[0] ?? 'Não consegui interpretar os dados.');
      return;
    }

    setSelectedAutomation({ ...selectedAutomation, loop: result.loop });
    setDatasetNote(
      [`Detectado: ${result.source}.`, ...result.warnings].join(' ')
    );
    notify('success', `${result.loop.rows.length} repetição(ões) criada(s).`);
  };

  const setLoopVariable = (col: number, name: string) =>
    updateLoop({ variables: loop.variables.map((v, i) => (i === col ? name : v)) });

  const setLoopCell = (row: number, col: number, value: string) =>
    updateLoop({
      rows: loop.rows.map((cells, i) => (i === row ? cells.map((cell, j) => (j === col ? value : cell)) : cells))
    });

  const addLoopColumn = () =>
    updateLoop({
      variables: [...loop.variables, `variavel${loop.variables.length + 1}`],
      rows: loop.rows.map((cells) => [...cells, ''])
    });

  const removeLoopColumn = () => {
    if (loop.variables.length <= 1) return;
    updateLoop({
      variables: loop.variables.slice(0, -1),
      rows: loop.rows.map((cells) => cells.slice(0, -1))
    });
  };

  const addLoopRow = () => updateLoop({ rows: [...loop.rows, loop.variables.map(() => '')] });

  const removeLoopRow = (index: number) =>
    updateLoop({ rows: loop.rows.length <= 1 ? [loop.variables.map(() => '')] : loop.rows.filter((_, i) => i !== index) });

  const duplicate = async (automation: Automation) => {
    const copy = duplicateAutomation(automation);
    await storage.saveAutomation(copy);
    await loadData();
    setSelectedAutomation(copy);
    setPage('Editor');
    notify('success', `"${copy.name}" criada a partir da original.`);
  };

  const downloadJson = (contents: string, filename: string) => {
    const url = URL.createObjectURL(new Blob([contents], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    // A detached anchor is not reliably clickable; put it in the document first
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const exportSome = (list: Automation[]) => {
    if (list.length === 0) return;
    downloadJson(exportAutomations(list), exportFilename(list));
    notify('success', `${list.length} automação(ões) exportada(s).`);
  };

  const importFromFile = async (file: File) => {
    const result = parseImport(await file.text());

    for (const automation of result.automations) {
      await storage.saveAutomation(automation);
    }
    await loadData();

    if (result.errors.length > 0) {
      notify('error', result.errors.slice(0, 2).join(' '));
      return;
    }
    notify(
      'success',
      `${result.automations.length} automação(ões) importada(s).` +
        (result.warnings.length > 0 ? ` ${result.warnings[0]}` : '')
    );
  };

  const runCompose = () => {
    const result = composeAutomation(composeText);
    setComposed(result);
    if (result.steps.length === 0) notify('error', result.warnings[0] ?? 'Nada pôde ser gerado.');
  };

  const saveComposed = async () => {
    if (!composed || composed.steps.length === 0) return;
    const now = Date.now();
    const automation: Automation = {
      id: generateUUID(),
      name: composed.name,
      goal: composed.goal,
      startUrl: composed.startUrl,
      steps: composed.steps,
      variables: [],
      loop: composed.loop,
      createdAt: now,
      updatedAt: now
    };

    await storage.saveAutomation(automation);
    await loadData();
    setSelectedAutomation(automation);
    setPage('Editor');
    notify('success', 'Automação criada. Revise os passos antes de executar.');
  };

  const saveSettingsHandler = async (newSettings: UserSettings) => {
    await storage.saveSettings(newSettings);
    setSettings(newSettings);
    notify('success', 'Configurações de IA salvas com sucesso!');
  };

  return (
    <div className="dash">
      <aside>
        <div className="dashbrand">
          <div className="logo">
            <Bot size={20} />
          </div>
          <span>LocalPilot</span>
        </div>

        <div className="nav">
          {[
            ['Automations', FolderKanban, 'Automações'],
            ['Compose', Wand2, 'Criar com IA'],
            ['Editor', FilePenLine, 'Editor'],
            ['History', Clock3, 'Histórico'],
            ['Settings', Settings, 'Configurações']
          ].map(([key, Icon, label]) => (
            <button
              className={page === key ? 'active' : ''}
              onClick={() => setPage(key as typeof page)}
              key={key as string}
            >
              <Icon size={17} />
              {label as string}
            </button>
          ))}
        </div>

        <div className="sidefoot">
          <span>MOTOR DE IA ATIVO</span>
          <b>
            <i style={{ background: settings?.provider === 'litert_gemma' ? '#6272f4' : '#56d2ab' }} />
            {settings?.provider === 'litert_gemma'
              ? 'LiteRT-LM / Gemma'
              : settings?.provider === 'litellm_api'
                ? 'Ollama / LiteLLM'
                : 'Smart Local NLP'}
          </b>
        </div>
      </aside>

      <main className="content">
        {runProgress && <RunProgressBar progress={runProgress} onStop={stopRun} />}
        {pendingRun && (
          <SecretPrompt
            automationName={pendingRun.automation.name}
            requests={pendingRun.requests}
            onCancel={() => setPendingRun(null)}
            onRun={(secrets) => {
              const { automation } = pendingRun;
              // Closing the dialog is what discards the values
              setPendingRun(null);
              void startRun(automation, secrets);
            }}
          />
        )}
        {feedback && (
          <div
            style={{
              padding: '12px 16px',
              borderRadius: 8,
              marginBottom: 20,
              display: 'flex',
              alignItems: 'center',
              gap: 10,
              background: feedback.type === 'success' ? '#113524' : '#4b1a26',
              color: feedback.type === 'success' ? '#7ef5b8' : '#ff9fb2',
              fontSize: 13,
              fontWeight: 600
            }}
          >
            {feedback.type === 'success' ? <CheckCircle2 size={18} /> : <AlertCircle size={18} />}
            {feedback.message}
          </div>
        )}

        {/* 1. AUTOMATIONS TAB */}
        {page === 'Automations' && (
          <>
            <header>
              <div>
                <span className="kicker">WORKSPACE / AUTOMAÇÕES</span>
                <h1>Automações Gravadas</h1>
              </div>
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                <input
                  type="file"
                  accept="application/json,.json"
                  style={{ display: 'none' }}
                  id="lp-import"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    // Reset first, so picking the same file twice still fires a change
                    e.target.value = '';
                    if (file) void importFromFile(file);
                  }}
                />
                <button
                  className="btn-secondary"
                  onClick={() => document.getElementById('lp-import')?.click()}
                  title="Importar automações de um arquivo .json"
                >
                  <Upload size={15} /> Importar
                </button>
                <button
                  className="btn-secondary"
                  onClick={() => exportSome(items)}
                  disabled={items.length === 0}
                  title="Baixar todas as automações como .json"
                >
                  <Download size={15} /> Exportar todas
                </button>
                <button className="primary" onClick={create}>
                  <Plus size={16} /> Nova Automação
                </button>
              </div>
            </header>

            <section className="grid">
              {items.length === 0 ? (
                <div className="empty">
                  <Bot size={36} />
                  <h2>Nenhuma automação salva ainda</h2>
                  <p>Grave ações no popup da extensão ou crie uma automação manual para começar.</p>
                  <button className="primary" onClick={create}>
                    <Plus size={16} /> Criar automação
                  </button>
                </div>
              ) : (
                items.map((a) => (
                  <article className="automation" key={a.id}>
                    <div className="card-top">
                      <div className="cardicon">
                        <Bot size={18} />
                      </div>
                      <div className="card-meta">
                        <h3>{a.name}</h3>
                        <p>{a.goal || 'Sem descrição'}</p>
                        <span>
                          {a.steps.length} passo{a.steps.length === 1 ? '' : 's'} · Atualizado:{' '}
                          {new Date(a.updatedAt).toLocaleDateString('pt-BR')}
                        </span>
                      </div>
                      <button className="btn-danger" onClick={() => remove(a.id)} title="Excluir">
                        <Trash2 size={16} />
                      </button>
                    </div>

                    <div className="card-actions">
                      <button
                        className="btn-run"
                        disabled={executingId === a.id || Boolean(runProgress)}
                        onClick={() => runAutomation(a)}
                      >
                        <Play size={14} fill="currentColor" />
                        {executingId === a.id ? 'Executando...' : 'Executar na aba'}
                      </button>
                      <button
                        className="btn-secondary"
                        onClick={() => {
                          setSelectedAutomation(a);
                          setPage('Editor');
                        }}
                      >
                        <FilePenLine size={14} />
                        Editar / Conferir
                      </button>
                      <button
                        className="btn-secondary"
                        onClick={() => duplicate(a)}
                        title="Criar uma cópia para partir dela"
                      >
                        <Copy size={14} /> Duplicar
                      </button>
                      <button
                        className="btn-secondary"
                        onClick={() => exportSome([a])}
                        title="Exportar esta automação"
                      >
                        <Download size={14} />
                      </button>
                    </div>
                  </article>
                ))
              )}
            </section>
          </>
        )}

        {/* 2. EDITOR TAB */}
        {page === 'Editor' && (
          <>
            <header>
              <div>
                <span className="kicker">WORKSPACE / EDITOR DE PASSOS</span>
                <h1>{selectedAutomation ? selectedAutomation.name : 'Editor de Automação'}</h1>
              </div>
              {selectedAutomation && (
                <div style={{ display: 'flex', gap: 10 }}>
                  <button className="btn-secondary" onClick={() => setPage('Automations')}>
                    <ArrowLeft size={16} /> Voltar
                  </button>
                  <button
                    className="btn-run"
                    disabled={Boolean(runProgress)}
                    onClick={() => runAutomation(selectedAutomation)}
                  >
                    <Play size={16} fill="currentColor" /> Testar na aba
                  </button>
                  <button className="primary" onClick={saveEditedAutomation}>
                    <Save size={16} /> Salvar Alterações
                  </button>
                </div>
              )}
            </header>

            {!selectedAutomation ? (
              <div className="panel" style={{ textAlign: 'center', padding: '60px 20px' }}>
                <Bot size={36} style={{ color: '#7a8bb8', marginBottom: 12 }} />
                <h3>Nenhuma automação selecionada para edição</h3>
                <p style={{ color: '#8897bd', marginBottom: 20 }}>
                  Escolha uma automação salva na aba "Automações" ou crie uma nova.
                </p>
                <button className="primary" style={{ margin: 'auto' }} onClick={create}>
                  <Plus size={16} /> Criar nova automação
                </button>
              </div>
            ) : (
              <div className="editor-box">
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
                  <div className="form-group">
                    <label>Nome da Automação</label>
                    <input
                      type="text"
                      value={selectedAutomation.name}
                      onChange={(e) =>
                        setSelectedAutomation({ ...selectedAutomation, name: e.target.value })
                      }
                      placeholder="Ex: Login no portal de compras"
                    />
                  </div>
                  <div className="form-group">
                    <label>Objetivo / Descrição</label>
                    <input
                      type="text"
                      value={selectedAutomation.goal}
                      onChange={(e) =>
                        setSelectedAutomation({ ...selectedAutomation, goal: e.target.value })
                      }
                      placeholder="Ex: Preenche credenciais e clica em Entrar"
                    />
                  </div>
                </div>

                <div className="form-group">
                  <label>URL inicial (abre uma aba nova ao testar)</label>
                  <input
                    type="text"
                    value={selectedAutomation.startUrl || ''}
                    onChange={(e) =>
                      setSelectedAutomation({ ...selectedAutomation, startUrl: e.target.value })
                    }
                    placeholder="https://portal.empresa.com/login"
                  />
                  <p className="hint">
                    Com a URL preenchida, <b>Testar</b> abre uma aba nova nesse endereço e executa lá. Sem
                    ela, a automação roda na última aba comum que você usou — o dashboard não pode ser
                    automatizado por ser uma página interna da extensão.
                  </p>
                </div>

                <div className="steps-container">
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      marginBottom: 14
                    }}
                  >
                    <h3 style={{ margin: 0, fontSize: 16 }}>
                      Passos da Automação ({selectedAutomation.steps.length})
                    </h3>
                    <button className="btn-secondary" onClick={addStepToSelected}>
                      <Plus size={15} /> Adicionar Passo
                    </button>
                  </div>

                  {selectedAutomation.steps.length === 0 ? (
                    <div style={{ textAlign: 'center', padding: '30px', color: '#8493b8' }}>
                      Nenhum passo gravado. Clique em "+ Adicionar Passo" para criar ações.
                    </div>
                  ) : (
                    selectedAutomation.steps.map((step, idx) => (
                      <div className="step-item" key={step.id || idx}>
                        <div className="step-row">
                          <span className="step-num">#{idx + 1}</span>
                          <select
                            className="step-action"
                            value={step.action}
                            onChange={(e) => changeStepAction(idx, e.target.value as ActionType)}
                          >
                            <option value="click">Clique (click)</option>
                            <option value="fill">Preencher (fill)</option>
                            <option value="scroll">Rolar (scroll)</option>
                            <option value="wait">Esperar (wait)</option>
                            <option value="screenshot">📸 Screenshot</option>
                            <option value="reload">Recarregar (reload)</option>
                            <option value="navigate">Navegar (navigate)</option>
                            <option value="hover">Hover</option>
                            <option value="press_key">Tecla (press_key)</option>
                            <option value="extract">Extrair (extract)</option>
                            <option value="select">Selecionar (select)</option>
                            <option value="check">Marcar (check)</option>
                            <option value="uncheck">Desmarcar (uncheck)</option>
                            <option value="go_back">Voltar (go_back)</option>
                            <option value="go_forward">Avançar (go_forward)</option>
                          </select>

                          <div className="step-fields">
                            {TARGETLESS_ACTIONS.includes(step.action) ? null : (
                              <>
                                <input
                                  type="text"
                                  value={step.selector || ''}
                                  onChange={(e) => updateStepInSelected(idx, { selector: e.target.value })}
                                  placeholder="Seletor CSS (ex: #login-btn)"
                                />
                                <input
                                  type="text"
                                  value={step.targetText || ''}
                                  onChange={(e) => updateStepInSelected(idx, { targetText: e.target.value })}
                                  placeholder="Texto do elemento (reserva)"
                                  title="Usado quando o seletor falha — casa pelo texto visível do botão ou link"
                                />
                              </>
                            )}

                            {step.action === 'fill' && (
                              <>
                                <input
                                  type={step.requiresSecret ? 'password' : 'text'}
                                  value={step.value || ''}
                                  onChange={(e) => updateStepInSelected(idx, { value: e.target.value })}
                                  placeholder={
                                    step.requiresSecret
                                      ? 'Valor secreto — ou {{variavel}}'
                                      : 'Valor a digitar (aceita {{variavel}})'
                                  }
                                />
                                {step.requiresSecret && (
                                  <span className="secret-note" title="A gravação não guarda senhas, tokens nem códigos de segurança.">
                                    🔒 Campo protegido: o valor não foi gravado. O que você digitar aqui fica
                                    salvo nesta máquina — prefira <code>{'{{variavel}}'}</code> e a tabela de
                                    repetições.
                                  </span>
                                )}
                              </>
                            )}
                            {step.action === 'scroll' && (
                              <select
                                value={step.value || 'down'}
                                onChange={(e) => updateStepInSelected(idx, { value: e.target.value })}
                              >
                                <option value="down">↓ Para baixo</option>
                                <option value="up">↑ Para cima</option>
                              </select>
                            )}
                            {step.action === 'navigate' && (
                              <input
                                type="text"
                                value={step.value || ''}
                                onChange={(e) => updateStepInSelected(idx, { value: e.target.value })}
                                placeholder="https://example.com"
                              />
                            )}
                            {step.action === 'press_key' && (
                              <input
                                type="text"
                                value={step.value || ''}
                                onChange={(e) => updateStepInSelected(idx, { value: e.target.value })}
                                placeholder="Ex: Enter, Tab, Escape"
                              />
                            )}
                            {step.action === 'select' && (
                              <input
                                type="text"
                                value={step.value || ''}
                                onChange={(e) => updateStepInSelected(idx, { value: e.target.value })}
                                placeholder="Valor da opção"
                              />
                            )}

                            {step.action === 'wait' && (
                              <label className="step-inline">
                                <input
                                  type="number"
                                  min={100}
                                  step={500}
                                  value={step.durationMs ?? 2000}
                                  onChange={(e) =>
                                    updateStepInSelected(idx, { durationMs: Number(e.target.value) || 2000 })
                                  }
                                />
                                ms ({((step.durationMs ?? 2000) / 1000).toFixed(1)}s)
                              </label>
                            )}

                            {step.action === 'screenshot' && (
                              <>
                                <input
                                  type="text"
                                  value={step.folder || ''}
                                  onChange={(e) => updateStepInSelected(idx, { folder: e.target.value })}
                                  placeholder="Pasta de destino (ex: relatorios/2026)"
                                  title="Subpasta dentro da pasta de Downloads do navegador"
                                />
                                <input
                                  type="text"
                                  value={step.filename || ''}
                                  onChange={(e) => updateStepInSelected(idx, { filename: e.target.value })}
                                  placeholder="Arquivo (ex: relatorio-{{cliente}}.png)"
                                />
                                <label className="step-inline">
                                  <input
                                    type="checkbox"
                                    checked={step.saveAs ?? false}
                                    onChange={(e) => updateStepInSelected(idx, { saveAs: e.target.checked })}
                                  />
                                  Perguntar onde salvar
                                </label>
                              </>
                            )}
                          </div>

                          <div className="step-tools">
                            <button
                              className="btn-icon"
                              onClick={() => moveStepInSelected(idx, -1)}
                              disabled={idx === 0}
                              title="Mover para cima"
                            >
                              <ArrowUp size={15} />
                            </button>
                            <button
                              className="btn-icon"
                              onClick={() => moveStepInSelected(idx, 1)}
                              disabled={idx === selectedAutomation.steps.length - 1}
                              title="Mover para baixo"
                            >
                              <ArrowDown size={15} />
                            </button>
                            <button
                              className="btn-icon"
                              onClick={() => duplicateStepInSelected(idx)}
                              title="Duplicar passo"
                            >
                              <Copy size={15} />
                            </button>
                            <button
                              className="btn-danger"
                              onClick={() => removeStepFromSelected(idx)}
                              title="Remover passo"
                            >
                              <Trash2 size={16} />
                            </button>
                          </div>
                        </div>

                        <div className="step-row step-row-secondary">
                          <input
                            className="step-desc"
                            type="text"
                            value={step.description || ''}
                            onChange={(e) => updateStepInSelected(idx, { description: e.target.value })}
                            placeholder="Descrição do passo (opcional)"
                          />
                          <label className="step-inline" title="Pausa aplicada depois que este passo roda">
                            Espera após
                            <input
                              type="number"
                              min={0}
                              step={250}
                              value={step.waitAfter ?? 0}
                              onChange={(e) =>
                                updateStepInSelected(idx, { waitAfter: Number(e.target.value) || undefined })
                              }
                            />
                            ms
                          </label>
                        </div>
                      </div>
                    ))
                  )}
                </div>

                {detectedVariables.length > 0 && (
                  <div className="var-strip">
                    <span className="var-strip-label">Variáveis usadas nos passos:</span>
                    {detectedVariables.map((name) => (
                      <code
                        key={name}
                        className={variableReport.missing.includes(name) ? 'var-chip var-chip-missing' : 'var-chip'}
                        title={
                          variableReport.missing.includes(name)
                            ? 'Nenhuma coluna do loop preenche esta variável'
                            : 'Preenchida por uma coluna do loop'
                        }
                      >
                        {`{{${name}}}`}
                      </code>
                    ))}
                    {variableReport.missing.length > 0 && (
                      <button className="btn-secondary" onClick={createDetectedColumns}>
                        <Plus size={14} /> Criar {variableReport.missing.length} coluna(s) no loop
                      </button>
                    )}
                  </div>
                )}

                <div className="loop-box">
                  <div className="loop-head">
                    <h3>
                      <Repeat size={16} /> Repetição (loop)
                      {loop.enabled && loopRowCount > 0 && (
                        <span style={{ color: '#7e8bb4', fontWeight: 500, fontSize: 12 }}>
                          · {loopRowCount} execuç{loopRowCount === 1 ? 'ão' : 'ões'} ×{' '}
                          {selectedAutomation.steps.length} passos
                        </span>
                      )}
                    </h3>
                    <label className="step-inline">
                      <input
                        type="checkbox"
                        checked={loop.enabled}
                        onChange={(e) => updateLoop({ enabled: e.target.checked })}
                      />
                      Repetir a automação para cada linha
                    </label>
                  </div>

                  {loop.enabled && (
                    <>
                      <div className="loop-scroll">
                        <table className="loop-table">
                          <thead>
                            <tr>
                              <th className="row-tools">#</th>
                              {loop.variables.map((name, col) => (
                                <th key={col}>
                                  <input
                                    type="text"
                                    value={name}
                                    onChange={(e) => setLoopVariable(col, e.target.value)}
                                    placeholder="nome_da_variavel"
                                  />
                                </th>
                              ))}
                              <th className="row-tools">
                                <button
                                  className="btn-secondary"
                                  onClick={addLoopColumn}
                                  title="Adicionar variável"
                                >
                                  <Plus size={14} />
                                </button>
                              </th>
                            </tr>
                          </thead>
                          <tbody>
                            {loop.rows.map((row, r) => (
                              <tr key={r}>
                                <td className="row-tools" style={{ color: '#6b7ba5', fontWeight: 700 }}>
                                  {r + 1}
                                </td>
                                {loop.variables.map((_, col) => (
                                  <td key={col}>
                                    <input
                                      type="text"
                                      value={row[col] ?? ''}
                                      onChange={(e) => setLoopCell(r, col, e.target.value)}
                                      placeholder="valor"
                                    />
                                  </td>
                                ))}
                                <td className="row-tools">
                                  <button
                                    className="btn-danger"
                                    onClick={() => removeLoopRow(r)}
                                    title="Remover linha"
                                  >
                                    <Trash2 size={14} />
                                  </button>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>

                      <div className="loop-actions">
                        <button className="btn-secondary" onClick={addLoopRow}>
                          <Plus size={14} /> Adicionar linha
                        </button>
                        <button
                          className="btn-secondary"
                          onClick={removeLoopColumn}
                          disabled={loop.variables.length <= 1}
                        >
                          Remover última variável
                        </button>
                        <label className="step-inline">
                          <input
                            type="checkbox"
                            checked={loop.continueOnError ?? false}
                            onChange={(e) => updateLoop({ continueOnError: e.target.checked })}
                          />
                          Continuar mesmo se uma iteração falhar
                        </label>
                        <label className="step-inline">
                          <input
                            type="checkbox"
                            checked={loop.restartEachIteration !== false}
                            onChange={(e) => updateLoop({ restartEachIteration: e.target.checked })}
                            disabled={!selectedAutomation.startUrl}
                          />
                          Voltar para a URL inicial a cada repetição
                        </label>
                      </div>

                      <div className="dataset-box">
                        <label className="dataset-label">
                          <Table2 size={15} /> Gerar as repetições a partir de dados
                        </label>
                        <textarea
                          rows={5}
                          value={datasetText}
                          onChange={(e) => setDatasetText(e.target.value)}
                          placeholder={DATASET_EXAMPLE}
                          spellCheck={false}
                        />
                        <div className="loop-actions">
                          <button className="btn-secondary" onClick={applyDataset}>
                            <Wand2 size={14} /> Gerar repetições
                          </button>
                          <button className="btn-secondary" onClick={() => setDatasetText(DATASET_EXAMPLE)}>
                            Usar o exemplo
                          </button>
                        </div>
                        {datasetNote && <p className="hint">{datasetNote}</p>}
                        <p className="hint">
                          Aceita JSON (<code>[{'{'}"cliente":"ACME"{'}'}]</code>), uma tabela colada da planilha, ou
                          linhas como <code>cliente = ACME, Globex</code>. Os dados substituem as linhas da tabela
                          acima; os interruptores do loop são mantidos. Para reaproveitar a automação com outro
                          conjunto, basta colar os novos dados — se os nomes das colunas não baterem com as
                          variáveis dos passos, o aviso diz quais.
                        </p>
                      </div>

                      <p className="hint">
                        Cada linha vira uma execução completa dos passos acima. Sem a URL inicial
                        preenchida, cada repetição começa na página onde a anterior parou. Use{' '}
                        <code>{'{{nome_da_variavel}}'}</code> no valor de um passo, no nome do arquivo ou na
                        pasta do screenshot para receber o valor daquela linha. Também existem{' '}
                        <code>{'{{iteracao}}'}</code> e <code>{'{{total}}'}</code>. Um screenshot sem
                        variável no nome recebe o número da iteração automaticamente, para não sobrescrever
                        os anteriores.
                      </p>
                    </>
                  )}
                </div>
              </div>
            )}
          </>
        )}

{/* 3. HISTORY TAB */}
        {page === 'History' && (
          <>
            <header>
              <div>
                <span className="kicker">WORKSPACE / AUDITORIA</span>
                <h1>Histórico de Execuções</h1>
              </div>
              {logs.length > 0 && (
                <button
                  className="btn-secondary"
                  onClick={async () => {
                    await chrome.storage.local.set({ executionLogs: [] });
                    await loadData();
                    notify('success', 'Histórico limpo.');
                  }}
                >
                  <Trash2 size={15} /> Limpar Histórico
                </button>
              )}
            </header>

            {logs.length === 0 ? (
              <div className="empty">
                <Clock3 size={36} />
                <h2>Nenhuma execução registrada</h2>
                <p>Quando você executar automações, o histórico de passos aparecerá aqui.</p>
              </div>
            ) : (
              logs.map((log) => (
                <div className="history-item" key={log.id}>
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 4 }}>
                      <span
                        className={`badge ${
                          log.status === 'completed'
                            ? 'badge-success'
                            : log.status === 'cancelled'
                              ? 'badge-warn'
                              : 'badge-error'
                        }`}
                      >
                        {log.status === 'completed'
                          ? 'Concluído'
                          : log.status === 'cancelled'
                            ? 'Interrompido'
                            : 'Falha'}
                      </span>
                      <strong style={{ fontSize: 15 }}>{log.goal}</strong>
                    </div>
                    <div style={{ color: '#8897bd', fontSize: 12 }}>
                      <span>URL: {log.currentUrl || 'N/A'}</span> ·{' '}
                      <span>{log.steps.length} passos executados</span> ·{' '}
                      <span>{new Date(log.startedAt).toLocaleString('pt-BR')}</span>
                    </div>
                    {log.error && (
                      <div style={{ color: '#ff859c', fontSize: 12, marginTop: 4 }}>
                        Erro: {log.error}
                      </div>
                    )}
                  </div>
                </div>
              ))
            )}
          </>
        )}

        {/* 5. COMPOSE TAB */}
        {page === 'Compose' && (
          <>
            <header>
              <div>
                <span className="kicker">WORKSPACE / CRIAR COM IA</span>
                <h1>Descrever e gerar</h1>
              </div>
              {composed && composed.steps.length > 0 && (
                <button className="primary" onClick={saveComposed}>
                  <Save size={16} /> Salvar automação
                </button>
              )}
            </header>

            <div className="panel">
              <div className="form-group">
                <label>Descreva o fluxo, uma ação por linha</label>
                <textarea
                  rows={9}
                  value={composeText}
                  onChange={(e) => setComposeText(e.target.value)}
                  placeholder={COMPOSE_EXAMPLE}
                  spellCheck={false}
                />
                <p className="hint">
                  Para repetir o fluxo, escreva uma linha como{' '}
                  <code>Para cada cliente em [ACME, Globex, Initech]</code> e use{' '}
                  <code>{'{{cliente}}'}</code> nos passos. Para acertar um item repetido, diga{' '}
                  <code>da primeira linha</code>, <code>o segundo botão Excluir</code> ou{' '}
                  <code>na linha do Globex</code>.
                </p>
              </div>

              <div className="loop-actions">
                <button className="primary" onClick={runCompose}>
                  <Wand2 size={16} /> Gerar passos
                </button>
                <button className="btn-secondary" onClick={() => setComposeText(COMPOSE_EXAMPLE)}>
                  Usar o exemplo
                </button>
                {composeText && (
                  <button
                    className="btn-secondary"
                    onClick={() => {
                      setComposeText('');
                      setComposed(null);
                    }}
                  >
                    Limpar
                  </button>
                )}
              </div>
            </div>

            {composed && (
              <div className="panel" style={{ marginTop: 18 }}>
                <h3 style={{ margin: '0 0 12px', fontSize: 16 }}>
                  Prévia · {composed.steps.length} passo{composed.steps.length === 1 ? '' : 's'}
                  {composed.loop?.enabled && ` × ${composed.loop.rows.length} repetições`}
                </h3>

                {composed.warnings.length > 0 && (
                  <div
                    style={{
                      background: '#3d2a12',
                      color: '#ffcf8f',
                      borderRadius: 8,
                      padding: '10px 14px',
                      fontSize: 12,
                      lineHeight: 1.6,
                      marginBottom: 14
                    }}
                  >
                    {composed.warnings.map((warning, i) => (
                      <div key={i}>⚠ {warning}</div>
                    ))}
                  </div>
                )}

                {composed.startUrl && (
                  <p className="hint" style={{ marginTop: 0, marginBottom: 12 }}>
                    URL inicial detectada: <code>{composed.startUrl}</code>
                  </p>
                )}

                {composed.loop?.enabled && (
                  <p className="hint" style={{ marginTop: 0, marginBottom: 12 }}>
                    Repetição por <code>{composed.loop.variables[0]}</code>:{' '}
                    {composed.loop.rows.map((row) => row[0]).join(', ')}
                  </p>
                )}

                {composed.steps.map((step, idx) => (
                  <div className="step-item" key={step.id}>
                    <div className="step-row">
                      <span className="step-num">#{idx + 1}</span>
                      <b style={{ color: '#a8cbf5', fontSize: 13, minWidth: 90 }}>{step.action}</b>
                      <span style={{ fontSize: 13, color: '#cfd8f6', flex: 1 }}>
                        {step.targetText ? `"${step.targetText}"` : step.value || step.filename || '—'}
                        {step.occurrence !== undefined && (
                          <em style={{ color: '#8897bd' }}>
                            {' '}
                            · {step.occurrence === -1 ? 'última ocorrência' : `ocorrência ${step.occurrence}`}
                          </em>
                        )}
                        {step.targetRowText && (
                          <em style={{ color: '#8897bd' }}> · linha “{step.targetRowText}”</em>
                        )}
                      </span>
                    </div>
                  </div>
                ))}

                {composed.steps.length > 0 && (
                  <div className="loop-actions">
                    <button className="primary" onClick={saveComposed}>
                      <Save size={16} /> Salvar e abrir no editor
                    </button>
                  </div>
                )}
              </div>
            )}
          </>
        )}

        {/* 4. SETTINGS TAB */}
        {page === 'Settings' && settings && (
          <>
            <header>
              <div>
                <span className="kicker">WORKSPACE / MOTOR DE INTELIGÊNCIA</span>
                <h1>Configurações de IA & Modelos</h1>
              </div>
              <button
                className="primary"
                onClick={() => settings && saveSettingsHandler(settings)}
              >
                <Save size={16} /> Salvar Configurações
              </button>
            </header>

            <div className="panel">
              <label style={{ display: 'block', fontWeight: 700, marginBottom: 12 }}>
                SELECIONE O PROVEDOR DE IA
              </label>

              <div className="provider-grid">
                {/* 1. Smart Local NLP */}
                <div
                  className={`provider-card ${settings.provider === 'smart_local' ? 'selected' : ''}`}
                  onClick={() => setSettings({ ...settings, provider: 'smart_local' })}
                >
                  <h4>
                    <Sparkles size={18} color="#56d2ab" /> Smart Local NLP (Recomendado)
                  </h4>
                  <p>
                    Execução instantânea sem necessidade de baixar arquivos de modelo pesados.
                    Interpreta linguagem natural em Português e Inglês com busca semântica de
                    elementos na tela.
                  </p>
                </div>

                {/* 2. LiteRT-LM / Gemma WebGPU */}
                <div
                  className={`provider-card ${settings.provider === 'litert_gemma' ? 'selected' : ''}`}
                  onClick={() => setSettings({ ...settings, provider: 'litert_gemma' })}
                >
                  <h4>
                    <Cpu size={18} color="#8f9dff" /> LiteRT-LM / Gemma (No Navegador)
                  </h4>
                  <p>
                    Roda o modelo Gemma (2B-IT / 270M) direto na GPU da sua máquina via WebGPU no
                    documento Offscreen. Privacidade absoluta sem sair do navegador.
                  </p>
                </div>

                {/* 3. Ollama / LiteLLM Server */}
                <div
                  className={`provider-card ${settings.provider === 'litellm_api' ? 'selected' : ''}`}
                  onClick={() => setSettings({ ...settings, provider: 'litellm_api' })}
                >
                  <h4>
                    <Bot size={18} color="#f59e0b" /> Servidor Local / Ollama / LiteLLM
                  </h4>
                  <p>
                    Conecte a um servidor Ollama local (ex: localhost:11434) ou proxy compatível com
                    OpenAI para rodar modelos maiores como Gemma 2, Llama 3 ou Qwen.
                  </p>
                </div>
              </div>

              {/* Provider details */}
              {settings.provider === 'litert_gemma' && (
                <div style={{ background: '#0b1020', padding: 20, borderRadius: 10, marginTop: 16 }}>
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      marginBottom: 16,
                      fontSize: 13
                    }}
                  >
                    <span>Status do WebGPU no seu navegador:</span>
                    <span
                      style={{
                        padding: '3px 8px',
                        borderRadius: 6,
                        fontWeight: 700,
                        background: webGPUSupported ? '#123d27' : '#481622',
                        color: webGPUSupported ? '#52e396' : '#ff859c'
                      }}
                    >
                      {webGPUSupported ? '🟢 WebGPU Disponível' : '🔴 WebGPU Não Detectado'}
                    </span>
                  </div>

                  <div className="form-group">
                    <label>Caminho do Arquivo de Modelo (em dist/ ou URL Web)</label>
                    <input
                      type="text"
                      value={settings.litertConfig?.modelPath || 'models/gemma-2b-it.bin'}
                      onChange={(e) =>
                        setSettings({
                          ...settings,
                          litertConfig: {
                            modelPath: e.target.value,
                            maxTokens: settings.litertConfig?.maxTokens ?? 256,
                            temperature: settings.litertConfig?.temperature ?? 0.2
                          }
                        })
                      }
                      placeholder="Ex: models/gemma-2b-it.bin"
                    />
                    <small style={{ color: '#7e8bb4', marginTop: 4, display: 'block' }}>
                      Você pode colocar o modelo binário (.bin ou .litert) dentro da pasta{' '}
                      <code>extension/public/models/</code>. Ele será copiado para <code>dist/models/</code> no build.
                    </small>
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14 }}>
                    <div className="form-group">
                      <label>Máximo de Tokens de Saída</label>
                      <input
                        type="number"
                        value={settings.litertConfig?.maxTokens || 256}
                        onChange={(e) =>
                          setSettings({
                            ...settings,
                            litertConfig: {
                              modelPath: settings.litertConfig?.modelPath || 'models/gemma-2b-it.bin',
                              maxTokens: Number(e.target.value) || 256,
                              temperature: settings.litertConfig?.temperature ?? 0.2
                            }
                          })
                        }
                      />
                    </div>
                    <div className="form-group">
                      <label>Temperatura</label>
                      <input
                        type="number"
                        step="0.1"
                        min="0"
                        max="1"
                        value={settings.litertConfig?.temperature ?? 0.2}
                        onChange={(e) =>
                          setSettings({
                            ...settings,
                            litertConfig: {
                              modelPath: settings.litertConfig?.modelPath || 'models/gemma-2b-it.bin',
                              maxTokens: settings.litertConfig?.maxTokens ?? 256,
                              temperature: Number(e.target.value) || 0.2
                            }
                          })
                        }
                      />
                    </div>
                  </div>
                </div>
              )}

              {settings.provider === 'litellm_api' && (
                <div style={{ background: '#0b1020', padding: 20, borderRadius: 10, marginTop: 16 }}>
                  <div className="form-group">
                    <label>URL do Endpoint (Ollama / LiteLLM / OpenAI)</label>
                    <input
                      type="text"
                      value={settings.liteLLM?.endpoint || 'http://localhost:11434/v1/chat/completions'}
                      onChange={(e) =>
                        setSettings({
                          ...settings,
                          liteLLM: {
                            endpoint: e.target.value,
                            apiKey: settings.liteLLM?.apiKey || '',
                            model: settings.liteLLM?.model || 'gemma2:2b'
                          }
                        })
                      }
                      placeholder="http://localhost:11434/v1/chat/completions"
                    />
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14 }}>
                    <div className="form-group">
                      <label>Nome do Modelo (ex: gemma2:2b, llama3.2)</label>
                      <input
                        type="text"
                        value={settings.liteLLM?.model || 'gemma2:2b'}
                        onChange={(e) =>
                          setSettings({
                            ...settings,
                            liteLLM: {
                              endpoint: settings.liteLLM?.endpoint || 'http://localhost:11434/v1/chat/completions',
                              apiKey: settings.liteLLM?.apiKey || '',
                              model: e.target.value
                            }
                          })
                        }
                        placeholder="gemma2:2b"
                      />
                    </div>
                    <div className="form-group">
                      <label>Chave de API (Opcional para Ollama local)</label>
                      <input
                        type="password"
                        value={settings.liteLLM?.apiKey || ''}
                        onChange={(e) =>
                          setSettings({
                            ...settings,
                            liteLLM: {
                              endpoint: settings.liteLLM?.endpoint || 'http://localhost:11434/v1/chat/completions',
                              apiKey: e.target.value,
                              model: settings.liteLLM?.model || 'gemma2:2b'
                            }
                          })
                        }
                        placeholder="Deixe em branco para Ollama local"
                      />
                    </div>
                  </div>
                </div>
              )}
            </div>
          </>
        )}
      </main>
    </div>
  );
}

const root = document.getElementById('root');
if (root) createRoot(root).render(<OptionsApp />);
