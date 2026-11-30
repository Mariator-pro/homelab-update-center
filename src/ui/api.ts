import { useEffect, useRef, useState } from 'react';
import { TOKEN_HASH, TOKEN_HEADER, TOKEN_META, type ErrorCode, type StateView } from '../server/api.ts';

// The server's key for this start: behind # in the address the page was opened at, kept for this tab
// (a reload has no # any more) and taken out of the address bar; under Vite in development in the page.
function readToken(): string {
  const fromPage = document.querySelector<HTMLMetaElement>(`meta[name="${TOKEN_META}"]`)?.content;
  if (fromPage) return fromPage;
  const fromAddress = new URLSearchParams(location.hash.slice(1)).get(TOKEN_HASH);
  try {
    if (fromAddress) sessionStorage.setItem(TOKEN_HASH, fromAddress);
    else return sessionStorage.getItem(TOKEN_HASH) ?? '';
  } catch {
    // no storage: only this load has the key
  }
  if (fromAddress) history.replaceState(null, '', location.pathname + location.search);
  return fromAddress ?? '';
}
const token = readToken();

export class ApiError extends Error {
  code?: ErrorCode;
  constructor(message: string, code?: ErrorCode) {
    super(message);
    this.code = code;
  }
}

async function answer<T>(res: Response): Promise<T> {
  const data = (await res.json().catch(() => ({}))) as T & { error?: string; code?: ErrorCode };
  if (!res.ok) throw new ApiError(data?.error ?? res.statusText, data?.code);
  return data;
}

export async function get<T>(path: string): Promise<T> {
  return answer<T>(await fetch(path, { headers: { [TOKEN_HEADER]: token } }));
}

export async function post<T = void>(path: string, body: unknown = {}): Promise<T> {
  return answer<T>(await fetch(path, { method: 'POST', headers: { [TOKEN_HEADER]: token, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }));
}

// A server started anew has a new key and turns this page away: load it again, at most every 10 s.
// Opened without the key (an address copied without the part behind #), a reload brings none either.
function reloadPage(): void {
  if (!token) return;
  try {
    if (Date.now() - Number(sessionStorage.getItem('reloadedAt') ?? 0) < 10_000) return;
    sessionStorage.setItem('reloadedAt', String(Date.now()));
  } catch {
    // no storage: reload all the same
  }
  location.reload();
}

// Live state from the server over one Server-Sent Events connection (ADR 0011).
// onState sees each new state as it arrives, before the page renders it.
export function useServer(onState?: (next: StateView) => void): { state?: StateView; connected: boolean } {
  const [state, setState] = useState<StateView>();
  const [connected, setConnected] = useState(false);
  const listener = useRef(onState);
  useEffect(() => {
    listener.current = onState;
  });
  useEffect(() => {
    const es = new EventSource(`/api/events?token=${encodeURIComponent(token)}`);
    es.addEventListener('state', (e) => {
      const next = JSON.parse((e as MessageEvent).data) as StateView;
      listener.current?.(next);
      setState(next);
    });
    es.onopen = () => setConnected(true);
    es.onerror = () => {
      setConnected(false);
      // closed for good means the server answered with an error; a server that is down is tried again
      if (es.readyState === EventSource.CLOSED) reloadPage();
    };
    return () => es.close();
  }, []);
  return { state, connected };
}
