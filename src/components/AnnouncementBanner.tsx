/**
 * Announcements (e.g. planned maintenance): the banner shown at the top of every page while an
 * announcement is active. The Super Admin editor lives in CmsSettingsPage.tsx, which is only
 * downloaded for Super Admins.
 */
import React, { useEffect, useMemo, useState } from 'react';
import {
  Megaphone,
  AlertTriangle,
  AlertOctagon,
  Info,
  X,
  ChevronLeft,
  ChevronRight
} from 'lucide-react';
import {
  Announcement,
  AnnouncementLevel,
  announcementStatus,
  subscribeAnnouncements
} from '../lib/announcement';

export const LEVEL_STYLE: Record<
  AnnouncementLevel,
  { bg: string; text: string; accent: string; icon: React.ReactNode; label: string; chip: string }
> = {
  critical: {
    bg: 'bg-[#DE2010]',
    text: 'text-white',
    accent: 'bg-white',
    icon: <AlertOctagon className="w-4 h-4 shrink-0" />,
    label: 'Critical (e.g. system unavailable)',
    chip: 'bg-[#DE2010] text-white'
  },
  warning: {
    bg: 'bg-[#F37C1C]',
    text: 'text-slate-950',
    accent: 'bg-slate-950',
    icon: <AlertTriangle className="w-4 h-4 shrink-0" />,
    label: 'Maintenance / warning',
    chip: 'bg-[#F37C1C] text-slate-950'
  },
  notice: {
    bg: 'bg-[#1E2522]',
    text: 'text-white',
    accent: 'bg-[#F37C1C]',
    icon: <Megaphone className="w-4 h-4 shrink-0 text-[#F37C1C]" />,
    label: 'Notice',
    chip: 'bg-[#1E2522] text-white'
  },
  info: {
    bg: 'bg-[#1B8E44]',
    text: 'text-white',
    accent: 'bg-white',
    icon: <Info className="w-4 h-4 shrink-0" />,
    label: 'Information',
    chip: 'bg-[#1B8E44] text-white'
  }
};

const SLIDE_SECONDS = 7;
const DISMISSED_KEY = 'za_announcements_dismissed';

export function formatWhen(d: Date | null): string {
  return d ? d.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '';
}

function slideKey(a: Announcement): string {
  return `${a.id}|${a.updatedAt instanceof Date ? a.updatedAt.getTime() : ''}`;
}

/** Shown at the top of every page: slides through all live announcements, each in its colour. */
export const AnnouncementBanner: React.FC = () => {
  const [all, setAll] = useState<Announcement[]>([]);
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [now, setNow] = useState(() => new Date());
  const [dismissed, setDismissed] = useState<string[]>(() => {
    try {
      return JSON.parse(sessionStorage.getItem(DISMISSED_KEY) || '[]');
    } catch {
      return [];
    }
  });

  useEffect(() => subscribeAnnouncements(setAll), []);
  // Re-check schedules every 30 s
  useEffect(() => {
    const t = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(t);
  }, []);

  const queue = useMemo(
    () =>
      all.filter(
        (a) => announcementStatus(a, now) === 'showing' && (a.level === 'critical' || !dismissed.includes(slideKey(a)))
      ),
    [all, now, dismissed]
  );

  // Keep the index valid when the queue changes
  useEffect(() => {
    if (index >= queue.length) setIndex(0);
  }, [queue.length, index]);

  // Auto-advance
  useEffect(() => {
    if (queue.length < 2 || paused) return;
    const t = window.setTimeout(() => setIndex((i) => (i + 1) % queue.length), SLIDE_SECONDS * 1000);
    return () => window.clearTimeout(t);
  }, [index, queue.length, paused]);

  if (queue.length === 0) return null;
  const current = queue[Math.min(index, queue.length - 1)];
  const style = LEVEL_STYLE[current.level];
  const many = queue.length > 1;

  const dismiss = (a: Announcement) => {
    const next = [...dismissed, slideKey(a)];
    setDismissed(next);
    try {
      sessionStorage.setItem(DISMISSED_KEY, JSON.stringify(next));
    } catch {
      /* ignore */
    }
  };

  return (
    <div
      className={`${style.bg} ${style.text} relative overflow-hidden transition-colors duration-700 motion-reduce:transition-none`}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
      role="region"
      aria-roledescription="carousel"
      aria-label="Announcements"
    >
      <div className="max-w-7xl mx-auto flex items-center gap-2 px-3 sm:px-4">
        {many && (
          <button
            type="button"
            onClick={() => setIndex((i) => (i - 1 + queue.length) % queue.length)}
            className="p-1 rounded-md opacity-70 hover:opacity-100 hover:bg-black/10 shrink-0"
            aria-label="Previous announcement"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
        )}

        {/* Sliding track */}
        <div className="flex-1 overflow-hidden">
          <div
            className="flex transition-transform duration-700 ease-in-out motion-reduce:transition-none"
            style={{ transform: `translateX(-${Math.min(index, queue.length - 1) * 100}%)` }}
          >
            {queue.map((a, i) => {
              const s = LEVEL_STYLE[a.level];
              return (
                <div
                  key={a.id}
                  className={`w-full shrink-0 flex items-start gap-2.5 py-2.5 text-sm ${s.text}`}
                  role={a.level === 'critical' || a.level === 'warning' ? 'alert' : 'status'}
                  aria-hidden={i !== index}
                >
                  <span className="mt-0.5">{s.icon}</span>
                  <p className="flex-1 font-semibold leading-snug whitespace-pre-wrap">
                    {a.message}
                    {a.showUntil && <span className="font-normal opacity-80"> (until {formatWhen(a.showUntil)})</span>}
                  </p>
                </div>
              );
            })}
          </div>
        </div>

        {many && (
          <>
            <div className="hidden sm:flex items-center gap-1.5 shrink-0" aria-hidden="true">
              {queue.map((a, i) => (
                <button
                  key={a.id}
                  type="button"
                  onClick={() => setIndex(i)}
                  tabIndex={-1}
                  className={`h-1.5 rounded-full transition-all duration-300 ${
                    i === index ? `w-5 ${style.accent}` : `w-1.5 ${style.accent} opacity-40 hover:opacity-70`
                  }`}
                />
              ))}
            </div>
            <span className="sm:hidden text-[10px] font-bold opacity-80 shrink-0">
              {index + 1}/{queue.length}
            </span>
            <button
              type="button"
              onClick={() => setIndex((i) => (i + 1) % queue.length)}
              className="p-1 rounded-md opacity-70 hover:opacity-100 hover:bg-black/10 shrink-0"
              aria-label="Next announcement"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </>
        )}

        {current.level !== 'critical' && (
          <button
            type="button"
            onClick={() => dismiss(current)}
            className="p-1 rounded-md opacity-70 hover:opacity-100 hover:bg-black/10 shrink-0"
            title="Hide this message"
            aria-label="Hide this message"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* Progress bar for the current slide */}
      {many && !paused && (
        <div
          key={`${current.id}-${index}`}
          className={`absolute bottom-0 left-0 h-0.5 ${style.accent} opacity-50 motion-reduce:hidden`}
          style={{ animation: `za-slide-progress ${SLIDE_SECONDS}s linear forwards` }}
        />
      )}
      <style>{`@keyframes za-slide-progress { from { width: 0% } to { width: 100% } }`}</style>
    </div>
  );
};
