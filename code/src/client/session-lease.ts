import type { HostSessions, SessionReference } from './host-contract';

/** One lease per visible run. A late result cannot install a stale reference. */
export function retainRunSession(
  sessions: HostSessions, sessionId: string,
  ready: (reference: SessionReference) => void, failed: () => void,
): () => void {
  const abort = new AbortController();
  let reference: SessionReference | undefined;
  const release = () => {
    const held = reference;
    reference = undefined;
    held?.release();
  };
  try {
    reference = sessions.retain(sessionId, { source: 'tracespace', facets: { conversation: true }, signal: abort.signal });
    const held = reference;
    void held.ready.then(() => {
      if (!abort.signal.aborted && held.sessionId === sessionId) ready(held);
      else if (!abort.signal.aborted) { release(); failed(); }
    }, () => {
      release();
      if (!abort.signal.aborted) failed();
    });
  } catch {
    release();
    failed();
  }
  return () => { abort.abort(); release(); };
}
