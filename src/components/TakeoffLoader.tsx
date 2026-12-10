/**
 * TakeoffLoader — the Zambia Airways take-off animation shown while the system
 * is busy (CMS sign-in check, report upload): the real aircraft (cut out from a
 * photo) accelerates down a savannah runway, rotates and climbs away.
 *
 * The animation itself lives in /public/takeoff-loader.svg (pure CSS inside the
 * SVG, no script), so the same file is also used by index.html for the very
 * first page load, before this bundle has downloaded. It respects the viewer's
 * "reduce motion" setting.
 */
import React from 'react';

interface TakeoffLoaderProps {
  /** Main line under the animation, e.g. "Connecting to QSA CMS Console...". */
  title: string;
  /** Optional smaller line under the title. */
  subtitle?: string;
  /** Dark text colours for use on the dark green CMS background. */
  dark?: boolean;
  /** Show as a full-screen overlay above the page (used while submitting). */
  overlay?: boolean;
}

export const TakeoffLoader: React.FC<TakeoffLoaderProps> = ({ title, subtitle, dark = false, overlay = false }) => {
  const body = (
    <div
      role="status"
      aria-live="polite"
      className={`w-full max-w-md text-center space-y-3 ${overlay ? 'bg-white rounded-2xl shadow-2xl p-5' : ''}`}
    >
      <img
        src="/takeoff-loader.svg"
        alt=""
        aria-hidden="true"
        width={480}
        height={240}
        className="w-full h-auto rounded-2xl"
      />
      <p className={`font-extrabold text-base ${dark ? 'text-white' : 'text-slate-800'}`}>{title}</p>
      {subtitle && <p className={`text-xs ${dark ? 'text-emerald-200' : 'text-slate-500'}`}>{subtitle}</p>}
    </div>
  );

  if (!overlay) return body;
  return (
    <div className="fixed inset-0 z-[100] bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4">
      {body}
    </div>
  );
};
