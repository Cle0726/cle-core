// Browser mode observes only page state. The school owns sign-in (including external QR/SSO).
(function () {
  if (window.top !== window || window.pinkieFindSchedule || !/^https?:$/.test(location.protocol)) return;
  let last = '', timer;
  const visible = node => node.getClientRects().length && getComputedStyle(node).visibility !== 'hidden';
  // School pages (e.g. Zhengfang) override Array.prototype.some/filter; iterate directly.
  const any = selector => {
    for (const node of document.querySelectorAll(selector)) {
      if (visible(node)) return true;
    }
    return false;
  };

  function inspect(manual = false) {
    if (!document.body || document.readyState === 'loading') return;
    const text = document.body.innerText || '';
    const qr = any('canvas[id*="qrcode" i], img[src*="qrcode" i], [class*="qrcode" i], iframe[src*="qrconnect" i]');
    const form = any('input[type=password], input[autocomplete=one-time-code], input[autocomplete=username], input[type=tel]') ||
      /(?:验证码登录|短信登录|扫码登录|登录已过期|请重新登录)/.test(text);
    const table = /课程名(?:称)?/.test(text) && /节次|上课时间|周次/.test(text) ||
      /(?:周|星期)一/.test(text) && /(?:周|星期)五/.test(text) && /节次|第.{1,3}节|课表|周次/.test(text);
    const personal = /退出登录|安全退出|退出系统|我的课表|个人课表|学生课表|我的课程|我的应用|功能菜单/.test(text);
    const menu = /教务系统|教务管理|教学服务|学生服务|课程表|教学管理|应用中心|信息查询|个人中心/.test(text);
    const action = form ? (qr ? 'qr' : 'form') : table || personal || manual ? 'clear' : menu ? 'portal' : 'waiting';
    window.pinkieSignInRequired = form;
    if (action === last || (!form && window.pinkieLooking)) return;
    last = action;
    const message = JSON.stringify({action, data: {}});
    if (window.pinkieTimetable) window.pinkieTimetable.postMessage(message);
    else if (window.webkit?.messageHandlers?.pinkieTimetable) window.webkit.messageHandlers.pinkieTimetable.postMessage(message);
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
