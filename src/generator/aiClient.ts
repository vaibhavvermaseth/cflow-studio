import { AISettings, LanguageId } from '../types';

export interface AIGeneratedProblem {
  title: string;
  code: string;
  stdin: string;
  expectedTime: string;
  expectedSpace: string;
  teachingSummary: string;
}

export interface FreeAIPreset {
  id: string;
  label: string;
  badge: string;
  provider: AISettings['provider'];
  endpoint: string;
  model: string;
  keyUrl: string;
  note: string;
}

/**
 * Most generous permanent / free developer AI API tiers (BYOK — keys stay in localStorage only).
 */
export const FREE_AI_PRESETS: FreeAIPreset[] = [
  {
    id: 'gemini',
    label: 'Google Gemini',
    badge: 'Best Free + 1M Context',
    provider: 'gemini',
    endpoint: 'https://generativelanguage.googleapis.com/v1beta',
    model: 'gemini-2.5-flash',
    keyUrl: 'https://aistudio.google.com/apikey',
    note: 'No credit card required. Best for large programs & generous daily limits.',
  },
  {
    id: 'groq',
    label: 'Groq Cloud',
    badge: 'Fastest Free',
    provider: 'openai-compatible',
    endpoint: 'https://api.groq.com/openai/v1',
    model: 'llama-3.3-70b-versatile',
    keyUrl: 'https://console.groq.com/keys',
    note: 'Permanent free tier (~30 RPM, ~1,000 req/day). Ultra-fast LPU explanations.',
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    badge: 'Many :free Models',
    provider: 'openai-compatible',
    endpoint: 'https://openrouter.ai/api/v1',
    model: 'meta-llama/llama-3.3-70b-instruct:free',
    keyUrl: 'https://openrouter.ai/keys',
    note: 'One key accesses dozens of :free open-source models (~50 req/day free).',
  },
  {
    id: 'cerebras',
    label: 'Cerebras',
    badge: 'Ultra-Fast',
    provider: 'openai-compatible',
    endpoint: 'https://api.cerebras.ai/v1',
    model: 'llama-3.3-70b',
    keyUrl: 'https://cloud.cerebras.ai/',
    note: 'High-throughput OpenAI-compatible inference (trial/free tier limits apply).',
  },
];

const SYSTEM_PROMPT = `You are a C programming tutor. Convert the user's question into clean, beginner-friendly C99/C11 code that runs cleanly with small default inputs (so step-by-step visualization stays under ~120 steps, avoid scanf unless necessary—prefer initializing e.g. int n = 6;).
Respond ONLY with valid JSON matching this schema:
{
  "title": "Short title",
  "code": "#include <stdio.h>\\n...",
  "stdin": "",
  "expectedTime": "O(n)",
  "expectedSpace": "O(1)",
  "teachingSummary": "1-2 concise sentences explaining how it works and why the time/space complexity is what it is."
}`;

const EXPLAIN_PROMPT = `You are a friendly programming tutor explaining a single line of code to a beginner.
In 2 concise, crystal-clear sentences (plain English, no markdown fences), explain:
1. What this line or library call actually does right now.
2. How it affects the program's variables, memory, or control flow.`;

function extractJson(text: string): Record<string, unknown> | null {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = (fenced ? fenced[1] : text).trim();
  const first = candidate.indexOf('{');
  const last = candidate.lastIndexOf('}');
  if (first === -1 || last === -1 || last <= first) return null;
  try {
    return JSON.parse(candidate.slice(first, last + 1));
  } catch {
    return null;
  }
}

async function callLLM(systemPrompt: string, userPrompt: string, settings: AISettings): Promise<string> {
  if (!settings.apiKey.trim()) {
    throw new Error('Add a free AI API key (Gemini or Groq) in Settings first.');
  }

  if (settings.provider === 'gemini') {
    const model = settings.model.trim() || 'gemini-2.5-flash';
    const base = settings.endpoint.trim() || 'https://generativelanguage.googleapis.com/v1beta';
    const url = `${base.replace(/\/+$/, '')}/models/${model}:generateContent?key=${encodeURIComponent(settings.apiKey.trim())}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        system_instruction: { parts: [{ text: systemPrompt }] },
        contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
        generationConfig: { temperature: 0.2 },
      }),
    });
    if (!res.ok) {
      throw new Error(`Gemini API HTTP ${res.status}: ${(await res.text()).slice(0, 180)}`);
    }
    const data = await res.json();
    return data?.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
  }

  const base = settings.endpoint.trim() || 'https://api.groq.com/openai/v1';
  const url = `${base.replace(/\/+$/, '')}/chat/completions`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${settings.apiKey.trim()}`,
    },
    body: JSON.stringify({
      model: settings.model.trim() || 'llama-3.3-70b-versatile',
      temperature: 0.2,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
    }),
  });
  if (!res.ok) {
    throw new Error(`AI API HTTP ${res.status}: ${(await res.text()).slice(0, 180)}`);
  }
  const data = await res.json();
  return data?.choices?.[0]?.message?.content ?? '';
}

export async function generateWithAI(
  question: string,
  settings: AISettings
): Promise<AIGeneratedProblem> {
  const rawText = await callLLM(SYSTEM_PROMPT, question, settings);
  const parsed = extractJson(rawText);
  if (!parsed || typeof parsed.code !== 'string') {
    throw new Error('AI response did not return valid JSON with C code.');
  }

  return {
    title: typeof parsed.title === 'string' ? parsed.title : 'AI Generated C Program',
    code: parsed.code,
    stdin: typeof parsed.stdin === 'string' ? parsed.stdin : '',
    expectedTime: typeof parsed.expectedTime === 'string' ? parsed.expectedTime : 'See live analysis',
    expectedSpace: typeof parsed.expectedSpace === 'string' ? parsed.expectedSpace : 'See live analysis',
    teachingSummary:
      typeof parsed.teachingSummary === 'string'
        ? parsed.teachingSummary
        : 'Generated by your configured AI provider (Tier 2).',
  };
}

export async function explainStepWithAI(
  language: LanguageId,
  lineNum: number,
  lineText: string,
  varsSummary: string,
  fullCode: string,
  settings: AISettings
): Promise<string> {
  const snippet = fullCode.slice(0, 3500);
  const prompt = [
    `Language: ${language}`,
    `Active line (L${lineNum}): ${lineText}`,
    varsSummary ? `Current variables: ${varsSummary}` : '',
    `Program context:\n${snippet}`,
  ]
    .filter(Boolean)
    .join('\n');
  const reply = await callLLM(EXPLAIN_PROMPT, prompt, settings);
  return reply.trim() || 'Could not generate explanation.';
}
