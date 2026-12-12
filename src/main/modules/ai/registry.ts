import type { ModelSuggestion, RegistryEntry } from '@shared/types'

// Model Capability Registry. Qualitative facts about common Ollama model families, used when
// the provider does not report a capability itself. Live data from /api/show always wins.

export const MODEL_REGISTRY: RegistryEntry[] = [
  { pattern: 'qwen3-coder', label: 'Qwen3 Coder', kind: 'code', coding: 3, tools: true, vision: false, reasoning: false, contextWindow: 262144, notes: 'Strong agentic coding with native tool calling.' },
  { pattern: 'qwen2.5-coder', label: 'Qwen2.5 Coder', kind: 'code', coding: 3, tools: true, vision: false, reasoning: false, contextWindow: 32768, notes: 'Good default for Build mode. 7B and up recommended for tool use.' },
  { pattern: 'qwen3', label: 'Qwen3', kind: 'general', coding: 2, tools: true, vision: false, reasoning: true, contextWindow: 40960, notes: 'General model with thinking mode and tool calling.' },
  { pattern: 'qwen2.5vl', label: 'Qwen2.5 VL', kind: 'vision', coding: 1, tools: false, vision: true, reasoning: false, contextWindow: 125000, notes: 'Understands screenshots and images.' },
  { pattern: 'qwen2.5', label: 'Qwen2.5', kind: 'general', coding: 2, tools: true, vision: false, reasoning: false, contextWindow: 32768, notes: 'Reliable general model with tool calling.' },
  { pattern: 'deepseek-coder-v2', label: 'DeepSeek Coder V2', kind: 'code', coding: 3, tools: false, vision: false, reasoning: false, contextWindow: 163840, notes: 'Strong code model; no native tool calling, KAIIDE uses its JSON tool protocol.' },
  { pattern: 'deepseek-coder', label: 'DeepSeek Coder', kind: 'code', coding: 2, tools: false, vision: false, reasoning: false, contextWindow: 16384, notes: 'Older code model; JSON tool protocol only.' },
  { pattern: 'deepseek-r1', label: 'DeepSeek R1', kind: 'reasoning', coding: 2, tools: false, vision: false, reasoning: true, contextWindow: 131072, notes: 'Reasoning model, good for Plan and Review.' },
  { pattern: 'devstral', label: 'Devstral', kind: 'code', coding: 3, tools: true, vision: false, reasoning: false, contextWindow: 131072, notes: 'Agentic coding model from Mistral.' },
  { pattern: 'codestral', label: 'Codestral', kind: 'code', coding: 3, tools: false, vision: false, reasoning: false, contextWindow: 32768, notes: 'Code model; JSON tool protocol.' },
  { pattern: 'mistral-small', label: 'Mistral Small', kind: 'general', coding: 2, tools: true, vision: true, reasoning: false, contextWindow: 131072, notes: 'Tool calling and vision.' },
  { pattern: 'mistral', label: 'Mistral', kind: 'general', coding: 1, tools: true, vision: false, reasoning: false, contextWindow: 32768, notes: 'Small general model.' },
  { pattern: 'llama3.3', label: 'Llama 3.3', kind: 'general', coding: 2, tools: true, vision: false, reasoning: false, contextWindow: 131072, notes: '70B; needs a large GPU or lots of RAM.' },
  { pattern: 'llama3.2-vision', label: 'Llama 3.2 Vision', kind: 'vision', coding: 1, tools: false, vision: true, reasoning: false, contextWindow: 131072, notes: 'Image understanding.' },
  { pattern: 'llama3.2', label: 'Llama 3.2', kind: 'general', coding: 1, tools: true, vision: false, reasoning: false, contextWindow: 131072, notes: 'Small and fast; weak at multi-step coding.' },
  { pattern: 'llama3.1', label: 'Llama 3.1', kind: 'general', coding: 2, tools: true, vision: false, reasoning: false, contextWindow: 131072, notes: 'Good for Ask mode.' },
  { pattern: 'gpt-oss', label: 'gpt-oss', kind: 'reasoning', coding: 3, tools: true, vision: false, reasoning: true, contextWindow: 131072, notes: 'Open-weight reasoning model with tool calling.' },
  { pattern: 'gemma3', label: 'Gemma 3', kind: 'general', coding: 2, tools: false, vision: true, reasoning: false, contextWindow: 131072, notes: 'Vision capable; JSON tool protocol.' },
  { pattern: 'phi4', label: 'Phi-4', kind: 'general', coding: 2, tools: false, vision: false, reasoning: true, contextWindow: 16384, notes: 'Compact reasoning model.' },
  { pattern: 'nomic-embed-text', label: 'Nomic Embed', kind: 'embedding', coding: 0, tools: false, vision: false, reasoning: false, contextWindow: 8192, notes: 'Embeddings for the Phase 3 memory index.' },
  { pattern: 'mxbai-embed-large', label: 'mxbai Embed', kind: 'embedding', coding: 0, tools: false, vision: false, reasoning: false, contextWindow: 512, notes: 'Embeddings.' }
]

export function registryLookup(modelName: string): RegistryEntry | null {
  const name = modelName.toLowerCase()
  // Longest pattern first so "qwen2.5-coder" wins over "qwen2.5".
  const sorted = [...MODEL_REGISTRY].sort((a, b) => b.pattern.length - a.pattern.length)
  return sorted.find((e) => name.startsWith(e.pattern) || name.includes(`/${e.pattern}`)) ?? null
}

/** Pullable suggestions with approximate download sizes (Q4 quantisation). */
const SUGGESTIONS: { name: string; approxSizeGB: number }[] = [
  { name: 'qwen2.5-coder:7b', approxSizeGB: 4.7 },
  { name: 'qwen2.5-coder:14b', approxSizeGB: 9.0 },
  { name: 'qwen2.5-coder:32b', approxSizeGB: 20 },
  { name: 'qwen3:8b', approxSizeGB: 5.2 },
  { name: 'qwen3-coder:30b', approxSizeGB: 19 },
  { name: 'devstral:24b', approxSizeGB: 14 },
  { name: 'llama3.1:8b', approxSizeGB: 4.9 },
  { name: 'deepseek-r1:14b', approxSizeGB: 9.0 },
  { name: 'gpt-oss:20b', approxSizeGB: 14 },
  { name: 'llama3.2:3b', approxSizeGB: 2.0 },
  { name: 'nomic-embed-text', approxSizeGB: 0.27 }
]

/**
 * Rough fit check: a Q4 model needs about its file size plus ~20% for runtime and a modest
 * context. memoryBytes is VRAM when a GPU was measured, otherwise system RAM.
 */
export function suggestModels(memoryBytes: number, source: 'vram' | 'ram'): ModelSuggestion[] {
  const memGB = memoryBytes / 1024 ** 3
  return SUGGESTIONS.map((s) => {
    const entry = registryLookup(s.name)
    const need = s.approxSizeGB * 1.2 + 0.5
    const usable = source === 'ram' ? memGB * 0.7 : memGB
    const fit: ModelSuggestion['fit'] = need <= usable * 0.85 ? 'fits' : need <= usable ? 'tight' : 'too-large'
    const where = source === 'vram' ? 'GPU memory' : 'RAM'
    return {
      name: s.name,
      label: entry?.label ?? s.name,
      kind: entry?.kind ?? 'general',
      approxSizeGB: s.approxSizeGB,
      fit,
      reason:
        fit === 'fits'
          ? `Needs about ${need.toFixed(1)} GB; you have ${memGB.toFixed(1)} GB ${where}.`
          : fit === 'tight'
            ? `Needs about ${need.toFixed(1)} GB of ${memGB.toFixed(1)} GB ${where}; expect slow responses.`
            : `Needs about ${need.toFixed(1)} GB, more than the ${memGB.toFixed(1)} GB ${where} available.`
    }
  })
}
