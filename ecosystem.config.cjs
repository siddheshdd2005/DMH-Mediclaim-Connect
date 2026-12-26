module.exports = {
  apps: [{
    name: 'dmh-hospital-engine',
    script: 'server/server.js',
    instances: 1,
    autorestart: true,
    watch: false,
    max_memory_restart: '1G',
    env: {
      NODE_ENV: 'production',
      PORT: 3001
    },
    error_file: '/home/prajwal/.pm2/logs/dmh-error.log',
    out_file: '/home/prajwal/.pm2/logs/dmh-out.log',
    merge_logs: true,
    time: true
  }]
};
