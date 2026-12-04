// Minimal typings for the Workers runtime module used by src/worker.ts (bundled by Wrangler, not by tsc).
declare module 'cloudflare:node' {
  export function handleAsNodeRequest(port: number, request: Request): Promise<Response>;
}
