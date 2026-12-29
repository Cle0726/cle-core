// Runs in every page of a school's site: tells the app when a sign-in form is there, what the user signed in
// with, and when the form is gone; fills the form in again when the school has forgotten the user.
(function () {
  if (window.top !== window || window.pinkieFillSignIn) return;

  function send(action, data) {
    var message = JSON.stringify({ action: action, data: data || {} });
    if (window.pinkieTimetable) window.pinkieTimetable.postMessage(message);
    else if (window.webkit && window.webkit.messageHandlers.pinkieTimetable) window.webkit.messageHandlers.pinkieTimetable.postMessage(message);
  }

  function about(field) {
    return [field.id, field.name, field.placeholder, field.getAttribute('aria-label')].join(' ');
  }

  function shown(field) {
    return field.getClientRects().length > 0 && getComputedStyle(field).visibility !== 'hidden' && !field.disabled;
  }

  // Plain loops below: Zhengfang's pages replace filter, indexOf and trim with versions of their own.
  function all(within, what, wanted) {
    var found = [];
    var list = within.querySelectorAll(what);
    for (var i = 0; i < list.length; i++) if (wanted(list[i])) found[found.length] = list[i];
    return found;
  }

  function isCode(field) {
    return /验证码|captcha|yzm|vcode|verif|checkcode/i.test(about(field));
  }

  // Zhengfang's password field calls itself text until it is touched.
  function isSecret(field) {
    return field.type === 'password' || /密码|passw|pwd/i.test(about(field));
  }

  // One name, one password. Pages for a new password have more of them and are left alone.
  function form() {
    var name = null;
    var secret = null;
    var code = false;
    var secrets = 0;
    var fields = all(document, 'input', function (field) {
      return shown(field) && /^(text|password|tel|number|email|)$/.test(field.getAttribute('type') || '');
    });
    for (var i = 0; i < fields.length; i++) {
      if (isCode(fields[i])) code = true;
      else if (isSecret(fields[i])) {
        secrets++;
        secret = fields[i];
      } else if (!secret) name = fields[i];
    }
    return name && secrets === 1 ? { name: name, secret: secret, code: code } : null;
  }

  // A code to scan with WeChat is a sign-in too, though there is nothing to fill in. Codes on ordinary pages
  // (follow us, get the app) do not say 登录 next to it and are not one.
  function scan() {
    if (/(^|\.)weixin\.qq\.com$/.test(location.hostname)) return true;
    var frames = all(document, 'iframe', function (frame) {
      return frame.getClientRects().length > 0 && /^https?:\/\/([^/]+\.)?weixin\.qq\.com\//.test(frame.src);
    });
    if (frames.length) return true;
    var words = document.body ? document.body.innerText : '';
    if (!/(微信|扫码|扫一扫)[^。\n]{0,8}登录|登录[^。\n]{0,8}(扫码|扫一扫)/.test(words)) return false;
    return all(document, 'img, canvas, svg', function (code) {
      var box = code.getBoundingClientRect();
      var near = code.parentElement;
      var hint = [code.id, code.getAttribute('class'), code.getAttribute('alt'), near && near.id, near && near.getAttribute('class'), String(code.src || '').slice(0, 200)].join(' ');
      return shown(code) && box.width >= 90 && Math.abs(box.width - box.height) <= box.width / 8 && /qr|ewm|erweima|二维码/i.test(hint);
    }).length > 0;
  }

  function button(secret) {
    for (var near = secret.parentElement; near; near = near.parentElement) {
      var found = all(near, 'button, input[type=submit], input[type=button], a, [role=button]', function (item) {
        return item.getClientRects().length > 0 && /^(登录|立即登录|登录教务|login|signin)$/i.test((item.value || item.textContent || '').replace(/\s/g, ''));
      });
      if (found.length) return found[0];
    }
    return null;
  }

  function put(field, value) {
    field.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
    field.dispatchEvent(new Event('change', { bubbles: true }));
    field.blur();
  }

  window.pinkieFillSignIn = function (origin, name, secret, go) {
    var there = form();
    if (location.origin !== origin || !there) return;
    put(there.name, name);
    there.secret.type = 'password';
    put(there.secret, secret);
    var boxes = all(document, 'input[type=checkbox]', function (box) {
      return !box.checked && /记住|免登录|自动登录|remember/i.test(about(box) + ((box.labels && box.labels[0] && box.labels[0].textContent) || ''));
    });
    for (var i = 0; i < boxes.length; i++) boxes[i].click();
    var enter = button(there.secret);
    // A picture to read is for the user.
    if (go && !there.code && enter) setTimeout(function () { enter.click(); }, 300);
  };

  // Before the page's own handlers, which may scramble the password in place. Only what the user did counts.
  function signing(event) {
    if (!event.isTrusted || (event.type === 'keydown' && event.key !== 'Enter')) return;
    var there = form();
    if (there && there.name.value && there.secret.value) send('signin', { name: there.name.value, secret: there.secret.value });
  }
  document.addEventListener('click', signing, true);
  document.addEventListener('keydown', signing, true);

  var said = '';
  // By the clock, not by counting: a page nobody looks at gets its timers less often.
  var since = 0;
  setInterval(function () {
    if (document.readyState !== 'complete') return;
    if (form()) {
      since = 0;
      if (said !== 'form') send((said = 'form'));
    } else if (scan()) {
      since = 0;
      if (said !== 'qr') send((said = 'qr'));
    } else if (!since) {
      since = Date.now();
    } else if (Date.now() - since >= 1200 && said !== 'clear') {
      send((said = 'clear'));
    }
  }, 300);
})();
