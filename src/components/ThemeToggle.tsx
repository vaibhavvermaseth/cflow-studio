import React from 'react';
import { Icon } from './Icon';

interface ThemeToggleProps {
  theme: 'light' | 'dark';
  onToggle: () => void;
}

/**
 * Tactile pill slide switch for Light / Dark theme.
 * Smooth spring-eased thumb + subtle icon crossfade with blur (no flash).
 */
export const ThemeToggle: React.FC<ThemeToggleProps> = ({ theme, onToggle }) => {
  const isDark = theme === 'dark';
  return (
    <button
      type="button"
      role="switch"
      aria-checked={isDark}
      aria-label={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
      title={isDark ? 'Light theme' : 'Dark theme'}
      className={`theme-slide ${isDark ? 'is-dark' : 'is-light'}`}
      onClick={onToggle}
    >
      <span className="theme-track-icons" aria-hidden="true">
        <Icon name="light_mode" size={14} filled={!isDark} />
        <Icon name="dark_mode" size={14} filled={isDark} />
      </span>
      <span className="theme-thumb" aria-hidden="true">
        <Icon
          name={isDark ? 'dark_mode' : 'light_mode'}
          size={14}
          filled
          className="theme-thumb-icon"
        />
      </span>
    </button>
  );
};
