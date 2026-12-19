module.exports = {
  apps: [
    {
      name: "wewin-admin",
      cwd: "/var/www/wewin-admin",
      script: "server.mjs",
      env: {
        NODE_ENV: "production",
        PORT: "3002",
        HOSTNAME: "0.0.0.0",
      },
      max_memory_restart: "1536M",
      time: true,
    },
  ],
};
