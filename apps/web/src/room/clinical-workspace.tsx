import { useState, type ReactNode } from 'react';
import { Button } from '@careflow/ui';
import {
  Columns2,
  FileText,
  LockKeyhole,
  NotebookPen,
  PanelRightClose,
  UserRound,
  Video,
} from 'lucide-react';
import type { components } from '@careflow/api-client';
import { LiveTranscript } from './visit-notes';
import './clinical-workspace.css';

type Entry = components['schemas']['RoomEntry'];
type Mode = 'split' | 'video' | 'chart';
type Panel = 'notes' | 'patient' | 'intake';
type TextFields = { notes: string; summary: string; followUp: string };
const modes = [
  ['split', 'Split view', Columns2],
  ['video', 'Video focus', Video],
  ['chart', 'Chart focus', NotebookPen],
] as const;
const panels = [
  ['notes', 'Clinical note'],
  ['patient', 'For patient'],
  ['intake', 'Intake'],
] as const;

interface WorkspaceProps {
  entry: Entry;
  identity: ReactNode;
  record: ReactNode;
  media: ReactNode;
  consent: ReactNode;
  intake: ReactNode;
  prescription: ReactNode;
  tools: ReactNode;
  draft: TextFields;
  editingDisabled: boolean;
  edit: (fields: Partial<TextFields>) => void;
  status: string;
  actions: ReactNode;
}

// Keep one tree for the full arrival. Remounting media would disconnect the call,
// and remounting the editor would discard text that is still under review.
export function ClinicalWorkspace({
  entry,
  identity,
  record,
  media,
  consent,
  intake,
  prescription,
  tools,
  draft,
  editingDisabled,
  edit,
  status,
  actions,
}: WorkspaceProps) {
  const [mode, setMode] = useState<Mode>('split');
  const [panel, setPanel] = useState<Panel>('notes');
  const [drawer, setDrawer] = useState(false);
  const video = !!entry.video && entry.video !== 'ended';
  const layout = mode === 'video' && !video ? 'split' : mode;
  const theatre = layout === 'video';
  const writing = !theatre || drawer;
  const show = (next: Panel) => {
    setPanel(next);
    setDrawer(true);
  };
  return (
    <section
      className="room-active clinical"
      aria-label="Consultation in progress"
      data-layout={layout}
      data-writing={writing}
    >
      <div className="clinical-header">
        {identity}
        <div className="clinical-modes" role="group" aria-label="Workspace layout">
          {modes.map(([value, name, Icon]) =>
            value === 'video' && !video ? null : (
              <Button
                key={value}
                variant="ghost"
                aria-pressed={value === layout}
                onClick={() => {
                  setMode(value);
                  setDrawer(false);
                }}
              >
                <Icon size={16} aria-hidden />
                {name}
              </Button>
            ),
          )}
        </div>
      </div>
      {record}
      <div className="clinical-grid">
        <div className="clinical-encounter">
          {media}
          {consent}
          {!entry.video && !entry.roomNotice && !entry.roomConsent && !entry.roomMic && (
            <div className="clinical-context">
              <h2 className="cf-heading">Visit details</h2>
              <p>{entry.reason ?? 'No intake submitted for this visit.'}</p>
              {entry.reason && (
                <Button variant="secondary" onClick={() => show('intake')}>
                  Review intake
                </Button>
              )}
            </div>
          )}
          {prescription}
        </div>
        {tools && <LiveTranscript entry={entry} compact={theatre && !drawer} />}
        <div className="clinical-doc" hidden={!writing}>
          <div className="clinical-tabs" role="group" aria-label="Visit documents">
            {panels.map(([value, name]) => (
              <Button
                variant="ghost"
                key={value}
                aria-pressed={panel === value}
                onClick={() => show(value)}
              >
                {name}
              </Button>
            ))}
            {theatre && (
              <Button
                variant="ghost"
                size="icon"
                aria-label="Close panel"
                onClick={() => setDrawer(false)}
              >
                <PanelRightClose size={17} aria-hidden />
              </Button>
            )}
          </div>
          <div className="clinical-sheet" hidden={panel !== 'notes'}>
            {tools}
            <div className="clinical-private">
              <div className="clinical-row">
                <label htmlFor="room-notes">Internal notes</label>
                <span>
                  <LockKeyhole size={14} aria-hidden />
                  Private
                </span>
              </div>
              <textarea
                id="room-notes"
                aria-describedby="notes-hint"
                maxLength={20000}
                rows={7}
                placeholder="Write your notes for this consultation…"
                value={draft.notes}
                disabled={editingDisabled}
                onChange={(e) => edit({ notes: e.target.value })}
              />
              <p id="notes-hint">Only you can read these notes. Use fictional details only.</p>
            </div>
          </div>
          <div className="clinical-sheet" hidden={panel !== 'patient'}>
            <h2 className="cf-heading">For {entry.name}</h2>
            <p>
              Shared in visit history when you complete this consultation. Use fictional details
              only.
            </p>
            <label htmlFor="room-summary">Consultation summary</label>
            <textarea
              id="room-summary"
              rows={5}
              maxLength={2000}
              value={draft.summary}
              disabled={editingDisabled}
              onChange={(e) => edit({ summary: e.target.value })}
            />
            <label htmlFor="room-follow">Follow-up instructions (optional)</label>
            <textarea
              id="room-follow"
              rows={3}
              maxLength={1000}
              value={draft.followUp}
              disabled={editingDisabled}
              onChange={(e) => edit({ followUp: e.target.value })}
            />
          </div>
          <div className="clinical-sheet" hidden={panel !== 'intake'}>
            <h2 className="cf-heading">Patient intake</h2>
            <p>
              {entry.reason
                ? 'Reported by the patient for this visit.'
                : 'No intake submitted for this visit.'}
            </p>
            {intake}
          </div>
        </div>
      </div>
      <div className="clinical-bar">
        <span role="status">{status}</span>
        <div className="room-actions">
          {!writing && (
            <Button onClick={() => show('notes')}>
              <FileText aria-hidden size={17} />
              Open notes
            </Button>
          )}
          {writing && panel !== 'patient' && (
            <Button variant="ghost" onClick={() => show('patient')}>
              <UserRound aria-hidden size={16} />
              Patient summary
            </Button>
          )}
          {writing && actions}
        </div>
      </div>
    </section>
  );
}
