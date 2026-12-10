module.exports = {
  apps: [
    {
      name: "wewin-admin",
      cwd: "/var/www/wewin-admin",
      script: "node_modules/tsx/dist/cli.mjs",
      args: "server.ts",
      env: {
        NODE_ENV: "production",
        PORT: "3002",
        HOSTNAME: "0.0.0.0",
      },
      max_memory_restart: "800M",
      time: true,
    },
  ],
};
