import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ChevronDown, ChevronUp, Plus, Trash2 } from 'lucide-react';
import { Alert, Badge, Button, Dialog, SelectField, Skeleton, TextField } from '@careflow/ui';
import { createApiClient, type components } from '@careflow/api-client';
import type { Session } from '../patient/identity';
import './templates.css';

type Saved = components['schemas']['PersonalTemplate'];
type Definition = components['schemas']['TemplateDefinition'];
type Section = components['schemas']['TemplateSection'];
type Kind = Section['kind'];
const kinds: Record<Kind, string> = {
  subjective: 'Subjective',
  objective: 'Objective',
  assessment: 'Assessment',
  plan: 'Plan',
  history: 'Medical history',
  medications: 'Medications',
  allergies: 'Allergies',
  followUp: 'Follow-up',
};
const order = Object.keys(kinds) as Kind[];
const section = (kind: Kind) => ({ kind, heading: kinds[kind] });
const soap: Definition = { title: 'SOAP', sections: order.slice(0, 4).map(section) };
const api = createApiClient('clinician');
const valid = (s: string) =>
  /^[\p{L}\p{M}\p{N} .,'’&()/+:-]+$/u.test(s) && /[\p{L}\p{N}]/u.test(s);

function Editor({
  initial,
  busy,
  cancel,
  save,
}: {
  initial: Definition;
  busy: boolean;
  cancel: () => void;
  save: (value: Definition) => void;
}) {
  const [title, setTitle] = useState(initial.title);
  const [sections, setSections] = useState(initial.sections);
  const [error, setError] = useState('');
  const remaining = order.filter((kind) => !sections.some((s) => s.kind === kind));
  const change = (i: number, value: Section) =>
    setSections(sections.map((s, j) => (i === j ? value : s)));
  const move = (i: number, offset: number) => {
    const next = sections.slice();
    next.splice(i + offset, 0, ...next.splice(i, 1));
    setSections(next);
  };
  return (
    <form
      className="template-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (!valid(title) || sections.some((s) => !valid(s.heading)))
          return setError(
            'Use a name and headings with letters or numbers. Avoid special symbols.',
          );
        if (title.trim().toLowerCase() === 'soap')
          return setError('SOAP is the system default. Give your template a different name.');
        if (
          new Set(sections.map((s) => s.heading.trim().replace(/ +/g, ' ').toLowerCase()))
            .size !== sections.length
        )
          return setError('Give each section a different heading.');
        setError('');
        save({ title, sections });
      }}
    >
      <fieldset disabled={busy}>
        <TextField
          autoFocus
          required
          label="Template name"
          value={title}
          maxLength={60}
          placeholder="e.g. Follow-up visit"
          onChange={(e) => setTitle(e.target.value)}
        />
        <h2 className="cf-heading">Sections</h2>
        <p>
          Choose what to include and how each heading appears in your notes. Use each content
          type once.
        </p>
        <ol>
          {sections.map((s, i) => (
            <li key={s.kind}>
              <SelectField
                label={'Content ' + (i + 1)}
                value={s.kind}
                onChange={(e) => {
                  const kind = e.target.value as Kind;
                  change(i, {
                    kind,
                    heading: s.heading === kinds[s.kind] ? kinds[kind] : s.heading,
                  });
                }}
              >
                {order.map((k) => (
                  <option key={k} value={k} disabled={s.kind !== k && !remaining.includes(k)}>
                    {kinds[k]}
                  </option>
                ))}
              </SelectField>
              <TextField
                required
                label={'Heading ' + (i + 1)}
                maxLength={48}
                value={s.heading}
                onChange={(e) => change(i, { ...s, heading: e.target.value })}
              />
              <div className="template-order">
                <Button
                  size="icon"
                  variant="ghost"
                  disabled={!i}
                  aria-label={'Move section ' + (i + 1) + ' up'}
                  onClick={() => move(i, -1)}
                >
                  <ChevronUp aria-hidden size={19} />
                </Button>
                <Button
                  size="icon"
                  variant="ghost"
                  disabled={i === sections.length - 1}
                  aria-label={'Move section ' + (i + 1) + ' down'}
                  onClick={() => move(i, 1)}
                >
                  <ChevronDown aria-hidden size={19} />
                </Button>
                <Button
                  size="icon"
                  variant="ghost"
                  disabled={sections.length === 1}
                  aria-label={'Remove section ' + (i + 1)}
                  onClick={() => setSections(sections.filter((_, j) => i !== j))}
                >
                  <Trash2 aria-hidden size={17} />
                </Button>
              </div>
            </li>
          ))}
        </ol>
        {remaining.length > 0 && (
          <Button
            variant="secondary"
            onClick={() => setSections([...sections, section(remaining[0])])}
          >
            <Plus aria-hidden size={17} />
            Add section
          </Button>
        )}
      </fieldset>
      <aside aria-label="Note outline">
        <h2 className="cf-heading">{title.trim() || 'Note outline'}</h2>
        <ol>
          {sections.map((s) => (
            <li key={s.kind}>
              <strong>{s.heading.trim() || kinds[s.kind]}</strong>
              {s.heading.trim() !== kinds[s.kind] && <small>{kinds[s.kind]}</small>}
            </li>
          ))}
        </ol>
        <p role="status">
          {sections.length} {sections.length === 1 ? 'section' : 'sections'} · Only you can use
          this template.
        </p>
      </aside>
      <div className="template-save">
        {error && <Alert tone="danger">{error}</Alert>}
        <div className="room-actions">
          <Button type="submit" disabled={busy}>
            {busy ? 'Saving…' : 'Save template'}
          </Button>
          <Button variant="ghost" disabled={busy} onClick={cancel}>
            Cancel
          </Button>
        </div>
      </div>
    </form>
  );
}

export function Templates({
  member,
  checking,
  recheck,
}: {
  member: Session;
  checking: boolean;
  recheck: () => void;
}) {
  const [items, setItems] = useState<Saved[]>();
  const [editor, setEditor] = useState<{ original?: Saved; value: Definition }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [refresh, setRefresh] = useState(0);
  const writing = useRef(false);
  const header = { 'x-clinic': member.clinic };
  useEffect(() => {
    if (checking) return;
    const ctrl = new AbortController();
    api
      .GET('/note-templates', {
        params: { header: { 'x-clinic': member.clinic } },
        signal: AbortSignal.any([ctrl.signal, AbortSignal.timeout(10000)]),
      })
      .then(({ response, data }) => {
        if (ctrl.signal.aborted) return;
        if ([401, 403].includes(response.status)) return recheck();
        if (!data) throw Error();
        setItems(data);
      })
      .catch(() => {
        if (!ctrl.signal.aborted) setError('Could not load your templates. Try again.');
      });
    return () => ctrl.abort();
  }, [checking, member.clinic, recheck, refresh]);
  const change = (next?: typeof editor) => {
    setEditor(next);
    setError('');
    setMessage('');
    window.scrollTo(0, 0);
  };
  const write = async (original?: Saved, body?: Definition) => {
    if (writing.current || checking) return;
    writing.current = true;
    setBusy(true);
    setMessage('');
    setError('');
    const signal = AbortSignal.timeout(12000);
    try {
      const params = { header, path: { id: original?.id ?? '' } };
      const result = body
        ? original
          ? await api.PUT('/note-templates/{id}', { params, body, signal })
          : await api.POST('/note-templates', { params: { header }, body, signal })
        : await api.DELETE('/note-templates/{id}', { params, signal });
      const { response } = result;
      if ([401, 403].includes(response.status)) return recheck();
      if (response.status === 404) {
        setRefresh((n) => n + 1);
        return setError(
          'This template changed or was deleted elsewhere. Cancel and reopen the latest version.',
        );
      }
      if (response.status === 409)
        return setError('You already have a template with this name.');
      if (!response.ok) throw Error();
      const saved = result.data;
      setItems((old) =>
        [...(saved ? [saved] : []), ...(old ?? []).filter((t) => t.id !== original?.id)].sort(
          (a, b) => a.title.localeCompare(b.title),
        ),
      );
      change();
      setMessage(
        saved ? saved.title + ' saved.' : 'Template deleted. Saved notes are unchanged.',
      );
    } catch {
      setError('Could not confirm the change. Reload to check your templates before retrying.');
    } finally {
      writing.current = false;
      setBusy(false);
    }
  };
  if (checking)
    return (
      <main className="note-library">
        <Skeleton label="Checking your session" />
      </main>
    );
  return (
    <main className="note-library">
      {editor ? (
        <Button variant="ghost" disabled={busy} onClick={() => change()}>
          <ArrowLeft aria-hidden size={16} />
          Note templates
        </Button>
      ) : (
        <a className="room-link" href={'/clinician?clinic=' + member.clinic}>
          <ArrowLeft aria-hidden size={16} />
          My schedule
        </a>
      )}
      <div className="room-heading">
        <h1 className="cf-title">
          {editor ? (editor.original ? 'Edit template' : 'New template') : 'Note templates'}
        </h1>
        {!editor && items && (
          <Button
            onClick={() => change({ value: { title: '', sections: [section('subjective')] } })}
          >
            <Plus aria-hidden size={17} />
            New template
          </Button>
        )}
      </div>
      <p>
        {editor
          ? 'Use reusable headings only. Leave patient details out of templates.'
          : 'Choose a format during a visit. Your personal templates are private to you at this clinic.'}
      </p>
      {error && <Alert tone="danger">{error}</Alert>}
      {message && <p role="status">{message}</p>}
      {editor ? (
        <Editor
          initial={editor.value}
          busy={busy}
          cancel={() => change()}
          save={(value) => void write(editor.original, value)}
        />
      ) : (
        <>
          <div className="template-row">
            <div>
              <h2 className="cf-heading">
                SOAP <Badge>System default</Badge>
              </h2>
              <p>{soap.sections.map((s) => s.heading).join(' · ')}</p>
            </div>
            <Button
              variant="secondary"
              disabled={busy || !items}
              onClick={() => change({ value: { title: '', sections: soap.sections } })}
            >
              Copy SOAP
            </Button>
          </div>
          <h2 className="cf-heading">My templates</h2>
          {!items ? (
            error ? (
              <Button
                variant="secondary"
                onClick={() => {
                  setError('');
                  setRefresh((n) => n + 1);
                }}
              >
                Retry
              </Button>
            ) : (
              <Skeleton label="Loading templates" />
            )
          ) : items.length === 0 ? (
            <p>No personal templates yet. Start from SOAP or create your own.</p>
          ) : (
            items.map((item) => (
              <div key={item.id} className="template-row">
                <div>
                  <h3>{item.title}</h3>
                  <p>{item.sections.map((s) => s.heading).join(' · ')}</p>
                </div>
                <div className="room-actions">
                  <Button
                    variant="secondary"
                    disabled={busy}
                    onClick={() => change({ original: item, value: item })}
                  >
                    Edit
                  </Button>
                  <Dialog
                    title={'Delete ' + item.title + '?'}
                    description="This removes the template from future use. Saved notes will not change."
                    trigger={
                      <Button variant="ghost" disabled={busy}>
                        Delete
                      </Button>
                    }
                    confirm="Delete template"
                    cancel="Cancel"
                    destructive
                    onConfirm={() => void write(item)}
                  >
                    {null}
                  </Dialog>
                </div>
              </div>
            ))
          )}
        </>
      )}
    </main>
  );
}
