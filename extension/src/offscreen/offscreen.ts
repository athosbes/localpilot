import { SmartActionPlanner } from '../ai/mock-engine.js';
import { LiteRTEngine } from '../ai/litert-engine.js';
import { requestLiteLLM } from '../ai/litellm.js';
import { storage } from '../storage/storage.js';
import { isRuntimeMessage } from '../shared/messages.js';
import { debug } from '../shared/debug.js';
import type { AutomationStep } from '../shared/types.js';

const defaultPlanner = new SmartActionPlanner();

chrome.runtime.onMessage.addListener((message: unknown, _sender, sendResponse) => {
  if (!isRuntimeMessage(message) || message.type !== 'OFFSCREEN_AI_PLAN_REQUEST') return;

  (async () => {
    try {
      const settings = await storage.getSettings();
      debug('LLM', `Planning request using provider: ${settings.provider}`);

      let plannedAction: AutomationStep | null = null;

      if (settings.provider === 'litert_gemma') {
        const engine = new LiteRTEngine(
          settings.litertConfig ?? { modelPath: 'models/gemma-2b-it.bin', maxTokens: 256, temperature: 0.2 }
        );
        await engine.initialize();
        plannedAction = await engine.plan(message.goal, message.context);
      } else if (settings.provider === 'litellm_api' && settings.liteLLM?.endpoint) {
        const result = await requestLiteLLM(settings.liteLLM, message.goal, message.context);
        if (result.type === 'action') {
          plannedAction = result.action;
        } else {
          // If remote LLM failed or returned non-action, fallback to local planner
          debug('LLM', `LiteLLM failed: ${result.type === 'error' ? result.message : 'no action'}; using fallback planner`);
          plannedAction = await defaultPlanner.plan(message.goal, message.context);
        }
      } else {
        // Smart Local Planner
        plannedAction = await defaultPlanner.plan(message.goal, message.context);
      }

      sendResponse({ type: 'AI_PLAN_RESPONSE', requestId: message.requestId, action: plannedAction });
    } catch (err: unknown) {
      debug('LLM', 'Offscreen planning exception; attempting smart planner fallback', err);
      try {
        const fallbackAction = await defaultPlanner.plan(message.goal, message.context);
        sendResponse({ type: 'AI_PLAN_RESPONSE', requestId: message.requestId, action: fallbackAction });
      } catch {
        sendResponse({ type: 'AI_PLAN_RESPONSE', requestId: message.requestId, action: null });
      }
    }
  })();

  return true;
});
