/**
 * PM2 process file (PRD §9.1). From /var/www/orion:
 *   pm2 start deploy/ecosystem.config.cjs && pm2 save && pm2 startup
 * Each app reads its own .env / .env.local; nothing secret lives in this file.
 */
module.exports = {
  apps: [
    {
      name: 'orion-api',
      cwd: './apps/api',
      script: 'dist/server.js',
      // Two workers on a 2 vCPU KVM 2. Rate limits that must be global are enforced in PostgreSQL, not in memory.
      instances: 2,
      exec_mode: 'cluster',
      env: { NODE_ENV: 'production' },
      max_memory_restart: '600M',
      out_file: '/var/log/orion/api.out.log',
      error_file: '/var/log/orion/api.err.log',
      time: true,
    },
    {
      name: 'orion-admin',
      cwd: './apps/admin',
      script: '../../node_modules/next/dist/bin/next', // workspaces hoist next to the repo root
      args: 'start -p 3001 -H 127.0.0.1',
      env: { NODE_ENV: 'production' },
      max_memory_restart: '500M',
      out_file: '/var/log/orion/admin.out.log',
      error_file: '/var/log/orion/admin.err.log',
      time: true,
    },
    {
      name: 'orion-app',
      cwd: './apps/app',
      script: '../../node_modules/next/dist/bin/next', // workspaces hoist next to the repo root
      args: 'start -p 3002 -H 127.0.0.1',
      env: { NODE_ENV: 'production' },
      max_memory_restart: '500M',
      out_file: '/var/log/orion/app.out.log',
      error_file: '/var/log/orion/app.err.log',
      time: true,
    },
  ],
};
