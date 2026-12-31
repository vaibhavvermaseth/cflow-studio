import React, { useEffect, useState } from 'react';
import { getLanguageSpec } from '../languages/registry';
import { LanguageId } from '../types';
import { Icon } from './Icon';

interface SaveFileModalProps {
  open: boolean;
  language: LanguageId;
  code: string;
  bridgeUrl?: string;
  initialPath?: string;
  onSaved: (savedPath: string) => void;
  onClose: () => void;
}

export const SaveFileModal: React.FC<SaveFileModalProps> = ({
  open,
  language,
  code,
  bridgeUrl,
  initialPath,
  onSaved,
  onClose,
}) => {
  const spec = getLanguageSpec(language);
  const [filePath, setFilePath] = useState(initialPath || `~/Documents/cflow-code/main${spec.ext}`);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setStatus(null);
    setError(null);
    if (initialPath) {
      setFilePath(initialPath);
    } else {
      const base = bridgeUrl ? bridgeUrl.replace(/\/+$/, '') : '';
      fetch(`${base}/api/fs/defaults`)
        .then((r) => r.json())
        .then((d) => {
          if (d?.suggestedDir) setFilePath(`${d.suggestedDir}/main${spec.ext}`);
        })
        .catch(() => {});
    }
  }, [open, spec.ext, bridgeUrl, initialPath]);

  if (!open) return null;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setStatus(null);
    try {
      const base = bridgeUrl ? bridgeUrl.replace(/\/+$/, '') : '';
      const res = await fetch(`${base}/api/fs/save`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filePath, content: code }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || `HTTP ${res.status}`);
      setStatus(`Saved ${data.bytes} bytes → ${data.savedPath}`);
      onSaved(data.savedPath);
      window.setTimeout(onClose, 550);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Save failed');
    } finally {
      setSaving(false);
    }
  };

  const handleBrowserDownload = () => {
    const blob = new Blob([code], { type: 'text/plain;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `program${spec.ext}`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card clay-panel" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2>Save {spec.label} File</h2>
          <button type="button" className="clay-icon-btn xs" onClick={onClose}>
            <Icon name="close" size={16} />
          </button>
        </div>
        <form className="modal-body" onSubmit={handleSave}>
          <label className="field-label">
            File Path (supports <code>~</code>, creates folders automatically)
            <input
              type="text"
              className="text-input"
              value={filePath}
              onChange={(e) => setFilePath(e.target.value)}
              placeholder="~/Documents/cflow-code/program.c"
              autoFocus
            />
          </label>

          {status && <div className="status-box ok">{status}</div>}
          {error && <div className="diag-item error"><Icon name="warning" size={14} /> {error}</div>}

          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
            <button type="button" className="clay-btn sm" onClick={handleBrowserDownload}>
              <Icon name="download" size={15} />
              <span>Download Copy</span>
            </button>
            <div style={{ display: 'flex', gap: 8 }}>
              <button type="button" className="clay-btn sm" onClick={onClose}>Cancel</button>
              <button type="submit" className="clay-btn sm primary" disabled={saving}>
                <Icon name="save" size={15} />
                <span>{saving ? 'Saving…' : 'Save File'}</span>
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
