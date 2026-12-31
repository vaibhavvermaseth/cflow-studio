import React, { useState } from 'react';
import { FREE_AI_PRESETS, testAIConnection } from '../generator/aiClient';
import { AppSettings, GCCBridgeStatus } from '../types';
import { Icon } from './Icon';

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  settings: AppSettings;
  onChange: (next: AppSettings) => void;
  gccStatus: GCCBridgeStatus;
  onRecheckGCC: () => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  onClose,
  settings,
  onChange,
  gccStatus,
  onRecheckGCC,
}) => {
  const [testState, setTestState] = useState<{ busy: boolean; ok?: boolean; msg?: string }>({ busy: false });

  if (!open) return null;

  const updateAI = (patch: Partial<AppSettings['ai']>) => {
    setTestState({ busy: false });
    onChange({ ...settings, ai: { ...settings.ai, ...patch } });
  };

  const handleTestKey = async () => {
    setTestState({ busy: true });
    const res = await testAIConnection(settings.ai);
    setTestState({ busy: false, ok: res.ok, msg: res.message });
    if (res.ok && res.modelUsed && res.modelUsed !== settings.ai.model) {
      onChange({ ...settings, ai: { ...settings.ai, model: res.modelUsed } });
    }
  };

  const activePreset =
    FREE_AI_PRESETS.find((p) => {
      try { return settings.ai.endpoint.includes(new URL(p.endpoint).hostname); } catch { return false; }
    }) ?? FREE_AI_PRESETS[0];

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card clay-panel setup-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header setup-header">
          <h2>Settings &amp; Free AI Backends</h2>
          <button type="button" className="clay-icon-btn sm" onClick={onClose}>
            <Icon name="close" size={18} />
          </button>
        </div>

        <div className="modal-body setup-body">
          <div className="settings-section">
            <div className="section-title">
              <Icon name="memory" size={17} />
              <span>Native Compilers &amp; Runtime Tracers</span>
            </div>
            <div className={`status-box ${gccStatus.available ? 'ok' : 'offline'}`}>
              <Icon name={gccStatus.available ? 'check_circle' : 'cloud_off'} size={20} filled />
              <div>
                <strong>{gccStatus.available ? 'Connected — Real Tracers Ready' : 'Browser Mode — Built-in Engine'}</strong>
                <div className="muted-sm">
                  {gccStatus.available
                    ? `${gccStatus.gccVersion || 'gcc'} · ${gccStatus.gdbVersion || 'no gdb'} · Python settrace & JS inspector`
                    : gccStatus.error || 'Use the Tauri 2 Desktop App or run `npm start` locally for real GDB/settrace.'}
                </div>
              </div>
              <button type="button" className="clay-btn sm" onClick={onRecheckGCC}>
                <Icon name="refresh" size={14} /> Check
              </button>
            </div>

            <label className="toggle-row">
              <input
                type="checkbox"
                checked={settings.preferGCC}
                onChange={(e) => onChange({ ...settings, preferGCC: e.target.checked })}
              />
              <span>Prefer real GCC + GDB / Python settrace / Node inspector when available</span>
            </label>

            <label className="field-label">
              Local Bridge URL (optional — empty uses Vite proxy)
              <input
                type="text"
                className="text-input"
                value={settings.bridgeUrl}
                onChange={(e) => onChange({ ...settings, bridgeUrl: e.target.value })}
                placeholder="http://127.0.0.1:4321"
              />
            </label>
          </div>

          <div className="settings-section">
            <div className="section-title">
              <Icon name="terminal" size={17} />
              <span>Program Input (stdin for scanf / cin / input)</span>
            </div>
            <textarea
              className="text-input area"
              rows={2}
              value={settings.stdin}
              onChange={(e) => onChange({ ...settings, stdin: e.target.value })}
              placeholder="Space or newline separated values, e.g. 5 10"
            />
          </div>

          <div className="settings-section">
            <div className="section-title">
              <Icon name="auto_awesome" size={17} />
              <span>Free AI Tutor (Explain Library Calls &amp; Complex Steps)</span>
            </div>
            <p className="muted-sm">
              Pick a generous <b>free-tier</b> provider (no credit card required on Gemini / Groq). Keys are
              stored <b>only in your browser&apos;s localStorage</b> — never sent to our servers.
            </p>

            <div className="ai-preset-grid">
              {FREE_AI_PRESETS.map((p) => {
                const selected = activePreset.id === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    className={`ai-preset-card ${selected ? 'active' : ''}`}
                    onClick={() =>
                      updateAI({
                        provider: p.provider,
                        endpoint: p.endpoint,
                        model: p.model,
                      })
                    }
                  >
                    <div className="ai-preset-top">
                      <strong>{p.label}</strong>
                      <span className="ai-preset-badge">{p.badge}</span>
                    </div>
                    <span className="ai-preset-note">{p.note}</span>
                  </button>
                );
              })}
            </div>

            <div className="field-grid">
              <label className="field-label">
                Model
                <input
                  type="text"
                  className="text-input"
                  value={settings.ai.model}
                  onChange={(e) => updateAI({ model: e.target.value })}
                />
              </label>
              <label className="field-label">
                API Endpoint
                <input
                  type="text"
                  className="text-input"
                  value={settings.ai.endpoint}
                  onChange={(e) => updateAI({ endpoint: e.target.value })}
                />
              </label>
            </div>

            <label className="field-label">
              {activePreset.keyless ? 'API Key (not required for Ollama!)' : `API Key (${activePreset.label})`}
              <div className="ai-key-row">
                <input
                  type="password"
                  className="text-input"
                  value={settings.ai.apiKey}
                  onChange={(e) => updateAI({ apiKey: e.target.value })}
                  placeholder={activePreset.keyless ? 'Leave blank — no key needed' : 'Paste your free API key (auto-detects provider)'}
                />
                <button
                  type="button"
                  className="clay-btn sm"
                  onClick={handleTestKey}
                  disabled={testState.busy}
                  style={{ whiteSpace: 'nowrap' }}
                >
                  <Icon name="check_circle" size={14} /> {testState.busy ? 'Testing…' : 'Test'}
                </button>
                <a
                  href={activePreset.keyUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="clay-btn sm"
                  style={{ whiteSpace: 'nowrap', textDecoration: 'none' }}
                >
                  <Icon name="open_in_new" size={14} /> {activePreset.keyless ? 'Get Ollama' : 'Get Free Key'}
                </a>
              </div>
            </label>
            {testState.msg && (
              <div className="muted-sm" style={{ color: testState.ok ? '#30d158' : '#ff453a', marginTop: 4 }}>
                {testState.msg}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
