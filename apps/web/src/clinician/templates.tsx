import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Bold, Brackets, Heading, List, Plus } from 'lucide-react';
import { Alert, Badge, Button, Dialog, Skeleton, TextField } from '@careflow/ui';
import { createApiClient, type components } from '@careflow/api-client';
import type { Session } from '../patient/identity';
import './templates.css';

type Saved = components['schemas']['PersonalTemplate'];
type Definition = components['schemas']['TemplateDefinition'];
const soap = `# Subjective
[Summarise reported concerns, history and symptoms.]

# Objective
[Include only observed findings and measurements.]

# Assessment
[Include the clinician’s stated assessment. Preserve uncertainty.]

# Plan
[Summarise agreed next steps and follow-up.]`;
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
  if (body.length > 2000) return 'Shorten your template to 2,000 characters.';
  if (/[\p{Cc}\p{Cf}]/u.test(body.replace(/[\n\r\t]/g, '')))
    return 'Remove invisible formatting characters.';
  const hints = body.match(/\[[^[\]\n]*\]/g) ?? [];
  if (/[[\]]/.test(body.replace(/\[[^[\]\n]*\]/g, '')))
    return 'Use matching brackets on one line. Do not nest instructions.';
  if (hints.length > 16) return 'Use up to 16 AI instructions.';
  if (hints.some((h) => !h.slice(1, -1).trim() || h.slice(1, -1).trim().length > 300))
    return 'Put 1 to 300 characters inside each pair of brackets.';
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
function Preview({ body }: { body: string }) {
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
    <aside aria-label="Live preview">
      <div className="template-caption">
        <h2>Live preview</h2>
        {!!body.trim() && (
          <small>{body.includes('[') ? 'Highlighted fields use AI' : 'Manual only'}</small>
        )}
      </div>
      <div className="template-paper">
        {body.trim() ? blocks : <p>Your note will appear here as you write.</p>}
      </div>
    </aside>
  );
}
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
  const [body, setBody] = useState(initial.body);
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
        save({ title, body });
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
          <small>{body.length.toLocaleString('en-AU')} / 2,000</small>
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
          Put AI instructions in [brackets]. Only those instructions go to OpenAI with consented
          speech. Other text stays in the note.
        </p>
      </fieldset>
      <Preview body={body.slice(0, 2000)} />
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
          <Button onClick={() => change({ value: { title: '', body: '' } })}>
            <Plus aria-hidden size={17} />
            New template
          </Button>
        )}
      </div>
      <p>
        {editor
          ? 'Write or paste a reusable format. Leave patient details out.'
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
              <p>Subjective · Objective · Assessment · Plan</p>
            </div>
            <Button
              variant="secondary"
              disabled={busy || !items}
              onClick={() => change({ value: { title: '', body: soap } })}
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
                  <p>
                    {item.body
                      .split('\n')[0]
                      .replace(/^#+\s*/, '')
                      .slice(0, 90)}
                  </p>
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
