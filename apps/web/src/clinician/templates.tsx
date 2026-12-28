import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Bold, Brackets, Heading, List, Plus } from 'lucide-react';
import { Alert, Badge, Button, Dialog, SelectField, Skeleton, TextField } from '@careflow/ui';
import { createApiClient, type components } from '@careflow/api-client';
import type { Session } from '../patient/identity';
import './templates.css';

type Saved = components['schemas']['PersonalTemplate'];
type Definition = components['schemas']['TemplateDefinition'];
type Starter = components['schemas']['LibraryTemplate'];
type Scenario = components['schemas']['SampleRequest']['session'];
type Example = components['schemas']['SampleResult'];
const api = createApiClient('clinician');
const valid = (s: string) =>
  /^[\p{L}\p{M}\p{N} .,'’&()/+:-]+$/u.test(s) && /[\p{L}\p{N}]/u.test(s);

function validation(body: string) {
  if (
    !body
      .replace(/^#{1,6}[ \t]+/gm, '')
      .replace(/\*\*([^*\n]+)\*\*/g, '$1')
      .trim()
  )
    return 'Enter text for your template.';
  if (body.length > 20000) return 'Shorten your template to 20,000 characters.';
  if (/[\p{Cc}\p{Cf}]/u.test(body.replace(/[\n\r\t]/g, '')))
    return 'Remove invisible formatting characters.';
  const hints = body.match(/\[[^[\]\n]*\]/g) ?? [];
  if (/[[\]]/.test(body.replace(/\[[^[\]\n]*\]/g, '')))
    return 'Use matching brackets on one line. Do not nest instructions.';
  if (hints.length > 64) return 'Use up to 64 AI instructions.';
  if (hints.some((h) => !h.slice(1, -1).trim() || h.slice(1, -1).trim().length > 1000))
    return 'Put 1 to 1,000 characters inside each pair of brackets.';
  for (const suffix of body.split(']').slice(1)) {
    if (/^[ \t]*\(How:/i.test(suffix)) {
      const value = /^[ \t]*\(How:([^()\n[\]]*)\)/i.exec(suffix)?.[1].trim();
      if (!value || value.length > 1000)
        return 'Use (How: …) after a field with up to 1,000 characters and no nested brackets.';
    }
  }
}

// Only React text nodes and a small formatting vocabulary. No HTML or remote resources.
function inline(text: string) {
  return text.split(/(\[[^[\]]*\]|\*\*[^*]+\*\*)/g).map((part, i) => {
    if (i % 2 === 0) return part;
    return part.startsWith('[') ? (
      <mark key={i}>{part.slice(1, -1)}</mark>
    ) : (
      <strong key={i}>
        {part
          .slice(2, -2)
          .split(/(\[[^[\]]*\])/g)
          .map((piece, j) => (j % 2 ? <mark key={j}>{piece.slice(1, -1)}</mark> : piece))}
      </strong>
    );
  });
}
function Structure({ body }: { body: string }) {
  const lines = body.split('\n');
  const blocks = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^#{1,6}[ \t]+/.test(line))
      blocks.push(
        <h3 key={i} className="cf-heading">
          {inline(line.replace(/^#{1,6}[ \t]+/, ''))}
        </h3>,
      );
    else if (/^[-*] +/.test(line)) {
      const start = i,
        items = [];
      while (i < lines.length && /^[-*] +/.test(lines[i])) {
        items.push(<li key={i}>{inline(lines[i].replace(/^[-*] +/, ''))}</li>);
        i++;
      }
      i--;
      blocks.push(<ul key={start}>{items}</ul>);
    } else
      blocks.push(
        <div key={i}>
          {inline(line)}
          {!line && <br />}
        </div>,
      );
  }
  return (
    <>
      <div className="template-paper">
        {body.trim() ? blocks : <p>Your note will appear here as you write.</p>}
      </div>
      <small>{body.includes('[') ? 'Highlighted fields use AI' : 'Manual only'}</small>
    </>
  );
}
function Preview({
  definition,
  clinic,
  recheck,
}: {
  definition: Definition;
  clinic: Session['clinic'];
  recheck: () => void;
}) {
  const [example, show] = useState(false);
  const [session, choose] = useState<Scenario>('follow-up');
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<{ key: string; data?: Example; error?: string }>();
  const key = JSON.stringify([session, definition]);
  const current = result?.key === key ? result : undefined;
  const test = async () => {
    const problem = validation(definition.body);
    if (problem) return setResult({ key, error: problem });
    setPending(true);
    setResult(undefined);
    try {
      const { response, data } = await api.POST('/note-templates/sample', {
        params: { header: { 'x-clinic': clinic } },
        body: { ...definition, title: 'Sample', session },
        signal: AbortSignal.timeout(10000),
      });
      if ([401, 403].includes(response.status)) return recheck();
      if (!data) throw Error();
      setResult({ key, data });
    } catch {
      setResult({
        key,
        error: 'Could not prepare the example. Check your instructions and try again.',
      });
    } finally {
      setPending(false);
    }
  };
  return (
    <aside aria-label="Live preview">
      <div className="template-switch" role="group" aria-label="Preview mode">
        <Button variant="ghost" aria-pressed={!example} onClick={() => show(false)}>
          Structure
        </Button>
        <Button variant="ghost" aria-pressed={example} onClick={() => show(true)}>
          Example note
        </Button>
      </div>
      {!example ? (
        <Structure body={definition.body.slice(0, 20000)} />
      ) : (
        <div className="template-example">
          <SelectField
            label="Sample session"
            value={session}
            onChange={(e) => choose(e.target.value as Scenario)}
          >
            <option value="follow-up">Sleep follow-up</option>
            <option value="brief">Brief visit · missing details</option>
            <option value="therapy">Psychology session</option>
          </SelectField>
          <Button disabled={pending} variant="secondary" onClick={() => void test()}>
            {pending ? 'Testing…' : 'Test with sample session'}
          </Button>
          <small>
            Uses fictional speech and keyword matching. Tests layout, bullets and missing fields
            without sending data to AI or saving a note.
          </small>
          {current?.error && <Alert tone="danger">{current.error}</Alert>}
          {current?.data && (
            <>
              <div role="status">
                {current.data.missingCount}{' '}
                {current.data.missingCount === 1 ? 'field' : 'fields'} without evidence
              </div>
              <div className="template-paper">
                {current.data.content || 'No matching fields to display.'}
              </div>
              <details>
                <summary>Sample transcript</summary>
                {current.data.transcript.map((text, i) => (
                  <p key={i}>{text}</p>
                ))}
              </details>
            </>
          )}
        </div>
      )}
    </aside>
  );
}
function Editor({
  initial,
  clinic,
  recheck,
  busy,
  cancel,
  save,
}: {
  initial: Definition;
  clinic: Session['clinic'];
  recheck: () => void;
  busy: boolean;
  cancel: () => void;
  save: (value: Definition) => void;
}) {
  const [title, setTitle] = useState(initial.title);
  const [body, setBody] = useState(initial.body);
  const [globalInstructions, setGlobal] = useState(initial.globalInstructions ?? '');
  const [missing, setMissing] = useState<NonNullable<Definition['missing']>>(
    initial.missing ?? 'document',
  );
  const definition = { title, body, globalInstructions, missing };
  const [error, setError] = useState('');
  const input = useRef<HTMLTextAreaElement>(null);
  const insert = (prefix: string, placeholder: string, suffix = '') => {
    const el = input.current!;
    const { selectionStart: start, selectionEnd: end } = el;
    const text = body.slice(start, end) || placeholder;
    if (!suffix && start && body[start - 1] !== '\n') prefix = '\n' + prefix;
    el.setRangeText(prefix + text + suffix, start, end);
    setBody(el.value);
    setError('');
    el.focus();
    el.setSelectionRange(start + prefix.length, start + prefix.length + text.length);
  };
  return (
    <form
      className="template-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (!valid(title)) return setError('Enter a name using letters or numbers.');
        if (title.trim().toLowerCase() === 'soap')
          return setError('SOAP is the system default. Give your template a different name.');
        const problem = validation(body);
        if (problem) {
          input.current?.focus();
          return setError(problem);
        }
        setError('');
        save(definition);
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
          onChange={(e) => {
            setTitle(e.target.value);
            setError('');
          }}
        />
        <div className="template-caption">
          <label htmlFor="template-body">Template text</label>
          <small>{body.length.toLocaleString('en-AU')} / 20,000</small>
        </div>
        <div className="template-input">
          <div role="group" aria-label="Format text">
            <Button
              variant="ghost"
              size="icon"
              title="Heading"
              aria-label="Heading"
              onClick={() => insert('# ', 'Heading')}
            >
              <Heading size={18} />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              title="Bold"
              aria-label="Bold"
              onClick={() => insert('**', 'Text', '**')}
            >
              <Bold size={18} />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              title="Bullet list"
              aria-label="Bullet list"
              onClick={() => insert('- ', 'Item')}
            >
              <List size={18} />
            </Button>
            <Button
              variant="ghost"
              onClick={() => insert('[', 'Describe what to include', ']')}
            >
              <Brackets size={17} aria-hidden />
              AI instruction
            </Button>
          </div>
          <textarea
            ref={input}
            id="template-body"
            aria-describedby="template-guide"
            rows={12}
            value={body}
            onChange={(e) => {
              setBody(e.target.value);
              setError('');
            }}
            placeholder={'# Progress\n[Summarise changes since the last visit.]'}
          />
        </div>
        <p id="template-guide">
          Write [what to capture] followed by (How: Use bullets.) for style. Use (Omit), (Blank)
          or (Not documented) after a field to override the default.
        </p>
        <div className="template-settings">
          <SelectField
            label="Missing information"
            value={missing}
            onChange={(e) => setMissing(e.target.value as typeof missing)}
          >
            <option value="document">Not documented</option>
            <option value="omit">Omit empty lines and sections</option>
            <option value="blank">Leave blank</option>
          </SelectField>
          <TextField
            label="Global instructions"
            value={globalInstructions}
            onChange={(e) => setGlobal(e.target.value)}
            maxLength={1000}
            placeholder="e.g. Use short sentences throughout."
          />
        </div>
        <small>
          With consent, OpenAI receives the transcript, field requests and writing instructions.
          Review fixed text before saving a note.
        </small>
      </fieldset>
      <Preview definition={definition} clinic={clinic} recheck={recheck} />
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
  const [preferred, setPreferred] = useState('soap-v1');
  const [starters, setStarters] = useState<Starter[]>([]);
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
    const request = {
      params: { header: { 'x-clinic': member.clinic } },
      signal: AbortSignal.any([ctrl.signal, AbortSignal.timeout(10000)]),
    };
    Promise.all([
      api.GET('/note-templates', request),
      api.GET('/note-templates/library', request),
      api.GET('/note-templates/default', request),
    ])
      .then(([personal, system, preference]) => {
        if (ctrl.signal.aborted) return;
        if ([personal, system, preference].some((r) => [401, 403].includes(r.response.status)))
          return recheck();
        if (!personal.data || !system.data || !preference.data) throw Error();
        setPreferred(preference.data.templateId);
        setStarters(system.data);
        setItems(personal.data);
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
  const makeDefault = async (item: Starter | Saved) => {
    if (writing.current || checking) return;
    writing.current = true;
    setBusy(true);
    setMessage('');
    setError('');
    try {
      const { response } = await api.PUT('/note-templates/default', {
        params: { header },
        body: { templateId: item.id },
        signal: AbortSignal.timeout(12000),
      });
      if ([401, 403].includes(response.status)) return recheck();
      if (response.status === 404) {
        setRefresh((n) => n + 1);
        return setError('This template changed or was deleted. Choose a current version.');
      }
      if (!response.ok) throw Error();
      setPreferred(item.id);
      setMessage(item.title + ' is your default for new visits.');
    } catch {
      setRefresh((n) => n + 1);
      setError('Could not confirm your default. Check the current selection before retrying.');
    } finally {
      writing.current = false;
      setBusy(false);
    }
  };
  const defaultAction = (item: Starter | Saved) =>
    item.id === preferred ? (
      <Badge>Default</Badge>
    ) : (
      <Button
        variant="ghost"
        aria-label={'Set default for ' + item.title}
        disabled={busy}
        onClick={() => void makeDefault(item)}
      >
        Set default
      </Button>
    );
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
      const wasDefault = original?.id === preferred;
      if (wasDefault) setPreferred(saved?.id ?? 'soap-v1');
      setItems((old) =>
        [...(saved ? [saved] : []), ...(old ?? []).filter((t) => t.id !== original?.id)].sort(
          (a, b) => a.title.localeCompare(b.title),
        ),
      );
      change();
      setMessage(
        saved
          ? saved.title + ' saved.'
          : wasDefault
            ? 'Template deleted. SOAP is your default again.'
            : 'Template deleted. Saved notes are unchanged.',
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
          <Button onClick={() => change({ value: { title: '', body: '' } })}>
            <Plus aria-hidden size={17} />
            New template
          </Button>
        )}
      </div>
      <p>
        {editor
          ? 'Write or paste a reusable format. Leave patient details out.'
          : 'Your default applies to new visits at this clinic. You can choose another format during a visit.'}
      </p>
      {error && <Alert tone="danger">{error}</Alert>}
      {message && <p role="status">{message}</p>}
      {editor ? (
        <Editor
          initial={editor.value}
          clinic={member.clinic}
          recheck={recheck}
          busy={busy}
          cancel={() => change()}
          save={(value) => void write(editor.original, value)}
        />
      ) : (
        <>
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
            <p>No personal templates yet. Customize a system template or create your own.</p>
          ) : (
            items.map((item) => (
              <div key={item.id} className="template-row">
                <div>
                  <h3>{item.title}</h3>
                  <p>
                    {item.body
                      .split('\n')[0]
                      .replace(/^#+\s*/, '')
                      .slice(0, 90)}
                  </p>
                </div>
                <div className="room-actions">
                  {defaultAction(item)}
                  <Button
                    variant="secondary"
                    disabled={busy}
                    onClick={() => change({ original: item, value: item })}
                  >
                    Edit
                  </Button>
                  <Dialog
                    title={'Delete ' + item.title + '?'}
                    description={
                      preferred === item.id
                        ? 'SOAP will become your default for new visits. Saved notes will not change.'
                        : 'This removes the template from future use. Saved notes will not change.'
                    }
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
          <h2 className="cf-heading">System templates</h2>
          <div className="template-library">
            {starters.map((t) => (
              <div className="template-row" key={t.id}>
                <div>
                  <h3>{t.title}</h3>
                  <p>
                    {t.body
                      .split('\n')
                      .filter((l) => l.startsWith('# '))
                      .map((l) => l.slice(2))
                      .join(' · ')}
                  </p>
                </div>
                <div className="room-actions">
                  {defaultAction(t)}
                  <Button
                    variant="secondary"
                    aria-label={'Customize ' + t.title}
                    disabled={busy}
                    onClick={() =>
                      change({
                        value: { title: t.id === 'soap-v1' ? '' : t.title, body: t.body },
                      })
                    }
                  >
                    Customize
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </main>
  );
}
