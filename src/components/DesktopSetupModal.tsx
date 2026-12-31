import React, { useState } from 'react';
import { Icon } from './Icon';

interface DesktopSetupModalProps {
  onClose: () => void;
  onRetryConnection: () => void;
}

type OsTab = 'windows' | 'macos' | 'linux';

const INSTALL_SNIPPETS: Record<OsTab, { title: string; cmd: string; runCmd: string; note: string }> = {
  windows: {
    title: 'Windows 10 / 11 (PowerShell)',
    cmd: 'winget install -e --id Python.Python.3.12',
    runCmd: 'npm install && npm start',
    note: 'After installing Python (check "Add Python to PATH"), optionally install MinGW-w64 (or WSL Ubuntu) for native GCC/G++/GDB.',
  },
  macos: {
    title: 'macOS (Terminal + Homebrew)',
    cmd: 'brew install python node gcc',
    runCmd: 'npm install && npm start',
    note: 'Or install Xcode Command Line Tools with: xcode-select --install',
  },
  linux: {
    title: 'Linux (Ubuntu / Debian)',
    cmd: 'sudo apt update && sudo apt install -y python3 gcc g++ gdb nodejs npm',
    runCmd: 'npm install && npm start',
    note: 'Fedora: sudo dnf install python3 gcc g++ gdb nodejs npm',
  },
};

function detectDefaultOs(): OsTab {
  if (typeof navigator === 'undefined') return 'windows';
  const ua = navigator.userAgent.toLowerCase();
  if (ua.includes('mac')) return 'macos';
  if (ua.includes('linux') && !ua.includes('android')) return 'linux';
  return 'windows';
}

export const DesktopSetupModal: React.FC<DesktopSetupModalProps> = ({
  onClose,
  onRetryConnection,
}) => {
  const [osTab, setOsTab] = useState<OsTab>(detectDefaultOs);
  const [copied, setCopied] = useState<string>('');
  const info = INSTALL_SNIPPETS[osTab];

  const copyText = (key: string, text: string) => {
    navigator.clipboard?.writeText(text).then(() => {
      setCopied(key);
      window.setTimeout(() => setCopied(''), 1600);
    }).catch(() => {});
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="OS Terminal & Python Setup Guide">
      <div className="clay-panel modal-card setup-modal">
        <div className="modal-head">
          <div className="modal-title-row">
            <Icon name="terminal" size={18} />
            <h3>OS Terminal &amp; Python Setup Guide</h3>
          </div>
          <button type="button" className="clay-icon-btn xs" onClick={onClose} aria-label="Close">
            <Icon name="close" size={15} />
          </button>
        </div>

        <div className="setup-banner">
          <Icon name="info" size={16} />
          <div>
            <strong>Why can&apos;t the website install Python automatically?</strong>
            <p>
              Modern browsers strictly block websites from installing software or opening your PC&apos;s real
              terminal for security. In <b>Browser Mode</b>, you can already run code, pass input, and use
              the interactive terminal with <b>zero setup</b> — and JavaScript runs natively inside a sandboxed
              Web Worker.
            </p>
          </div>
        </div>

        <p className="setup-sub">
          To unlock a real local shell (PowerShell / Bash), native <code>gcc</code>, <code>g++</code>,{' '}
          <code>gdb</code>, <code>python3</code>, and <code>java</code> for huge programs:
        </p>

        <div className="setup-os-tabs" role="tablist">
          {(['windows', 'macos', 'linux'] as OsTab[]).map((tab) => (
            <button
              key={tab}
              type="button"
              role="tab"
              aria-selected={osTab === tab}
              className={`clay-btn xs ${osTab === tab ? 'primary' : ''}`}
              onClick={() => setOsTab(tab)}
            >
              {tab === 'windows' ? 'Windows' : tab === 'macos' ? 'macOS' : 'Linux'}
            </button>
          ))}
        </div>

        <div className="setup-step">
          <div className="setup-step-label">1. Install Python (and compilers) — {info.title}</div>
          <div className="setup-cmd-box">
            <code>{info.cmd}</code>
            <button type="button" className="clay-btn xs" onClick={() => copyText('install', info.cmd)}>
              {copied === 'install' ? 'Copied' : 'Copy'}
            </button>
          </div>
          <div className="setup-note">{info.note}</div>
        </div>

        <div className="setup-step">
          <div className="setup-step-label">2. Run CFlow Studio locally (starts bridge + UI)</div>
          <div className="setup-cmd-box">
            <code>{info.runCmd}</code>
            <button type="button" className="clay-btn xs" onClick={() => copyText('run', info.runCmd)}>
              {copied === 'run' ? 'Copied' : 'Copy'}
            </button>
          </div>
          <div className="setup-note">
            Then open <code>http://localhost:5173</code> in your browser — the terminal automatically
            switches from <b>Browser Mode</b> to <b>OS Terminal</b>.
          </div>
        </div>

        <div className="setup-actions">
          <a
            href="https://www.python.org/downloads/"
            target="_blank"
            rel="noopener noreferrer"
            className="clay-btn sm"
          >
            <Icon name="open_in_new" size={14} />
            <span>Download Python.org</span>
          </a>
          <div className="setup-actions-right">
            <button
              type="button"
              className="clay-btn sm"
              onClick={() => {
                onRetryConnection();
                onClose();
              }}
            >
              <Icon name="refresh" size={14} />
              <span>Retry OS Terminal</span>
            </button>
            <button type="button" className="clay-btn sm primary" onClick={onClose}>
              Continue in Browser Mode
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
