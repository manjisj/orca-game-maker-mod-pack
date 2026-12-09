// Actual-developer resolver (SCHEMAS.md 3.1, 3.3). The hosting provider is never the developer: an Antigravity-hosted claude-* model is anthropic.
// v3.1: the v3.0 slot helpers (normSlot, rungOf, planSlot, slotLabel) are removed with the ladder; cells carry their own model (V31_PLAN 5.1).
export function resolveDeveloper(modelId, overrides = {}) {
  if (overrides && Object.prototype.hasOwnProperty.call(overrides, modelId)) return overrides[modelId];
  if (/^claude-|^(opus|sonnet|haiku|fable)\b/.test(modelId)) return 'anthropic';
  if (/^gpt-|^o[0-9]|^codex-/.test(modelId)) return 'openai';
  if (/^gemini-/.test(modelId)) return 'google';
  if (/deepseek/i.test(modelId)) return 'deepseek';
  if (/^grok\b|grok-/i.test(modelId)) return 'xai';
  if (/^qwen/i.test(modelId)) return 'qwen';
  if (/^llama/i.test(modelId)) return 'meta';
  if (/^mistral/i.test(modelId)) return 'mistral';
  return 'unknown';
}
/** Developer of one effective cell ({model}); a cell without a model is unknown (overlaps every judge). */
export const devOfCell = (cfg, cell) => (cell && cell.model ? resolveDeveloper(cell.model, (cfg && cfg.developerOverrides) || {}) : 'unknown');
