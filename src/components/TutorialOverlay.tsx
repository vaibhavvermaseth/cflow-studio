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
      'Code, Flowchart, Explanation, and Output stay together side by side so you always see what runs and why. Secondary tools sit quietly inside the two satin-ribbon sliders.',
    tip: 'Press Space to play/pause or ← / → to step instantly.',
  },
  {
    title: 'Parallel Code & Auto-Fitted Flowchart',
    icon: 'account_tree',
    description:
      'The active line in C highlights in sync with the flowchart node and moving token dot. The flowchart automatically scales to fit cleanly so nothing is clipped.',
    tip: 'Click Edit on the Code header to paste or tweak any C code directly (Tier 3).',
    openLeft: false,
    openRight: false,
  },
  {
    title: 'Live Explanation & Output Dock',
    icon: 'terminal',
    description:
      'Directly underneath Code and Flowchart sits the live step explanation right next to console output (stdout), paired with tactile playback controls.',
    tip: 'Every step tells you in plain English what variables changed and which branch ran.',
    openLeft: false,
    openRight: false,
  },
  {
    title: 'Left Ribbon Slider — Ask & Presets',
    icon: 'menu_open',
    description:
      'Pull the left twisted satin ribbon (or tap the menu icon) to ask a C question like "print fibonacci", pick from 11 offline C programs, compare Iterative vs Recursive, or open Settings.',
    tip: 'Handles typos too ("fabonacci") using the offline Tier 1 bank.',
    openLeft: true,
    openRight: false,
  },
  {
    title: 'Right Ribbon Slider — Memory & Big-O',
    icon: 'speed',
    description:
      'Pull the right twisted satin ribbon (or tap Insights) to inspect stack frames, sizeof byte blocks, live operation counters, Time/Space Big-O derivation, and the measured growth chart.',
    tip: 'Compare Iterative O(n) vs Recursive O(2ⁿ) right from inside Big-O or the menu!',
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
