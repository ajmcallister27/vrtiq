// Per-route browser metadata for the single-page app.
//
// The static index.html carries the /app/ defaults so crawlers and link
// previews get good metadata before JavaScript runs. This module keeps the
// title, description, robots rule, social titles, and canonical link correct
// as the rider moves between routes. Staff and utility routes are noindex.
import { useEffect } from 'react';

const SITE = 'https://vrtiq.com';

const ROUTE_SEO = {
  '/': {
    title: 'vrtIQ — Live Lift Wait Times & Snow Reports',
    description: 'Live lift waits, arrival forecasts, snow reports, and the best reachable next lift. Free, offline-ready, and no account needed.',
    robots: 'index, follow, max-image-preview:large',
    canonical: `${SITE}/app/`,
  },
  '/lifts': {
    title: 'Lift times & controls — vrtIQ',
    description: 'Compare live lift waits, forecasts, snow, and next-lift controls for your mountains in vrtIQ.',
    robots: 'noindex, follow',
    canonical: null,
  },
  '/glance': {
    title: 'At a glance — vrtIQ',
    description: 'The simple vrtIQ home screen with the best lift now and your pinned lifts.',
    robots: 'noindex, follow',
    canonical: null,
  },
  '/rides': {
    title: 'My rides — vrtIQ',
    description: 'See the lift you are on now and your private log of rides, wait times, and elevation estimates.',
    robots: 'noindex, follow',
    canonical: null,
  },
  '/privacy': {
    title: 'Privacy Policy — vrtIQ',
    description: 'How vrtIQ handles location, motion, wait reports, and voice data. No account, no ads, and no raw location stored on our servers.',
    robots: 'noindex, follow',
    canonical: `${SITE}/privacy.html`,
  },
  '/contact': {
    title: 'Contact — vrtIQ',
    description: 'Send a message to the vrtIQ team. Ask a question, report a bug, or suggest a mountain.',
    robots: 'noindex, follow',
    canonical: `${SITE}/contact.html`,
  },
  '/login': {
    title: 'Staff sign in — vrtIQ',
    description: 'Sign in to manage mountains, lifts, and rider reports for vrtIQ.',
    robots: 'noindex, nofollow',
    canonical: null,
  },
  '/admin': {
    title: 'Mountain staff — vrtIQ',
    description: 'Staff tools for mountains, lifts, snow, connections, analytics, and rider reports.',
    robots: 'noindex, nofollow',
    canonical: null,
  },
};

const NOT_FOUND_SEO = {
  title: 'Page not found — vrtIQ',
  description: 'That page is not on the trail map. Go back to see lift waits and snow conditions.',
  robots: 'noindex, follow',
  canonical: null,
};

function normalizePath(pathname) {
  const value = String(pathname || '/');
  if (value === '/') return '/';
  return value.replace(/\/+$/, '') || '/';
}

/** Pick metadata for a client route. Unknown routes are noindex. */
export function seoForPath(pathname) {
  const path = normalizePath(pathname);
  if (ROUTE_SEO[path]) return ROUTE_SEO[path];
  if (path === '/admin/analytics') {
    return { ...ROUTE_SEO['/admin'], title: 'Analytics — vrtIQ mountain staff' };
  }
  if (path === '/admin/contact') {
    return { ...ROUTE_SEO['/admin'], title: 'Contact messages — vrtIQ mountain staff' };
  }
  if (path === '/admin/accounts') {
    return { ...ROUTE_SEO['/admin'], title: 'Admin accounts — vrtIQ mountain staff' };
  }
  if (path === '/admin/docs') {
    return { ...ROUTE_SEO['/admin'], title: 'Docs & API — vrtIQ mountain staff' };
  }
  if (path.startsWith('/admin/')) return ROUTE_SEO['/admin'];
  return NOT_FOUND_SEO;
}

function setMeta(selector, attributes) {
  if (typeof document === 'undefined') return;
  let element = document.head.querySelector(selector);
  if (!element) {
    element = document.createElement('meta');
    document.head.appendChild(element);
  }
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
}

function setCanonical(href) {
  if (typeof document === 'undefined') return;
  let link = document.head.querySelector('link[rel="canonical"]');
  if (!href) {
    if (link) link.remove();
    return;
  }
  if (!link) {
    link = document.createElement('link');
    link.setAttribute('rel', 'canonical');
    document.head.appendChild(link);
  }
  link.setAttribute('href', href);
}

function setOgUrl(href) {
  if (typeof document === 'undefined') return;
  let meta = document.head.querySelector('meta[property="og:url"]');
  if (!href) {
    if (meta) meta.remove();
    return;
  }
  if (!meta) {
    meta = document.createElement('meta');
    meta.setAttribute('property', 'og:url');
    document.head.appendChild(meta);
  }
  meta.setAttribute('content', href);
}

/** Apply metadata for one route to the current document. */
export function applyPageSeo(pathname) {
  if (typeof document === 'undefined') return;
  const seo = seoForPath(pathname);
  document.title = seo.title;
  setMeta('meta[name="description"]', { name: 'description', content: seo.description });
  setMeta('meta[name="robots"]', { name: 'robots', content: seo.robots });
  setMeta('meta[property="og:title"]', { property: 'og:title', content: seo.title });
  setMeta('meta[property="og:description"]', { property: 'og:description', content: seo.description });
  setMeta('meta[name="twitter:title"]', { name: 'twitter:title', content: seo.title });
  setMeta('meta[name="twitter:description"]', { name: 'twitter:description', content: seo.description });
  setCanonical(seo.canonical);
  setOgUrl(seo.canonical);
}

/** Keep the document head in sync with React Router's current path. */
export function usePageSeo(pathname) {
  useEffect(() => {
    applyPageSeo(pathname);
  }, [pathname]);
}
