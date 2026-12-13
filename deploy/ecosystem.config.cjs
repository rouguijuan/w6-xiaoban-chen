// deploy/ecosystem.config.cjs —— PM2 配置（CommonJS 格式）
// 启动：cd <project-root> && pm2 start deploy/ecosystem.config.cjs
// 关键点：cwd 必须是 "./server"（server/package.json 在那里），否则 pm2 找不到 tsx
module.exports = {
  apps: [
    {
      name: "xiaoban",
      script: "npm",
      args: "start",
      cwd: "./server",
      interpreter: "none",
      instances: 1,
      autorestart: true,
      max_restarts: 10,
      watch: false,
      max_memory_restart: "512M",
      env: {
        NODE_ENV: "production",
        PORT: 3000,
        // SILICONFLOW_API_KEY 部署时用 sed 注入，不进仓库
        // EMBED_MODEL 默认 BAAI/bge-m3
      },
      error_file: "./server/logs/err.log",
      out_file: "./server/logs/out.log",
      log_date_format: "YYYY-MM-DD HH:mm:ss",
    },
  ],
};
