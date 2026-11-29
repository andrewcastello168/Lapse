// Browser review against the disposable local API and separate hidden Chrome.
// Requires export-feature-bundles.cjs, serve-feature-web.cjs and the --serve DB harness.
const fs = require("node:fs/promises"),
  path = require("node:path"),
  assert = require("node:assert/strict");
async function main() {
  const name = "Browser feature meeting " + Date.now().toString(36);
  const session = await fetch("http://127.0.0.1:3199/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      email: "feature@example.test",
      password: "Lapse-local-feature-42",
    }),
  }).then(async (r) => {
    assert.equal(r.status, 201);
    return r.json();
  });
  const expiryItem = await fetch("http://127.0.0.1:3199/user-items", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + session.accessToken,
    },
    body: JSON.stringify({
      mcId: 1,
      itemName: "Category order fixture",
      expiryType: "NEVER",
    }),
  }).then(async (response) => {
    assert.equal(response.status, 201);
    return response.json();
  });
  const target = await fetch("http://127.0.0.1:9333/json/new?about:blank", {
    method: "PUT",
  }).then((r) => r.json());
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.addEventListener("open", resolve, { once: true });
    socket.addEventListener("error", reject, { once: true });
  });
  let serial = 0;
  const waiting = new Map(),
    errors = [];
  socket.addEventListener("message", (e) => {
    const m = JSON.parse(e.data);
    if (m.method === "Runtime.exceptionThrown")
      errors.push(m.params.exceptionDetails.text);
    if (m.id && waiting.has(m.id)) {
      const p = waiting.get(m.id);
      waiting.delete(m.id);
      m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result);
    }
  });
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = ++serial;
      waiting.set(id, { resolve, reject });
      socket.send(JSON.stringify({ id, method, params }));
    });
  const evaluate = async (expression) => {
    const r = await send("Runtime.evaluate", {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (r.exceptionDetails)
      throw new Error(
        r.exceptionDetails.exception?.description ?? r.exceptionDetails.text,
      );
    return r.result.value;
  };
  const until = async (expression) => {
    for (let n = 0; n < 60; n++) {
      if (await evaluate(expression)) return;
      await new Promise((r) => setTimeout(r, 150));
    }
    throw new Error(
      "UI condition timed out: " +
        expression +
        "\n" +
        (await evaluate("document.body.innerText")),
    );
  };
  const click = async (label) => {
    await until(
      `Array.from(document.querySelectorAll('[role="button"],[role="radio"],[role="checkbox"],[role="switch"]')).some(e=>e.textContent.trim()===${JSON.stringify(label)}||e.getAttribute('aria-label')===${JSON.stringify(label)})`,
    );
    assert.equal(
      await evaluate(
        `(()=>{const el=Array.from(document.querySelectorAll('[role="button"],[role="radio"],[role="checkbox"],[role="switch"]')).find(e=>e.textContent.trim()===${JSON.stringify(label)}||e.getAttribute('aria-label')===${JSON.stringify(label)});el.scrollIntoView({block:'center'});el.click();return true;})()`,
      ),
      true,
    );
  };
  const input = async (label, value) => {
    await until(
      `!!document.querySelector('[aria-label=${JSON.stringify(label)}]')`,
    );
    await evaluate(
      `(()=>{const el=document.querySelector('[aria-label=${JSON.stringify(label)}]');const proto=el.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(proto,'value').set.call(el,${JSON.stringify(value)});el.dispatchEvent(new Event('input',{bubbles:true}));return true;})()`,
    );
  };
  const expirationCategories = [
    "Identity",
    "Legal",
    "Subscription",
    "Vehicle",
    "Finance",
    "Insurance",
    "Membership",
    "Property",
    "Travel",
    "Others",
  ];
  const allCategories = [
    ...expirationCategories.slice(0, -1),
    "Work",
    "Personal",
    "Others",
  ];
  const checkCategoryOrder = async (expected, screen) => {
    const categories = `Array.from(document.querySelectorAll('[role="button"],[role="radio"]'),
      e => e.textContent.trim()).filter(label => ${JSON.stringify(allCategories)}.includes(label))`;
    await until(`${categories}.length === ${expected.length}`);
    assert.deepEqual(await evaluate(categories), expected, screen);
  };
  const folder = path.resolve(__dirname, "../.expo/feature-ui");
  await fs.mkdir(folder, { recursive: true });
  const shot = async (name) => {
    await new Promise((resolve) => setTimeout(resolve, 350));
    const r = await send("Page.captureScreenshot", {
      format: "png",
      captureBeyondViewport: false,
    });
    await fs.writeFile(
      path.join(folder, name + ".png"),
      Buffer.from(r.data, "base64"),
    );
  };
  try {
    await send("Runtime.enable");
    await send("Page.enable");
    await send("Emulation.setTimezoneOverride", { timezoneId: "Asia/Jakarta" });
    await send("Emulation.setDeviceMetricsOverride", {
      width: 360,
      height: 800,
      deviceScaleFactor: 1,
      mobile: true,
    });
    await send("Page.addScriptToEvaluateOnNewDocument", {
      source: `localStorage.setItem('lapse.auth.session',${JSON.stringify(JSON.stringify(session))});localStorage.setItem('lapse.onboarding.v2','done');if(!sessionStorage.getItem('feature.initialized')){localStorage.setItem('lapse.preferences.${session.user.id}',JSON.stringify({mode:'Light',timezone:'Asia/Bangkok',timezoneMode:'manual'}));sessionStorage.setItem('feature.initialized','yes');}localStorage.setItem('lapse.tour.v2.${session.user.id}._.','done');`,
    });
    for (const [route, screen] of [
      ["/", "Home"],
      ["/categories", "Categories"],
      ["/items", "Items filter"],
    ]) {
      await send("Page.navigate", { url: "http://127.0.0.1:8083" + route });
      await checkCategoryOrder(allCategories, screen);
    }
    await send("Page.navigate", {
      url: "http://127.0.0.1:8083/item/" + expiryItem.id,
    });
    await click("Edit item");
    await checkCategoryOrder(expirationCategories, "Edit expiration");
    await send("Page.navigate", { url: "http://127.0.0.1:8083/add-flow" });
    await checkCategoryOrder(expirationCategories, "New expiration");
    await click("Event");
    await checkCategoryOrder(
      ["Travel", "Work", "Personal", "Others"],
      "New event",
    );
    await shot("event-categories-360-light");
    await click("Work");
    await click("Meeting");
    await input("Event name", name);
    await input("Date", "2027-02-03");
    await input("Time", "21:05");
    await click("Repeat · Does not repeat");
    await click("Weekly");
    await click("Reminders");
    await click("5 minutes before");
    await click("1 hour before");
    await click("Custom reminder");
    await input("How many?", "20");
    await click("Add reminder");
    await click("Save");
    await until(
      `document.body.innerText.includes('5 minutes, 20 minutes, 1 hour before')`,
    );
    await input("Notes (optional)", "Private first line\nSecond line");
    await click("Advanced options");
    await input("Notification message (optional)", "Bring original documents");
    await click("Hide advanced options");
    await shot("event-create-360-light");
    await click("Create item");
    await click("View item");
    await until(`document.body.innerText.includes('Original schedule')`);
    await shot("event-detail-360-light");
    const rows = await fetch("http://127.0.0.1:3199/v2/user-items?kind=EVENT", {
      headers: { Authorization: "Bearer " + session.accessToken },
    }).then((r) => r.json());
    const item = rows.data.find((r) => r.item_name === name);
    assert.ok(item);
    const readDetail = () =>
      fetch("http://127.0.0.1:3199/v2/user-items/" + item.id, {
        headers: { Authorization: "Bearer " + session.accessToken },
      }).then((r) => r.json());
    const detail = await readDetail();
    assert.equal(detail.notes, "Private first line\nSecond line");
    assert.equal(detail.notification_message, "Bring original documents");
    assert.equal(detail.event.start_date, "2027-02-03");
    assert.equal(detail.event.start_time.slice(0, 5), "21:05");
    assert.equal(detail.recurrence_days, 7);
    assert.deepEqual(detail.reminder_times, [5, 20, 60]);
    await click("Edit event");
    assert.equal(
      await evaluate(
        `!!document.querySelector('input[aria-label="Notify at"]')`,
      ),
      false,
    );
    await click("All day");
    await until(
      `!!document.querySelector('input[aria-label="Notify at"][type="time"]')`,
    );
    assert.equal(
      await evaluate(
        `document.querySelector('input[aria-label="Notify at"]').value`,
      ),
      "09:00",
    );
    await click("All day");
    await until(
      `document.querySelector('input[aria-label="Time"]')?.value === '21:05'`,
    );
    await click("Reminders");
    await click("1 hour before");
    await click("Save");
    assert.deepEqual((await readDetail()).reminder_times, [5, 20, 60]);
    await input("Notes (optional)", "Edited notes\nKept private");
    await click("Save changes");
    await until(`document.body.innerText.includes('Edited notes')`);
    assert.deepEqual((await readDetail()).reminder_times, [5, 20]);
    await send("Page.navigate", {
      url: "http://127.0.0.1:8083/settings?section=notifications",
    });
    await until(`document.body.innerText.includes('Default Reminders')`);
    assert.equal(
      await evaluate(
        `/All-day Event Reminders|Delivery time|Reminder time/.test(document.body.innerText)`,
      ),
      false,
    );
    await shot("reminder-settings-360-light");
    await click("Events");
    await click("5 minutes before");
    await click("1 hour before");
    await shot("reminder-multiselect-360-light");
    assert.equal(
      await evaluate(`Array.from(document.querySelectorAll('[role="button"]')).some(e=>{
      if(e.textContent.trim()!=='Save') return false;
      const rect = e.getBoundingClientRect();
      return rect.height >= 44 && rect.bottom <= innerHeight;
    })`),
      true,
      "Save remains visible on a narrow viewport while options scroll",
    );
    await click("Cancel");
    await until(`!document.body.innerText.includes('Event reminders')`);
    assert.equal(
      await evaluate(
        `document.body.innerText.includes('5 minutes, 15 minutes, 1 hour before')`,
      ),
      false,
    );
    await click("Expirations");
    await until(
      `!!document.querySelector('input[aria-label="Notify at"][type="time"]')`,
    );
    await shot("expiration-picker-360-light");
    await click("1 week before");
    await input("Notify at", "10:00");
    await click("Save");
    await until(`document.body.innerText.includes('1 day, 1 week before')`);
    assert.match(await evaluate("document.body.innerText"), /10:00\sAM/);
    await until(`!document.body.innerText.includes('Choose the hour of day')`);
    await send("Page.navigate", { url: "http://127.0.0.1:8083/calendar" });
    const monthDifference = await evaluate(`(() => {
      const now = new Date();
      return (2027 - now.getFullYear()) * 12 + 1 - now.getMonth();
    })()`);
    for (let month = 0; month < Math.abs(monthDifference); month++) {
      await click(monthDifference > 0 ? "Next month" : "Previous month");
    }
    await until(
      `Array.from(document.querySelectorAll('[aria-label]')).some(e=>e.getAttribute('aria-label').includes('Feb 3, 2027, has events'))`,
    );
    await click("Feb 3, 2027, has events");
    await until(`document.body.innerText.includes(${JSON.stringify(name)})`);
    assert.match(await evaluate("document.body.innerText"), /9:05\sPM/);
    assert.doesNotMatch(
      await evaluate("document.body.innerText"),
      /Asia\/Jakarta| \? /,
    );
    await shot("calendar-360-light");
    await evaluate(
      `localStorage.setItem('lapse.preferences.${session.user.id}',JSON.stringify({mode:'Dark',timezone:'Asia/Jakarta',timezoneMode:'manual'}));localStorage.setItem('lapse.inbox.${session.user.id}',JSON.stringify([{id:'${session.user.id}:fixture',itemId:'${item.id}',title:'Your appointment starts soon',body:'Bring your ID and the original documents to your appointment. Please arrive a few minutes before the start time and check in at the front desk.',read:false,date:'2026-11-29T18:15:00Z'}]));`,
    );
    await send("Page.navigate", { url: "http://127.0.0.1:8083/notifications" });
    await until(
      `document.body.innerText.includes('Your appointment starts soon')`,
    );
    await shot("notification-inbox-360-dark");
    const dimensions = await evaluate(
      "({width:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth})",
    );
    assert.ok(
      dimensions.scroll <= dimensions.width,
      "No horizontal page overflow at 360px",
    );
    assert.deepEqual(errors, []);
    console.log(
      "Browser checks passed at 360px: six category lists, reminder draft/save, custom value, event creation/editing, expiration time, and light/dark inbox.",
    );
  } finally {
    await fetch("http://127.0.0.1:9333/json/close/" + target.id);
    socket.close();
  }
}
main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
