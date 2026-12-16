// 26.11.25.2 10:05PM
// PM2 process definition. Start with:  pm2 start ecosystem.config.cjs && pm2 save
// Survive reboots without root:  crontab -e  →  @reboot PATH=<node bin dir>:$PATH pm2 resurrect
// (or, with root:  pm2 startup systemd). See DOCS/DEPLOYMENT.MD.
module.exports = {
  apps: [
    {
      name: 'funeral-quest',
      script: 'BUILD/out/server/main.js',
      cwd: __dirname,
      node_args: '--env-file=.env',
      instances: 1, // the engine is designed for exactly one process
      exec_mode: 'fork',
      autorestart: true,
      max_restarts: 20,
      min_uptime: '10s',
      restart_delay: 2000,
      kill_timeout: 10000,
      time: true,
    },
  ],
};
