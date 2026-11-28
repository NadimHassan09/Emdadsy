import { useEffect } from 'react';

const SUFFIX = 'EMDAD';

function fromPath(pathname: string): string {
  const segs = pathname
    .split('/')
    .filter(Boolean)
    .filter((s) => !/^[0-9a-f-]{8,}$/i.test(s) && !/^\d+$/.test(s));
  const last = segs.slice(-2).join(' ');
  const text = last.replace(/[-_]/g, ' ').trim();
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : '';
}

/** Sets `<title>` per route: "<page H1 or path> – EMDAD". */
export function useRouteDocumentTitle(pathname: string): void {
  useEffect(() => {
    const apply = () => {
      const h1 = document.querySelector('main h1, h1')?.textContent?.trim();
      const name = h1 || fromPath(pathname);
      document.title = name ? `${name} – ${SUFFIX}` : SUFFIX;
    };
    apply();
    const t1 = window.setTimeout(apply, 400);
    const t2 = window.setTimeout(apply, 1500);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [pathname]);
}
