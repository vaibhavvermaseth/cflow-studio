import React from 'react';
import { ComplexityReport, TraceStep } from '../types';
import { Icon } from './Icon';

interface PlaybackBarProps {
  steps: TraceStep[];
  currentIndex: number;
  isPlaying: boolean;
  speed: number;
  stdout: string;
  exitCode: number | null;
  complexity?: ComplexityReport;
  onPlayToggle: () => void;
  onStepBack: () => void;
  onStepForward: () => void;
  onRestart: () => void;
  onSeek: (idx: number) => void;
  onSpeedChange: (speed: number) => void;
  onOpenBigO: () => void;
  onExplainStep?: () => void;
  aiLoading?: boolean;
  aiNote?: string | null;
}

const SPEEDS = [0.5, 1, 1.5, 2, 4];

/**
 * Ultra-slim, uncongested VS Code-style bottom dock:
 * Keeps Explanation, Output, and Playback crisp without crushing Code/Flowchart.
 */
export const PlaybackBar: React.FC<PlaybackBarProps> = ({
  steps,
  currentIndex,
  isPlaying,
  speed,
  stdout,
  exitCode,
  complexity,
  onPlayToggle,
  onStepBack,
  onStepForward,
  onRestart,
  onSeek,
  onSpeedChange,
  onOpenBigO,
  onExplainStep,
  aiLoading = false,
  aiNote = null,
}) => {
  const maxIdx = Math.max(0, steps.length - 1);
  const step = steps[currentIndex] ?? null;
  const outputDisplay = (step?.stdout || (step?.event === 'end' ? stdout : '') || '').trim();

  return (
    <footer className="compact-dock">
      <div className="dock-summary-row">
        <span className="dock-explain-inline" title={step?.narration}>
          <Icon name="notes" size={13} className="narr-icon" />
          <span>{step ? step.narration : 'Press Run to trace step by step.'}</span>
          {onExplainStep && step && (
            <button
              type="button"
              className="mini-ai-btn"
              onClick={onExplainStep}
              disabled={aiLoading}
              title="Explain this line or library call with your free AI key (Gemini / Groq)"
            >
              <Icon name="auto_awesome" size={12} />
              <span>{aiLoading ? '…' : 'AI'}</span>
            </button>
          )}
        </span>
        <span className="dock-out-inline" title={outputDisplay}>
          <Icon name="terminal" size={13} className="out-icon" />
          <b>{outputDisplay || '—'}</b>
          {complexity && (
            <button type="button" className="mini-bigo-btn" onClick={onOpenBigO} title="Time & Space Big-O">
              {complexity.timeBigO} · {complexity.spaceBigO}
            </button>
          )}
          {exitCode !== null && step?.event === 'end' && (
            <span className={`pill ${exitCode === 0 ? 'ok-soft' : 'danger'}`}>exit {exitCode}</span>
          )}
        </span>
      </div>

      {aiNote && (
        <div className="dock-ai-note">
          <Icon name="auto_awesome" size={13} />
          <span>{aiNote}</span>
        </div>
      )}

      <div className="playback-controls slim">
        <div className="transport-btns">
          <button type="button" className="clay-icon-btn xs" onClick={onRestart} disabled={steps.length === 0} title="Restart">
            <Icon name="replay" size={15} />
          </button>
          <button type="button" className="clay-icon-btn xs" onClick={onStepBack} disabled={currentIndex <= 0} title="Step Back (←)">
            <Icon name="skip_previous" size={17} filled />
          </button>
          <button type="button" className="clay-play-btn xs" onClick={onPlayToggle} disabled={steps.length === 0} title={isPlaying ? 'Pause (Space)' : 'Play (Space)'}>
            <Icon name={isPlaying ? 'pause' : 'play_arrow'} size={18} filled />
          </button>
          <button type="button" className="clay-icon-btn xs" onClick={onStepForward} disabled={currentIndex >= maxIdx} title="Step Forward (→)">
            <Icon name="skip_next" size={17} filled />
          </button>
        </div>

        <div className="timeline-wrap">
          <input
            type="range"
            className="timeline-slider"
            min={0}
            max={maxIdx}
            value={Math.min(currentIndex, maxIdx)}
            onChange={(e) => onSeek(Number(e.target.value))}
            disabled={steps.length === 0}
            aria-label="Execution timeline"
          />
          <span className="step-counter">
            {steps.length > 0 ? `${currentIndex + 1}/${steps.length}` : '0/0'}
          </span>
        </div>

        <div className="speed-group" aria-label="Playback speed">
          {SPEEDS.map((s) => (
            <button
              key={s}
              type="button"
              className={`speed-pill ${speed === s ? 'active' : ''}`}
              onClick={() => onSpeedChange(s)}
            >
              {s}×
            </button>
          ))}
        </div>
      </div>
    </footer>
  );
};
