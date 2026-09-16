import type { ActionResult, AIPlanResult, AutomationStep, PageContext } from '../shared/types.js';

export interface AIEngine {
  initialize(): Promise<void>;
  planAction(input: {
    goal: string;
    pageContext: PageContext;
    previousAction?: AutomationStep;
    previousResult?: ActionResult;
  }): Promise<AIPlanResult>;
  dispose(): Promise<void>;
}
