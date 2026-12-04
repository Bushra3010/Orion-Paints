import { defineCloudflareConfig } from '@opennextjs/cloudflare';

// Every screen loads its data client-side through the BFF, so no incremental (ISR) cache store is needed.
export default defineCloudflareConfig();
