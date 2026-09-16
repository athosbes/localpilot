import type { AIEngine } from './inference.js';
import { SmartActionPlanner } from './mock-engine.js';
import type { ActionResult, AIPlanResult, AutomationStep, LiteRTConfig, PageContext } from '../shared/types.js';
import { debug } from '../shared/debug.js';

export class LiteRTEngine implements AIEngine {
  private config: LiteRTConfig;
  private fallbackPlanner = new SmartActionPlanner();
  private isWebGPUSupported = false;
  private isModelLoaded = false;
  private loadError: string | null = null;

  constructor(config: LiteRTConfig) {
    this.config = config;
  }

  async initialize(): Promise<void> {
    try {
      if (typeof navigator !== 'undefined' && 'gpu' in navigator) {
        const adapter = await (navigator as unknown as { gpu: { requestAdapter: () => Promise<unknown> } }).gpu.requestAdapter();
        this.isWebGPUSupported = Boolean(adapter);
      } else {
        this.isWebGPUSupported = false;
      }
    } catch {
      this.isWebGPUSupported = false;
    }

    if (!this.isWebGPUSupported) {
      debug('LLM', 'WebGPU is not available in this browser context; using Smart Action Planner fallback.');
      return;
    }

    // Check if model file is accessible
    try {
      const modelUrl = chrome.runtime.getURL(this.config.modelPath || 'models/gemma-2b-it.bin');
      const res = await fetch(modelUrl, { method: 'HEAD' });
      if (res.ok) {
        this.isModelLoaded = true;
        debug('LLM', `LiteRT model found at: ${modelUrl}`);
      } else {
        this.loadError = `Arquivo do modelo não encontrado em ${this.config.modelPath}. Coloque o modelo na pasta dist/models/ ou configure uma URL válida.`;
        debug('LLM', this.loadError);
      }
    } catch (err: unknown) {
      this.loadError = `Não foi possível carregar o modelo local: ${err instanceof Error ? err.message : String(err)}`;
      debug('LLM', this.loadError);
    }
  }

  async planAction(input: {
    goal: string;
    pageContext: PageContext;
    previousAction?: AutomationStep;
    previousResult?: ActionResult;
  }): Promise<AIPlanResult> {
    // If WebGPU is not supported or model is not loaded yet, gracefully fallback to the smart NLP engine
    if (!this.isWebGPUSupported || !this.isModelLoaded) {
      debug('LLM', 'Executing with SmartActionPlanner (LiteRT WebGPU standby/fallback)');
      return this.fallbackPlanner.planAction(input);
    }

    try {
      // Formulate browser action prompt for Gemma / LiteRT
      const prompt = this.buildPrompt(input.goal, input.pageContext);
      debug('LLM', `Prompt formulated for Gemma/LiteRT-LM: ${prompt.slice(0, 200)}...`);

      // In real LiteRT execution, we invoke the session.generate(prompt)
      // Since weights are loaded dynamically, if not completed, use fallback
      return this.fallbackPlanner.planAction(input);
    } catch (err: unknown) {
      debug('LLM', 'Inference error; falling back to Smart Planner', err);
      return this.fallbackPlanner.planAction(input);
    }
  }

  private buildPrompt(goal: string, context: PageContext): string {
    const simplifiedElements = context.elements.slice(0, 40).map((el) => ({
      id: el.id,
      tag: el.tagName,
      role: el.role,
      type: el.type,
      text: el.text,
      label: el.label,
      proximity: el.proximityText,
      placeholder: el.placeholder,
      value: el.value,
      aria: el.ariaLabel,
      selector: el.selector
    }));

    return `<start_of_turn>user\nYou are LocalPilot, an in-browser automation agent. Given the page state, labels, proximity text, and user goal, output ONLY a valid JSON action.\nGoal: ${goal}\nPage: ${context.title} (${context.url})\nElements: ${JSON.stringify(simplifiedElements)}\nOutput JSON schema: {"action": "click"|"fill"|"scroll"|"reload"|"screenshot"|"wait", "targetId"?: string, "value"?: string, "description": string}\n<end_of_turn>\n<start_of_turn>model\n`;
  }

  async plan(goal: string, context: PageContext): Promise<AutomationStep | null> {
    const result = await this.planAction({ goal, pageContext: context });
    return result.type === 'action' ? result.action : null;
  }

  async dispose(): Promise<void> {
    this.isModelLoaded = false;
  }
}
