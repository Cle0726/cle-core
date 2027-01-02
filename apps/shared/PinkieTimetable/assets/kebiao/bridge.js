// What the school scripts call. The names and results follow shiguangBridge, which those scripts are written for.
(function () {
  // Zhengfang's pages replace filter, trim and others with versions that behave differently. Take the real ones back.
  var clean = document.createElement('iframe');
  document.documentElement.appendChild(clean);
  ['Array', 'String', 'Number'].forEach(function (type) {
    var real = clean.contentWindow[type].prototype;
    var ours = window[type].prototype;
    Object.getOwnPropertyNames(real).forEach(function (name) {
      if (name === 'constructor' || typeof real[name] !== 'function' || /\[native code\]/.test(String(ours[name]))) return;
      ours[name] = real[name];
    });
  });
  clean.remove();

  if (window.shiguangBridgePromise && window.shiguangBridgePromise.pinkie) return;
  var waiting = {};
  var count = 0;

  function send(action, data, id) {
    var message = JSON.stringify({ action: action, id: id || null, data: data || {} });
    if (window.pinkieTimetable) return window.pinkieTimetable.postMessage(message);
    window.webkit.messageHandlers.pinkieTimetable.postMessage(message);
  }

  function ask(action, data) {
    return new Promise(function (resolve, reject) {
      var id = 'p' + ++count + '_' + Date.now();
      waiting[id] = { resolve: resolve, reject: reject };
      send(action, data, id);
    });
  }

  window.pinkieTimetableAnswer = function (id, ok, value) {
    var call = waiting[id];
    if (!call) return;
    delete waiting[id];
    if (ok) call.resolve(value);
    else call.reject(new Error(value));
  };

  function text(value) {
    return value === undefined || value === null ? '' : String(value);
  }

  function json(value) {
    return typeof value === 'string' ? value : JSON.stringify(value === undefined ? null : value);
  }

  // A script names its check function; it says what is wrong, or nothing.
  function complaint(check, value) {
    if (!check) return '';
    try {
      var run = typeof check === 'function' ? check : window.pinkieTimetableScope(check);
      var said = typeof run === 'function' ? run(value) : '';
      return said && said !== 'false' ? text(said) : '';
    } catch (err) {
      return '';
    }
  }

  var later = {
    pinkie: true,
    showAlert: function (title, body, confirm) {
      return ask('alert', { title: text(title), text: text(body), confirm: text(confirm) });
    },
    showPrompt: async function (title, tip, value, check) {
      var problem = '';
      for (;;) {
        var answer = await ask('prompt', { title: text(title), text: text(tip), value: text(value), problem: problem });
        if (answer === null) return null;
        problem = complaint(check, answer);
        if (!problem) return answer;
        value = answer;
      }
    },
    showSingleSelection: function (title, items, selected) {
      return ask('select', { title: text(title), items: json(items), selected: typeof selected === 'number' ? selected : -1 });
    },
    // For Pinkie's own script only: the phone's model reads a table taken off the page.
    chooseMenu: function (labels) {
      return ask('menu', { text: labels.join('|') });
    },
    readTimetable: function (table) {
      return ask('read', { text: text(table) });
    },
    // Unlike an alert, always waits for the user, and hears a no.
    confirmTimetable: function (title, body, confirm, courses, slots, semesterStart) {
      return ask('check', { title: text(title), text: text(body), confirm: text(confirm), courses: json(courses), slots: json(slots || []), semesterStart: text(semesterStart) });
    },
    saveImportedCourses: function (value) {
      return ask('courses', { json: json(value) });
    },
    savePresetTimeSlots: function (value) {
      return ask('slots', { json: json(value) });
    },
    saveCourseConfig: function (value) {
      return ask('config', { json: json(value) });
    },
    saveComboSchedule: function (value) {
      return ask('seasons', { json: json(value) });
    },
  };
  var now = {
    showToast: function (message) {
      send('toast', { text: text(message) });
    },
    tellNotices: function (value) {
      send('notices', { json: json(value) });
    },
    needPortal: function (url) {
      send('needPortal', { url: text(url || location.href) });
    },
    notifyTaskCompletion: function () {
      send('done');
    },
  };
  window.shiguangBridgePromise = window.AndroidBridgePromise = later;
  window.shiguangBridge = window.AndroidBridge = now;
})();
