/**
 * EngineLoader — the system's loading icon: the front view of a Boeing 737-700's
 * CFM56-7B engine on a dark-green disc. The 24-blade fan and the white spinner swirl
 * turn, and the intake rim changes through the Zambia Airways livery colours (white
 * in place of black on the dark green, then red, orange, green). The disc keeps the
 * icon looking the same on white, green and dark backgrounds.
 *
 * Size it with Tailwind width/height classes, e.g. <EngineLoader className="w-4 h-4" />.
 * It is decorative (aria-hidden): the button or text next to it says what is happening.
 * The animation lives in index.css (.engine-loader); index.html carries a copy of the
 * same drawing for the very first page load, before this bundle has downloaded.
 */
import React from 'react';

/** Engine casing outline (the 737's flattened lower lip). */
const NACELLE = 'M60 4C88 4 108 24 108 52C108 72 100 88 90 96L30 96C20 88 12 72 12 52C12 24 32 4 60 4Z';
/** Inside of the intake. */
const INTAKE = 'M60 11C84 11 101 28 101 52C101 69 94 82 86 89L34 89C26 82 19 69 19 52C19 28 36 11 60 11Z';
/** The 24 wide-chord fan blades. */
const BLADES =
  'M59.0 40.0Q60.5 26.0 63.9 14.7L72.2 16.5Q66.3 26.8 61.0 40.0ZM62.1 40.2Q67.2 27.0 73.4 17.0L81.0 20.9Q72.6 29.3 64.1 40.7ZM65.1 41.1Q73.4 29.7 82.0 21.7L88.3 27.4Q78.1 33.3 66.9 42.2ZM67.7 42.8Q78.7 33.9 89.1 28.4L93.7 35.6Q82.3 38.6 69.2 44.3ZM69.8 45.1Q82.7 39.4 94.3 36.7L96.8 44.8Q85.0 44.8 70.9 46.9ZM71.3 47.9Q85.2 45.7 97.0 46.1L97.4 54.6Q86.0 51.5 71.8 49.9ZM72.0 51.0Q86.0 52.5 97.3 55.9L95.5 64.2Q85.2 58.3 72.0 53.0ZM71.8 54.1Q85.0 59.2 95.0 65.4L91.1 73.0Q82.7 64.6 71.3 56.1ZM70.9 57.1Q82.3 65.4 90.3 74.0L84.6 80.3Q78.7 70.1 69.8 58.9ZM69.2 59.7Q78.1 70.7 83.6 81.1L76.4 85.7Q73.4 74.3 67.7 61.2ZM66.9 61.8Q72.6 74.7 75.3 86.3L67.2 88.8Q67.2 77.0 65.1 62.9ZM64.1 63.3Q66.3 77.2 65.9 89.0L57.4 89.4Q60.5 78.0 62.1 63.8ZM61.0 64.0Q59.5 78.0 56.1 89.3L47.8 87.5Q53.7 77.2 59.0 64.0ZM57.9 63.8Q52.8 77.0 46.6 87.0L39.0 83.1Q47.4 74.7 55.9 63.3ZM54.9 62.9Q46.6 74.3 38.0 82.3L31.7 76.6Q41.9 70.7 53.1 61.8ZM52.3 61.2Q41.3 70.1 30.9 75.6L26.3 68.4Q37.7 65.4 50.8 59.7ZM50.2 58.9Q37.3 64.6 25.7 67.3L23.2 59.2Q35.0 59.2 49.1 57.1ZM48.7 56.1Q34.8 58.3 23.0 57.9L22.6 49.4Q34.0 52.5 48.2 54.1ZM48.0 53.0Q34.0 51.5 22.7 48.1L24.5 39.8Q34.8 45.7 48.0 51.0ZM48.2 49.9Q35.0 44.8 25.0 38.6L28.9 31.0Q37.3 39.4 48.7 47.9ZM49.1 46.9Q37.7 38.6 29.7 30.0L35.4 23.7Q41.3 33.9 50.2 45.1ZM50.8 44.3Q41.9 33.3 36.4 22.9L43.6 18.3Q46.6 29.7 52.3 42.8ZM53.1 42.2Q47.4 29.3 44.7 17.7L52.8 15.2Q52.8 27.0 54.9 41.1ZM55.9 40.7Q53.7 26.8 54.1 15.0L62.6 14.6Q59.5 26.0 57.9 40.2Z';
/** White swirl painted on the spinner cone (shows the fan turning). */
const SWIRL = 'M60 52C60 45 64.5 40.5 70.5 43C66 43.5 62.5 47 62.5 52Z';

interface EngineLoaderProps {
  /** Size and spacing classes, e.g. "w-4 h-4" or "w-8 h-8 mb-2". */
  className?: string;
}

export const EngineLoader: React.FC<EngineLoaderProps> = ({ className = 'w-4 h-4' }) => (
  <svg viewBox="-2 -10 124 124" aria-hidden="true" focusable="false" className={`engine-loader inline-block shrink-0 ${className}`}>
    <circle cx="60" cy="52" r="62" fill="#081f11" />
    <path d={NACELLE} fill="#c9d0d6" />
    <path className="engine-lip" d={NACELLE} fill="none" strokeWidth={6} />
    <path d={INTAKE} fill="#b6bec5" />
    <circle cx="60" cy="52" r="38" fill="#171b1f" />
    <g className="engine-fan">
      <path d={BLADES} fill="#8e99a2" stroke="#4d5760" strokeWidth={0.5} />
    </g>
    <circle cx="60" cy="52" r="12.5" fill="#111518" />
    <g className="engine-fan">
      <path d={SWIRL} fill="#ffffff" />
    </g>
  </svg>
);
