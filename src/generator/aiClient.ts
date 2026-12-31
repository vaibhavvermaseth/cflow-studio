import { AISettings, LanguageId } from '../types';
import { explainStepLocally } from './localExplainer';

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
  keyless?: boolean;
}

/**
 * Free developer AI tiers + keyless local Ollama option.
 * Keys stay ONLY in localStorage — never sent to any CFlow server.
 */
export const FREE_AI_PRESETS: FreeAIPreset[] = [
  {
    id: 'gemini',
    label: 'Google Gemini',
    badge: 'Auto-Updating Free',
    provider: 'gemini',
    endpoint: 'https://generativelanguage.googleapis.com/v1beta',
    model: 'gemini-flash-lite-latest',
    keyUrl: 'https://aistudio.google.com/apikey',
    note: 'No card needed. Supports both new AQ. and AIza keys with automatic model fallback.',
  },
  {
    id: 'groq',
    label: 'Groq Cloud',
    badge: 'Fastest Free',
    provider: 'openai-compatible',
    endpoint: 'https://api.groq.com/openai/v1',
    model: 'llama-3.3-70b-versatile',
    keyUrl: 'https://console.groq.com/keys',
    note: 'Permanent free tier (~30 RPM, ~1,000 req/day). Ultra-fast explanations.',
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    badge: 'Many :free Models',
    provider: 'openai-compatible',
    endpoint: 'https://openrouter.ai/api/v1',
    model: 'meta-llama/llama-3.3-70b-instruct:free',
    keyUrl: 'https://openrouter.ai/keys',
    note: 'One key accesses dozens of :free open-source models (~50 req/day).',
  },
  {
    id: 'ollama',
    label: 'Ollama (Local)',
    badge: 'No API Key!',
    provider: 'openai-compatible',
    endpoint: 'http://localhost:11434/v1',
    model: 'llama3.2',
    keyUrl: 'https://ollama.com/download',
    note: '100% free & offline on your laptop. No API key, no rate limits, total privacy.',
    keyless: true,
  },
];

const GEMINI_FALLBACK_MODELS = [
  'gemini-flash-lite-latest',
  'gemini-3.5-flash-lite',
  'gemini-flash-latest',
  'gemini-3.8-flash',
];

const GROQ_FALLBACK_MODELS = [
  'llama-3.3-70b-versatile',
  'llama-3.1-8b-instant',
];

const OPENROUTER_FALLBACK_MODELS = [
  'meta-llama/llama-3.3-70b-instruct:free',
  'google/gemma-3-27b-it:free',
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

function isLocalEndpoint(endpoint: string): boolean {
  try {
    const h = new URL(endpoint).hostname;
    return h === 'localhost' || h === '127.0.0.1' || h === '[::1]';
  } catch {
    return false;
  }
}

/**
 * Automatically upgrades retired Gemini model names and detects provider mismatch
 * from key prefix (AQ./AIza -> Gemini, gsk_ -> Groq, sk-or- -> OpenRouter).
 */
export function normalizeAISettings(settings: AISettings): AISettings {
  const key = (settings.apiKey ?? '').trim();
  let provider = settings.provider;
  let endpoint = (settings.endpoint ?? '').trim();
  let model = (settings.model ?? '').trim();

  if (key && !isLocalEndpoint(endpoint)) {
    if (key.startsWith('AQ.') || key.startsWith('AIza')) {
      provider = 'gemini';
      if (!endpoint.includes('generativelanguage.googleapis.com')) {
        endpoint = 'https://generativelanguage.googleapis.com/v1beta';
      }
    } else if (key.startsWith('gsk_')) {
      provider = 'openai-compatible';
      endpoint = 'https://api.groq.com/openai/v1';
      if (!model || model.startsWith('gemini-')) model = 'llama-3.3-70b-versatile';
    } else if (key.startsWith('sk-or-')) {
      provider = 'openai-compatible';
      endpoint = 'https://openrouter.ai/api/v1';
      if (!model || model.startsWith('gemini-')) model = 'meta-llama/llama-3.3-70b-instruct:free';
    } else if (key.startsWith('csk-')) {
      provider = 'openai-compatible';
      endpoint = 'https://api.cerebras.ai/v1';
      if (!model || model.startsWith('gemini-')) model = 'llama-3.3-70b';
    }
  }

  // Upgrade deprecated/retired Gemini model names automatically for all existing users
  if (
    provider === 'gemini' &&
    (!model || /^gemini-(1\.5|2\.0|2\.5)-flash(-lite)?$/.test(model))
  ) {
    model = 'gemini-flash-lite-latest';
  }

  return { provider, endpoint, model, apiKey: key };
}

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

function friendlyHttpError(providerLabel: string, status: number, rawBody: string): string {
  if (status === 401) return `${providerLabel} rejected the API key (401). Double-check that you copied the full key with no spaces.`;
  if (status === 403) return `${providerLabel} denied access (403). Check project permissions or generate a fresh free key.`;
  if (status === 404) return `${providerLabel} model not found (404). The model name may have retired — CFlow will auto-switch.`;
  if (status === 429) return `${providerLabel} free rate limit hit (429). Wait a few seconds or switch to Groq/Ollama.`;
  if (status === 503) return `${providerLabel} is temporarily busy (503). Retry in a moment.`;
  try {
    const parsed = JSON.parse(rawBody);
    const msg = parsed?.error?.message || parsed?.message;
    if (typeof msg === 'string') return `${providerLabel} HTTP ${status}: ${msg.slice(0, 140)}`;
  } catch {}
  return `${providerLabel} HTTP ${status}: ${rawBody.slice(0, 120)}`;
}

async function discoverGeminiFlashModels(base: string, apiKey: string): Promise<string[]> {
  try {
    const res = await fetch(`${base.replace(/\/+$/, '')}/models`, {
      headers: { 'x-goog-api-key': apiKey },
    });
    if (!res.ok) return [];
    const data = await res.json();
    const names: string[] = [];
    for (const m of data?.models ?? []) {
      const id = String(m?.name ?? '').replace(/^models\//, '');
      const methods: string[] = m?.supportedGenerationMethods ?? [];
      if (
        methods.includes('generateContent') &&
        id.includes('flash') &&
        !id.includes('tts') &&
        !id.includes('image') &&
        !id.includes('audio')
      ) {
        names.push(id);
      }
    }
    // Prefer lite/latest aliases first for highest free-tier quota & reliability
    names.sort((a, b) => {
      const score = (s: string) =>
        (s.includes('flash-lite-latest') ? 100 : 0) +
        (s.includes('flash-latest') ? 90 : 0) +
        (s.includes('flash-lite') ? 40 : 0) +
        (s.includes('3.') ? 20 : 0);
      return score(b) - score(a);
    });
    return names.slice(0, 4);
  } catch {
    return [];
  }
}

async function callGeminiWithFallback(
  systemPrompt: string,
  userPrompt: string,
  settings: AISettings
): Promise<{ text: string; modelUsed: string }> {
  const base = (settings.endpoint.trim() || 'https://generativelanguage.googleapis.com/v1beta').replace(/\/+$/, '');
  const apiKey = settings.apiKey.trim();
  const candidates = Array.from(new Set([settings.model.trim(), ...GEMINI_FALLBACK_MODELS].filter(Boolean)));
  let lastErr = '';
  let triedDiscovery = false;

  for (let i = 0; i < candidates.length; i++) {
    const model = candidates[i];
    const url = `${base}/models/${model}:generateContent`;
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        // Recommended header for BOTH new AQ. authorization keys and legacy AIza keys
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify({
        system_instruction: { parts: [{ text: systemPrompt }] },
        contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
        generationConfig: { temperature: 0.2 },
      }),
    });
    if (res.ok) {
      const data = await res.json();
      const text = data?.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
      return { text, modelUsed: model };
    }
    const rawBody = await res.text();
    lastErr = friendlyHttpError('Gemini', res.status, rawBody);

    // Retry next model only on model-retired (404), rate-limit (429), or high-demand spike (503)
    if (res.status === 404 || res.status === 429 || res.status === 503) {
      if (!triedDiscovery && i === candidates.length - 1) {
        triedDiscovery = true;
        const live = await discoverGeminiFlashModels(base, apiKey);
        for (const id of live) {
          if (!candidates.includes(id)) candidates.push(id);
        }
      }
      continue;
    }
    throw new Error(lastErr);
  }
  throw new Error(lastErr || 'No available Gemini model responded.');
}

async function callOpenAICompatibleWithFallback(
  systemPrompt: string,
  userPrompt: string,
  settings: AISettings
): Promise<{ text: string; modelUsed: string }> {
  const base = (settings.endpoint.trim() || 'https://api.groq.com/openai/v1').replace(/\/+$/, '');
  const local = isLocalEndpoint(base);
  const label = local
    ? 'Local AI (Ollama)'
    : base.includes('groq.com')
    ? 'Groq'
    : base.includes('openrouter.ai')
    ? 'OpenRouter'
    : 'AI API';

  const fallbacks = base.includes('groq.com')
    ? GROQ_FALLBACK_MODELS
    : base.includes('openrouter.ai')
    ? OPENROUTER_FALLBACK_MODELS
    : [];
  const candidates = Array.from(new Set([settings.model.trim(), ...fallbacks].filter(Boolean)));
  let lastErr = '';

  for (const model of candidates) {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (settings.apiKey.trim()) headers.Authorization = `Bearer ${settings.apiKey.trim()}`;
    const res = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model,
        temperature: 0.2,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
      }),
    });
    if (res.ok) {
      const data = await res.json();
      return { text: data?.choices?.[0]?.message?.content ?? '', modelUsed: model };
    }
    const rawBody = await res.text();
    lastErr = friendlyHttpError(label, res.status, rawBody);
    if (res.status === 404 || res.status === 429 || res.status === 503) continue;
    throw new Error(lastErr);
  }
  throw new Error(lastErr || `${label} did not respond.`);
}

async function callLLM(
  systemPrompt: string,
  userPrompt: string,
  rawSettings: AISettings
): Promise<{ text: string; modelUsed: string }> {
  const settings = normalizeAISettings(rawSettings);
  const local = isLocalEndpoint(settings.endpoint);
  if (!local && !settings.apiKey) {
    throw new Error('NO_KEY');
  }
  if (settings.provider === 'gemini') {
    return callGeminiWithFallback(systemPrompt, userPrompt, settings);
  }
  return callOpenAICompatibleWithFallback(systemPrompt, userPrompt, settings);
}

export async function testAIConnection(rawSettings: AISettings): Promise<{ ok: boolean; message: string; modelUsed?: string }> {
  try {
    const settings = normalizeAISettings(rawSettings);
    if (!isLocalEndpoint(settings.endpoint) && !settings.apiKey) {
      return { ok: false, message: 'No API key entered yet — CFlow will use the instant Local Explainer (or pick Ollama for local LLM).' };
    }
    const { modelUsed } = await callLLM('Reply with just OK.', 'Ping', settings);
    return { ok: true, message: `Connected using ${modelUsed}!`, modelUsed };
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : 'Connection failed.' };
  }
}

export async function generateWithAI(
  question: string,
  settings: AISettings
): Promise<AIGeneratedProblem> {
  const { text: rawText } = await callLLM(SYSTEM_PROMPT, question, settings);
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
  const local = isLocalEndpoint(settings.endpoint);
  if (!local && !settings.apiKey.trim()) {
    return `${explainStepLocally(language, lineNum, lineText, varsSummary)} (Instant Local Tutor — no API key needed.)`;
  }
  const snippet = fullCode.slice(0, 3500);
  const prompt = [
    `Language: ${language}`,
    `Active line (L${lineNum}): ${lineText}`,
    varsSummary ? `Current variables: ${varsSummary}` : '',
    `Program context:\n${snippet}`,
  ]
    .filter(Boolean)
    .join('\n');
  try {
    const { text } = await callLLM(EXPLAIN_PROMPT, prompt, settings);
    return text.trim() || explainStepLocally(language, lineNum, lineText, varsSummary);
  } catch (err) {
    const reason = err instanceof Error ? err.message : 'API error';
    return `${explainStepLocally(language, lineNum, lineText, varsSummary)} (Local fallback — ${reason})`;
  }
}
