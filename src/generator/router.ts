import { AISettings, GenerationResult } from '../types';
import { generateWithAI } from './aiClient';
import { matchOfflineProblem } from './problemBank';

/** Detects if the user pasted raw C code directly (Tier 3) */
export function looksLikeCCode(input: string): boolean {
  const s = input.trim();
  if (/#include\s*</.test(s)) return true;
  if (/\bint\s+main\s*\(/.test(s)) return true;
  if (/\bvoid\s+\w+\s*\(/.test(s) && s.includes('{') && s.includes('}')) return true;
  if (/\bprintf\s*\(/.test(s) && s.includes(';')) return true;
  return false;
}

/**
 * Smart 3-tier router:
 *   Tier 3 -> Direct C code pasted by user
 *   Tier 1 -> Offline curated bank (instant, zero API cost, pre-verified Big-O)
 *   Tier 2 -> Optional BYOK AI API (for unseen natural-language questions)
 */
export async function resolveQuestionToC(
  input: string,
  aiSettings: AISettings
): Promise<GenerationResult> {
  const trimmed = input.trim();
  if (!trimmed) {
    return {
      tier: 'tier1-bank',
      tierLabel: 'Tier 1 • Offline Bank',
      title: 'Empty Query',
      code: '',
      stdin: '',
      error: 'Enter a C question (e.g. "write a program to print fibonacci") or paste C code directly.',
    };
  }

  // Tier 3: Raw C code pasted directly
  if (looksLikeCCode(trimmed)) {
    return {
      tier: 'tier3-direct',
      tierLabel: 'Tier 3 • Direct C Code',
      title: 'Custom C Code',
      code: trimmed,
      stdin: '',
      teachingSummary: 'Loaded your C code directly for flowcharting, live simulation, and Big-O analysis.',
    };
  }

  // Tier 1: Offline curated problem bank
  const bankMatch = matchOfflineProblem(trimmed);
  if (bankMatch) {
    return {
      tier: 'tier1-bank',
      tierLabel: 'Tier 1 • Offline Bank',
      title: bankMatch.title,
      code: bankMatch.code,
      stdin: bankMatch.defaultStdin,
      problemId: bankMatch.id,
      expectedTime: bankMatch.expectedTime,
      expectedSpace: bankMatch.expectedSpace,
      teachingSummary: bankMatch.teachingSummary,
      comparePairId: bankMatch.comparePairId,
    };
  }

  // Tier 2: AI provider (BYOK) for unseen natural-language questions
  if (aiSettings.apiKey.trim()) {
    try {
      const ai = await generateWithAI(trimmed, aiSettings);
      return {
        tier: 'tier2-ai',
        tierLabel: `Tier 2 • AI (${aiSettings.provider === 'gemini' ? 'Gemini' : 'OpenAI-compatible'})`,
        title: ai.title,
        code: ai.code,
        stdin: ai.stdin,
        expectedTime: ai.expectedTime,
        expectedSpace: ai.expectedSpace,
        teachingSummary: ai.teachingSummary,
      };
    } catch (err) {
      return {
        tier: 'tier2-ai',
        tierLabel: 'Tier 2 • AI Error',
        title: 'AI Generation Failed',
        code: '',
        stdin: '',
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  return {
    tier: 'tier2-ai',
    tierLabel: 'Tier 2 • AI Key Needed',
    title: 'Custom Question',
    code: '',
    stdin: '',
    warning:
      'No exact offline match found in the Tier 1 bank. Add an optional AI API key in Settings (Tier 2) to generate arbitrary C problems, pick a quick chip below, or paste your own C code directly (Tier 3).',
  };
}
