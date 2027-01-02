// Any school on Zhengfang's 教学管理信息服务平台. Asks the system itself, so any page of it will do.
async function importTimetable() {
  const bridge = window.shiguangBridge;
  const ask = window.shiguangBridgePromise;
  const isSSOPage = /(?:^|\.)(?:authserver|ids|cas|sso|pass|login|iam|oauth|unified)\./i.test(location.hostname)
    || /\/(?:personalInfo|personCenter|authserver)(?:\/|$)/i.test(location.pathname);
  // The system may sit at the root, under /jwglxt, or behind a school's web VPN.
  const inside = isSSOPage
    ? null
    : (/^(.*?)\/(xtgl|kbcx|xsxk|cjcx|xsxxxggl|xkgl|design)\//.exec(location.pathname) || /^(.*\/jwglxt|)\/?$/.exec(location.pathname));

  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const bare = (text) => String(text || '').replace(/[\s★☆●○◇◆■□▲△*]/g, '');
  const visible = (node) => node.getClientRects().length > 0 && node.ownerDocument.defaultView.getComputedStyle(node).visibility !== 'hidden';

  function docs(from = document, found = []) {
    found.push(from);
    for (const frame of from.querySelectorAll('iframe, frame')) {
      try {
        if (frame.contentDocument && frame.contentDocument.body) docs(frame.contentDocument, found);
      } catch (err) {
        // Cross-origin frame.
      }
    }
    return found;
  }

  function clickTarget(node) {
    if (node.tagName === 'A' && node.getAttribute('target') === '_blank') node.removeAttribute('target');
    node.click();
  }

  function findAcademicDoor() {
    const tried = JSON.parse(sessionStorage.getItem('pinkieZfDoors') || '[]');
    if (tried.length >= 6) return false;
    const doors = [];
    for (const page of docs()) {
      for (const node of page.querySelectorAll('a, button, li, span, div, [role=menuitem], [role=tab], [role=link]')) {
        const name = bare(node.textContent);
        const href = String((node.getAttribute && node.getAttribute('href')) || '');
        const onclick = String((node.getAttribute && node.getAttribute('onclick')) || '');
        const urlHint = `${href} ${onclick}`;
        if (name.length > 22) continue;
        if (/退出|注销|修改密码|忘记密码|绑定|换绑|账号管理|个人资料|安全设置|班级课表|教室课表|教师课表|成绩/.test(name)) continue;
        const isZfUrl = /(?:\/jwglxt|\/xtgl\/|zfjw|jwxt|jwgl|xskbcx)/i.test(urlHint);
        const isAcademicName = /教务系统|教务管理|教学管理|综合教务|本科教务|研究生教务|教务平台|教务处|我的课表|学生课表|个人课表|课程表/.test(name);
        const isPortalName = /信息门户|融合门户|网上办事大厅|办事大厅|服务大厅|一站式|智慧校园|应用中心|我的应用|全部应用|学生服务/.test(name);
        if (!isZfUrl && !isAcademicName && !isPortalName) continue;
        if (name && [...node.children].some((child) => bare(child.textContent) === name)) continue;
        const key = `${location.pathname}|${name || href}`;
        if (tried.includes(key)) continue;
        const rank = (isZfUrl ? 0 : isAcademicName ? 2 : 4) + (visible(node) ? 0 : 1);
        doors.push({ node, name: name || '教务系统', key, rank });
      }
    }
    doors.sort((a, b) => a.rank - b.rank || a.name.length - b.name.length);
    if (!doors.length) return false;
    sessionStorage.setItem('pinkieZfDoors', JSON.stringify([...tried, doors[0].key]));
    bridge.showToast(`正在进入「${doors[0].name}」…`);
    clickTarget(doors[0].node);
    return true;
  }

  function findMenuToggle() {
    const menus = JSON.parse(sessionStorage.getItem('pinkieZfMenus') || '[]');
    if (menus.includes(location.href)) return null;
    const candidates = [];
    for (const node of document.querySelectorAll('button, a, [role=button], i, span, div')) {
      if (!visible(node)) continue;
      const box = node.getBoundingClientRect();
      if (box.width < 16 || box.width > 72 || box.height < 16 || box.height > 72 || box.top < 0 || box.top > 160) continue;
      const text = bare(node.textContent);
      if (text.length > 4) continue;
      const hint = [node.id, node.getAttribute('class'), node.getAttribute('aria-label'), node.getAttribute('title'), text].join(' ');
      if (/close|关闭|back|返回|logout|退出|user|avatar|头像|search|搜索|lang|语言|help|帮助/i.test(hint)) continue;
      const explicit = /^(?:☰|≡|菜单|导航|应用)$/.test(text)
        || /菜单|导航|展开|侧栏/i.test(hint)
        || /(?:^|[\s_-])(?:hamburger|menu[-_]?btn|menu[-_]?toggle|nav[-_]?toggle|navbar[-_]?toggle|sidebar[-_]?toggle|drawer[-_]?toggle|icon[-_]?menu|el-icon-s-unfold|icon-caidan|toggle-menu|s-unfold|menu-icon|nav-menu-btn)(?:$|[\s_-])/i.test(hint);
      if (!explicit) continue;
      if ([...node.children].some((child) => visible(child) && /(?:hamburger|menu|unfold|caidan)/i.test([child.id, child.getAttribute('class')].join(' ')))) continue;
      candidates.push({ node, left: box.left });
    }
    candidates.sort((a, b) => a.left - b.left);
    if (!candidates.length) return null;
    sessionStorage.setItem('pinkieZfMenus', JSON.stringify([...menus, location.href]));
    return candidates[0].node;
  }

  if (!inside) {
    if (findAcademicDoor()) return;
    const toggle = findMenuToggle();
    if (toggle) {
      toggle.click();
      await wait(450);
      if (findAcademicDoor()) return;
    }
    if (isSSOPage && bridge.needPortal) {
      const portals = JSON.parse(sessionStorage.getItem('pinkieZfPortals') || '[]');
      if (!portals.includes(location.origin)) {
        sessionStorage.setItem('pinkieZfPortals', JSON.stringify([...portals, location.origin]));
        bridge.showToast('已登录，正在查找教务系统…');
        bridge.needPortal(location.href);
        return;
      }
    }
    return bridge.showToast('请打开教务系统');
  }
  const base = inside[1];

  const link = /clickMenu\('(N\w+)'\s*,\s*'[^']*xskbcx_cxXskbcxIndex/.exec(document.documentElement.innerHTML);
  const menu = link ? link[1] : 'N2151';

  async function get(path, form) {
    const answer = await fetch(`${base}/${path.startsWith('xtgl/') ? '' : 'kbcx/'}${path}`, {
      method: form ? 'POST' : 'GET',
      credentials: 'include',
      headers: form ? { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8', 'X-Requested-With': 'XMLHttpRequest' } : {},
      body: form ? new URLSearchParams(form).toString() : undefined,
    });
    if (!answer.ok) throw new Error(`教务系统没有回应（${answer.status}）`);
    return answer.text();
  }

  async function data(path, form) {
    try {
      return JSON.parse(await get(path, form));
    } catch (err) {
      return null;
    }
  }

  function choices(page, id) {
    const all = [...page.querySelectorAll(`#${id} option`)].filter((option) => option.value);
    return { values: all.map((o) => o.value), names: all.map((o) => o.textContent.trim()), at: Math.max(0, all.findIndex((o) => o.hasAttribute('selected'))) };
  }

  // "1-16周", "1-15周(单)", "2周,4-8周(双)"
  function weeksOf(text) {
    const weeks = new Set();
    for (const part of String(text || '').split(/[,，;；]/)) {
      const found = /(\d+)(?:\s*-\s*(\d+))?/.exec(part);
      if (!found) continue;
      const step = /[单双]/.exec(part);
      for (let week = +found[1]; week <= +(found[2] || found[1]) && week <= 60; week++) {
        if (!step || (week % 2 === 1) === (step[0] === '单')) weeks.add(week);
      }
    }
    return [...weeks].sort((a, b) => a - b);
  }

  function coursesOf(list) {
    const courses = [];
    for (const item of list || []) {
      const day = Number(item.xqj);
      const weeks = weeksOf(item.zcd);
      if (!item.kcmc || !(day >= 1 && day <= 7) || !weeks.length) continue;
      for (const part of String(item.jcs || item.jc || '').split(/[,，]/)) {
        const found = /(\d+)(?:\s*-\s*(\d+))?/.exec(part);
        if (!found) continue;
        courses.push({
          name: String(item.kcmc).replace(/[★☆●○◇◆■□▲△]/g, '').trim(),
          teacher: String(item.xm || '').trim(),
          position: String(item.cdmc || '').trim(),
          day,
          startSection: +found[1],
          endSection: +(found[2] || found[1]),
          weeks,
        });
      }
    }
    return courses;
  }

  bridge.showToast('正在读取课表…');
  const page = new DOMParser().parseFromString(await get(`xskbcx_cxXskbcxIndex.html?gnmkdm=${menu}&layout=default`), 'text/html');
  const years = choices(page, 'xnm');
  const terms = choices(page, 'xqm');
  if (!years.values.length || !terms.values.length) return bridge.showToast('请先登录，进到教务系统');

  const classes = (xnm, xqm) => data(`xskbcx_cxXsgrkb.html?gnmkdm=${menu}`, { xnm, xqm, kzlx: 'ck', xsdm: '' });
  let term = { xnm: years.values[years.at], xqm: terms.values[terms.at] };
  let found = await classes(term.xnm, term.xqm);
  let courses = coursesOf(found && found.kbList);
  // The term the school has open may have no classes yet.
  if (!courses.length) {
    const year = await ask.showSingleSelection('选择学年', years.names, years.at);
    if (year === null) return;
    const half = await ask.showSingleSelection('选择学期', terms.names, terms.at);
    if (half === null) return;
    term = { xnm: years.values[year], xqm: terms.values[half] };
    found = await classes(term.xnm, term.xqm);
    courses = coursesOf(found && found.kbList);
  }
  if (!courses.length) return bridge.showToast('这个学期还没有课');

  const [calendar, hours] = await Promise.all([
    data('xskbcxZccx_cxZcByXnxq.html?gnmkdm=N2154', term),
    data(`xskbcx_cxRjc.html?gnmkdm=${menu}`, { ...term, xqh_id: (found.kbList.find((item) => item.xqh_id) || {}).xqh_id || '' }),
  ]);
  await ask.saveImportedCourses(courses);

  const clock = (value) => (/^([01]\d|2[0-3]):[0-5]\d/.exec(String(value || '')) || [''])[0];
  const slots = new Map();
  for (const hour of Array.isArray(hours) ? hours : []) {
    const slot = { number: Number(hour.jcmc), startTime: clock(hour.qssj), endTime: clock(hour.jssj) };
    if (slot.number > 0 && slot.startTime && slot.endTime > slot.startTime && !slots.has(slot.number)) slots.set(slot.number, slot);
  }
  // Half a day of hours would put the reminders of the rest at the wrong time.
  const last = Math.max(...courses.map((course) => course.endSection));
  const all = [...slots.values()].sort((a, b) => a.number - b.number);
  if (all.length >= last && all.every((slot, i) => slot.number === i + 1)) await ask.savePresetTimeSlots(all);

  const first = (Array.isArray(calendar) ? calendar : []).find((week) => String(week.zs || week.zsmc) === '1');
  const start = first && /\d{4}-\d{2}-\d{2}/.exec(first.rq || first.zcrq || first.ksrq || '');
  if (start) await ask.saveCourseConfig({ semesterStartDate: start[0], semesterTotalWeeks: Math.max(20, ...courses.flatMap((course) => course.weeks)) });

  // The school's own messages: classes moved, called off, exams.
  const inbox = await data('xtgl/index_cxDbsy.html?doType=query', {
    sfyy: '0', flag: '1', 'queryModel.showCount': '20', 'queryModel.currentPage': '1', 'queryModel.sortName': 'cjsj', 'queryModel.sortOrder': 'desc',
  });
  const notices = ((inbox && inbox.items) || []).filter((item) => item.xxnr).map((item) => ({ text: String(item.xxnr).trim(), time: String(item.cjsj || '') }));
  if (notices.length && bridge.tellNotices) bridge.tellNotices(notices);
}

importTimetable()
  .catch((err) => window.shiguangBridge.showToast(`没有读到课表：${err.message}`))
  .then(() => window.shiguangBridge.notifyTaskCompletion());
