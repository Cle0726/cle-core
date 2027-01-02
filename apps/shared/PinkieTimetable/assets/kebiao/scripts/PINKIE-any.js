// Any school at all. The user signs in however the school likes and walks to any page; this finds the timetable,
// takes it apart, has the phone's model read it, checks the answer against the page and shows it to the user before
// anything is kept. It runs again on every page, and keeps looking on pages that change without loading.
(async function () {
  const bridge = window.shiguangBridge;
  const ask = window.shiguangBridgePromise;
  if (window.pinkieLooking) return;
  window.pinkieLooking = true;

  const DAYS = [/(?:周|星期|礼拜)一|^mon/i, /(?:周|星期|礼拜)二|^tue/i, /(?:周|星期|礼拜)三|^wed/i, /(?:周|星期|礼拜)四|^thu/i, /(?:周|星期|礼拜)五|^fri/i, /(?:周|星期|礼拜)六|^sat/i, /(?:周|星期|礼拜)[日天]|^sun/i];
  const dayOf = (text) => (text.length <= 16 ? DAYS.findIndex((day) => day.test(text.trim())) + 1 : 0);
  const squeeze = (text) => String(text || '').replace(/[ \t\u00a0]+/g, ' ').replace(/ ?\n[\s]*/g, '\n').trim();
  const bare = (text) => String(text || '').replace(/[\s★☆●○◇◆■□▲△*]/g, '');
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  function pages(from = document, found = []) {
    found.push(from);
    for (const frame of from.querySelectorAll('iframe, frame')) {
      try {
        if (frame.contentDocument && frame.contentDocument.body) pages(frame.contentDocument, found);
      } catch (err) {
        // Another site's frame is not ours to read.
      }
    }
    return found;
  }

  const visible = (node) => node.getClientRects().length > 0 && node.ownerDocument.defaultView.getComputedStyle(node).visibility !== 'hidden';

  function textOf(node, seen) {
    if (node.nodeType === 3) return node.nodeValue;
    if (node.nodeType !== 1 || /^(SCRIPT|STYLE|NOSCRIPT|SELECT|BUTTON|INPUT)$/.test(node.tagName)) return '';
    if (node.tagName === 'BR') return '\n';
    if (seen && !visible(node)) return '';
    const inner = [...node.childNodes].map((child) => textOf(child, seen)).join('');
    return /^(DIV|P|LI|TR|DD|DT|H\d|SECTION)$/.test(node.tagName) ? `\n${inner}\n` : inner;
  }

  // Some systems show a short version and keep the full one, with weeks and teacher, hidden beside it.
  function cellText(cell) {
    const shown = squeeze(textOf(cell, true));
    const first = bare(shown.split('\n')[0]);
    if (!first) return shown;
    const candidates = [shown, squeeze(cell.getAttribute('title'))];
    for (const node of cell.querySelectorAll('*')) {
      if (!visible(node)) candidates.push(squeeze(textOf(node, false)));
    }
    let best = shown;
    for (const text of candidates) {
      if (bare(text).startsWith(first) && text.length > best.length) best = text;
    }
    return best;
  }

  function gridOf(table) {
    const grid = [];
    [...table.rows].forEach((row, y) => {
      grid[y] = grid[y] || [];
      let x = 0;
      for (const cell of row.cells) {
        while (grid[y][x] !== undefined) x++;
        const text = cellText(cell);
        for (let down = 0; down < Math.min(cell.rowSpan || 1, table.rows.length - y); down++) {
          for (let across = 0; across < Math.min(cell.colSpan || 1, 40); across++) (grid[y + down] = grid[y + down] || [])[x + across] = text;
        }
      }
    });
    return grid.map((row) => Array.from(row, (text) => text || ''));
  }

  // A week laid out as a table: the days across the top, or down the side.
  function weekTable(grid) {
    const width = Math.max(0, ...grid.map((row) => row.length));
    const across = grid.findIndex((row) => new Set(row.map(dayOf).filter(Boolean)).size >= 5);
    if (across >= 0) return { grid, dayAt: (y, x) => (y > across ? dayOf(grid[across][x] || '') : 0) };
    for (let x = 0; x < Math.min(width, 3); x++) {
      if (new Set(grid.map((row) => dayOf(row[x] || '')).filter(Boolean)).size >= 5) return { grid, dayAt: (y, at) => (at > x ? dayOf(grid[y][x] || '') : 0) };
    }
    return null;
  }

  // One class a line.
  function listTable(grid) {
    const head = grid.findIndex((row) => row.some((text) => /课程(名称?)?$|^课名$/.test(text.trim())) && row.some((text) => /时间|星期|周次|节次/.test(text)));
    return head >= 0 && grid.length > head + 1 ? { grid: grid.slice(head), dayAt: () => 0 } : null;
  }

  const lines = (grid) => grid.map((row) => row.map((text) => text.replace(/\n/g, ' / ')).join(' | ')).join('\n');

  // Extract only an unambiguous, explicitly labelled term start. Never infer it from today's date.
  function termStart(page) {
    const dates = new Set();
    const pattern = /(?:开学日期|学期开始日期|第一周周一|第1周周一)\s*[:：]?\s*(20\d\d)[年./-](\d{1,2})[月./-](\d{1,2})(?:日|\b)/g;
    for (const [, y, m, d] of page.body.innerText.matchAll(pattern)) {
      const date = new Date(Date.UTC(+y, +m - 1, +d));
      if (date.getUTCFullYear() === +y && date.getUTCMonth() + 1 === +m && date.getUTCDate() === +d) dates.add(date.toISOString().slice(0, 10));
    }
    return dates.size === 1 ? [...dates][0] : '';
  }

  // Extract an explicit single-week label on week-by-week portals (e.g. a selected "第5周" option).
  function selectedWeek(page) {
    const found = new Set();
    for (const select of page.querySelectorAll('select')) {
      if (!visible(select)) continue;
      const opt = select.selectedOptions && select.selectedOptions[0];
      const m = opt && /^第?\s*(\d{1,2})\s*周$/.exec((opt.textContent || '').trim());
      if (m && +m[1] >= 1 && +m[1] <= 60) found.add(+m[1]);
    }
    if (found.size === 1) return [...found][0];
    const heading = /(?:当前(?:为)?|本页(?:为)?)\s*第\s*(\d{1,2})\s*周/.exec(page.body.innerText || '');
    return heading && +heading[1] >= 1 && +heading[1] <= 60 ? +heading[1] : 0;
  }

  // On week-by-week portals, switch to the requested week (e.g. next week ahead of time) before reading.
  function switchToWeek(target, currentWeek) {
    if (!(target >= 1 && target <= 60)) return false;
    for (const page of pages()) {
      for (const select of page.querySelectorAll('select')) {
        if (!visible(select)) continue;
        const opts = [...select.options];
        const cur = opts[select.selectedIndex];
        const curMatch = cur && /^第?\s*(\d{1,2})\s*周$/.exec((cur.textContent || '').trim());
        if (!curMatch || +curMatch[1] === target) continue;
        const wanted = opts.find((o) => {
          const m = /^第?\s*(\d{1,2})\s*周$/.exec((o.textContent || '').trim());
          return m && +m[1] === target;
        });
        if (wanted) {
          select.value = wanted.value;
          wanted.selected = true;
          select.dispatchEvent(new Event('input', { bubbles: true }));
          select.dispatchEvent(new Event('change', { bubbles: true }));
          return true;
        }
      }
      if (currentWeek === target - 1) {
        for (const node of page.querySelectorAll('a, button, [role=button], span, div')) {
          if (!visible(node)) continue;
          if (!/^(?:下一周|下周)$/.test(bare(node.textContent))) continue;
          const control = node.closest('a, button, [role=button], [onclick]') || node;
          if (control.disabled || control.getAttribute('aria-disabled') === 'true') continue;
          control.click();
          return true;
        }
      }
    }
    return false;
  }

  function fromTables(kind) {
    for (const page of pages()) {
      const tables = [...page.querySelectorAll('table')].filter(visible).reverse(); // the inner ones first
      for (const table of tables) {
        const week = kind(gridOf(table));
        if (!week) continue;
        // The headings alone are a page still loading, or a term without classes.
        const filled = week.grid.some((row, y) => y > 0 && row.some((text, x) => (kind === listTable ? text : week.dayAt(y, x) && /[\u3400-\u9fffA-Za-z]{2}/.test(bare(text)))));
        if (filled) return { ...week, text: lines(week.grid), semesterStart: termStart(page), weekNumber: selectedWeek(page) };
      }
    }
    return null;
  }

  // Newer systems draw the week with boxes. Which day a box belongs to is where it stands.
  function fromBoxes() {
    for (const page of pages()) {
      if (!page.body) continue;
      const small = [...page.body.querySelectorAll('*')].filter((node) => visible(node) && squeeze(textOf(node, true)).length <= 16);
      const heads = new Map();
      for (const node of small) {
        const day = dayOf(squeeze(textOf(node, true)));
        if (day) heads.set(day, node.getBoundingClientRect());
      }
      if (heads.size < 5) continue;
      const tops = [...heads.values()].map((box) => box.top);
      if (Math.max(...tops) - Math.min(...tops) > 12) continue;
      const top = Math.max(...[...heads.values()].map((box) => box.bottom));
      const width = Math.min(...[...heads.values()].map((box) => box.width)) || 40;
      const left = Math.min(...[...heads.values()].map((box) => box.left));
      const columns = [...heads].map(([day, box]) => ({ day, middle: box.left + box.width / 2 }));
      const gap = columns.length > 1 ? Math.abs(columns[0].middle - columns[1].middle) : width;
      const blocks = [];
      for (const node of page.body.querySelectorAll('*')) {
        if (!visible(node)) continue;
        const box = node.getBoundingClientRect();
        if (box.top < top - 2 || box.width > gap * 1.3 || box.height < 8) continue;
        const text = squeeze(textOf(node, true));
        if (!text || text.length > 300) continue;
        blocks.push({ node, box, text });
      }
      // The biggest box that still fits one day is one class.
      const whole = blocks.filter((one) => !blocks.some((other) => other !== one && other.node.contains(one.node) && other.box.height < 400));
      const placed = whole.map(({ box, text }) => {
        const middle = box.left + box.width / 2;
        const near = columns.slice().sort((a, b) => Math.abs(a.middle - middle) - Math.abs(b.middle - middle))[0];
        const day = middle >= left && Math.abs(near.middle - middle) <= gap / 2 + 2 ? near.day : 0;
        return { day, text, from: Math.round(box.top - top), to: Math.round(box.bottom - top) };
      });
      const classes = placed.filter((one) => one.day && /[\u3400-\u9fffA-Za-z]{2}/.test(bare(one.text)));
      if (!classes.length) continue;
      const grid = placed.map((one) => [one.day ? `星期${'一二三四五六日'[one.day - 1]}` : '节次栏', `高度 ${one.from}-${one.to}`, one.text]);
      return { grid, semesterStart: termStart(page), weekNumber: selectedWeek(page), dayAt: (y) => placed[y].day, text: `下面每行是一个方块：哪一天、在页面上的高度范围、文字。高度和「节次栏」重叠的，就是那几节。\n${lines(grid)}` };
    }
    return null;
  }

  const look = () => fromTables(weekTable) || fromBoxes() || fromTables(listTable);

  const isSSOPage = () =>
    /(?:^|\.)(?:authserver|ids|cas|sso|pass|login|iam|oauth|unified)\./i.test(location.hostname)
    || /\/(?:personalInfo|personCenter|authserver)(?:\/|$)/i.test(location.pathname);

  function clickDoor(node) {
    if (node.tagName === 'A' && node.getAttribute('target') === '_blank') node.removeAttribute('target');
    node.click();
  }

  async function findBestDoor(tried) {
    const timetableDoors = [];
    const portalDoors = [];
    for (const page of pages()) {
      for (const node of page.querySelectorAll('a, button, li, span, div, td, [role=menuitem], [role=tab], [role=link]')) {
        const name = bare(node.textContent);
        if (!name || name.length > 20 || !visible(node)) continue;
        if (/退出|注销|删除|修改|绑定|提交|购买|缴费|打印|导出|下载|分享|预约|申请|退课|选课|评教|反馈|登录/.test(name)) continue;
        const interactive = node.closest('a, button, [role=menuitem], [role=link], [role=tab], [onclick]');
        const isPointer = !interactive && node.ownerDocument.defaultView.getComputedStyle(node).cursor === 'pointer';
        if (!interactive && !isPointer) continue;
        const control = interactive || node;
        if (control.matches('a[download], button[type=submit], form button:not([type])')) continue;
        const controlCls = String((control.getAttribute && control.getAttribute('class')) || '');
        if (/(?:^|\s)(?:navbar-brand|brand|logo)(?:\s|$)/i.test(controlCls)) continue;
        const href = String((control.getAttribute && control.getAttribute('href')) || '').trim();
        const onclick = String((control.getAttribute && control.getAttribute('onclick')) || '').trim();
        const isJsVoid = /^javascript:\s*(?:void\s*\(\s*0?\s*\)|;?\s*)$/i.test(href);
        const isJsLink = /^javascript:/i.test(href) && (!isJsVoid || Boolean(onclick));
        if (control.tagName === 'A' && control.hasAttribute('href') && !/^https?:$/.test(control.protocol) && !isJsLink) continue;
        const isDropdown = /(?:dropdown|toggle|menu)/i.test(controlCls) || Boolean(control.getAttribute && control.getAttribute('data-toggle'));
        if (control.tagName === 'A' && (href === '#' || href === '') && !onclick && !isDropdown) continue;
        if (name && [...node.children].some((child) => bare(child.textContent) === name)) continue;
        const urlHint = `${href} ${onclick}`;
        const isNonTimetableUrl = /(?:xwck|cxMoreXw|news|notice|gonggao|tzgg|gggl|cjcx|kwgl|xsxk|xspj|cxbm|kbdy|bjkb|jskb)/i.test(urlHint);
        const isTimetableUrl = !isNonTimetableUrl && /(?:xskbcx|xsgrkb|kbcx_cx|grkb|mykebiao|kebiao|timetable)/i.test(urlHint);
        const isTimetableName = /课表|课程表/.test(name);
        if (name.length <= 14 && (isTimetableName || isTimetableUrl) && !/教室|教师|班级|全校|专业|调停?课|打印|导出|设置|空闲|推荐/.test(name)) {
          const key = isTimetableName ? name : `${location.pathname}|${name}|kb`;
          if (!tried.includes(key)) {
            const rank = (isTimetableName ? (/我的|个人|学生|本学期/.test(name) ? 0 : 1) : 2) + (visible(node) ? 0 : 1);
            timetableDoors.push({ node: control, name: isTimetableName ? name : '课表', key, rank, announce: false });
          }
          continue;
        }
        if (/^(?:更多|\.+更多|查看|详情|通知|公告|新闻|首页)$/.test(name)) continue;
        if (/退出|注销|修改密码|忘记密码|绑定|换绑|账号管理|个人资料|安全设置|成绩|考务|选课|评教|教材|教室|教师|班级|打印|导出|下载|帮助|反馈/.test(name)) continue;
        const isAcademic = /教务系统|教务管理|教学管理|综合教务|本科教务|研究生教务|教务处|教务平台/.test(name)
          || (!isNonTimetableUrl && control.tagName === 'A' && name.length > 0 && /(?:\/jwglxt(?:\/|$)|index_initMenu|jwxt|zfjw|jwgl)/i.test(urlHint));
        const isPortal = /信息查询|教学信息|学业服务|学习中心|信息门户|融合门户|网上办事大厅|办事大厅|服务大厅|一站式|智慧校园|应用中心|我的应用|全部应用|学生服务|教学服务|综合服务|校园门户/.test(name)
          || (!isNonTimetableUrl && control.tagName === 'A' && name.length > 0 && /ehall/i.test(href));
        if (!isAcademic && !isPortal) continue;
        const key = `${location.pathname}|${name || href}`;
        if (tried.includes(key)) continue;
        portalDoors.push({
          node: control,
          name: name || '教务系统',
          key,
          rank: (isAcademic ? 10 : 12) + (visible(node) ? 0 : 1),
          announce: true,
        });
      }
    }
    const list = timetableDoors.length ? timetableDoors : portalDoors;
    list.sort((a, b) => a.rank - b.rank || a.name.length - b.name.length);
    // A model may rank only neutral, visible school menu labels. No selectors, URLs or executable answers.
    if (!timetableDoors.length && list.length > 1) {
      const choices = [...new Set(list.map(hit => hit.name).filter(name =>
        /^(信息查询|教学信息|学业服务|学习中心|应用中心|我的应用|全部应用|学生服务|教学服务|综合服务|校园门户|信息门户|智慧校园|教务系统|教学管理|教务管理)$/.test(name)))].sort();
      if (choices.length >= 2 && choices.length <= 8 && !list.some(hit => /^教务系统$/.test(hit.name))) {
        const chosen = await ask.chooseMenu(choices);
        if (choices.includes(chosen)) return list.find(hit => hit.name === chosen) || null;
      }
    }
    return list[0] || null;
  }

  function findMenuToggle() {
    const menus = JSON.parse(sessionStorage.getItem('pinkieMenus') || '[]');
    if (menus.includes(location.pathname)) return null;
    const candidates = [];
    for (const node of document.querySelectorAll('button, a, [role=button], i, span, div')) {
      if (!visible(node)) continue;
      const box = node.getBoundingClientRect();
      if (box.width < 16 || box.width > 120 || box.height < 16 || box.height > 72 || box.top < 0 || box.top > 180) continue;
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
    sessionStorage.setItem('pinkieMenus', JSON.stringify([...menus, location.pathname]));
    return candidates[0].node;
  }

  // Menus call it many things. Each is tried once a visit, the plainest first.
  async function door() {
    const tried = JSON.parse(sessionStorage.getItem('pinkieDoors') || '[]');
    if (tried.length >= 8) return false;
    const hit = await findBestDoor(tried);
    if (hit && hit.node.isConnected && visible(hit.node) && !window.pinkieSignInRequired) {
      sessionStorage.setItem('pinkieDoors', JSON.stringify([...tried, hit.key]));
      if (hit.announce) bridge.showToast(`正在进入「${hit.name}」…`);
      clickDoor(hit.node);
      return true;
    }
    const toggle = findMenuToggle();
    if (toggle) {
      toggle.click();
      await wait(450);
      const revealed = await findBestDoor(tried);
      if (revealed && revealed.node.isConnected && visible(revealed.node) && !window.pinkieSignInRequired) {
        sessionStorage.setItem('pinkieDoors', JSON.stringify([...tried, revealed.key]));
        if (revealed.announce) bridge.showToast(`正在进入「${revealed.name}」…`);
        clickDoor(revealed.node);
      }
      return true;
    }
    if (isSSOPage() && bridge.needPortal) {
      const portals = JSON.parse(sessionStorage.getItem('pinkiePortals') || '[]');
      if (!portals.includes(location.origin)) {
        sessionStorage.setItem('pinkiePortals', JSON.stringify([...portals, location.origin]));
        bridge.showToast('已登录，正在查找教务系统…');
        bridge.needPortal(location.href);
        return true;
      }
    }
    return false;
  }

  // "1-16周", "1-15(单周)", "2,4-8双"; nothing said means every week.
  function weeksOf(text) {
    const weeks = new Set();
    for (const part of String(text || '').split(/[,，、;；]/)) {
      const found = /(\d+)(?:\s*[-~—至]\s*(\d+))?/.exec(part);
      if (!found) continue;
      const step = /[单双]/.exec(part);
      for (let week = +found[1]; week <= +(found[2] || found[1]) && week <= 60; week++) if (week > 0 && (!step || (week % 2 === 1) === (step[0] === '单'))) weeks.add(week);
    }
    return [...weeks].sort((a, b) => a - b);
  }

  const clock = (value) => (/^([01]?\d|2[0-3]):[0-5]\d/.exec(String(value || '').trim()) || [''])[0].padStart(5, '0').replace(/^0+$/, '');

  // The model may only say what the page says: every name must be on it, under the day the model gives.
  function checked(answer, week) {
    const said = JSON.parse(/\{[\s\S]*\}/.exec(String(answer))[0]);
    const where = new Map();
    const daysOf = (name) => {
      if (!where.has(name)) {
        const days = new Set();
        let there = false;
        week.grid.forEach((row, y) => row.forEach((text, x) => {
          if (!bare(text).includes(name)) return;
          there = true;
          const day = week.dayAt(y, x);
          if (day) days.add(day);
        }));
        where.set(name, there ? days : null);
      }
      return where.get(name);
    };
    const times = new Set((week.text.match(/(?:^|[^\d])(?:[01]?\d|2[0-3]):[0-5]\d(?!\d)/g) || []).map(t => clock(t.replace(/^\D/, ''))));
    const onPage = (start, end) => times.has(start) && times.has(end) && end > start;
    const courses = [];
    let doubtful = 0;
    for (const one of Array.isArray(said.courses) ? said.courses : []) {
      const name = String(one.name || '').replace(/[★☆●○◇◆■□▲△*]/g, '').trim();
      const day = Number(one.day), from = Number(one.from), to = Number(one.to || one.from);
      const start = clock(one.start), end = clock(one.end);
      const days = name && daysOf(bare(name));
      const timed = from >= 1 && to >= from && to <= 20;
      if (!days || !(day >= 1 && day <= 7) || (days.size && !days.has(day)) || !(timed || onPage(start, end))) {
        doubtful++;
        continue;
      }
      const place = String(one.room || '').trim(), who = String(one.teacher || '').trim();
      const parsedWeeks = weeksOf(one.weeks);
      const weeks = parsedWeeks.length ? parsedWeeks : (week.weekNumber > 0 ? [week.weekNumber] : []);
      const course = { name, teacher: bare(week.text).includes(bare(who)) ? who : '', position: bare(week.text).includes(bare(place)) ? place : '', day, weeks };
      courses.push(timed ? { ...course, startSection: from, endSection: to } : { ...course, isCustomTime: true, customStartTime: start, customEndTime: end });
    }
    const slots = (Array.isArray(said.slots) ? said.slots : []).map((slot) => ({ number: Number(slot.number), startTime: clock(slot.start), endTime: clock(slot.end) }))
      .filter((slot) => slot.number > 0 && onPage(slot.startTime, slot.endTime));
    return { courses, slots, doubtful };
  }

  const plain = (course) => {
    const when = course.isCustomTime ? `${course.customStartTime}-${course.customEndTime}` : `${course.startSection}-${course.endSection}节`;
    const weeks = course.weeks.length ? (course.weeks.length > 1 ? `${course.weeks[0]}-${course.weeks[course.weeks.length - 1]}周共${course.weeks.length}周` : `第${course.weeks[0]}周`) : '每周';
    return `周${'一二三四五六日'[course.day - 1]} ${when}  ${course.name}${course.position ? `  ${course.position}` : ''}  ${weeks}`;
  };

  // New Zhengfang portals (including LZZY) often omit weeks, exact sections, rooms, and bell times from the rendered
  // grid DOM (#kbgrid_table_0), which would otherwise pile an entire semester's classes into every single week.
  // Run this fixed zero-quota extractor first (supporting both top-level and iframe-hosted xskbcx pages); if the
  // school ever changes its API/DOM and this returns null, the loop below falls back to model reading automatically.
  async function fromZhengfang() {
    let targetDoc = null;
    let targetLoc = null;
    for (const page of pages()) {
      const loc = page.location;
      if (!loc || !/xskbcx/i.test(loc.pathname)) continue;
      const xnmEl = page.querySelector('#xnm, select[name="xnm"], input[name="xnm"]');
      const xqmEl = page.querySelector('#xqm, select[name="xqm"], input[name="xqm"]');
      if (xnmEl && xnmEl.value && xqmEl && xqmEl.value) {
        targetDoc = page;
        targetLoc = loc;
        break;
      }
    }
    if (!targetDoc || !targetLoc) return null;
    const xnm = targetDoc.querySelector('#xnm, select[name="xnm"], input[name="xnm"]').value;
    const xqm = targetDoc.querySelector('#xqm, select[name="xqm"], input[name="xqm"]').value;
    const base = targetLoc.pathname.replace(/\/kbcx\/.*$/i, '');
    const menu = new URLSearchParams(targetLoc.search).get('gnmkdm') || 'N2151';
    const post = async (path, form) => {
      try {
        const res = await fetch(`${targetLoc.origin}${base}/${path}`, {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8', 'X-Requested-With': 'XMLHttpRequest' },
          body: new URLSearchParams(form).toString(),
        });
        return res.ok ? await res.json() : null;
      } catch (err) {
        return null;
      }
    };
    let kb = await post(`kbcx/xskbcx_cxXsgrkb.html?gnmkdm=${encodeURIComponent(menu)}`, { xnm, xqm, kzlx: 'ck', xsdm: '' });
    let list = Array.isArray(kb && kb.kbList) ? kb.kbList : [];
    if (!list.length) {
      kb = await post(`kbcx/xskbcxMobile_cxXsgrkb.html?gnmkdm=${encodeURIComponent(menu)}`, { xnm, xqm, kzlx: 'ck', xsdm: '' });
      list = Array.isArray(kb && kb.kbList) ? kb.kbList : [];
    }
    if (!list.length) return null;
    const courses = [];
    let campus = '';
    for (const item of list) {
      if (!campus && item && item.xqh_id) campus = String(item.xqh_id);
      const day = Number(item && item.xqj);
      const weeks = weeksOf(item && item.zcd);
      const name = String((item && item.kcmc) || '').replace(/[★☆●○◇◆■□▲△*]/g, '').trim();
      if (!name || !(day >= 1 && day <= 7) || !weeks.length) continue;
      for (const part of String((item && (item.jcs || item.jc)) || '').split(/[,，]/)) {
        const found = /(\d+)(?:\s*[-~—至]\s*(\d+))?/.exec(part);
        if (!found) continue;
        const from = +found[1];
        const to = +(found[2] || found[1]);
        if (!(from >= 1 && to >= from && to <= 20)) continue;
        courses.push({
          name,
          teacher: String((item && item.xm) || '').trim(),
          position: String((item && item.cdmc) || '').trim(),
          day,
          startSection: from,
          endSection: to,
          weeks,
        });
      }
    }
    if (!courses.length) return null;
    const [cal, rjc] = await Promise.all([
      post('kbcx/xskbcxZccx_cxZcByXnxq.html?gnmkdm=N2154', { xnm, xqm }),
      post(`kbcx/xskbcx_cxRjc.html?gnmkdm=${encodeURIComponent(menu)}`, { xnm, xqm, xqh_id: campus }),
    ]);
    let semesterStart = '';
    if (Array.isArray(cal)) {
      for (const entry of cal) {
        if (String((entry && (entry.zs || entry.zsmc)) || '') === '1') {
          const match = /\d{4}-\d{2}-\d{2}/.exec(String(entry.rq || entry.zcrq || entry.ksrq || ''));
          if (match) { semesterStart = match[0]; break; }
        }
      }
    }
    const slotMap = new Map();
    if (Array.isArray(rjc)) {
      for (const hour of rjc) {
        const number = Number(hour && hour.jcmc);
        const startTime = clock(hour && hour.qssj);
        const endTime = clock(hour && hour.jssj);
        if (number > 0 && startTime && endTime > startTime && !slotMap.has(number)) {
          slotMap.set(number, { number, startTime, endTime });
        }
      }
    }
    const rawSlots = [...slotMap.values()].sort((a, b) => a.number - b.number);
    courses.sort((a, b) => a.day - b.day || a.startSection - b.startSection || (a.weeks[0] || 0) - (b.weeks[0] || 0));
    let last = 0;
    for (const c of courses) if (c.endSection > last) last = c.endSection;
    let complete = last > 0 && rawSlots.length >= last;
    for (let i = 0; complete && i < rawSlots.length; i++) {
      if (rawSlots[i].number !== i + 1 || (i > 0 && rawSlots[i].startTime < rawSlots[i - 1].endTime)) complete = false;
    }
    const slots = complete ? rawSlots : [];
    const key = `zf|${xnm}|${xqm}|${semesterStart}|${JSON.stringify(courses)}|${JSON.stringify(slots)}`;
    return { courses, slots, semesterStart, key };
  }

  let refused = '';
  let quiet = 0;
  let switchedWeek = false;
  bridge.showToast('正在找课表…');
  for (;;) {
    if (window.pinkieSignInRequired) { window.pinkieLooking = false; return; }
    const zf = await fromZhengfang();
    if (zf && zf.key !== refused) {
      refused = zf.key;
      bridge.showToast('找到课表，正在读…');
      const good = await ask.confirmTimetable(`读到 ${zf.courses.length} 节课，核对一下`, zf.courses.map(plain).join('\n'), '存下来', zf.courses, zf.slots, zf.semesterStart);
      if (!good) {
        bridge.showToast('没有保存。换一页，或重新打开课表再试');
        continue;
      }
      await ask.saveImportedCourses(zf.courses);
      if (zf.slots.length) await ask.savePresetTimeSlots(zf.slots);
      sessionStorage.removeItem('pinkieDoors');
      sessionStorage.removeItem('pinkieMenus');
      sessionStorage.removeItem('pinkiePortals');
      return bridge.notifyTaskCompletion();
    }
    const week = look();
    if (week && week.text !== refused) {
      // Boxes slide in and rows arrive one by one: read only what has stopped changing.
      await wait(700);
      const again = look();
      if (!again || again.text !== week.text) continue;
      const wantWeek = Number(window.pinkieTargetWeek) || 0;
      if (wantWeek > 0 && !switchedWeek && week.weekNumber > 0 && week.weekNumber !== wantWeek) {
        switchedWeek = true;
        if (switchToWeek(wantWeek, week.weekNumber)) {
          await wait(1200);
          continue;
        }
      }
      refused = week.text;
      bridge.showToast('找到课表，正在读…');
      const header = [
        week.semesterStart ? '学期开始日期：' + week.semesterStart : '',
        week.weekNumber ? '当前周次：第' + week.weekNumber + '周' : '',
      ].filter(Boolean).join('\n');
      const answer = await ask.readTimetable(header ? header + '\n' + week.text : week.text);
      // Pinkie says why, and offers another try.
      if (answer === null) continue;
      let found;
      try {
        found = checked(answer, week);
      } catch (err) {
        found = { courses: [], slots: [], doubtful: 0 };
      }
      if (!found.courses.length) {
        bridge.showToast('这一页的课表没读懂，打开「我的课表」那一页再试');
        continue;
      }
      found.courses.sort((a, b) => a.day - b.day || (a.startSection || 0) - (b.startSection || 0));
      const extra = found.doubtful ? `\n\n另有 ${found.doubtful} 条和网页对不上，没有放进来。` : '';
      const last = Math.max(0, ...found.courses.map((course) => course.endSection || 0));
      const complete = last && found.slots.length >= last && found.slots.every((slot, i) =>
        slot.number === i + 1 && (!i || slot.startTime >= found.slots[i - 1].endTime));
      const slots = complete ? found.slots : [];
      const good = await ask.confirmTimetable(`读到 ${found.courses.length} 节课，核对一下`, found.courses.map(plain).join('\n') + extra, '存下来', found.courses, slots, week.semesterStart);
      if (!good) {
        bridge.showToast('没有保存。换一页，或重新打开课表再试');
        continue;
      }
      await ask.saveImportedCourses(found.courses);
      if (slots.length) await ask.savePresetTimeSlots(slots);
      sessionStorage.removeItem('pinkieDoors');
      sessionStorage.removeItem('pinkieMenus');
      sessionStorage.removeItem('pinkiePortals');
      return bridge.notifyTaskCompletion();
    }
    // Give a page time to bring its own table before pressing anything on it.
    if (!week && ++quiet % 4 === 2 && !(await door()) && quiet > 8) bridge.showToast('打开有课表的那一页，会自动读出来');
    await wait(800);
  }
})();
