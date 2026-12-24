import { useEffect, useState, type FormEvent } from 'react';
import {
  addPositionToCloudRepertoire,
  createCloudRepertoire,
  deleteCloudRepertoire,
  listCloudRepertoires,
  listCloudRepertoireLines,
  type CloudRepertoire,
  type CloudRepertoireLine,
} from './supabaseData';

type Props = {
  userId: string | null;
  fen: string;
  moves: string[];
};

export function RepertoirePanel({ userId, fen, moves }: Props) {
  const [expanded, setExpanded] = useState(false);
  const [repertoires, setRepertoires] = useState<CloudRepertoire[]>([]);
  const [lines, setLines] = useState<Record<string, CloudRepertoireLine[]>>({});
  const [openId, setOpenId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [isPublic, setIsPublic] = useState(false);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    if (!userId) {
      setRepertoires([]);
      setLines({});
      setOpenId(null);
      return;
    }
    let active = true;
    setLoading(true);
    listCloudRepertoires(userId)
      .then((rows) => { if (active) setRepertoires(rows); })
      .catch((reason: unknown) => {
        if (active) setError(reason instanceof Error ? reason.message : 'Could not load repertoires.');
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [userId]);

  async function createRepertoire(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!userId) return;
    setLoading(true);
    setError('');
    setNotice('');
    try {
      const row = await createCloudRepertoire(userId, title, description, isPublic);
      setRepertoires((current) => [row, ...current]);
      setTitle('');
      setDescription('');
      setNotice('Repertoire created in your Supabase account.');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not create repertoire.');
    } finally {
      setLoading(false);
    }
  }

  async function toggleLines(id: string) {
    if (openId === id) {
      setOpenId(null);
      return;
    }
    setOpenId(id);
    setError('');
    if (lines[id]) return;
    setBusyId(id);
    try {
      const rows = await listCloudRepertoireLines(id);
      setLines((current) => ({ ...current, [id]: rows }));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not load repertoire lines.');
    } finally {
      setBusyId(null);
    }
  }

  async function addCurrentPosition(repertoire: CloudRepertoire) {
    if (!moves.length && !fen) return;
    setBusyId(repertoire.id);
    setError('');
    setNotice('');
    try {
      const label = moves.length ? moves.join(' ') : 'Starting position';
      await addPositionToCloudRepertoire(repertoire.id, fen, moves, label);
      const refreshed = await listCloudRepertoireLines(repertoire.id);
      setLines((current) => ({ ...current, [repertoire.id]: refreshed }));
      setOpenId(repertoire.id);
      setNotice('Current position added to ' + repertoire.title + '.');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not add this position.');
    } finally {
      setBusyId(null);
    }
  }

  async function removeRepertoire(repertoire: CloudRepertoire) {
    if (!userId) return;
    setBusyId(repertoire.id);
    setError('');
    try {
      await deleteCloudRepertoire(userId, repertoire.id);
      setRepertoires((current) => current.filter((row) => row.id !== repertoire.id));
      setLines((current) => {
        const next = { ...current };
        delete next[repertoire.id];
        return next;
      });
      if (openId === repertoire.id) setOpenId(null);
      setNotice('Repertoire and its saved lines were deleted.');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not delete repertoire.');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section className="panel repertoire-panel">
      <button className="saved-toggle" onClick={() => setExpanded((value) => !value)} aria-expanded={expanded}>
        <span><strong>Opening repertoires</strong><small>Cloud-saved collections of Racing Kings positions</small></span>
        <b>{repertoires.length}</b><span>{expanded ? '−' : '+'}</span>
      </button>
      {expanded && (
        <div className="repertoire-content">
          {!userId ? (
            <p className="repertoire-muted">Sign in to create private repertoires, add positions and optionally publish a collection.</p>
          ) : (
            <>
              <form className="repertoire-create" onSubmit={(event) => void createRepertoire(event)}>
                <div className="repertoire-form-heading"><strong>Create a repertoire</strong><span>Private by default</span></div>
                <label>Name<input value={title} onChange={(event) => setTitle(event.target.value)} required minLength={1} maxLength={100} placeholder="e.g. Main Racing Kings lines" /></label>
                <label>Description<textarea value={description} onChange={(event) => setDescription(event.target.value)} maxLength={1000} rows={2} placeholder="Optional notes about this repertoire" /></label>
                <label className="repertoire-share"><input type="checkbox" checked={isPublic} onChange={(event) => setIsPublic(event.target.checked)} /> Make this repertoire publicly viewable</label>
                <button className="button primary" type="submit" disabled={loading || !title.trim()}>{loading ? 'Saving…' : 'Create repertoire'}</button>
              </form>

              <div className="repertoire-list">
                <div className="subheading-row"><h3>Your repertoires</h3><span>{repertoires.length} collections</span></div>
                {loading && repertoires.length === 0 && <p className="repertoire-muted">Loading your repertoires…</p>}
                {!loading && repertoires.length === 0 && <p className="repertoire-muted">No repertoires yet. Create one above to get started.</p>}
                {repertoires.map((repertoire) => (
                  <article className="repertoire-item" key={repertoire.id}>
                    <div className="repertoire-item-head">
                      <div><strong>{repertoire.title}</strong><small>{repertoire.is_public ? 'Public repertoire' : 'Private repertoire'} · Updated {new Date(repertoire.updated_at).toLocaleDateString()}</small></div>
                      <span className={repertoire.is_public ? 'repertoire-visibility public' : 'repertoire-visibility'}>{repertoire.is_public ? 'PUBLIC' : 'PRIVATE'}</span>
                    </div>
                    {repertoire.description && <p className="repertoire-description">{repertoire.description}</p>}
                    <div className="repertoire-actions">
                      <button className="button secondary" onClick={() => void addCurrentPosition(repertoire)} disabled={busyId === repertoire.id}>{busyId === repertoire.id ? 'Saving…' : 'Add current position'}</button>
                      <button className="text-button" onClick={() => void toggleLines(repertoire.id)}>{openId === repertoire.id ? 'Hide positions' : 'View positions'}</button>
                      <button className="text-button remove" onClick={() => void removeRepertoire(repertoire)} disabled={busyId === repertoire.id}>Delete</button>
                    </div>
                    {openId === repertoire.id && (
                      <div className="repertoire-lines">
                        {busyId === repertoire.id && !lines[repertoire.id] && <p className="repertoire-muted">Loading positions…</p>}
                        {(lines[repertoire.id] ?? []).length === 0 && <p className="repertoire-muted">No positions saved in this repertoire yet.</p>}
                        {(lines[repertoire.id] ?? []).map((line, index) => (
                          <div className="repertoire-line" key={line.id}>
                            <span>{index + 1}.</span><code>{line.label || line.fen}</code>
                            <small>{new Date(line.created_at).toLocaleDateString()}</small>
                          </div>
                        ))}
                      </div>
                    )}
                  </article>
                ))}
              </div>
            </>
          )}
          {error && <p className="auth-message error-message" role="alert">{error}</p>}
          {notice && <p className="auth-message success-message" role="status">{notice}</p>}
        </div>
      )}
    </section>
  );
}
