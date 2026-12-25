import type { AssistId, AssistSpec } from './types';

const DYNAMIC_ASSIST_SPECS = new Map<string, AssistSpec>();

export function registerDynamicAssistData(id: AssistId, spec: AssistSpec): void {
  DYNAMIC_ASSIST_SPECS.set(id, spec);
}

export function unregisterDynamicAssistData(id: AssistId): void {
  DYNAMIC_ASSIST_SPECS.delete(id);
}

export function getAssistSpec(id: AssistId): AssistSpec {
  return DYNAMIC_ASSIST_SPECS.get(id)!;
}
