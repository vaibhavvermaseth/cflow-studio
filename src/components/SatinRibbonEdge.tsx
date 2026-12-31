import React from 'react';

interface SatinRibbonEdgeProps {
  side: 'left' | 'right';
}

/**
 * Decorative twisted satin ribbon wrapping vertically along the inner seam
 * of both Left and Right sliders — glossy dual-strand silk highlights with
 * gentle twist folds that adapt to Light and Dark clay themes.
 */
export const SatinRibbonEdge: React.FC<SatinRibbonEdgeProps> = ({ side }) => {
  const gradA = `satin-a-${side}`;
  const gradB = `satin-b-${side}`;
  const gloss = `satin-gloss-${side}`;

  return (
    <div className={`satin-ribbon-edge side-${side}`} aria-hidden="true">
      <svg
        viewBox="0 0 36 480"
        preserveAspectRatio="none"
        className="satin-ribbon-svg"
      >
        <defs>
          <linearGradient id={gradA} x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="var(--ribbon-a-dark)" />
            <stop offset="35%" stopColor="var(--ribbon-a-mid)" />
            <stop offset="55%" stopColor="var(--ribbon-a-light)" />
            <stop offset="100%" stopColor="var(--ribbon-a-dark)" />
          </linearGradient>
          <linearGradient id={gradB} x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="var(--ribbon-b-dark)" />
            <stop offset="40%" stopColor="var(--ribbon-b-mid)" />
            <stop offset="62%" stopColor="var(--ribbon-b-light)" />
            <stop offset="100%" stopColor="var(--ribbon-b-dark)" />
          </linearGradient>
          <linearGradient id={gloss} x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="rgba(255,255,255,0.45)" />
            <stop offset="50%" stopColor="rgba(255,255,255,0.06)" />
            <stop offset="100%" stopColor="rgba(255,255,255,0.35)" />
          </linearGradient>
        </defs>

        {/* Back woven strand (twisted silk ribbon) */}
        <path
          d="M 28 -10 C 4 45, 4 75, 28 130 C 4 185, 4 215, 28 270 C 4 325, 4 355, 28 410 C 12 448, 8 468, 22 495"
          fill="none"
          stroke={`url(#${gradB})`}
          strokeWidth="12"
          strokeLinecap="round"
        />

        {/* Front satin strand twisting across */}
        <path
          d="M 8 -10 C 32 45, 32 75, 8 130 C 32 185, 32 215, 8 270 C 32 325, 32 355, 8 410 C 24 448, 28 468, 14 495"
          fill="none"
          stroke={`url(#${gradA})`}
          strokeWidth="13"
          strokeLinecap="round"
        />

        {/* Specular satin highlight crest */}
        <path
          d="M 8 -10 C 30 45, 30 75, 8 130 C 30 185, 30 215, 8 270 C 30 325, 30 355, 8 410 C 22 448, 26 468, 14 495"
          fill="none"
          stroke={`url(#${gloss})`}
          strokeWidth="3"
          strokeLinecap="round"
        />
      </svg>
    </div>
  );
};
