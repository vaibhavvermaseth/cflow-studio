import React from 'react';

interface IconProps {
  name: string;
  size?: number;
  filled?: boolean;
  className?: string;
}

export const Icon: React.FC<IconProps> = ({ name, size = 18, filled = false, className = '' }) => (
  <span
    className={`material-symbols-rounded ms-icon ${filled ? 'filled' : ''} ${className}`}
    style={{ fontSize: `${size}px`, width: `${size}px`, height: `${size}px` }}
    aria-hidden="true"
  >
    {name}
  </span>
);
