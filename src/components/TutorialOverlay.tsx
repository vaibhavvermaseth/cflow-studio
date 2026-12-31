import React from 'react';
import { Icon } from './Icon';

export interface TutorialStep {
  title: string;
  icon: string;
  description: string;
  tip: string;
  openLeft?: boolean;
  openRight?: boolean;
  rightTab?: 'memory' | 'bigo';
}

export const TUTORIAL_STEPS: TutorialStep[] = [
  {
    title: 'Welcome to CFlow Studio',
    icon: 'school',
    description:
      'A calm, beginner-friendly alternative to VS Code. Write code directly on the left while your flowchart builds in realtime on the right, with a real terminal and draggable panels.',
    tip: 'Drag any panel title bar to dock it Left, Right, Top, or Bottom — just like VS Code.',
  },
  {
    title: 'Always-Live Editor & Multiple Tabs',
    icon: 'code',
    description:
      'No Edit button needed! Click inside the code editor and start typing right away. Open multiple file tabs with the + button, auto-indent on Enter, format with Shift+Alt+F, and save with Ctrl+S.',
    tip: 'Switch tabs anytime — each file remembers its own code and language automatically.',
    openLeft: false,
    openRight: false,
  },
  {
    title: 'Realtime Flowchart & Step Tracing',
    icon: 'account_tree',
    description:
      'As you type, the flowchart builds live without pressing Run. When you press Run, your program executes, the Follow Camera smoothly tracks each step, and the active line highlights in sync.',
    tip: 'Hover the bottom arrow handle to reveal the Playback Bar (Play, Pause, Step, Speed).',
    openLeft: false,
    openRight: false,
  },
  {
    title: 'Left Ribbon — File Explorer',
    icon: 'folder_open',
    description:
      'Pull the left ribbon (or tap the menu icon) to open the VS Code-style File Explorer. Create folders and files (.c, .cpp, .java, .js, .py), rename or delete them, and click any file to open it in a tab.',
    tip: 'Languages are auto-detected from your file extension (e.g. main.py → Python).',
    openLeft: true,
    openRight: false,
  },
  {
    title: 'Terminal, scanf Input & Insights',
    icon: 'terminal',
    description:
      'Click Terminal for interactive input and output. On the web, programs using scanf / cin automatically pause at an input> prompt. In the native Desktop App (Windows/Linux), you get a built-in OS shell with zero setup.',
    tip: 'Pull the right ribbon (or tap Insights) to inspect Memory, Stack Frames, and Big-O curves!',
    openLeft: false,
    openRight: true,
    rightTab: 'bigo',
  },
];

interface TutorialOverlayProps {
  open: boolean;
  stepIndex: number;
  onStepChange: (idx: number) => void;
  onClose: () => void;
}

export const TutorialOverlay: React.FC<TutorialOverlayProps> = ({
  open,
  stepIndex,
  onStepChange,
  onClose,
}) => {
  if (!open) return null;
  const step = TUTORIAL_STEPS[stepIndex] ?? TUTORIAL_STEPS[0];
  const isFirst = stepIndex === 0;
  const isLast = stepIndex === TUTORIAL_STEPS.length - 1;

  return (
    <div className="tutorial-backdrop" role="dialog" aria-modal="true" aria-label="CFlow Studio Tutorial">
      <div className="tutorial-card clay-panel">
        <div className="tutorial-top">
          <div className="tutorial-badge">
            <Icon name={step.icon} size={17} filled />
            <span>{stepIndex + 1} / {TUTORIAL_STEPS.length}</span>
          </div>
          <button type="button" className="clay-icon-btn xs" onClick={onClose} title="Close tutorial">
            <Icon name="close" size={16} />
          </button>
        </div>

        <h3 className="tutorial-title">{step.title}</h3>
        <p className="tutorial-desc">{step.description}</p>
        <div className="tutorial-tip">
          <Icon name="lightbulb" size={15} filled />
          <span>{step.tip}</span>
        </div>

        <div className="tutorial-dots" aria-hidden="true">
          {TUTORIAL_STEPS.map((_, i) => (
            <button
              key={i}
              type="button"
              className={`tut-dot ${i === stepIndex ? 'active' : i < stepIndex ? 'done' : ''}`}
              onClick={() => onStepChange(i)}
            />
          ))}
        </div>

        <div className="tutorial-actions">
          <button type="button" className="clay-btn ghost xs" onClick={onClose}>
            Skip
          </button>
          <div className="tutorial-nav">
            <button
              type="button"
              className="clay-btn sm"
              disabled={isFirst}
              onClick={() => onStepChange(Math.max(0, stepIndex - 1))}
            >
              <Icon name="arrow_back" size={15} />
              <span>Back</span>
            </button>
            <button
              type="button"
              className="clay-btn sm primary"
              onClick={() => {
                if (isLast) onClose();
                else onStepChange(stepIndex + 1);
              }}
            >
              <span>{isLast ? 'Done' : 'Next'}</span>
              <Icon name={isLast ? 'check' : 'arrow_forward'} size={15} />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
