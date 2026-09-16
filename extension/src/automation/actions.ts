import type { AutomationStep } from '../shared/types.js';
const allowed = new Set(['navigate','click','fill','select','check','uncheck','scroll','wait','extract','screenshot','press_key','hover','go_back','go_forward','reload']);
export function validateStep(step: AutomationStep): boolean { return !!step && allowed.has(step.action) && typeof step.id === 'string' && (!step.selector || !step.selector.includes('javascript:')) && (step.retry ?? 0) <= 5 && (step.timeout ?? 30000) > 0; }
