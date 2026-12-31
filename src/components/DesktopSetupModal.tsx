import React, { useState } from 'react';
import { Icon } from './Icon';

interface DesktopSetupModalProps {
  onClose: () => void;
  onRetryConnection: () => void;
}

type OsTab = 'windows' | 'macos' | 'linux';

const OS_CONFIG: Record<
  OsTab,
  {
    label: string;
    installTitle: string;
    installCmd: string;
    installHint: string;
    verifyCmd: string;
    verifyExpected: string;
    pathTip: string;
    compilersNote: string;
  }
> = {
  windows: {
    label: 'Windows',
    installTitle: 'Install Python + Node.js LTS via PowerShell (auto-adds both to PATH)',
    installCmd: 'winget install -e --id Python.Python.3.12; winget install -e --id OpenJS.NodeJS.LTS',
    installHint:
      'Note: `npm` comes with Node.js (not Python). Or download both installers below — in the Python installer, check "Add python.exe to PATH".',
    verifyCmd: 'python --version; node -v; npm.cmd -v',
    verifyExpected: 'Python 3.12.x   v22.x.x   10.x.x',
    pathTip: 'Always close and reopen PowerShell / CMD after installing or editing PATH. If PowerShell blocks `npm`, run `npm.cmd start`.',
    compilersNote:
      'Optional for native C/C++/GDB on Windows: install WSL Ubuntu (`wsl --install`) or MinGW-w64.',
  },
  macos: {
    label: 'macOS',
    installTitle: 'Install Python, Node.js & GCC via Homebrew',
    installCmd: 'brew install python node gcc',
    installHint:
      'If `brew` is not found on Apple Silicon Macs, add it to PATH with: echo \'eval "$(/opt/homebrew/bin/brew shellenv)"\' >> ~/.zprofile',
    verifyCmd: 'python3 --version && node -v && npm -v',
    verifyExpected: 'Python 3.x.x   v22.x.x   10.x.x',
    pathTip: 'Close and reopen Terminal after installing so your shell reloads PATH.',
    compilersNote: 'You can also install Apple compilers with: xcode-select --install',
  },
  linux: {
    label: 'Linux',
    installTitle: 'Install Python, Node.js & compilers via APT (Ubuntu / Debian)',
    installCmd: 'sudo apt update && sudo apt install -y python3 gcc g++ gdb nodejs npm',
    installHint:
      'Fedora / RHEL: sudo dnf install python3 gcc g++ gdb nodejs npm   ·   Arch: sudo pacman -S python gcc gdb nodejs npm',
    verifyCmd: 'python3 --version && node -v && npm -v',
    verifyExpected: 'Python 3.x.x   v22.x.x   10.x.x',
    pathTip: 'System packages on Linux automatically register python3, node, and npm on PATH.',
    compilersNote: 'Includes native GCC, G++, GDB, Python, and Node.js for the full OS terminal.',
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
  const [copiedKey, setCopiedKey] = useState('');
  const [showManualSteps, setShowManualSteps] = useState(false);
  const [showManualPath, setShowManualPath] = useState(true);
  const info = OS_CONFIG[osTab];
  const autoScriptUrl =
    osTab === 'windows' ? '/setup/setup-windows.ps1' : '/setup/setup-unix.sh';
  const autoScriptName =
    osTab === 'windows' ? 'setup-windows.ps1' : 'setup-unix.sh';
  const autoCmd =
    osTab === 'windows'
      ? 'curl.exe -fsSL https://cflow-studio.netlify.app/setup/setup-windows.ps1 -o setup-cflow.ps1; powershell -ExecutionPolicy Bypass -File .\\setup-cflow.ps1'
      : 'curl -fsSL https://cflow-studio.netlify.app/setup/setup-unix.sh -o setup-cflow.sh && bash setup-cflow.sh';

  const copyText = (key: string, text: string) => {
    navigator.clipboard
      ?.writeText(text)
      .then(() => {
        setCopiedKey(key);
        window.setTimeout(() => setCopiedKey(''), 1600);
      })
      .catch(() => {});
  };

  const CopyBtn = ({ id, text }: { id: string; text: string }) => (
    <button
      type="button"
      className={`setup-copy-btn ${copiedKey === id ? 'is-copied' : ''}`}
      onClick={() => copyText(id, text)}
      aria-label="Copy command"
    >
      <Icon name={copiedKey === id ? 'check' : 'content_copy'} size={13} />
      <span>{copiedKey === id ? 'Copied' : 'Copy'}</span>
    </button>
  );

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="OS Terminal and Python Setup Guide"
      onClick={onClose}
    >
      <div className="clay-panel modal-card setup-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header setup-header">
          <div className="setup-title-group">
            <span className="setup-icon-badge" aria-hidden="true">
              <Icon name="terminal" size={18} />
            </span>
            <div>
              <h2>OS Terminal &amp; Python Setup</h2>
              <p className="setup-header-sub">
                Browser Mode works immediately · Optional local setup unlocks real shells &amp; compilers
              </p>
            </div>
          </div>
          <button type="button" className="clay-icon-btn xs" onClick={onClose} aria-label="Close setup guide">
            <Icon name="close" size={15} />
          </button>
        </div>

        <div className="modal-body setup-body">
          <div className="setup-info-card">
            <Icon name="shield" size={16} />
            <div>
              <strong>Why doesn&apos;t the website install Python automatically?</strong>
              <p>
                Every modern browser blocks websites from silently installing software or opening your
                PC&apos;s real terminal for security. Use <b>Browser Mode</b> with zero setup, or follow
                the steps below once on your laptop to connect the full local shell.
              </p>
            </div>
          </div>

          <div className="setup-os-switcher" role="tablist" aria-label="Select operating system">
            {(['windows', 'macos', 'linux'] as OsTab[]).map((tab) => (
              <button
                key={tab}
                type="button"
                role="tab"
                aria-selected={osTab === tab}
                className={`setup-os-tab ${osTab === tab ? 'active' : ''}`}
                onClick={() => setOsTab(tab)}
              >
                {OS_CONFIG[tab].label}
              </button>
            ))}
          </div>

          {/* Best Option for Beginners: Native Desktop App (Zero Python / Node / PATH!) */}
          <div className="setup-auto-card">
            <div className="setup-auto-top">
              <div className="setup-auto-title">
                <span className="setup-auto-badge">EASIEST</span>
                <strong>Download Native Desktop App (Tauri 2)</strong>
              </div>
              <a
                href="https://github.com/vaibhavvermaseth/cflow-studio/releases/latest"
                target="_blank"
                rel="noopener noreferrer"
                className="clay-btn xs primary"
              >
                <Icon name="download" size={13} />
                <span>Download .exe / .AppImage</span>
              </a>
            </div>
            <p className="setup-hint">
              Double-click installer for <b>Windows</b> (<code>.exe</code> / <code>.msi</code>) and{' '}
              <b>Linux</b> (<code>.AppImage</code> / <code>.deb</code>). Includes a built-in native OS
              terminal (<b>no Python, Node.js, or PATH setup needed!</b>) and runs real GCC/G++/Python/Node/Java.
            </p>
          </div>

          {/* Recommended: 1-Command Auto-Setup Script */}
          <div className="setup-auto-card">
            <div className="setup-auto-top">
              <div className="setup-auto-title">
                <span className="setup-auto-badge">SCRIPT</span>
                <strong>One-Command Automatic Setup ({info.label})</strong>
              </div>
              <a
                href={autoScriptUrl}
                download={autoScriptName}
                className="clay-btn xs"
                title={`Download ${autoScriptName} to inspect or run`}
              >
                <Icon name="download" size={13} />
                <span>Download script</span>
              </a>
            </div>
            <p className="setup-hint">
              Installs missing <b>Git</b>, <b>Python</b>, and <b>Node.js (npm)</b>
              {osTab === 'windows' ? ', automatically adds them to your User PATH,' : ' + compilers,'} clones
              CFlow Studio into <code>Documents/cflow-studio</code>, installs dependencies, and starts the app.
            </p>
            <div className="setup-cmd-row">
              <code>{autoCmd}</code>
              <CopyBtn id="auto" text={autoCmd} />
            </div>
            <p className="setup-hint">
              {osTab === 'windows'
                ? 'Paste into PowerShell (Windows 10/11). Using CMD? Replace ";" with "&&". Saved as setup-cflow.ps1 so you can inspect it.'
                : 'Paste into Terminal and press Enter. The script is saved visibly as setup-cflow.sh so you can inspect it anytime.'}
            </p>
          </div>

          <button
            type="button"
            className="setup-manual-toggle"
            aria-expanded={showManualSteps}
            onClick={() => setShowManualSteps((v) => !v)}
          >
            <span>Or follow the manual steps (incl. Add Python / Node.js to PATH)</span>
            <Icon name={showManualSteps ? 'expand_less' : 'expand_more'} size={18} />
          </button>

          {showManualSteps && (
            <>
          {/* Step 1: Install */}
          <div className="setup-step-card">
            <div className="setup-step-head">
              <span className="setup-step-num">1</span>
              <div className="setup-step-heading">
                <strong>Install Python &amp; Node.js (for npm)</strong>
                <span>{info.installTitle}</span>
              </div>
            </div>
            <div className="setup-cmd-row">
              <code>{info.installCmd}</code>
              <CopyBtn id="install" text={info.installCmd} />
            </div>
            <p className="setup-hint">{info.installHint}</p>

            {/* Visual checkbox preview specifically for Windows beginners */}
            {osTab === 'windows' && (
              <div className="setup-installer-mock" aria-label="Windows Python installer checkbox guide">
                <div className="setup-mock-title">
                  <Icon name="check_circle" size={14} />
                  <span>If using the Python.org installer, check this box at the bottom of the first screen:</span>
                </div>
                <div className="setup-mock-row muted">
                  <span className="setup-fake-box" />
                  <span>Use admin privileges when installing py.exe</span>
                </div>
                <div className="setup-mock-row highlight">
                  <span className="setup-fake-box checked">
                    <Icon name="check" size={11} />
                  </span>
                  <strong>Add python.exe to PATH</strong>
                  <span className="setup-must-check">CHECK THIS</span>
                </div>
              </div>
            )}
          </div>

          {/* Step 2: Manual Add Python to PATH (Windows detailed guide!) */}
          {osTab === 'windows' ? (
            <div className="setup-step-card">
              <button
                type="button"
                className="setup-accordion-btn"
                aria-expanded={showManualPath}
                onClick={() => setShowManualPath((v) => !v)}
              >
                <span className="setup-step-head">
                  <span className="setup-step-num">2</span>
                  <span className="setup-step-heading">
                    <strong>How to Add Python to PATH Manually</strong>
                    <span>Only needed if you forgot to check the box or see &ldquo;python is not recognized&rdquo;</span>
                  </span>
                </span>
                <Icon name={showManualPath ? 'expand_less' : 'expand_more'} size={18} />
              </button>

              {showManualPath && (
                <div className="setup-path-guide">
                  <ol className="setup-numbered-list">
                    <li>
                      <b>Find your Python folder:</b> open PowerShell and run the command below to see the exact
                      folder path (or use the standard paths in step 5):
                      <div className="setup-cmd-row compact">
                        <code>py -0p</code>
                        <CopyBtn id="findpy" text="py -0p" />
                      </div>
                    </li>
                    <li>
                      Press the <kbd>Win</kbd> key, type <b>Environment Variables</b>, and click{' '}
                      <b>Edit the system environment variables</b>.
                    </li>
                    <li>
                      In the window that opens, click the <b>Environment Variables…</b> button (bottom-right).
                    </li>
                    <li>
                      Under <b>User variables</b> (top box), click the row named <b>Path</b>, then click{' '}
                      <b>Edit…</b>.
                    </li>
                    <li>
                      Click <b>New</b> and add <b>both</b> of these folders{' '}
                      <span className="setup-muted">(Windows expands <code>%LOCALAPPDATA%</code> automatically — or match the exact folder from step 1 + its <code>\Scripts\</code> subfolder)</span>:
                      <div className="setup-cmd-row compact">
                        <code>%LOCALAPPDATA%\Programs\Python\Python312\</code>
                        <CopyBtn id="path1" text="%LOCALAPPDATA%\Programs\Python\Python312\" />
                      </div>
                      <div className="setup-cmd-row compact">
                        <code>%LOCALAPPDATA%\Programs\Python\Python312\Scripts\</code>
                        <CopyBtn id="path2" text="%LOCALAPPDATA%\Programs\Python\Python312\Scripts\" />
                      </div>
                    </li>
                    <li>
                      Click <b>OK</b> on all three windows to save.
                    </li>
                    <li>
                      <b>Close and reopen</b> PowerShell, CMD, or VS Code — already-open terminals do not see
                      updated PATH changes.
                    </li>
                    <li>
                      <b>If <code>npm</code> says &ldquo;not recognized&rdquo;:</b> <code>npm</code> comes with{' '}
                      <b>Node.js</b>, not Python. Install Node.js LTS above — if already installed, also add this
                      folder to <b>Path</b>:
                      <div className="setup-cmd-row compact">
                        <code>C:\Program Files\nodejs\</code>
                        <CopyBtn id="nodepath" text="C:\Program Files\nodejs\" />
                      </div>
                    </li>
                  </ol>
                </div>
              )}
            </div>
          ) : null}

          {/* Step 2 / 3: Verify PATH */}
          <div className="setup-step-card">
            <div className="setup-step-head">
              <span className="setup-step-num">{osTab === 'windows' ? '3' : '2'}</span>
              <div className="setup-step-heading">
                <strong>Verify Python, Node.js &amp; npm are on PATH</strong>
                <span>Run this in a fresh terminal window</span>
              </div>
            </div>
            <div className="setup-cmd-row">
              <code>{info.verifyCmd}</code>
              <CopyBtn id="verify" text={info.verifyCmd} />
            </div>
            <div className="setup-expected">
              <span>Expected output:</span>
              <code>{info.verifyExpected}</code>
            </div>
            <p className="setup-hint">{info.pathTip}</p>
          </div>

          {/* Step 3 / 4: Run CFlow Studio Locally */}
          <div className="setup-step-card">
            <div className="setup-step-head">
              <span className="setup-step-num">{osTab === 'windows' ? '4' : '3'}</span>
              <div className="setup-step-heading">
                <strong>Start CFlow Studio Locally</strong>
                <span>Starts both the UI and your local OS bridge</span>
              </div>
            </div>
            <div className="setup-cmd-row">
              <code>
                {osTab === 'windows'
                  ? 'git clone https://github.com/vaibhavvermaseth/cflow-studio.git; cd cflow-studio'
                  : 'git clone https://github.com/vaibhavvermaseth/cflow-studio.git && cd cflow-studio'}
              </code>
              <CopyBtn
                id="clone"
                text={
                  osTab === 'windows'
                    ? 'git clone https://github.com/vaibhavvermaseth/cflow-studio.git; cd cflow-studio'
                    : 'git clone https://github.com/vaibhavvermaseth/cflow-studio.git && cd cflow-studio'
                }
              />
            </div>
            <div className="setup-cmd-row">
              <code>{osTab === 'windows' ? 'npm.cmd install; npm.cmd start' : 'npm install && npm start'}</code>
              <CopyBtn id="run" text={osTab === 'windows' ? 'npm.cmd install; npm.cmd start' : 'npm install && npm start'} />
            </div>
            <p className="setup-hint">
              Open <code>http://localhost:5173</code> — the terminal badge will switch from{' '}
              <b>Browser Mode</b> to <b>OS Terminal</b>. {info.compilersNote}
            </p>
          </div>
            </>
          )}
        </div>

        <div className="setup-footer">
          <div className="setup-actions-left">
            <a
              href="https://www.python.org/downloads/"
              target="_blank"
              rel="noopener noreferrer"
              className="clay-btn sm"
            >
              <Icon name="open_in_new" size={14} />
              <span>Python.org</span>
            </a>
            <a
              href="https://nodejs.org/"
              target="_blank"
              rel="noopener noreferrer"
              className="clay-btn sm"
            >
              <Icon name="open_in_new" size={14} />
              <span>Node.js (npm)</span>
            </a>
          </div>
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
