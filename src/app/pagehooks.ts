// Small things the long reading pages share (the docs, the feature library reference).

import { useEffect } from 'react';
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
