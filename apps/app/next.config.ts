import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  // Cache Components / partial prefetching are off: screens load data client-side, and the Cloudflare adapter
  // (OpenNext) does not fully support them yet.
  // Digital Asset Links for the Play Store TWA live at a fixed well-known path.
  async rewrites() {
    return [{ source: '/.well-known/assetlinks.json', destination: '/bff/assetlinks' }];
  },
  async headers() {
    return [
      // The service worker must never be cached by the browser, or app updates would be delayed.
      { source: '/sw.js', headers: [{ key: 'Cache-Control', value: 'no-cache' }, { key: 'Service-Worker-Allowed', value: '/' }] },
    ];
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
