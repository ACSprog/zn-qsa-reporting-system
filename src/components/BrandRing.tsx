/**
 * BrandRing — the system's loading icon: an arc turning on a ring, changing
 * through the Zambia Airways livery colours (black, red, orange, green) as it goes.
 * The animation lives in index.css (.brand-ring). Used everywhere something is loading or saving, in
 * place of a generic spinner.
 *
 * Size it with Tailwind width/height classes, e.g. <BrandRing className="w-4 h-4" />.
 * It is decorative (aria-hidden): the button or text next to it says what is happening.
 */
import React from 'react';

interface BrandRingProps {
  /** Size and spacing classes, e.g. "w-4 h-4" or "w-8 h-8 mb-2". */
  className?: string;
}

export const BrandRing: React.FC<BrandRingProps> = ({ className = 'w-4 h-4' }) => {
  // Thicker ring for the larger sizes so it keeps its proportions
  const large = /\bw-(6|7|8|9|10|12)\b/.test(className);
  // A caller may set its own border width (e.g. the big ring on the loading screen)
  const ownBorder = /\bborder-\[/.test(className);
  return (
    <span
      aria-hidden="true"
      className={`brand-ring inline-block shrink-0 rounded-full ${
        ownBorder ? '' : large ? 'border-[3px]' : 'border-2'
      } ${className}`}
    />
  );
};
