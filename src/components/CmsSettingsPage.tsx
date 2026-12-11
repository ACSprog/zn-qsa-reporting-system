/**
 * CMS Configuration page (Super Admin only): announcements editor and the system details.
 *
 * Kept in its own file and loaded on demand from QsaCmsPortal only when the signed-in user is a
 * Super Admin, so for every other role neither the menu entry nor anything on this page is
 * shown, and none of its wording is even downloaded to their browser.
 */
import React, { useEffect, useState } from 'react';
import { Megaphone, AlertTriangle, CheckCircle2, Pencil, Trash2, Plus, Power, Settings } from 'lucide-react';
import {
  Announcement,
  AnnouncementLevel,
  AnnouncementStatus,
  LEVELS,
  announcementStatus,
  deleteAnnouncement,
  saveAnnouncement,
  setAnnouncementActive,
  subscribeAnnouncements
} from '../lib/announcement';
import { LEVEL_STYLE, formatWhen } from './AnnouncementBanner';

import { EngineLoader } from './EngineLoader';
/* ------------------------------------------------------------------ */
/* Menu entry                                                          */
/* ------------------------------------------------------------------ */

/** The "CMS Configuration" button for the CMS side menu. */
export const CmsSettingsNavButton: React.FC<{ active: boolean; onClick: () => void }> = ({ active, onClick }) => (
  <button
    onClick={onClick}
    className={`w-full flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl transition-all ${
      active ? 'bg-[#1B8E44] text-white shadow-sm' : 'text-emerald-100/80 hover:bg-[#123e20] hover:text-white'
    }`}
  >
    <Settings className="w-4 h-4 text-[#F37C1C]" />
    <span>CMS Configuration</span>
  </button>
);

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */

const CmsSettingsPage: React.FC<{ currentEmail: string }> = ({ currentEmail }) => (
    <div className="p-4 sm:p-6 space-y-6 max-w-4xl">
      <div>
        <h2 className="text-lg font-black text-slate-900">QSA CMS System Settings</h2>
        <p className="text-xs text-slate-500">System configuration, regulatory parameters, and compliance details</p>
      </div>

      <AnnouncementEditor currentEmail={currentEmail} />

      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden p-6 space-y-6">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
          <div className="p-4 bg-slate-50 rounded-xl border border-slate-200 space-y-1">
            <span className="text-[10px] font-bold text-slate-400 uppercase">Airline Operator</span>
            <div className="font-extrabold text-slate-900">Zambia Airways (2014) Limited</div>
            <div className="text-slate-500">IATA: Z9 • ICAO: AZB</div>
          </div>

          <div className="p-4 bg-slate-50 rounded-xl border border-slate-200 space-y-1">
            <span className="text-[10px] font-bold text-slate-400 uppercase">Regulatory Standard</span>
            <div className="font-extrabold text-slate-900">ZCAA Safety Management System</div>
            <div className="text-slate-500">ICAO Annex 19 Safety Framework</div>
          </div>

          <div className="p-4 bg-slate-50 rounded-xl border border-slate-200 space-y-1">
            <span className="text-[10px] font-bold text-slate-400 uppercase">QSA Department</span>
            <div className="font-extrabold text-slate-900">+260 211 431 511</div>
            <div className="text-slate-500">qsa@zambiaairways.co.zm</div>
          </div>

          <div className="p-4 bg-slate-50 rounded-xl border border-slate-200 space-y-1">
            <span className="text-[10px] font-bold text-slate-400 uppercase">CMS System Architecture</span>
            <div className="font-extrabold text-slate-900">Independent Multi-Portal Routing</div>
            <div className="text-slate-500">Firebase Firestore Spark Tier (Atomic WriteBatch)</div>
          </div>
        </div>

        <div className="border-t border-slate-100 pt-4 text-xs text-slate-500">
          Access to this CMS is verified against the Firestore <code>admins</code> collection. Each user has a privilege level: <strong>Viewer</strong> (read only), <strong>Officer</strong> (update reports, request deletion) or <strong>Manager</strong> (approve deletions, see reporter identities, manage users).
        </div>
      </div>
    </div>
);

export default CmsSettingsPage;

/* ------------------------------------------------------------------ */
/* Super Admin editor                                                  */
/* ------------------------------------------------------------------ */

function toLocalInput(d: Date | null): string {
  if (!d) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

const STATUS_CHIP: Record<AnnouncementStatus, { label: string; cls: string }> = {
  showing: { label: 'Showing', cls: 'bg-emerald-100 text-emerald-800' },
  scheduled: { label: 'Scheduled', cls: 'bg-sky-100 text-sky-800' },
  ended: { label: 'Ended', cls: 'bg-slate-100 text-slate-500' },
  off: { label: 'Off', cls: 'bg-slate-100 text-slate-500' }
};

/** Super Admin editor for announcements (CMS Configuration page). */
export const AnnouncementEditor: React.FC<{ currentEmail: string }> = ({ currentEmail }) => {
  const [list, setList] = useState<Announcement[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [message, setMessage] = useState('');
  const [level, setLevel] = useState<AnnouncementLevel>('warning');
  const [from, setFrom] = useState('');
  const [until, setUntil] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  useEffect(() => subscribeAnnouncements(setList), []);

  const startNew = () => {
    setEditingId(null);
    setMessage('');
    setLevel('warning');
    setFrom('');
    setUntil('');
    setNotice(null);
    setFormOpen(true);
  };

  const startEdit = (a: Announcement) => {
    setEditingId(a.id);
    setMessage(a.message);
    setLevel(a.level);
    setFrom(toLocalInput(a.showFrom));
    setUntil(toLocalInput(a.showUntil));
    setNotice(null);
    setFormOpen(true);
  };

  const run = async (fn: () => Promise<void>, ok: string) => {
    setBusy(true);
    setNotice(null);
    try {
      await fn();
      setNotice({ kind: 'ok', text: ok });
    } catch (e: any) {
      setNotice({ kind: 'error', text: e.message });
    } finally {
      setBusy(false);
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const showFrom = from ? new Date(from) : null;
    const showUntil = until ? new Date(until) : null;
    if (showUntil && showUntil <= new Date()) {
      setNotice({ kind: 'error', text: '"Show until" is in the past. Pick a later time or clear it.' });
      return;
    }
    if (showFrom && showUntil && showUntil <= showFrom) {
      setNotice({ kind: 'error', text: '"Show until" must be after "Show from".' });
      return;
    }
    await run(async () => {
      await saveAnnouncement(editingId, { active: true, message, level, showFrom, showUntil }, currentEmail);
      setFormOpen(false);
      setEditingId(null);
    }, editingId ? 'Announcement updated.' : 'Announcement published.');
  };

  const liveCount = list.filter((a) => announcementStatus(a) === 'showing').length;

  return (
    <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5 space-y-4">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div>
          <div className="flex items-center gap-2 text-sm font-extrabold text-slate-900">
            <Megaphone className="w-4 h-4 text-[#1B8E44]" /> Announcements (Super Admin)
          </div>
          <p className="text-[11px] text-slate-500 mt-0.5">
            Shown at the top of every page, including the public forms. Several can run at once: they slide one after another,
            most important first, each in its own colour. {liveCount > 0 && <strong>{liveCount} showing now.</strong>}
          </p>
        </div>
        {!formOpen && (
          <button
            type="button"
            onClick={startNew}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#1B8E44] hover:bg-[#147236] text-white text-xs font-bold"
          >
            <Plus className="w-3.5 h-3.5" /> New announcement
          </button>
        )}
      </div>

      {/* Existing announcements */}
      {list.length > 0 && (
        <ul className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
          {list.map((a) => {
            const st = announcementStatus(a);
            return (
              <li key={a.id} className="p-3 flex items-start gap-3 flex-wrap">
                <span className={`mt-0.5 text-[9px] font-black uppercase px-2 py-0.5 rounded ${LEVEL_STYLE[a.level].chip}`}>{a.level}</span>
                <div className="flex-1 min-w-[180px]">
                  <p className="text-xs text-slate-800 font-semibold">{a.message}</p>
                  <p className="text-[10px] text-slate-500 mt-0.5">
                    {a.showFrom && <>From {formatWhen(a.showFrom)} </>}
                    {a.showUntil && <>until {formatWhen(a.showUntil)} </>}
                    {a.updatedBy && <>· by {a.updatedBy}</>}
                  </p>
                </div>
                <span className={`text-[10px] font-black uppercase px-2 py-0.5 rounded-full ${STATUS_CHIP[st].cls}`}>{STATUS_CHIP[st].label}</span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    title={a.active ? 'Switch off' : 'Switch on'}
                    disabled={busy}
                    onClick={() => run(() => setAnnouncementActive(a, !a.active, currentEmail), a.active ? 'Switched off.' : 'Switched on.')}
                    className={`p-1.5 rounded-md border ${a.active ? 'border-emerald-200 text-emerald-700' : 'border-slate-200 text-slate-400'} hover:bg-slate-50`}
                  >
                    <Power className="w-3.5 h-3.5" />
                  </button>
                  <button type="button" title="Edit" disabled={busy} onClick={() => startEdit(a)} className="p-1.5 rounded-md border border-slate-200 text-slate-600 hover:bg-slate-50">
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    title="Delete"
                    disabled={busy}
                    onClick={() => {
                      if (window.confirm('Delete this announcement?')) run(() => deleteAnnouncement(a.id), 'Announcement deleted.');
                    }}
                    className="p-1.5 rounded-md border border-rose-200 text-rose-600 hover:bg-rose-50"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {list.length === 0 && !formOpen && <p className="text-xs text-slate-400">No announcements yet.</p>}

      {/* New / edit form */}
      {formOpen && (
        <form onSubmit={submit} className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
          <div className="text-xs font-black uppercase tracking-wider text-slate-600">{editingId ? 'Edit announcement' : 'New announcement'}</div>
          <textarea
            rows={2}
            maxLength={500}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            placeholder="e.g. The reporting system will be unavailable on Sat 14 Nov from 22:00 to 23:00 for scheduled maintenance."
            className="w-full text-sm border border-slate-300 rounded-lg p-2.5 bg-white focus:outline-none focus:ring-2 focus:ring-[#1B8E44]/40"
          />
          <div>
            <div className="text-xs font-bold text-slate-700 mb-1">Type and colour</div>
            <div className="flex flex-wrap gap-2">
              {LEVELS.map((l) => (
                <button
                  key={l}
                  type="button"
                  onClick={() => setLevel(l)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold border-2 transition ${LEVEL_STYLE[l].chip} ${
                    level === l ? 'border-slate-900 ring-2 ring-offset-1 ring-slate-900/30' : 'border-transparent opacity-60 hover:opacity-100'
                  }`}
                >
                  {LEVEL_STYLE[l].label}
                </button>
              ))}
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="text-xs font-bold text-slate-700">
              Show from (optional)
              <input type="datetime-local" value={from} onChange={(e) => setFrom(e.target.value)} className="mt-1 w-full text-sm font-normal border border-slate-300 rounded-lg p-2 bg-white" />
            </label>
            <label className="text-xs font-bold text-slate-700">
              Show until (optional)
              <input type="datetime-local" value={until} onChange={(e) => setUntil(e.target.value)} className="mt-1 w-full text-sm font-normal border border-slate-300 rounded-lg p-2 bg-white" />
            </label>
          </div>
          {message.trim() && (
            <div className="rounded-lg overflow-hidden border border-slate-200">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 px-2 py-1 bg-white">Preview</div>
              <div className={`${LEVEL_STYLE[level].bg} ${LEVEL_STYLE[level].text} px-3 py-2 text-sm flex items-start gap-2 transition-colors duration-500`}>
                {LEVEL_STYLE[level].icon}
                <span className="font-semibold">{message}</span>
              </div>
            </div>
          )}
          <div className="flex items-center gap-2">
            <button
              type="submit"
              disabled={busy || !message.trim()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#1B8E44] hover:bg-[#147236] text-white text-xs font-bold disabled:opacity-50"
            >
              {busy ? <EngineLoader className="w-3.5 h-3.5" /> : <Megaphone className="w-3.5 h-3.5" />}
              {editingId ? 'Save changes' : 'Publish'}
            </button>
            <button type="button" onClick={() => setFormOpen(false)} className="px-3.5 py-2 rounded-lg text-slate-600 hover:bg-slate-100 text-xs font-bold">
              Cancel
            </button>
          </div>
        </form>
      )}

      {notice && (
        <div
          className={`p-2.5 rounded-lg text-xs border flex items-start gap-1.5 ${
            notice.kind === 'ok' ? 'bg-emerald-50 border-emerald-200 text-emerald-900' : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          {notice.kind === 'ok' ? <CheckCircle2 className="w-3.5 h-3.5 mt-0.5" /> : <AlertTriangle className="w-3.5 h-3.5 mt-0.5" />}
          {notice.text}
        </div>
      )}
    </div>
  );
};
