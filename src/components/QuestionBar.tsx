import React from 'react';
import { PROBLEM_BANK } from '../generator/problemBank';
import { GenerationTier } from '../types';
import { Icon } from './Icon';

interface QuestionBarProps {
  query: string;
  onQueryChange: (q: string) => void;
  onSubmit: (q?: string) => void;
  onSelectPreset: (id: string) => void;
  activeTier: GenerationTier;
  activeTierLabel: string;
  busy: boolean;
  activeProblemId?: string;
}

export const QuestionBar: React.FC<QuestionBarProps> = ({
  query,
  onQueryChange,
  onSubmit,
  onSelectPreset,
  activeTier,
  activeTierLabel,
  busy,
  activeProblemId,
}) => {
  return (
    <div className="drawer-question-section">
      <div className="drawer-section-head">
        <span>Ask or Paste C Code</span>
        <span className={`tier-badge ${activeTier}`}>{activeTierLabel}</span>
      </div>

      <form
        className="drawer-question-form"
        onSubmit={(e) => {
          e.preventDefault();
          onSubmit();
        }}
      >
        <div className="clay-input-wrap">
          <Icon name="search" size={18} className="search-icon" />
          <input
            type="text"
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            placeholder='e.g. "print fibonacci" or "bubble sort"'
            className="drawer-input"
          />
        </div>
        <button type="submit" className="clay-btn primary full" disabled={busy}>
          <Icon name={busy ? 'progress_activity' : 'play_circle'} size={17} className={busy ? 'spin' : ''} />
          <span>{busy ? 'Building…' : 'Generate & Simulate'}</span>
        </button>
      </form>

      <div className="drawer-section-head spaced">
        <span>Classic C Programs</span>
        <span className="muted-sm">{PROBLEM_BANK.length} ready offline</span>
      </div>
      <div className="preset-list">
        {PROBLEM_BANK.map((p) => (
          <button
            key={p.id}
            type="button"
            className={`preset-card ${activeProblemId === p.id ? 'active' : ''}`}
            onClick={() => onSelectPreset(p.id)}
          >
            <div className="preset-card-text">
              <strong>{p.title}</strong>
              <span className="muted-sm">
                Time {p.expectedTime} · Space {p.expectedSpace}
              </span>
            </div>
            <Icon name="chevron_right" size={17} />
          </button>
        ))}
      </div>
    </div>
  );
};
