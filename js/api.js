/**
 * 前端共用：後端呼叫、Google 登入、小工具。
 * 顧客端與後台都載入這支檔案。
 */
const CONFIG = {
  API_URL: 'https://script.google.com/macros/s/AKfycbzJo1hdCJ4hZioSS7hyqoA57UY0VkEBWkfMlj-tE8RwVhnCP27zYkVliVuLjP5lAbMAuw/exec',
  CLIENT_ID: '493524390860-k4e3r5663nilgetja2utmo972vq2ofi5.apps.googleusercontent.com'
};

const TOKEN_KEY = 'dumpling.idToken';

/* 本機開發：在 localhost 網址加 ?dev=團主 或 ?dev=顧客，改連本機測試後端並用測試帳號登入 */
const DEV = (() => {
  if (!/^(localhost|127\.0\.0\.1)$/.test(location.hostname)) return null;
  const who = new URLSearchParams(location.search).get('dev') || sessionStorage.getItem('dumpling.dev');
  if (!who) return null;
  sessionStorage.setItem('dumpling.dev', who);
  CONFIG.API_URL = 'http://localhost:8787';
  const user = who === '團主' ? { email: 'owner@gmail.com', name: '團主' } : { email: 'amy@gmail.com', name: '陳淑芬' };
  const b64 = o => btoa(unescape(encodeURIComponent(JSON.stringify(o)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return { token: b64({ alg: 'none' }) + '.' + b64(Object.assign({ exp: Math.floor(Date.now() / 1000) + 3600 }, user)) + '.dev' };
})();

/* ---------- 小工具 ---------- */
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];

/** 把使用者輸入的文字安全放進 HTML */
function esc(v) {
  return String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

const store = {
  get(k, d = null) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* 無痕模式等情況不影響使用 */ } },
  del(k) { try { localStorage.removeItem(k); } catch { } }
};

let toastTimer;
function toast(msg, kind = '') {
  const t = $('#toast');
  if (!t) return alert(msg);
  t.textContent = msg;
  t.dataset.kind = kind;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2600);
}

/* ---------- 登入 ---------- */
const Auth = {
  token: null,
  user: null,
  listeners: [],

  /** 從 JWT 取出 email、名字、到期時間（只用來顯示，真正的驗證在後端） */
  decode(tok) {
    try {
      const b = tok.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
      const json = decodeURIComponent(atob(b).split('').map(c => '%' + c.charCodeAt(0).toString(16).padStart(2, '0')).join(''));
      return JSON.parse(json);
    } catch { return null; }
  },

  valid(tok) {
    const p = tok && this.decode(tok);
    return !!(p && p.exp * 1000 > Date.now() + 60000);
  },

  init() {
    if (DEV) { this.set(DEV.token, false); setTimeout(() => this.emit(), 0); return; }
    const saved = store.get(TOKEN_KEY);
    if (this.valid(saved)) this.set(saved, false);
    const start = () => {
      google.accounts.id.initialize({
        client_id: CONFIG.CLIENT_ID,
        callback: r => this.set(r.credential, true),
        auto_select: true,
        cancel_on_tap_outside: true,
        use_fedcm_for_prompt: true
      });
      this.emit();
    };
    if (window.google?.accounts?.id) start();
    else window.addEventListener('gsi-ready', start, { once: true });
  },

  set(tok, fresh) {
    this.token = tok;
    const p = this.decode(tok);
    this.user = p ? { email: p.email, name: p.name, picture: p.picture } : null;
    store.set(TOKEN_KEY, tok);
    if (fresh) this.emit();
  },

  clear() {
    this.token = null; this.user = null; store.del(TOKEN_KEY);
    try { google.accounts.id.disableAutoSelect(); } catch { }
    this.emit();
  },

  onChange(fn) { this.listeners.push(fn); },
  emit() { this.listeners.forEach(fn => fn(this.user)); },

  /** 在指定元素放 Google 登入按鈕 */
  button(el, opts = {}) {
    if (!window.google?.accounts?.id || !el) return;
    el.innerHTML = '';
    google.accounts.id.renderButton(el, Object.assign({ theme: 'filled_blue', size: 'large', shape: 'pill', text: 'signin_with', locale: 'zh-TW' }, opts));
  },

  prompt() { try { google.accounts.id.prompt(); } catch { } },

  ok() { return this.valid(this.token); }
};

/* ---------- 後端 ---------- */
class ApiError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

async function api(action, payload = {}, { auth = true } = {}) {
  const body = { action, payload };
  if (auth) {
    if (!Auth.ok()) { Auth.clear(); throw new ApiError('AUTH', '請先登入'); }
    body.idToken = Auth.token;
  }
  let res;
  try {
    res = await fetch(CONFIG.API_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body) });
  } catch {
    throw new ApiError('NETWORK', '連不上伺服器，請檢查網路後再試');
  }
  let json;
  try { json = await res.json(); } catch { throw new ApiError('SERVER', '伺服器回應異常，請稍後再試'); }
  if (!json.ok) {
    if (json.error.code === 'AUTH') Auth.clear();
    throw new ApiError(json.error.code, json.error.message);
  }
  return json.data;
}

/** 按鈕送出時鎖住，避免連點 */
async function busy(btn, fn) {
  if (btn.dataset.busy) return;
  btn.dataset.busy = '1';
  const label = btn.innerHTML;
  btn.disabled = true;
  btn.innerHTML = '<i class="ti ti-loader-2 spin" aria-hidden="true"></i>處理中';
  try { return await fn(); }
  finally { btn.disabled = false; btn.innerHTML = label; delete btn.dataset.busy; }
}

/* ---------- 日期 ---------- */
const WD = ['日', '一', '二', '三', '四', '五', '六'];
function ymdParts(s) { const [y, m, d] = s.split('-').map(Number); return { y, m, d }; }
function dayLabel(s) { const { y, m, d } = ymdParts(s); return `${m}/${d}（${WD[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]}）`; }
function addDays(s, n) { const { y, m, d } = ymdParts(s); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); }
function countdown(iso, current = Date.now()) {
  let s = Math.max(0, Math.floor((new Date(iso) - current) / 1000));
  const d = Math.floor(s / 86400); s %= 86400;
  const h = Math.floor(s / 3600); s %= 3600;
  return `${d} 天 ${h} 時 ${Math.floor(s / 60)} 分`;
}
function money(n) { return Number(n || 0).toLocaleString('zh-TW') + ' 元'; }
