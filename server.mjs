// 公网双人聊天室 —— 零依赖，只用 Node 内置模块
// 端口由 Render 通过环境变量 PORT 注入
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const CONFIG_PATH = path.join(DIR, 'config.json');
const MESSAGES_PATH = path.join(DIR, 'messages.json');
const PORT = Number(process.env.PORT || 3000);

function loadConfig() {
  if (!fs.existsSync(CONFIG_PATH)) {
    fs.writeFileSync(CONFIG_PATH, JSON.stringify({
      accounts: [
        { id: 'A', password: '000000' },
        { id: 'B', password: '111111' }
      ]
    }, null, 2));
  }
  return JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
}
function saveConfig(cfg) { fs.writeFileSync(CONFIG_PATH, JSON.stringify(cfg, null, 2)); }
function loadMessages() {
  if (!fs.existsSync(MESSAGES_PATH)) { fs.writeFileSync(MESSAGES_PATH, '[]'); return []; }
  try { return JSON.parse(fs.readFileSync(MESSAGES_PATH, 'utf8')); } catch { return []; }
}
function saveMessages(m) { fs.writeFileSync(MESSAGES_PATH, JSON.stringify(m, null, 2)); }

const tokens = new Map(); // token -> accountId，服务重启即失效，需重新登录（正常）

function json(res, code, obj) {
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(obj));
}
function readBody(req) {
  return new Promise((resolve) => {
    let b = '';
    req.on('data', (c) => { b += c; if (b > 1000000) req.destroy(); });
    req.on('end', () => { try { resolve(JSON.parse(b || '{}')); } catch { resolve({}); } });
  });
}
function accountByToken(token) {
  const id = tokens.get(token);
  if (!id) return null;
  return loadConfig().accounts.find((a) => a.id === id) || null;
}

let HTML = '';
try { HTML = fs.readFileSync(path.join(DIR, 'public', 'index.html'), 'utf8'); } catch { HTML = '<h1>页面缺失</h1>'; }

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    const p = url.pathname;

    if (req.method === 'GET' && (p === '/' || p === '/index.html')) {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      res.end(HTML);
      return;
    }
    if (req.method === 'GET' && p === '/api/health') {
      return json(res, 200, { ok: true });
    }
    if (req.method === 'POST' && p === '/api/login') {
      const { password } = await readBody(req);
      const acc = loadConfig().accounts.find((a) => a.password === String(password || ''));
      if (!acc) return json(res, 401, { ok: false, error: '口令错误' });
      const token = crypto.randomBytes(16).toString('hex');
      tokens.set(token, acc.id);
      return json(res, 200, { ok: true, token, id: acc.id });
    }
    if (req.method === 'GET' && p === '/api/messages') {
      const acc = accountByToken(url.searchParams.get('token'));
      if (!acc) return json(res, 401, { ok: false, error: '未登录' });
      return json(res, 200, { ok: true, messages: loadMessages(), me: acc.id });
    }
    if (req.method === 'POST' && p === '/api/message') {
      const { token, text } = await readBody(req);
      const acc = accountByToken(token);
      if (!acc) return json(res, 401, { ok: false, error: '未登录' });
      const t = String(text || '').trim();
      if (!t) return json(res, 400, { ok: false, error: '空消息' });
      const msgs = loadMessages();
      msgs.push({
        id: Date.now() + '-' + Math.random().toString(36).slice(2, 6),
        from: acc.id,
        text: t.slice(0, 2000),
        time: new Date().toISOString()
      });
      if (msgs.length > 1000) msgs.splice(0, msgs.length - 1000);
      saveMessages(msgs);
      return json(res, 200, { ok: true });
    }
    if (req.method === 'POST' && p === '/api/change-password') {
      const { token, oldPassword, newPassword } = await readBody(req);
      const acc = accountByToken(token);
      if (!acc) return json(res, 401, { ok: false, error: '未登录' });
      const cfg = loadConfig();
      const target = cfg.accounts.find((a) => a.id === acc.id);
      if (target.password !== String(oldPassword || '')) {
        return json(res, 403, { ok: false, error: '当前口令不正确' });
      }
      const np = String(newPassword || '').trim();
      if (np.length < 4) return json(res, 400, { ok: false, error: '新口令至少 4 位' });
      if (cfg.accounts.some((a) => a.id !== acc.id && a.password === np)) {
        return json(res, 400, { ok: false, error: '新口令不能与对方相同' });
      }
      target.password = np;
      saveConfig(cfg);
      // 改口令后让本账号旧 token 失效，需重新登录
      for (const [t, id] of tokens) if (id === acc.id) tokens.delete(t);
      return json(res, 200, { ok: true });
    }
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('not found');
  } catch (e) {
    json(res, 500, { ok: false, error: '服务器错误' });
  }
});

server.listen(PORT, '0.0.0.0', () => console.log('chat listening on port ' + PORT));
