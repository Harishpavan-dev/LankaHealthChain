import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';

const browserPath = process.env.LHC_BROWSER_PATH;
const enabled = Boolean(browserPath) && process.env.LHC_ACCEPT_SYNTHETIC_WRITE === 'YES';
const origin = process.env.LHC_BROWSER_ORIGIN || process.env.WEB_BASE_URL;
const loopback = value => ['localhost', '127.0.0.1', '[::1]'].includes(new URL(value).hostname);

async function removeProfile(profile) {
  if (dirname(resolve(profile)) === resolve(tmpdir()) && basename(profile).startsWith('lhc-browser-'))
    await rm(profile, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 }).catch(() => {});
}

async function eventually(condition, description) {
  const end = Date.now() + 10_000;
  while (Date.now() < end) {
    try {
      const value = await condition();
      if (value) return value;
    } catch {}
    await wait(100);
  }
  throw new Error(description);
}

async function browserPage(port, width) {
  const profile = await mkdtemp(join(tmpdir(), 'lhc-browser-'));
  const browser = spawn(browserPath, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--disable-background-networking',
    '--remote-debugging-port=' + port, '--user-data-dir=' + profile, 'about:blank',
  ], { windowsHide: true, stdio: 'ignore' });
  browser.on('error', () => {});
  try {
    const tab = await eventually(async () => {
      const response = await fetch(`http://127.0.0.1:${port}/json/list`);
      return (await response.json()).find(entry => entry.type === 'page');
    }, 'Chromium debugging endpoint did not start');
    const socket = new WebSocket(tab.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      socket.addEventListener('open', resolve, { once: true });
      socket.addEventListener('error', reject, { once: true });
    });
    const pending = new Map();
    let sequence = 0;
    const send = (method, params = {}) => new Promise((resolve, reject) => {
      const id = ++sequence;
      pending.set(id, { resolve, reject });
      socket.send(JSON.stringify({ id, method, params }));
    });
    socket.addEventListener('message', ({ data }) => {
      const message = JSON.parse(data);
      if (message.method === 'Page.javascriptDialogOpening') void send('Page.handleJavaScriptDialog', { accept: true });
      const call = pending.get(message.id);
      if (call) {
        pending.delete(message.id);
        if (message.error) call.reject(Error('Browser command failed'));
        else call.resolve(message.result);
      }
    });
    await send('Page.enable');
    await send('Runtime.enable');
    await send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false });
    const evaluate = async expression => (await send('Runtime.evaluate', { expression, returnByValue: true })).result.value;
    const click = (selector, text) => eventually(() => evaluate(`(() => {
      const node = [...document.querySelectorAll(${JSON.stringify(selector)})].find(item =>
        item.getClientRects().length && !item.disabled && (!${JSON.stringify(text || '')} ||
          item.textContent.trim() === ${JSON.stringify(text || '')}));
      if (!node) return false; node.click(); return true;
    })()`), 'Button not available');
    const fill = (selector, value) => eventually(() => evaluate(`(() => {
      const node = document.querySelector(${JSON.stringify(selector)});
      if (!node || !node.getClientRects().length) return false;
      const prototype = node instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(prototype, 'value').set.call(node, ${JSON.stringify(value)});
      node.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    })()`), 'Form field not available');
    return {
      click, fill, evaluate,
      go: url => send('Page.navigate', { url: new URL(url, origin).href }),
      async close() {
        socket.close();
        browser.kill();
        await removeProfile(profile);
      },
    };
  } catch (error) {
    browser.kill();
    await removeProfile(profile);
    throw error;
  }
}

async function signIn(page, username, password) {
  await page.click('button', 'Sign in with Keycloak');
  await page.fill('#username', username);
  await page.fill('#password', password);
  await page.click('#kc-login');
}

const roles = [
  ['admin', 'ADMIN', 'Access request policy'], ['hospital-admin', 'HOSPITAL', 'Departments'],
  ['doctor', 'DOCTOR', 'Referrals'], ['patient', 'PATIENT', 'Notifications'],
  ['auditor', 'AUDITOR', 'Investigations'], ['researcher', 'RESEARCHER', 'Research requests'],
];
for (const [index, [path, credential, heading]] of roles.entries()) {
  test(path + ' workspace opens at a mobile width with a real Keycloak session', { skip: !enabled, timeout: 30_000 }, async () => {
    assert.ok(origin && loopback(origin), 'Browser suite requires a loopback app');
    const password = process.env['LHC_DEMO_' + credential + '_PASSWORD'];
    assert.ok(password, 'Synthetic role credentials unavailable');
    const page = await browserPage(19380 + index, 390);
    try {
      await page.go('/' + path);
      await signIn(page, path === 'hospital-admin' ? 'hospital' : path, password);
      await eventually(() => page.evaluate(`[...document.querySelectorAll('h2')].some(node =>
        node.textContent.trim() === ${JSON.stringify(heading)})`), 'Authorized content did not render');
      assert.ok(await page.evaluate('document.documentElement.scrollWidth <= window.innerWidth'), 'Workspace overflows at mobile width');
    } finally { await page.close(); }
  });
}

test('network approval issues a setup link redeemed by a hospital administrator', { skip: !enabled, timeout: 60_000 }, async () => {
  assert.ok(origin && loopback(origin), 'Browser suite requires a loopback app');
  const code = randomUUID().slice(0, 8);
  const name = 'Browser clinic ' + code;
  const email = 'clinic-' + code + '@example.invalid';
  const credential = 'Aa1!' + randomUUID();
  const admin = await browserPage(19387, 1280);
  let operator;
  async function hospitalAction(text) {
    await eventually(() => admin.evaluate(`(() => {
      const row = [...document.querySelectorAll('article')].find(item => item.querySelector('strong')?.textContent === ${JSON.stringify(name)});
      const button = [...(row?.querySelectorAll('button') || [])].find(node => node.textContent.trim() === ${JSON.stringify(text)} && !node.disabled);
      if (!button) return false; button.click(); return true;
    })()`), 'Hospital lifecycle action did not become available');
  }
  try {
    await admin.go('/admin');
    await signIn(admin, 'admin', process.env.LHC_DEMO_ADMIN_PASSWORD);
    await admin.click('summary', 'Register hospital');
    await admin.fill('input[name=name]', name);
    await admin.fill('input[name=registrationNumber]', 'BROWSER-' + code);
    await admin.fill('input[name=adminFirstName]', 'Synthetic');
    await admin.fill('input[name=adminLastName]', 'Administrator');
    await admin.fill('input[name=adminEmail]', email);
    await admin.click('button', 'Submit hospital for approval');
    await hospitalAction('Approve');
    await hospitalAction('Activate and invite');
    const setup = await eventually(() => admin.evaluate(`[...document.querySelectorAll('input')]
      .find(node => node.value.startsWith(location.origin + '/account-setup#'))?.value`), 'Account invitation was not issued');
    operator = await browserPage(19388, 390);
    await operator.go(setup);
    await operator.fill('input[name=password]', credential);
    await operator.fill('input[name=confirm]', credential);
    await operator.click('button', 'Set password');
    const redemption = await eventually(() => operator.evaluate(`(() => {
      const alert = document.querySelector('[role="alert"]');
      if (alert?.textContent.trim()) return { error: alert.textContent.trim() };
      const workspace = document.querySelector('a[href="/hospital-admin"]');
      return workspace?.textContent.trim() === 'Continue to sign in' ? { ready: true } : null;
    })()`), 'Account setup did not finish');
    assert.ok(redemption.ready, 'Account setup failed: ' + redemption.error);
    await operator.click('a', 'Continue to sign in');
    await signIn(operator, email, credential);
    await eventually(() => operator.evaluate(`[...document.querySelectorAll('#hospital-select option')]
      .some(node => node.textContent.trim() === ${JSON.stringify(name)})`), 'Invited operator could not access the assigned hospital');
  } finally {
    await operator?.close();
    await admin.close();
  }
});

test('doctor records a lab result with the form and the patient can read it', { skip: !enabled, timeout: 50_000 }, async () => {
  assert.ok(origin && loopback(origin), 'Browser suite requires a loopback app');
  const title = 'Synthetic lab report ' + randomUUID().slice(0, 8);
  const conclusion = 'Synthetic result for the lab report workflow.';
  const editor = 'section[aria-labelledby="local-records"]';
  const doctor = await browserPage(19389, 1280);
  let patient;
  try {
    await doctor.go('/doctor');
    await signIn(doctor, 'doctor', process.env.LHC_DEMO_DOCTOR_PASSWORD);
    await doctor.fill('input[name="nic"]', '902230000V');
    await doctor.click('button', 'Find patient');
    await doctor.click(`${editor} button`, 'Load my records for this patient');
    async function selectLabReport() {
      await eventually(() => doctor.evaluate(`(() => {
        const template = document.querySelector(${JSON.stringify(editor + ' select')});
        if (!template || template.disabled) return false;
        template.value = 'Lab report';
        template.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
      })()`), 'Lab report template was unavailable');
      await doctor.fill(`${editor} input[name=labReportTitle]`, title);
      await doctor.fill(`${editor} textarea[name=labReportConclusion]`, conclusion);
    }

    await selectLabReport();
    await doctor.click(`${editor} button`, 'Edit FHIR JSON');
    const draft = await doctor.evaluate(`document.querySelector(${JSON.stringify(editor + ' textarea')}).value`);
    assert.deepEqual(JSON.parse(draft), { resourceType: 'DiagnosticReport', status: 'final', code: { text: title }, conclusion });

    await selectLabReport();
    await doctor.click(`${editor} button`, 'Create record');
    const saveOutcome = await eventually(() => doctor.evaluate(`
      document.querySelector('${editor} [role=alert], ${editor} [role=status]')?.textContent`), 'Doctor did not save the lab report');
    assert.equal(saveOutcome, 'Medical record saved.');

    patient = await browserPage(19390, 390);
    await patient.go('/patient');
    await signIn(patient, 'patient', process.env.LHC_DEMO_PATIENT_PASSWORD);
    await eventually(() => patient.evaluate(`(() => {
      const row = [...document.querySelectorAll('section[aria-labelledby="medical-records"] .record')]
        .find(record => record.querySelector('.record-title')?.textContent === 'Diagnostic Report');
      const button = [...(row?.querySelectorAll('button') || [])]
        .find(item => item.textContent.trim() === 'View record' && !item.disabled);
      if (!button) return false;
      button.click();
      return true;
    })()`), 'Lab report was missing from the patient timeline');
    await eventually(() => patient.evaluate(`[...document.querySelectorAll('.record-detail h3')]
      .some(item => item.textContent === ${JSON.stringify(title)} && item.parentElement.textContent.includes(${JSON.stringify(conclusion)}))`), 'Patient did not see the saved lab report');
    await patient.click('summary', 'View FHIR JSON');
    const report = JSON.parse(await patient.evaluate('document.querySelector("details[open] pre.json").textContent'));
    assert.equal(report.code.text, title);
    assert.equal(report.conclusion, conclusion);
    assert.ok(await patient.evaluate('document.documentElement.scrollWidth <= window.innerWidth'), 'Lab report overflows at mobile width');
  } finally {
    await patient?.close();
    await doctor.close();
  }
});
