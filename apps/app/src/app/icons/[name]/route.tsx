import { ImageResponse } from 'next/og';

/**
 * PNG app icons for the web manifest and the Play Store TWA (Bubblewrap needs PNG, not SVG).
 *   /icons/192, /icons/512           — "any" purpose: the badge fills the square
 *   /icons/maskable-512              — Android adaptive icon: the badge sits inside the 80% safe zone
 */
const SIZES: Record<string, { size: number; maskable: boolean }> = {
  '192': { size: 192, maskable: false },
  '512': { size: 512, maskable: false },
  'maskable-512': { size: 512, maskable: true },
  'apple-180': { size: 180, maskable: true },
};

export async function GET(_req: Request, { params }: { params: Promise<{ name: string }> }) {
  const spec = SIZES[(await params).name];
  if (!spec) return new Response('Not found', { status: 404 });
  const { size, maskable } = spec;
  const disc = Math.round(size * (maskable ? 0.56 : 0.72));
  return new ImageResponse(
    (
      <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#0b0b0f',
        borderRadius: maskable ? 0 : Math.round(size * 0.22) }}>
        <div style={{ width: disc, height: disc, borderRadius: disc, background: '#ffc21a', display: 'flex', alignItems: 'center', justifyContent: 'center',
          color: '#0b0b0f', fontSize: Math.round(disc * 0.62), fontWeight: 900 }}>O</div>
      </div>
    ),
    { width: size, height: size, headers: { 'Cache-Control': 'public, max-age=86400' } },
  );
}
