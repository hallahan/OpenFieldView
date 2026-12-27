// Small things the reading pages share (the docs, the feature library reference, the showcase).

import { useCallback, useEffect, useState } from 'react';
import { useLocation } from 'react-router';

/** The tab's title while the page is open, and the site's again after. */
export function useTitle(title: string) {
  useEffect(() => {
    const before = document.title;
    document.title = title;
    return () => {
      document.title = before;
    };
  }, [title]);
}

/** Scroll to the section the address names, once the page has drawn. */
export function useHashScroll() {
  const { hash } = useLocation();
  useEffect(() => {
    if (!hash) return;
    document.getElementById(decodeURIComponent(hash.slice(1)))?.scrollIntoView();
  }, [hash]);
}

/**
 * What a page asks the API for as it opens: the answer once it comes, or what
 * went wrong, and a way to ask again. `ask` is called once per asking, so it
 * needn't keep its identity between renders.
 */
export function useAsk<T>(ask: () => Promise<T>): { answer?: T; error?: unknown; again: () => void } {
  const [round, setRound] = useState(0);
  const [state, setState] = useState<{ answer?: T; error?: unknown }>({});
  useEffect(() => {
    let gone = false;
    ask().then(
      (answer) => !gone && setState({ answer }),
      (error: unknown) => !gone && setState({ error: error ?? new Error('Failed') }),
    );
    return () => {
      gone = true;
    };
    // Asked again only when `again` says so.
  }, [round]);
  const again = useCallback(() => {
    setState((s) => (s.error === undefined ? s : {}));
    setRound((n) => n + 1);
  }, []);
  return { ...state, again };
}
