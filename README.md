# DeepSeek Harness 带登录认证与多用户管理的 Docker 镜像

基于 [deepseek-ai/deepseek-harness](https://github.com/deepseek-ai/deepseek-harness/tree/master) 构建的 Docker 化部署方案，在 `dsh web` 前置了一层**零外部依赖的 Node.js 24 认证网关**：

- **强制先登录**：未登录访问任何页面、API 或 WebSocket 均会被拦截（页面自动 302 跳转 `/login`，API/WS 返回 `401`）。
- **无缝对接 `dsh web` 内部安全机制**：`dsh web` 仅绑定容器内 `127.0.0.1:3080`（拒绝 `0.0.0.0`），认证网关启动并托管 `dsh web` 子进程，自动捕获其随机启动 Token（日志中脱敏显示 `[REDACTED]`），在用户登录成功后由网关在服务端自动完成 Token 换取与反向代理（完整支持 HTTP、SSE 流式响应、大文件上传与 WebSocket `/api/remote.mux`）。
- **内置管理员 + SQLite 多用户管理**：
  - 支持通过**环境变量**或 **JSON 配置文件**初始化内置 `admin` 账号（支持明文密码或预生成的 `scrypt` 哈希；若均未填写，首次启动将自动生成 20 位随机密码并打印到日志）。
  - 使用 Node.js 24 内置 `node:sqlite` 持久化存储用户、会话（仅存 SHA-256 哈希）与审计日志。
  - 提供内置的 **用户管理后台（`/_auth/admin`）** 与 **个人改密页面（`/_auth/account`）**，支持新建用户、分配角色（`admin` / `user`）、启用/禁用、重置密码、强制下线（立即断开其活跃 WebSocket）及查看审计日志。
- **双构建模式自由切换**：通过 `BUILD_MODE` 构建参数在「从 GitHub `master` 源码编译」与「官方 `@deepseek-ai/dsh` npm 包极速构建」之间一键切换。

---

## 目录结构

```text
deepseek-harness-docker/
├── Dockerfile              # 多阶段构建（支持 BUILD_MODE=source / npm）
├── docker-compose.yml      # 一键编排与持久化卷配置
├── .env.example            # 环境变量配置示例
├── config.example.json     # 配置文件方式示例（挂载至 /data/auth/config.json）
└── gateway/
    ├── package.json
    ├── src/                # 认证网关、SQLite 存储、反代与内置管理页源码
    └── test/gateway.test.js
```

---

## 快速开始（直接拉取已发布的多架构镜像）

Docker Hub 已发布支持 `linux/amd64` 与 `linux/arm64` 的预构建镜像 `jackqiucde/deepseek-harness-docker:latest`（对应版本 `0.3.0-rc.4`），无需本地编译即可一键启动：

```bash
docker run -d \
  --name deepseek-harness-auth \
  --restart unless-stopped \
  -p 8080:8080 \
  -e ADMIN_USERNAME=admin \
  -e ADMIN_PASSWORD='YourStrongPassword!' \
  -v dsh_auth_data:/data/auth \
  -v dsh_home_data:/data/dsh \
  -v dsh_workspace:/workspace \
  jackqiucde/deepseek-harness-docker:latest
```

---

## 1. 本地构建镜像（支持两种模式切换）

> 说明：若环境无法直连 Docker Hub，可通过 `--build-arg NODE_IMAGE=public.ecr.aws/docker/library/node:24-bookworm-slim` 指定 AWS Public ECR 官方 Node 24 镜像。

### 方式 A：从 GitHub `master` 源码构建（严格对齐最新 `master`）

> ⚠️ 根据官方 `docs/development.md`，源码冷编译 TypeScript 峰值内存约 **8–12 GiB**，请确保 Docker 分配了足够内存（建议 ≥ 12 GiB）。

```bash
docker build \
  --build-arg BUILD_MODE=source \
  --build-arg DSH_GIT_REF=master \
  -t deepseek-harness-auth:source .
```

也可指定特定 commit / tag，或配置国内 npm 镜像源：

```bash
docker build \
  --build-arg BUILD_MODE=source \
  --build-arg DSH_GIT_REF=master \
  --build-arg NPM_REGISTRY=https://registry.npmmirror.com \
  -t deepseek-harness-auth:source .
```

### 方式 B：基于官方 `@deepseek-ai/dsh` npm 包构建（极速轻量，低内存）

```bash
docker build \
  --build-arg BUILD_MODE=npm \
  --build-arg DSH_NPM_VERSION=latest \
  -t deepseek-harness-auth:npm .
```

---

## 2. 启动运行

### 使用 Docker Compose（推荐）

```bash
cp .env.example .env
# 编辑 .env，设置 ADMIN_PASSWORD（以及需要的话把 BUILD_MODE 改为 source 或 npm）
docker compose up -d --build
```

### 使用 `docker run`

```bash
docker run -d \
  --name deepseek-harness-auth \
  -p 8080:8080 \
  -e ADMIN_USERNAME=admin \
  -e ADMIN_PASSWORD='YourStrongPassword!' \
  -v dsh_auth_data:/data/auth \
  -v dsh_home_data:/data/dsh \
  -v dsh_workspace:/workspace \
  deepseek-harness-auth:source
```

### 使用配置文件替代环境变量

将 `config.example.json` 复制为 `config.json` 并修改管理员配置后挂载到容器：

```bash
docker run -d \
  --name deepseek-harness-auth \
  -p 8080:8080 \
  -e AUTH_CONFIG_FILE=/etc/dsh-auth/config.json \
  -v "$(pwd)/config.json:/etc/dsh-auth/config.json:ro" \
  -v dsh_auth_data:/data/auth \
  -v dsh_home_data:/data/dsh \
  -v dsh_workspace:/workspace \
  deepseek-harness-auth:source
```

> 配置优先级：**环境变量 > 配置文件（`AUTH_CONFIG_FILE` / `/data/auth/config.json`）> 默认值**。

---

## 3. 使用说明

1. 浏览器访问 `http://<你的服务器IP>:8080/`，系统会自动跳转至 `/login`。
2. 使用管理员账号密码登录后，自动跳转进入 DeepSeek Harness 页面。
3. 页面右下角有一个轻量账号胶囊按钮（可通过 `SHOW_AUTH_BAR=false` 关闭），点击可进入：
   - **用户管理后台**：`/_auth/admin`（或 `/admin`，仅管理员可见）—— 管理 SQLite 多用户、分配权限、禁用/删除账号、强制下线与查看审计日志。
   - **个人改密页**：`/_auth/account` —— 所有用户可自行修改密码。
   - **退出登录**：立即销毁服务端会话并断开当前 WebSocket 连接。
4. 多模型配置可直接在 DeepSeek Harness 页面的 **Settings → Models** 中完成（支持 DeepSeek、OpenAI、Anthropic、Gemini 及自定义兼容网关），数据自动保存在 `/data/dsh` 持久化卷中。

---

## 4. 部署在 HTTPS 反向代理（Nginx / Caddy）后面

如果你在公网使用 Nginx 终结 TLS，请设置容器环境变量：

```env
TRUST_PROXY=true
COOKIE_SECURE=auto
PUBLIC_URL=https://dsh.example.com
```

Nginx 关键转发配置（需支持 WebSocket 升级与关闭 SSE 缓冲）：

```nginx
location / {
    proxy_pass http://127.0.0.1:8080;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_buffering off;
    proxy_read_timeout 3600s;
    client_max_body_size 300m;
}
```

---

## 5. 常用运维技巧

### 生成 `ADMIN_PASSWORD_HASH`（避免在环境变量或配置文件里放明文密码）

```bash
docker run --rm --entrypoint node deepseek-harness-auth:npm \
  -e "import('/app/gateway/src/crypto.js').then(({hashPassword})=>console.log(hashPassword(process.argv[1])))" \
  'YourStrongPassword!'
```

### 忘记管理员密码怎么办？

设置环境变量 `ADMIN_PASSWORD='NewPassword123!'` 与 `ADMIN_SYNC_ON_START=true` 后重启一次容器，启动时会自动将内置 `admin` 密码同步为新密码并清理其旧会话；登录成功后再将 `ADMIN_SYNC_ON_START` 改回 `false`。

### 本地运行网关集成测试（需 Node.js ≥ 24）

```bash
cd gateway && npm test
```
