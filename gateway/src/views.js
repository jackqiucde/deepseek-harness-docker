function escapeHtml(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

const BASE_STYLES = `
:root {
  --bg: #0b1020;
  --surface: #121a2f;
  --surface-2: #18233e;
  --border: rgba(148, 163, 184, 0.18);
  --text: #f1f5f9;
  --muted: #94a3b8;
  --accent: #4d6bfe;
  --accent-hover: #3b58ec;
  --danger: #ef4444;
  --danger-bg: rgba(239, 68, 68, 0.14);
  --success: #22c55e;
  --success-bg: rgba(34, 197, 94, 0.14);
  --warn: #f59e0b;
  --warn-bg: rgba(245, 158, 11, 0.14);
  --radius: 12px;
}
* { box-sizing: border-box; }
body {
  margin: 0;
  min-height: 100vh;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
  background: radial-gradient(circle at top right, rgba(77, 107, 254, 0.18), transparent 45%), var(--bg);
  color: var(--text);
  line-height: 1.5;
}
a { color: #8da2ff; text-decoration: none; }
a:hover { text-decoration: underline; }
.btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  border: 1px solid var(--border);
  background: var(--surface-2);
  color: var(--text);
  border-radius: 8px;
  padding: 8px 14px;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  transition: background 0.15s, border-color 0.15s, opacity 0.15s;
}
.btn:hover:not(:disabled) { border-color: rgba(148, 163, 184, 0.4); background: #202d4f; }
.btn:disabled { opacity: 0.5; cursor: not-allowed; }
.btn-primary { background: var(--accent); border-color: var(--accent); color: #fff; }
.btn-primary:hover:not(:disabled) { background: var(--accent-hover); border-color: var(--accent-hover); }
.btn-danger { background: var(--danger-bg); border-color: rgba(239, 68, 68, 0.35); color: #fca5a5; }
.btn-danger:hover:not(:disabled) { background: rgba(239, 68, 68, 0.25); }
.btn-sm { padding: 5px 10px; font-size: 12px; }
.input, .select {
  width: 100%;
  padding: 10px 12px;
  border-radius: 8px;
  border: 1px solid var(--border);
  background: rgba(11, 16, 32, 0.7);
  color: var(--text);
  font-size: 14px;
  outline: none;
  transition: border-color 0.15s, box-shadow 0.15s;
}
.input:focus, .select:focus {
  border-color: var(--accent);
  box-shadow: 0 0 0 3px rgba(77, 107, 254, 0.2);
}
.label { display: block; font-size: 13px; color: var(--muted); margin-bottom: 6px; }
.field { margin-bottom: 16px; }
.alert {
  padding: 10px 12px;
  border-radius: 8px;
  font-size: 13px;
  margin-bottom: 16px;
  display: none;
}
.alert.show { display: block; }
.alert-error { background: var(--danger-bg); border: 1px solid rgba(239, 68, 68, 0.35); color: #fecaca; }
.alert-success { background: var(--success-bg); border: 1px solid rgba(34, 197, 94, 0.35); color: #bbf7d0; }
.badge {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 500;
}
.badge-admin { background: rgba(77, 107, 254, 0.2); color: #a5b4fc; border: 1px solid rgba(77, 107, 254, 0.35); }
.badge-user { background: rgba(148, 163, 184, 0.14); color: #cbd5e1; border: 1px solid var(--border); }
.badge-active { background: var(--success-bg); color: #86efac; }
.badge-disabled { background: var(--danger-bg); color: #fca5a5; }
`

export function renderLoginPage({ appTitle, nextUrl }) {
  const safeTitle = escapeHtml(appTitle)
  const safeNext = escapeHtml(nextUrl)
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>登录 · ${safeTitle}</title>
  <style>
    ${BASE_STYLES}
    .wrap {
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 24px;
    }
    .card {
      width: 100%;
      max-width: 400px;
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 16px;
      padding: 32px 28px;
      box-shadow: 0 24px 60px rgba(0, 0, 0, 0.45);
    }
    .brand {
      display: flex;
      align-items: center;
      gap: 12px;
      margin-bottom: 24px;
    }
    .logo {
      width: 42px;
      height: 42px;
      border-radius: 12px;
      background: linear-gradient(135deg, #4d6bfe, #2563eb);
      display: flex;
      align-items: center;
      justify-content: center;
      font-weight: 700;
      font-size: 18px;
      color: #fff;
      flex-shrink: 0;
    }
    .brand h1 { margin: 0; font-size: 20px; font-weight: 600; }
    .brand p { margin: 2px 0 0; font-size: 13px; color: var(--muted); }
    .pw-wrap { position: relative; }
    .pw-toggle {
      position: absolute;
      right: 10px;
      top: 50%;
      transform: translateY(-50%);
      background: none;
      border: none;
      color: var(--muted);
      cursor: pointer;
      font-size: 12px;
      padding: 4px 6px;
    }
    .pw-toggle:hover { color: var(--text); }
    .submit { width: 100%; padding: 11px 16px; font-size: 14px; margin-top: 6px; }
    .foot { margin-top: 18px; text-align: center; font-size: 12px; color: var(--muted); }
  </style>
</head>
<body>
  <div class="wrap">
    <main class="card">
      <div class="brand">
        <div class="logo">DS</div>
        <div>
          <h1>${safeTitle}</h1>
          <p>请先登录以访问工作台</p>
        </div>
      </div>

      <div id="err" class="alert alert-error" role="alert"></div>

      <form id="login-form" novalidate>
        <input type="hidden" id="next" value="${safeNext}" />
        <div class="field">
          <label class="label" for="username">用户名</label>
          <input id="username" class="input" type="text" autocomplete="username" placeholder="请输入用户名" required autofocus />
        </div>
        <div class="field">
          <label class="label" for="password">密码</label>
          <div class="pw-wrap">
            <input id="password" class="input" type="password" autocomplete="current-password" placeholder="请输入密码" required style="padding-right: 54px;" />
            <button type="button" id="toggle-pw" class="pw-toggle">显示</button>
          </div>
        </div>
        <button id="submit-btn" class="btn btn-primary submit" type="submit">登录</button>
      </form>

      <div class="foot">受保护的 DeepSeek Harness 实例 · 认证通过后自动进入</div>
    </main>
  </div>

  <script>
    const form = document.getElementById('login-form');
    const errBox = document.getElementById('err');
    const btn = document.getElementById('submit-btn');
    const pwInput = document.getElementById('password');
    const toggleBtn = document.getElementById('toggle-pw');

    toggleBtn.addEventListener('click', () => {
      const showing = pwInput.type === 'text';
      pwInput.type = showing ? 'password' : 'text';
      toggleBtn.textContent = showing ? '显示' : '隐藏';
    });

    function showError(msg) {
      errBox.textContent = msg;
      errBox.classList.add('show');
    }

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      errBox.classList.remove('show');
      const username = document.getElementById('username').value.trim();
      const password = pwInput.value;
      const next = document.getElementById('next').value || '/';

      if (!username || !password) {
        showError('请输入用户名和密码');
        return;
      }

      btn.disabled = true;
      btn.textContent = '登录中...';
      try {
        const res = await fetch('/_auth/api/login', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ username, password, next }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          showError(data.error || '登录失败，请重试');
          return;
        }
        window.location.replace(data.redirect || '/');
      } catch {
        showError('网络错误，无法连接认证网关');
      } finally {
        btn.disabled = false;
        btn.textContent = '登录';
      }
    });
  </script>
</body>
</html>`
}

export function renderStartingPage({ appTitle }) {
  const safeTitle = escapeHtml(appTitle)
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>正在启动 · ${safeTitle}</title>
  <style>
    ${BASE_STYLES}
    .wrap { min-height: 100vh; display: flex; align-items: center; justify-content: center; padding: 24px; }
    .card {
      max-width: 420px; width: 100%; background: var(--surface); border: 1px solid var(--border);
      border-radius: 16px; padding: 32px; text-align: center;
    }
    .spinner {
      width: 38px; height: 38px; margin: 0 auto 16px;
      border: 3px solid rgba(148, 163, 184, 0.2); border-top-color: var(--accent);
      border-radius: 50%; animation: spin 0.9s linear infinite;
    }
    @keyframes spin { to { transform: rotate(360deg); } }
    h1 { margin: 0 0 8px; font-size: 18px; }
    p { margin: 0; font-size: 13px; color: var(--muted); }
  </style>
</head>
<body>
  <div class="wrap">
    <div class="card">
      <div class="spinner"></div>
      <h1>${safeTitle} 正在启动</h1>
      <p>认证已通过，正在等待 DeepSeek Harness 后端就绪，完成后将自动跳转...</p>
    </div>
  </div>
  <script>
    async function poll() {
      try {
        const res = await fetch('/_auth/health', { cache: 'no-store' });
        const data = await res.json();
        if (data && data.dshReady) {
          window.location.reload();
          return;
        }
      } catch {}
      setTimeout(poll, 1200);
    }
    setTimeout(poll, 800);
  </script>
</body>
</html>`
}

export function renderAccountPage({ appTitle, user }) {
  const safeTitle = escapeHtml(appTitle)
  const safeUser = escapeHtml(user.username)
  const safeDisplay = escapeHtml(user.displayName || user.username)
  const isAdmin = user.role === 'admin'
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>个人账号 · ${safeTitle}</title>
  <style>
    ${BASE_STYLES}
    .topbar {
      display: flex; align-items: center; justify-content: space-between;
      padding: 14px 24px; border-bottom: 1px solid var(--border); background: rgba(18, 26, 47, 0.85);
      backdrop-filter: blur(8px);
    }
    .topbar-left, .topbar-right { display: flex; align-items: center; gap: 10px; }
    .container { max-width: 560px; margin: 36px auto; padding: 0 20px; }
    .card { background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius); padding: 24px; margin-bottom: 20px; }
    .card h2 { margin: 0 0 16px; font-size: 16px; }
    .meta { display: grid; grid-template-columns: 110px 1fr; gap: 10px; font-size: 14px; }
    .meta .k { color: var(--muted); }
  </style>
</head>
<body>
  <header class="topbar">
    <div class="topbar-left">
      <strong>${safeTitle}</strong>
      <span class="badge ${isAdmin ? 'badge-admin' : 'badge-user'}">${isAdmin ? '管理员' : '普通用户'}</span>
    </div>
    <div class="topbar-right">
      <a class="btn" href="/">返回工作台</a>
      ${isAdmin ? '<a class="btn" href="/_auth/admin">用户管理</a>' : ''}
      <button id="logout-btn" class="btn btn-danger" type="button">退出登录</button>
    </div>
  </header>

  <main class="container">
    <section class="card">
      <h2>当前账号</h2>
      <div class="meta">
        <div class="k">用户名</div><div>${safeUser}</div>
        <div class="k">显示名称</div><div>${safeDisplay}</div>
        <div class="k">角色</div><div>${isAdmin ? '管理员 (admin)' : '普通用户 (user)'}</div>
      </div>
    </section>

    <section class="card">
      <h2>修改密码</h2>
      <div id="msg" class="alert"></div>
      <form id="pw-form">
        <div class="field">
          <label class="label" for="cur">当前密码</label>
          <input id="cur" class="input" type="password" autocomplete="current-password" required />
        </div>
        <div class="field">
          <label class="label" for="nw">新密码（至少 6 位）</label>
          <input id="nw" class="input" type="password" autocomplete="new-password" minlength="6" required />
        </div>
        <div class="field">
          <label class="label" for="cf">确认新密码</label>
          <input id="cf" class="input" type="password" autocomplete="new-password" minlength="6" required />
        </div>
        <button class="btn btn-primary" type="submit">保存新密码</button>
      </form>
    </section>
  </main>

  <script>
    let csrfToken = '';
    async function init() {
      const res = await fetch('/_auth/api/me', { cache: 'no-store' });
      if (res.status === 401) { window.location.replace('/login'); return; }
      const data = await res.json();
      csrfToken = data.csrfToken;
    }
    init();

    const msgBox = document.getElementById('msg');
    function showMsg(text, ok) {
      msgBox.textContent = text;
      msgBox.className = 'alert show ' + (ok ? 'alert-success' : 'alert-error');
    }

    document.getElementById('pw-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const currentPassword = document.getElementById('cur').value;
      const newPassword = document.getElementById('nw').value;
      const confirmPassword = document.getElementById('cf').value;
      if (newPassword !== confirmPassword) {
        showMsg('两次输入的新密码不一致', false);
        return;
      }
      const res = await fetch('/_auth/api/password', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-csrf-token': csrfToken },
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        showMsg(data.error || '修改密码失败', false);
        return;
      }
      e.target.reset();
      showMsg('密码已更新，其他设备会话已自动下线', true);
    });

    document.getElementById('logout-btn').addEventListener('click', async () => {
      await fetch('/_auth/api/logout', { method: 'POST', headers: { 'x-csrf-token': csrfToken } });
      window.location.replace('/login');
    });
  </script>
</body>
</html>`
}

export function renderAdminPage({ appTitle, user }) {
  const safeTitle = escapeHtml(appTitle)
  const safeUser = escapeHtml(user.username)
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>用户管理 · ${safeTitle}</title>
  <style>
    ${BASE_STYLES}
    .topbar {
      display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 12px;
      padding: 14px 24px; border-bottom: 1px solid var(--border); background: rgba(18, 26, 47, 0.85);
      backdrop-filter: blur(8px); position: sticky; top: 0; z-index: 10;
    }
    .topbar-left, .topbar-right { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
    .container { max-width: 1120px; margin: 28px auto; padding: 0 20px 48px; }
    .stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 14px; margin-bottom: 22px; }
    .stat { background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius); padding: 16px 18px; }
    .stat .k { font-size: 12px; color: var(--muted); }
    .stat .v { font-size: 26px; font-weight: 700; margin-top: 4px; }
    .panel { background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius); overflow: hidden; margin-bottom: 22px; }
    .panel-head {
      display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 12px;
      padding: 16px 20px; border-bottom: 1px solid var(--border);
    }
    .panel-head h2 { margin: 0; font-size: 16px; }
    .toolbar { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
    .table-wrap { overflow-x: auto; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; }
    th, td { text-align: left; padding: 12px 16px; border-bottom: 1px solid var(--border); white-space: nowrap; }
    th { color: var(--muted); font-weight: 500; font-size: 12px; background: rgba(11, 16, 32, 0.35); }
    tr:last-child td { border-bottom: none; }
    .actions { display: flex; gap: 6px; flex-wrap: wrap; }
    .muted { color: var(--muted); font-size: 12px; }
    .modal-mask {
      position: fixed; inset: 0; background: rgba(0, 0, 0, 0.65); display: none;
      align-items: center; justify-content: center; padding: 20px; z-index: 50;
    }
    .modal-mask.open { display: flex; }
    .modal {
      width: 100%; max-width: 440px; background: var(--surface); border: 1px solid var(--border);
      border-radius: 14px; padding: 22px; box-shadow: 0 24px 60px rgba(0, 0, 0, 0.55);
    }
    .modal h3 { margin: 0 0 16px; font-size: 16px; }
    .modal-foot { display: flex; justify-content: flex-end; gap: 10px; margin-top: 18px; }
  </style>
</head>
<body>
  <header class="topbar">
    <div class="topbar-left">
      <strong>${safeTitle} · 用户管理</strong>
      <span class="badge badge-admin">管理员：${safeUser}</span>
    </div>
    <div class="topbar-right">
      <a class="btn btn-primary" href="/">进入 DeepSeek Harness</a>
      <a class="btn" href="/_auth/account">个人改密</a>
      <button id="logout-btn" class="btn btn-danger" type="button">退出登录</button>
    </div>
  </header>

  <main class="container">
    <div id="global-alert" class="alert"></div>

    <section class="stats">
      <div class="stat"><div class="k">总用户数</div><div id="st-total" class="v">-</div></div>
      <div class="stat"><div class="k">启用账号</div><div id="st-active" class="v">-</div></div>
      <div class="stat"><div class="k">管理员</div><div id="st-admin" class="v">-</div></div>
      <div class="stat"><div class="k">活跃会话</div><div id="st-sessions" class="v">-</div></div>
    </section>

    <section class="panel">
      <div class="panel-head">
        <h2>用户列表（SQLite）</h2>
        <div class="toolbar">
          <input id="search" class="input" style="width: 220px; padding: 7px 10px;" placeholder="搜索用户名 / 显示名称..." />
          <button id="refresh-btn" class="btn" type="button">刷新</button>
          <button id="create-btn" class="btn btn-primary" type="button">+ 新建用户</button>
        </div>
      </div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>用户名</th>
              <th>显示名称</th>
              <th>角色</th>
              <th>状态</th>
              <th>活跃会话</th>
              <th>最近登录</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody id="users-body">
            <tr><td colspan="7" class="muted">加载中...</td></tr>
          </tbody>
        </table>
      </div>
    </section>

    <section class="panel">
      <div class="panel-head">
        <h2>最近审计日志</h2>
        <button id="refresh-audit-btn" class="btn btn-sm" type="button">刷新日志</button>
      </div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>时间</th>
              <th>操作者</th>
              <th>事件</th>
              <th>目标账号</th>
              <th>来源 IP</th>
              <th>详情</th>
            </tr>
          </thead>
          <tbody id="audit-body">
            <tr><td colspan="6" class="muted">加载中...</td></tr>
          </tbody>
        </table>
      </div>
    </section>
  </main>

  <!-- Create / Edit User Modal -->
  <div id="user-modal" class="modal-mask">
    <div class="modal">
      <h3 id="modal-title">新建用户</h3>
      <div id="modal-err" class="alert alert-error"></div>
      <form id="user-form">
        <input type="hidden" id="edit-id" />
        <div class="field" id="username-field">
          <label class="label" for="f-username">用户名（2-64位字母/数字/._-）</label>
          <input id="f-username" class="input" type="text" required />
        </div>
        <div class="field">
          <label class="label" for="f-display">显示名称</label>
          <input id="f-display" class="input" type="text" placeholder="可选" />
        </div>
        <div class="field" id="password-field">
          <label class="label" for="f-password">初始密码（至少 6 位）</label>
          <input id="f-password" class="input" type="password" minlength="6" />
        </div>
        <div class="field">
          <label class="label" for="f-role">角色</label>
          <select id="f-role" class="select">
            <option value="user">普通用户 (user)</option>
            <option value="admin">管理员 (admin)</option>
          </select>
        </div>
        <div class="field" id="active-field" style="display: none;">
          <label class="label" for="f-active">账号状态</label>
          <select id="f-active" class="select">
            <option value="true">启用</option>
            <option value="false">禁用（将立即踢下线）</option>
          </select>
        </div>
        <div class="modal-foot">
          <button type="button" class="btn" id="cancel-user-modal">取消</button>
          <button type="submit" class="btn btn-primary" id="save-user-btn">保存</button>
        </div>
      </form>
    </div>
  </div>

  <!-- Reset Password Modal -->
  <div id="pw-modal" class="modal-mask">
    <div class="modal">
      <h3 id="pw-modal-title">重置密码</h3>
      <div id="pw-modal-err" class="alert alert-error"></div>
      <form id="reset-pw-form">
        <input type="hidden" id="pw-user-id" />
        <div class="field">
          <label class="label" for="reset-pw-input">新密码（至少 6 位，重置后将强制该用户重新登录）</label>
          <input id="reset-pw-input" class="input" type="password" minlength="6" required />
        </div>
        <div class="modal-foot">
          <button type="button" class="btn" id="cancel-pw-modal">取消</button>
          <button type="submit" class="btn btn-primary">确认重置</button>
        </div>
      </form>
    </div>
  </div>

  <script>
    let csrfToken = '';
    let currentUserId = null;
    let allUsers = [];

    const alertBox = document.getElementById('global-alert');
    function toast(text, ok = true) {
      alertBox.textContent = text;
      alertBox.className = 'alert show ' + (ok ? 'alert-success' : 'alert-error');
      clearTimeout(toast._t);
      toast._t = setTimeout(() => alertBox.classList.remove('show'), 4500);
    }

    function fmtTime(iso) {
      if (!iso) return '-';
      const d = new Date(iso);
      return Number.isNaN(d.getTime()) ? iso : d.toLocaleString('zh-CN', { hour12: false });
    }

    function esc(s) {
      return String(s ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
    }

    async function api(url, opts = {}) {
      const headers = { ...(opts.headers || {}) };
      if (opts.method && opts.method !== 'GET') headers['x-csrf-token'] = csrfToken;
      if (opts.body) headers['content-type'] = 'application/json';
      const res = await fetch(url, { ...opts, headers, cache: 'no-store' });
      if (res.status === 401) { window.location.replace('/login'); return null; }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || ('请求失败 (' + res.status + ')'));
      return data;
    }

    async function loadUsers() {
      const data = await api('/_auth/api/admin/users');
      if (!data) return;
      allUsers = data.users || [];
      document.getElementById('st-total').textContent = allUsers.length;
      document.getElementById('st-active').textContent = allUsers.filter(u => u.isActive).length;
      document.getElementById('st-admin').textContent = allUsers.filter(u => u.role === 'admin').length;
      document.getElementById('st-sessions').textContent = allUsers.reduce((acc, u) => acc + (u.activeSessions || 0), 0);
      renderUsers();
    }

    function renderUsers() {
      const q = document.getElementById('search').value.trim().toLowerCase();
      const filtered = allUsers.filter(u =>
        !q || u.username.toLowerCase().includes(q) || (u.displayName || '').toLowerCase().includes(q)
      );
      const tbody = document.getElementById('users-body');
      if (filtered.length === 0) {
        tbody.innerHTML = '<tr><td colspan="7" class="muted">没有匹配的用户</td></tr>';
        return;
      }
      tbody.innerHTML = filtered.map(u => {
        const isSelf = u.id === currentUserId;
        const builtinTag = u.isBuiltin ? ' <span class="muted">(内置)</span>' : '';
        const selfTag = isSelf ? ' <span class="muted">(当前)</span>' : '';
        return '<tr>' +
          '<td><strong>' + esc(u.username) + '</strong>' + builtinTag + selfTag + '</td>' +
          '<td>' + esc(u.displayName || '-') + '</td>' +
          '<td><span class="badge ' + (u.role === 'admin' ? 'badge-admin' : 'badge-user') + '">' + esc(u.role) + '</span></td>' +
          '<td><span class="badge ' + (u.isActive ? 'badge-active' : 'badge-disabled') + '">' + (u.isActive ? '启用' : '禁用') + '</span></td>' +
          '<td>' + esc(u.activeSessions) + '</td>' +
          '<td class="muted">' + esc(fmtTime(u.lastLoginAt)) + '</td>' +
          '<td><div class="actions">' +
            '<button class="btn btn-sm" data-act="edit" data-id="' + u.id + '">编辑</button>' +
            '<button class="btn btn-sm" data-act="reset" data-id="' + u.id + '">改密</button>' +
            (u.activeSessions > 0 ? '<button class="btn btn-sm" data-act="revoke" data-id="' + u.id + '">下线</button>' : '') +
            (!isSelf ? '<button class="btn btn-sm btn-danger" data-act="delete" data-id="' + u.id + '">删除</button>' : '') +
          '</div></td>' +
        '</tr>';
      }).join('');
    }

    async function loadAudit() {
      const data = await api('/_auth/api/admin/audit?limit=40');
      if (!data) return;
      const tbody = document.getElementById('audit-body');
      const logs = data.logs || [];
      if (logs.length === 0) {
        tbody.innerHTML = '<tr><td colspan="6" class="muted">暂无记录</td></tr>';
        return;
      }
      tbody.innerHTML = logs.map(l =>
        '<tr>' +
          '<td class="muted">' + esc(fmtTime(l.createdAt)) + '</td>' +
          '<td>' + esc(l.actorUsername || '-') + '</td>' +
          '<td>' + esc(l.action) + '</td>' +
          '<td>' + esc(l.targetUsername || '-') + '</td>' +
          '<td class="muted">' + esc(l.ip || '-') + '</td>' +
          '<td class="muted">' + esc(l.detail || '-') + '</td>' +
        '</tr>'
      ).join('');
    }

    const userModal = document.getElementById('user-modal');
    const modalErr = document.getElementById('modal-err');
    function openCreateModal() {
      modalErr.classList.remove('show');
      document.getElementById('modal-title').textContent = '新建用户';
      document.getElementById('edit-id').value = '';
      document.getElementById('username-field').style.display = 'block';
      document.getElementById('password-field').style.display = 'block';
      document.getElementById('active-field').style.display = 'none';
      document.getElementById('f-username').value = '';
      document.getElementById('f-username').required = true;
      document.getElementById('f-display').value = '';
      document.getElementById('f-password').value = '';
      document.getElementById('f-password').required = true;
      document.getElementById('f-role').value = 'user';
      userModal.classList.add('open');
      document.getElementById('f-username').focus();
    }

    function openEditModal(u) {
      modalErr.classList.remove('show');
      document.getElementById('modal-title').textContent = '编辑用户：' + u.username;
      document.getElementById('edit-id').value = String(u.id);
      document.getElementById('username-field').style.display = 'none';
      document.getElementById('password-field').style.display = 'none';
      document.getElementById('active-field').style.display = 'block';
      document.getElementById('f-username').required = false;
      document.getElementById('f-password').required = false;
      document.getElementById('f-display').value = u.displayName || '';
      document.getElementById('f-role').value = u.role;
      document.getElementById('f-active').value = u.isActive ? 'true' : 'false';
      userModal.classList.add('open');
    }

    const pwModal = document.getElementById('pw-modal');
    const pwErr = document.getElementById('pw-modal-err');
    function openResetModal(u) {
      pwErr.classList.remove('show');
      document.getElementById('pw-modal-title').textContent = '重置密码：' + u.username;
      document.getElementById('pw-user-id').value = String(u.id);
      document.getElementById('reset-pw-input').value = '';
      pwModal.classList.add('open');
      document.getElementById('reset-pw-input').focus();
    }

    document.getElementById('create-btn').addEventListener('click', openCreateModal);
    document.getElementById('cancel-user-modal').addEventListener('click', () => userModal.classList.remove('open'));
    document.getElementById('cancel-pw-modal').addEventListener('click', () => pwModal.classList.remove('open'));
    document.getElementById('refresh-btn').addEventListener('click', () => { loadUsers(); loadAudit(); });
    document.getElementById('refresh-audit-btn').addEventListener('click', loadAudit);
    document.getElementById('search').addEventListener('input', renderUsers);

    document.getElementById('user-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      modalErr.classList.remove('show');
      const editId = document.getElementById('edit-id').value;
      try {
        if (!editId) {
          await api('/_auth/api/admin/users', {
            method: 'POST',
            body: JSON.stringify({
              username: document.getElementById('f-username').value.trim(),
              displayName: document.getElementById('f-display').value.trim(),
              password: document.getElementById('f-password').value,
              role: document.getElementById('f-role').value,
            }),
          });
          toast('用户创建成功');
        } else {
          await api('/_auth/api/admin/users/' + editId, {
            method: 'PATCH',
            body: JSON.stringify({
              displayName: document.getElementById('f-display').value.trim(),
              role: document.getElementById('f-role').value,
              isActive: document.getElementById('f-active').value === 'true',
            }),
          });
          toast('用户信息已更新');
        }
        userModal.classList.remove('open');
        await Promise.all([loadUsers(), loadAudit()]);
      } catch (err) {
        modalErr.textContent = err.message;
        modalErr.classList.add('show');
      }
    });

    document.getElementById('reset-pw-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      pwErr.classList.remove('show');
      const id = document.getElementById('pw-user-id').value;
      try {
        await api('/_auth/api/admin/users/' + id + '/reset-password', {
          method: 'POST',
          body: JSON.stringify({ newPassword: document.getElementById('reset-pw-input').value }),
        });
        pwModal.classList.remove('open');
        toast('密码已重置并强制下线旧会话');
        await Promise.all([loadUsers(), loadAudit()]);
      } catch (err) {
        pwErr.textContent = err.message;
        pwErr.classList.add('show');
      }
    });

    document.getElementById('users-body').addEventListener('click', async (e) => {
      const btn = e.target.closest('button[data-act]');
      if (!btn) return;
      const act = btn.dataset.act;
      const id = Number(btn.dataset.id);
      const u = allUsers.find(x => x.id === id);
      if (!u) return;

      if (act === 'edit') return openEditModal(u);
      if (act === 'reset') return openResetModal(u);
      if (act === 'revoke') {
        if (!confirm('确认强制下线用户 "' + u.username + '" 的所有活跃会话吗？')) return;
        try {
          await api('/_auth/api/admin/users/' + id + '/revoke-sessions', { method: 'POST' });
          toast('已强制下线 ' + u.username);
          await Promise.all([loadUsers(), loadAudit()]);
        } catch (err) { toast(err.message, false); }
      }
      if (act === 'delete') {
        if (!confirm('确认永久删除用户 "' + u.username + '" 吗？此操作不可恢复。')) return;
        try {
          await api('/_auth/api/admin/users/' + id, { method: 'DELETE' });
          toast('已删除用户 ' + u.username);
          await Promise.all([loadUsers(), loadAudit()]);
        } catch (err) { toast(err.message, false); }
      }
    });

    document.getElementById('logout-btn').addEventListener('click', async () => {
      await api('/_auth/api/logout', { method: 'POST' });
      window.location.replace('/login');
    });

    (async () => {
      const me = await api('/_auth/api/me');
      if (!me) return;
      csrfToken = me.csrfToken;
      currentUserId = me.user.id;
      await Promise.all([loadUsers(), loadAudit()]);
    })();
  </script>
</body>
</html>`
}

export function renderWidgetScript() {
  return `(function () {
  if (window.__DSH_AUTH_WIDGET_MOUNTED__) return;
  window.__DSH_AUTH_WIDGET_MOUNTED__ = true;

  var STORAGE_KEY = 'dsh_auth_widget_pos_v1';
  var MARGIN = 8;
  var DRAG_THRESHOLD = 5;

  fetch('/_auth/api/me', { cache: 'no-store' })
    .then(function (res) {
      if (res.status === 401) { window.location.replace('/login'); return null; }
      return res.json();
    })
    .then(function (data) {
      if (!data || !data.user) return;
      var user = data.user;
      var csrfToken = data.csrfToken;

      var host = document.createElement('div');
      host.id = 'dsh-auth-widget-host';
      host.style.cssText = 'position:fixed;top:50px;right:14px;z-index:2147483647;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"PingFang SC",sans-serif;touch-action:none;';
      var shadow = host.attachShadow({ mode: 'open' });

      var style = document.createElement('style');
      style.textContent = [
        '.wrap{position:relative;user-select:none;-webkit-user-select:none;}',
        '.pill{display:flex;align-items:center;gap:7px;padding:6px 10px;border-radius:999px;background:rgba(15,23,42,0.88);color:#f1f5f9;border:1px solid rgba(148,163,184,0.28);backdrop-filter:blur(8px);cursor:grab;font-size:12px;box-shadow:0 8px 24px rgba(0,0,0,0.28);transition:opacity .15s,box-shadow .15s;opacity:.84;touch-action:none;}',
        '.pill:hover,.wrap.open .pill{opacity:1;}',
        '.wrap.dragging .pill{cursor:grabbing;opacity:1;box-shadow:0 12px 28px rgba(0,0,0,0.42);}',
        '.avatar{width:20px;height:20px;border-radius:50%;background:#4d6bfe;color:#fff;display:flex;align-items:center;justify-content:center;font-size:11px;font-weight:700;flex-shrink:0;}',
        '.label{max-width:96px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}',
        '@media (max-width:640px){.pill{padding:5px 8px;gap:5px;}.label{max-width:64px;}}',
        '.menu{position:absolute;right:0;top:40px;min-width:180px;background:#121a2f;border:1px solid rgba(148,163,184,0.25);border-radius:10px;padding:6px;box-shadow:0 16px 40px rgba(0,0,0,0.45);display:none;flex-direction:column;gap:2px;}',
        '.wrap.open .menu{display:flex;}',
        '.head{padding:6px 10px 8px;border-bottom:1px solid rgba(148,163,184,0.16);margin-bottom:4px;}',
        '.name{font-size:13px;font-weight:600;color:#f8fafc;}',
        '.role{font-size:11px;color:#94a3b8;margin-top:2px;}',
        '.item{display:block;width:100%;text-align:left;padding:7px 10px;border-radius:7px;border:none;background:transparent;color:#e2e8f0;font-size:12px;cursor:pointer;text-decoration:none;box-sizing:border-box;}',
        '.item:hover{background:rgba(148,163,184,0.14);}',
        '.item.danger{color:#fca5a5;}',
        '.item.danger:hover{background:rgba(239,68,68,0.18);}'
      ].join('');

      var wrap = document.createElement('div');
      wrap.className = 'wrap';

      var menu = document.createElement('div');
      menu.className = 'menu';

      var head = document.createElement('div');
      head.className = 'head';
      var nameEl = document.createElement('div');
      nameEl.className = 'name';
      nameEl.textContent = user.displayName || user.username;
      var roleEl = document.createElement('div');
      roleEl.className = 'role';
      roleEl.textContent = '@' + user.username + ' · ' + (user.role === 'admin' ? '管理员' : '普通用户');
      head.appendChild(nameEl);
      head.appendChild(roleEl);
      menu.appendChild(head);

      if (user.role === 'admin') {
        var adminLink = document.createElement('a');
        adminLink.className = 'item';
        adminLink.href = '/_auth/admin';
        adminLink.textContent = '用户管理后台';
        menu.appendChild(adminLink);
      }

      var accountLink = document.createElement('a');
      accountLink.className = 'item';
      accountLink.href = '/_auth/account';
      accountLink.textContent = '账号与修改密码';
      menu.appendChild(accountLink);

      var logoutBtn = document.createElement('button');
      logoutBtn.type = 'button';
      logoutBtn.className = 'item danger';
      logoutBtn.textContent = '退出登录';
      logoutBtn.addEventListener('click', function () {
        fetch('/_auth/api/logout', { method: 'POST', headers: { 'x-csrf-token': csrfToken } })
          .finally(function () { window.location.replace('/login'); });
      });
      menu.appendChild(logoutBtn);

      var pill = document.createElement('button');
      pill.type = 'button';
      pill.className = 'pill';
      pill.title = '账号菜单（可拖动位置）';
      var av = document.createElement('span');
      av.className = 'avatar';
      av.textContent = (user.username || 'U').slice(0, 1).toUpperCase();
      var label = document.createElement('span');
      label.className = 'label';
      label.textContent = user.username;
      pill.appendChild(av);
      pill.appendChild(label);

      wrap.appendChild(menu);
      wrap.appendChild(pill);
      shadow.appendChild(style);
      shadow.appendChild(wrap);
      document.body.appendChild(host);

      function clamp(val, min, max) {
        return Math.max(min, Math.min(max, val));
      }

      function applyPosition(left, top) {
        var rect = host.getBoundingClientRect();
        var maxLeft = Math.max(MARGIN, window.innerWidth - rect.width - MARGIN);
        var maxTop = Math.max(MARGIN, window.innerHeight - rect.height - MARGIN);
        var x = Math.round(clamp(left, MARGIN, maxLeft));
        var y = Math.round(clamp(top, MARGIN, maxTop));
        host.style.left = x + 'px';
        host.style.top = y + 'px';
        host.style.right = 'auto';
        host.style.bottom = 'auto';
        return { x: x, y: y };
      }

      function updateMenuDirection() {
        var rect = host.getBoundingClientRect();
        var openDown = rect.top + rect.height / 2 < window.innerHeight / 2;
        var alignLeft = rect.left + rect.width / 2 < window.innerWidth / 2;
        if (openDown) {
          menu.style.top = (rect.height + 8) + 'px';
          menu.style.bottom = 'auto';
        } else {
          menu.style.bottom = (rect.height + 8) + 'px';
          menu.style.top = 'auto';
        }
        if (alignLeft) {
          menu.style.left = '0';
          menu.style.right = 'auto';
        } else {
          menu.style.right = '0';
          menu.style.left = 'auto';
        }
      }

      function restorePosition() {
        var saved = null;
        try {
          saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
        } catch (e) {}
        if (saved && typeof saved.x === 'number' && typeof saved.y === 'number') {
          applyPosition(saved.x, saved.y);
        } else {
          var rect = host.getBoundingClientRect();
          applyPosition(window.innerWidth - rect.width - 14, 50);
        }
      }

      restorePosition();

      var dragState = null;
      var suppressNextClick = false;

      pill.addEventListener('pointerdown', function (e) {
        if (e.button !== 0 && e.pointerType === 'mouse') return;
        var rect = host.getBoundingClientRect();
        dragState = {
          pointerId: e.pointerId,
          startX: e.clientX,
          startY: e.clientY,
          originLeft: rect.left,
          originTop: rect.top,
          moved: false
        };
        try { pill.setPointerCapture(e.pointerId); } catch (err) {}
      });

      pill.addEventListener('pointermove', function (e) {
        if (!dragState || e.pointerId !== dragState.pointerId) return;
        var dx = e.clientX - dragState.startX;
        var dy = e.clientY - dragState.startY;
        if (!dragState.moved) {
          if (Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
          dragState.moved = true;
          wrap.classList.add('dragging');
          wrap.classList.remove('open');
        }
        applyPosition(dragState.originLeft + dx, dragState.originTop + dy);
      });

      function endDrag(e) {
        if (!dragState || e.pointerId !== dragState.pointerId) return;
        var wasDragged = dragState.moved;
        try { pill.releasePointerCapture(e.pointerId); } catch (err) {}
        dragState = null;
        wrap.classList.remove('dragging');
        if (wasDragged) {
          suppressNextClick = true;
          var rect = host.getBoundingClientRect();
          var pos = applyPosition(rect.left, rect.top);
          try { localStorage.setItem(STORAGE_KEY, JSON.stringify(pos)); } catch (err) {}
          setTimeout(function () { suppressNextClick = false; }, 0);
        }
      }

      pill.addEventListener('pointerup', endDrag);
      pill.addEventListener('pointercancel', endDrag);

      pill.addEventListener('click', function (e) {
        e.stopPropagation();
        if (suppressNextClick) {
          suppressNextClick = false;
          return;
        }
        updateMenuDirection();
        wrap.classList.toggle('open');
      });

      menu.addEventListener('click', function (e) {
        e.stopPropagation();
      });

      document.addEventListener('click', function () {
        wrap.classList.remove('open');
      });

      window.addEventListener('resize', function () {
        var rect = host.getBoundingClientRect();
        applyPosition(rect.left, rect.top);
        if (wrap.classList.contains('open')) updateMenuDirection();
      });
    })
    .catch(function () {});
})();
`
}
