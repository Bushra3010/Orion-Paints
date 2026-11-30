import type { MetadataRoute } from 'next';

/** Installable web app (PRD §9.3 PWA + TWA path); packaged for the Play Store with Bubblewrap (apps/app/twa). */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Orion Paints',
    short_name: 'Orion',
    description: 'Painter rewards, Life Store and Suraksha Kawach',
    start_url: '/',
    display: 'standalone',
    orientation: 'portrait',
    background_color: '#0a192f',
    theme_color: '#0a192f',
    id: '/',
    scope: '/',
    categories: ['business', 'productivity'],
    icons: [
      { src: '/icons/192', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/512', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icons/maskable-512', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
      { src: '/icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
    ],
    shortcuts: [
      { name: 'Scan coupon', short_name: 'Scan', url: '/dealer/scan', icons: [{ src: '/icons/192', sizes: '192x192' }] },
      { name: 'Life Store', short_name: 'Store', url: '/store', icons: [{ src: '/icons/192', sizes: '192x192' }] },
    ],
  };
}
