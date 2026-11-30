import type { MetadataRoute } from 'next';

/** Installable web app (PRD §9.3 PWA + TWA path); Play Store packaging comes in Phase 4. */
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
    icons: [{ src: '/icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' }],
  };
}
