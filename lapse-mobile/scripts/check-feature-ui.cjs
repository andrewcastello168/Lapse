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
      `Array.from(document.querySelectorAll('[role="button"],[role="radio"],[role="checkbox"]')).some(e=>e.textContent.trim()===${JSON.stringify(label)})`,
    );
    assert.equal(
      await evaluate(
        `(()=>{const el=Array.from(document.querySelectorAll('[role="button"],[role="radio"],[role="checkbox"]')).find(e=>e.textContent.trim()===${JSON.stringify(label)});el.scrollIntoView({block:'center'});el.click();return true;})()`,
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
  const folder = path.resolve(__dirname, "../.expo/feature-ui");
  await fs.mkdir(folder, { recursive: true });
  const shot = async (name) => {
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
    await send("Emulation.setDeviceMetricsOverride", {
      width: 360,
      height: 800,
      deviceScaleFactor: 1,
      mobile: true,
    });
    await send("Page.addScriptToEvaluateOnNewDocument", {
      source: `localStorage.setItem('lapse.auth.session',${JSON.stringify(JSON.stringify(session))});localStorage.setItem('lapse.onboarding.v2','done');if(!sessionStorage.getItem('feature.initialized')){localStorage.setItem('lapse.preferences.${session.user.id}',JSON.stringify({mode:'Light',timezone:'Asia/Bangkok',timezoneMode:'manual'}));sessionStorage.setItem('feature.initialized','yes');}localStorage.setItem('lapse.tour.v2.${session.user.id}._.','done');`,
    });
    await send("Page.navigate", { url: "http://127.0.0.1:8083/add-flow" });
    await click("Event");
    await click("Work");
    await click("Meeting");
    await input("Event name", name);
    await input("Start date", "2027-02-03");
    await input("Start time", "09:00");
    await click("Weekly");
    await input("Notes (optional)", "Private first line\nSecond line");
    await input("Notification message (optional)", "Bring original documents");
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
    const detail = await fetch(
      "http://127.0.0.1:3199/v2/user-items/" + item.id,
      { headers: { Authorization: "Bearer " + session.accessToken } },
    ).then((r) => r.json());
    assert.equal(detail.notes, "Private first line\nSecond line");
    assert.equal(detail.notification_message, "Bring original documents");
    assert.equal(detail.event.start_date, "2027-02-03");
    assert.equal(detail.recurrence_days, 7);
    await click("Choose reminder times");
    await click("5 minutes before");
    await click("Save event reminders");
    await until(`document.body.innerText.includes('Reminders saved')`);
    await click("Edit event");
    await input("Notes (optional)", "Edited notes\nKept private");
    await click("Save changes");
    await until(`document.body.innerText.includes('Edited notes')`);
    await evaluate(
      `localStorage.setItem('lapse.preferences.${session.user.id}',JSON.stringify({mode:'Dark',timezone:'Asia/Jakarta',timezoneMode:'manual'}))`,
    );
    await send("Page.reload");
    await until(`document.body.innerText.includes('Original schedule')`);
    await until("document.body.innerText.includes('Asia/Bangkok')");
    await shot("event-detail-360-dark");
    const dimensions = await evaluate(
      "({width:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth})",
    );
    assert.ok(
      dimensions.scroll <= dimensions.width,
      "No horizontal page overflow at 360px",
    );
    assert.deepEqual(errors, []);
    console.log(
      "Browser feature flow passed: template creation, weekly recurrence, notes/message persistence, reminder offsets, editing, 360px light/dark rendering. Screenshots: .expo/feature-ui. Native-device behavior remains unverified.",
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
