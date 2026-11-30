/**
 * Digital Asset Links (served at /.well-known/assetlinks.json via a rewrite) prove to Android that the Play Store
 * app and this website belong together, so the TWA opens full-screen without a browser bar.
 * Set ANDROID_PACKAGE_NAME and ANDROID_CERT_SHA256 (comma-separated SHA-256 fingerprints: your upload key and the
 * Play App Signing key from Play Console → App integrity).
 */
export function GET() {
  const pkg = process.env.ANDROID_PACKAGE_NAME;
  const prints = (process.env.ANDROID_CERT_SHA256 ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  const body = pkg && prints.length
    ? [{ relation: ['delegate_permission/common.handle_all_urls'], target: { namespace: 'android_app', package_name: pkg, sha256_cert_fingerprints: prints } }]
    : [];
  return Response.json(body, { headers: { 'Cache-Control': 'public, max-age=3600' } });
}
