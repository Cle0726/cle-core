// Any school on Zhengfang's 教学管理信息服务平台. Asks the system itself, so any page of it will do.
async function importTimetable() {
  const bridge = window.shiguangBridge;
  const ask = window.shiguangBridgePromise;
  // The system may sit at the root, under /jwglxt, or behind a school's web VPN.
  const inside = /^(.*?)\/(xtgl|kbcx|xsxk|cjcx|xsxxxggl|xkgl|design)\//.exec(location.pathname) || /^(.*\/jwglxt|)\/?$/.exec(location.pathname);
  if (!inside) return bridge.showToast('请打开教务系统');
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
