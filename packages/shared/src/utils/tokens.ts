/**
 * Fast local token estimation using a character-based heuristic.
 * Accurate to ~±15%. Use model-specific counters when precision matters.
 */
export function estimateTokens(text: string): number {
  // Average English text: ~4 chars per token
  // Code tends to be slightly higher density: ~3.5 chars per token
  const isCodeHeavy = /[{};()[\]<>]/.test(text);
  const charsPerToken = isCodeHeavy ? 3.5 : 4;
  return Math.ceil(text.length / charsPerToken);
}

export function estimateCostUsd(tokens: number, costPer1k: number): number {
  return (tokens / 1000) * costPer1k;
}

export function formatTokenCount(tokens: number): string {
  if (tokens < 1000) return `${tokens}`;
  if (tokens < 1_000_000) return `${(tokens / 1000).toFixed(1)}k`;
  return `${(tokens / 1_000_000).toFixed(2)}M`;
}

export function formatCostUsd(usd: number): string {
  if (usd < 0.01) return `$${(usd * 100).toFixed(3)}¢`;
  return `$${usd.toFixed(4)}`;
}
