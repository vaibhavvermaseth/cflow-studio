import React from 'react';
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
  if (!open) return null;

  const updateAI = (patch: Partial<AppSettings['ai']>) =>
    onChange({ ...settings, ai: { ...settings.ai, ...patch } });

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card clay-surface" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2>Settings &amp; Backends</h2>
          <button type="button" className="clay-icon-btn sm" onClick={onClose}>
            <Icon name="close" size={18} />
          </button>
        </div>

        <div className="modal-body">
          <div className="settings-section">
            <div className="section-title">
              <Icon name="memory" size={17} />
              <span>GCC + GDB Desktop Backend</span>
            </div>
            <div className={`status-box ${gccStatus.available ? 'ok' : 'offline'}`}>
              <Icon name={gccStatus.available ? 'check_circle' : 'cloud_off'} size={20} filled />
              <div>
                <strong>{gccStatus.available ? 'Connected — Real GCC Ready' : 'Offline — Built-in C99 Engine'}</strong>
                <div className="muted-sm">
                  {gccStatus.available
                    ? `${gccStatus.gccVersion || 'gcc'} · ${gccStatus.gdbVersion || 'no gdb'}`
                    : gccStatus.error || 'Run `npm run bridge` on desktop to enable GCC + GDB.'}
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
              <span>Prefer real GCC + GDB when desktop bridge is reachable</span>
            </label>

            <label className="field-label">
              Bridge URL (empty uses Vite proxy <code>/api/gcc</code>)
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
              <span>Program Input (stdin for scanf)</span>
            </div>
            <textarea
              className="text-input area"
              rows={2}
              value={settings.stdin}
              onChange={(e) => onChange({ ...settings, stdin: e.target.value })}
              placeholder="Space or newline separated numbers, e.g. 5 10"
            />
          </div>

          <div className="settings-section">
            <div className="section-title">
              <Icon name="tune" size={17} />
              <span>Tier 2 — Optional AI Generator (BYOK)</span>
            </div>
            <p className="muted-sm">
              Used only when a question isn&apos;t in the Tier 1 offline bank and isn&apos;t raw C code (Tier 3).
              Keys stay in your browser&apos;s <code>localStorage</code> only.
            </p>
            <div className="field-grid">
              <label className="field-label">
                Provider
                <select
                  className="text-input"
                  value={settings.ai.provider}
                  onChange={(e) =>
                    updateAI({
                      provider: e.target.value as AppSettings['ai']['provider'],
                      endpoint:
                        e.target.value === 'gemini'
                          ? 'https://generativelanguage.googleapis.com/v1beta'
                          : 'https://api.openai.com/v1',
                      model: e.target.value === 'gemini' ? 'gemini-2.0-flash' : 'gpt-4o-mini',
                    })
                  }
                >
                  <option value="gemini">Google Gemini</option>
                  <option value="openai-compatible">OpenAI-compatible</option>
                </select>
              </label>
              <label className="field-label">
                Model
                <input
                  type="text"
                  className="text-input"
                  value={settings.ai.model}
                  onChange={(e) => updateAI({ model: e.target.value })}
                />
              </label>
            </div>
            <label className="field-label">
              API Endpoint
              <input
                type="text"
                className="text-input"
                value={settings.ai.endpoint}
                onChange={(e) => updateAI({ endpoint: e.target.value })}
              />
            </label>
            <label className="field-label">
              API Key
              <input
                type="password"
                className="text-input"
                value={settings.ai.apiKey}
                onChange={(e) => updateAI({ apiKey: e.target.value })}
                placeholder="Paste your API key (optional)"
              />
            </label>
          </div>
        </div>
      </div>
    </div>
  );
};
