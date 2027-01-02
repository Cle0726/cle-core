// Browser mode observes page state and supports encrypted on-device sign-in recall (same origin only).
(function () {
  if (window.top !== window || window.pinkieFindSchedule || !/^https?:$/.test(location.protocol)) return;
  let last = '', timer;
  const visible = node => node.getClientRects().length > 0 && getComputedStyle(node).visibility !== 'hidden';
  // School pages (e.g. Zhengfang) override Array.prototype.some/filter; iterate directly.
  const any = selector => {
    for (const node of document.querySelectorAll(selector)) {
      if (visible(node)) return true;
    }
    return false;
  };
  const send = (action, data) => {
    const message = JSON.stringify({action, data: data || {}});
    if (window.pinkieTimetable) window.pinkieTimetable.postMessage(message);
    else if (window.webkit?.messageHandlers?.pinkieTimetable) window.webkit.messageHandlers.pinkieTimetable.postMessage(message);
  };
  const about = field => [field.id, field.name, field.placeholder, field.getAttribute('aria-label')].join(' ');
  const isCode = field => {
    const ac = String(field.getAttribute('autocomplete') || '').toLowerCase();
    return ac === 'one-time-code' || /验证码|captcha|yzm|vcode|verif|checkcode|短信/i.test(about(field));
  };
  // Zhengfang/CAS login pages often hide a decoy input[type=password] and turn a text input into password on focus.
  const isSecret = field => field.type === 'password' || /密码|passw|pwd/i.test(about(field));

  // One account input + one password input. SMS-only OTP forms and change-password forms are never captured.
  const passwordForm = () => {
    let name = null, secret = null, code = false, secrets = 0;
    for (const node of document.querySelectorAll('input')) {
      if (!visible(node) || node.disabled) continue;
      const type = String(node.getAttribute('type') || node.type || 'text').toLowerCase();
      if (!/^(?:text|password|tel|number|email|)$/.test(type)) continue;
      if (isCode(node)) code = true;
      else if (isSecret(node)) {
        secrets++;
        secret = node;
      } else if (!secret) {
        name = node;
      }
    }
    return name && secrets === 1 ? {name, secret, code} : null;
  };

  const hasSignInInput = () => {
    for (const node of document.querySelectorAll('input')) {
      if (!visible(node) || node.disabled) continue;
      const type = String(node.getAttribute('type') || node.type || 'text').toLowerCase();
      if (type === 'password' || type === 'tel') return true;
      const ac = String(node.getAttribute('autocomplete') || '').toLowerCase();
      if (ac === 'one-time-code' || ac === 'username' || ac === 'current-password') return true;
      if (/^(?:text|)$/.test(type) && /密码|passw|pwd/i.test(about(node))) return true;
    }
    return false;
  };

  const loginButton = secret => {
    for (let near = secret.parentElement; near; near = near.parentElement) {
      for (const item of near.querySelectorAll('button, input[type=submit], input[type=button], a, [role=button]')) {
        if (!visible(item)) continue;
        const text = (item.value || item.textContent || '').replace(/\s/g, '');
        if (/^(?:登录|立即登录|登录教务|统一身份认证登录|login|signin)$/i.test(text)) return item;
      }
    }
    return null;
  };

  const put = (field, value) => {
    field.focus();
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    if (setter) setter.call(field, value);
    else field.value = value;
    field.dispatchEvent(new Event('input', {bubbles: true}));
    field.dispatchEvent(new Event('change', {bubbles: true}));
    field.blur();
  };

  window.pinkieFillSignIn = function (origin, name, secret, go) {
    if (location.origin !== origin) return;
    const there = passwordForm();
    if (!there) {
      // Cannot auto-submit a non-password page (e.g. SMS OTP tab): tell native so background watch never hangs.
      if (go) send('form');
      return;
    }
    put(there.name, name);
    there.secret.type = 'password';
    put(there.secret, secret);
    for (const box of document.querySelectorAll('input[type=checkbox]')) {
      if (!visible(box) || box.checked) continue;
      const label = (box.labels && box.labels[0] && box.labels[0].textContent) || '';
      if (/记住|免登录|自动登录|remember/i.test(about(box) + ' ' + label)) box.click();
    }
    const enter = loginButton(there.secret);
    // Captcha / SMS code is left to the user; otherwise submit once automatically.
    if (go) {
      if (!there.code && enter) {
        setTimeout(() => {
          enter.click();
          // If an SPA login form refuses without reloading, tell native so it stops trying.
          setTimeout(() => { if (passwordForm()) send('form'); }, 4000);
        }, 300);
      } else {
        // Cannot auto-submit (e.g. captcha or missing button): signal native immediately.
        send('form');
      }
    }
  };

  // Capture only trusted user actions on an explicit account + password form (never SMS/OTP codes).
  const onSignInSubmit = event => {
    if (!event.isTrusted || (event.type === 'keydown' && event.key !== 'Enter')) return;
    const there = passwordForm();
    if (there && there.name.value && there.secret.value) {
      send('signin', {name: there.name.value, secret: there.secret.value});
    }
  };
  document.addEventListener('click', onSignInSubmit, true);
  document.addEventListener('keydown', onSignInSubmit, true);

  function inspect(manual = false) {
    if (!document.body || document.readyState === 'loading') return;
    const text = document.body.innerText || '';
    const qr = any('canvas[id*="qrcode" i], img[src*="qrcode" i], [class*="qrcode" i], iframe[src*="qrconnect" i]');
    const form = hasSignInInput() ||
      /(?:验证码登录|短信登录|扫码登录|登录已过期|请重新登录)/.test(text);
    const table = /课程名(?:称)?/.test(text) && /节次|上课时间|周次/.test(text) ||
      /(?:周|星期)一/.test(text) && /(?:周|星期)五/.test(text) && /节次|第.{1,3}节|课表|周次/.test(text);
    const personal = /退出登录|安全退出|退出系统|我的课表|个人课表|学生课表|我的课程|我的应用|功能菜单/.test(text);
    const menu = /教务系统|教务管理|教学服务|学生服务|课程表|教学管理|应用中心|信息查询|个人中心/.test(text);
    const action = form ? (qr ? 'qr' : 'form') : table || personal || manual ? 'clear' : menu ? 'portal' : 'waiting';
    window.pinkieSignInRequired = form;
    if (action === last || (!form && window.pinkieLooking)) return;
    last = action;
    send(action);
  }

  window.pinkieFindSchedule = () => inspect(true);
  function start() {
    new MutationObserver(() => {
      if (!timer) timer = setTimeout(() => { timer = null; inspect(); }, 350);
    }).observe(document.documentElement, {childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['hidden', 'style', 'class']});
    inspect();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, {once: true});
  else start();
})();
