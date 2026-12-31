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
    background_color: '#0b0b0f',
    theme_color: '#0b0b0f',
    id: '/',
    scope: '/',
    categories: ['business', 'productivity'],
    icons: [
      { src: '/icons/192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
      { src: '/icon.png', sizes: '96x96', type: 'image/png', purpose: 'any' },
    ],
    shortcuts: [
      { name: 'Scan coupon', short_name: 'Scan', url: '/dealer/scan', icons: [{ src: '/icons/192.png', sizes: '192x192' }] },
      { name: 'Life Store', short_name: 'Store', url: '/store', icons: [{ src: '/icons/192.png', sizes: '192x192' }] },
    ],
  };
}
