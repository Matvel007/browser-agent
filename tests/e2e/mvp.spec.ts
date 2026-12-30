import { test as base, expect, chromium, BrowserContext, Page, Worker } from '@playwright/test';
import { createServer, Server } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

let server: Server, origin: string;
base.beforeAll(async () => {
  server = createServer((request, response) => {
    if (request.url === '/api') { response.setHeader('Content-Type', 'application/json'); response.end('{"ok":true}'); return; }
    response.setHeader('Content-Type', 'text/html');
    response.end('<!doctype html><html><head><title>Fixture catalog</title></head><body><main><h1>Test catalog</h1><button id="action" onclick="this.textContent=\'Clicked\'">Action</button><input id="query"><label><input type="checkbox" id="check">Check</label><select id="choice"><option value="a">A</option><option value="b">B</option></select>' + Array.from({ length: 300 }, (_, i) => `<article class="card"><h2>Card ${i}</h2><p>Description ${i}</p></article>`).join('') + '</main></body></html>');
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${(server.address() as any).port}`;
});
base.afterAll(async () => { if (server) await new Promise<void>(resolve => server.close(() => resolve())); });

const test = base.extend<{ extension: { context: BrowserContext; page: Page; fixture: Page; worker: Worker; id: string } }>({
  extension: async ({}, use) => {
    const directory = await mkdtemp(join(tmpdir(), 'browser-agent-e2e-'));
    const extensionPath = resolve('dist');
    const context = await chromium.launchPersistentContext(directory, { ...(process.env.BROWSER_AGENT_BROWSER ? { executablePath: process.env.BROWSER_AGENT_BROWSER } : { channel: 'chromium' }), headless: true,
      args: [`--disable-extensions-except=${extensionPath}`, `--load-extension=${extensionPath}`], downloadsPath: join(directory, 'downloads'), viewport: { width: 390, height: 844 } });
    try {
      const isAgentWorker = (worker: Worker) => /^chrome-extension:\/\//.test(worker.url()) && worker.url().endsWith('/background.js');
      const worker = context.serviceWorkers().find(isAgentWorker) || await context.waitForEvent('serviceworker', { predicate: isAgentWorker });
      const id = new URL(worker.url()).host;
      await worker.evaluate(async () => {
        await chrome.storage.local.set({ browser_agent_settings: { version: 2, provider: 'routerai', apiKey: 'test-key', model: 'test-model', language: 'ru', soundEnabled: false, theme: 'light', maxContextTokens: 64000 } });
      });
      const fixture = await context.newPage(); await fixture.goto(origin);
      const page = await context.newPage(); await page.goto(`chrome-extension://${id}/sidepanel.html`);
      await expect(page.getByRole('textbox', { name: 'Сообщение', exact: true })).toBeEnabled();
      await use({ context, page, fixture, worker, id });
    } finally { await context.close(); await rm(directory, { recursive: true, force: true }); }
  },
});

function stream(events: any[]) { return events.map(event => `data: ${JSON.stringify(event)}\n\n`).join('') + 'data: [DONE]\n\n'; }

test('settings and model picker close after selection; no overflow at narrow widths', async ({ extension: { context, page } }) => {
  await context.route('https://routerai.ru/api/v1/models', route => route.fulfill({ json: { data: [{ id: 'model-a', context_length: 64000 }, { id: 'model-b', context_length: 200000 }] } }));
  await page.getByRole('button', { name: 'Настройки', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('combobox', { name: 'Выбрать модель' }).click();
  await dialog.getByRole('option', { name: 'model-b', exact: true }).click();
  await expect(dialog.getByRole('listbox')).toHaveCount(0);
  await expect(dialog.getByRole('textbox', { name: 'ID модели', exact: true })).toHaveValue('model-b');
  await expect(dialog.getByRole('spinbutton', { name: /Окно контекста/ })).toHaveValue('200000');
  await expect(dialog.locator('.settings-drawer')).toHaveCount(1);
  await expect(dialog.locator('.settings-drawer textarea')).toBeHidden();
  for (const width of [320, 360, 390, 480]) {
    await page.setViewportSize({ width, height: 740 });
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await expect(dialog.getByRole('button', { name: 'Сохранить', exact: true })).toBeInViewport();
    await dialog.getByRole('button', { name: 'Инструменты', exact: true }).click();
    await expect(dialog.getByRole('heading', { name: /Каталог/ })).toBeVisible();
    await dialog.getByRole('button', { name: 'Модель', exact: true }).click();
  }
  const centers = await dialog.locator('.settings-tabs button').evaluateAll(buttons => buttons.map(button => {
    const range = document.createRange(); range.selectNodeContents(button);
    const box = button.getBoundingClientRect(), text = range.getBoundingClientRect();
    return Math.abs((box.top + box.bottom) / 2 - (text.top + text.bottom) / 2);
  }));
  expect(Math.max(...centers)).toBeLessThan(1.5);
  await dialog.getByRole('button', { name: 'Сохранить', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('.app-header')).not.toContainText('Fixture catalog');
  const centered = await page.locator('.empty-chat').evaluate(element => {
    const box = element.getBoundingClientRect(), parent = element.parentElement!.getBoundingClientRect();
    return Math.abs((box.left + box.right) / 2 - (parent.left + parent.right) / 2) < 2
      && Math.abs((box.top + box.bottom) / 2 - (parent.top + parent.bottom) / 2) < 2;
  });
  expect(centered).toBe(true);
  await page.screenshot({ path: 'test-results/narrow-chat.png' });
});

test('reasoning effort can be changed with the /reasoning command', async ({ extension: { page, worker } }) => {
  const input = page.getByRole('textbox', { name: 'Сообщение', exact: true });
  await input.fill('/reasoning high'); await input.press('Enter');
  await expect(page.locator('.notice')).toContainText('Уровень рассуждения установлен: high');
  const stored = await worker.evaluate(async () => (await chrome.storage.local.get('browser_agent_settings')).browser_agent_settings.reasoningEffort);
  expect(stored).toBe('high');
  await input.fill('/reasoning'); await input.press('Enter');
  await expect(page.locator('.notice')).toContainText('Текущий уровень рассуждения: high');
  await input.fill('/reasoning extreme'); await input.press('Enter');
  await expect(page.locator('.notice')).toContainText('Неизвестный уровень рассуждения: extreme');
  await expect(page.getByRole('button', { name: 'Настройки модели', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Уровень рассуждения', exact: true }).click();
  await expect(page.getByRole('menu', { name: 'Уровень рассуждения' })).toBeVisible();
  await page.getByRole('menuitemradio', { name: /Низкий/ }).click();
  await expect.poll(() => worker.evaluate(async () => (await chrome.storage.local.get('browser_agent_settings')).browser_agent_settings.reasoningEffort)).toBe('low');
  await expect(page.getByRole('menu', { name: 'Уровень рассуждения' })).toHaveCount(0);
});

test('subagent is visible, expandable, remains after failure and can be resumed by the AI', async ({ extension: { context, page } }) => {
  let mainStep = 0, subagentStep = 0;
  let releaseResume!: () => void, resumeStarted!: () => void;
  const resumeGate = new Promise<void>(resolve => { releaseResume = resolve; });
  const resumeStartedPromise = new Promise<void>(resolve => { resumeStarted = resolve; });
  await context.route('https://routerai.ru/api/v1/chat/completions', async route => {
    const body = route.request().postDataJSON();
    const messages: any[] = body.messages || [];
    const isSubagent = messages.some((message: any) => message.role === 'user' && typeof message.content === 'string'
      && (message.content.includes('Собери факты') || message.content.startsWith('Продолжи выполнение задачи')));
    if (isSubagent) {
      subagentStep++;
      if (subagentStep === 1) { await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { message: 'Temporary failure' } }) }); return; }
      resumeStarted(); await resumeGate;
      await route.fulfill({ contentType: 'text/event-stream', body: stream([{ choices: [{ delta: { content: 'Факты собраны: 42.' }, finish_reason: 'stop' }] }]) });
      return;
    }
    mainStep++;
    if (mainStep === 1) {
      await route.fulfill({ contentType: 'text/event-stream', body: stream([{ choices: [{ delta: { tool_calls: [{ index: 0, id: 'spawn1', function: { name: 'spawn_subagent', arguments: JSON.stringify({ name: 'Исследователь', task: 'Собери факты' }) } }] }, finish_reason: 'tool_calls' }] }]) });
    } else if (mainStep === 2) {
      await route.fulfill({ contentType: 'text/event-stream', body: stream([{ choices: [{ delta: { tool_calls: [{ index: 0, id: 'wait1', function: { name: 'wait_subagent', arguments: '{}' } }] }, finish_reason: 'tool_calls' }] }]) });
    } else if (mainStep === 3) {
      await route.fulfill({ contentType: 'text/event-stream', body: stream([{ choices: [{ delta: { tool_calls: [{ index: 0, id: 'list1', function: { name: 'list_subagents', arguments: '{}' } }] }, finish_reason: 'tool_calls' }] }]) });
    } else if (mainStep === 4) {
      const lastTool = JSON.parse([...messages].reverse().find((message: any) => message.role === 'tool').content);
      const subagentId = lastTool.data.subagents[0].subagentId;
      await route.fulfill({ contentType: 'text/event-stream', body: stream([{ choices: [{ delta: { tool_calls: [{ index: 0, id: 'resume1', function: { name: 'resume_subagent', arguments: JSON.stringify({ subagentId }) } }] }, finish_reason: 'tool_calls' }] }]) });
    } else {
      await route.fulfill({ contentType: 'text/event-stream', body: stream([{ choices: [{ delta: { content: 'Готово: субагент вернул 42.' }, finish_reason: 'stop' }] }]) });
    }
  });
  const input = page.getByRole('textbox', { name: 'Сообщение', exact: true });
  await input.fill('Запусти субагента'); await page.getByRole('button', { name: 'Отправить', exact: true }).click();
  await resumeStartedPromise;
  await expect(page.locator('.message-list')).toContainText('Готово: субагент вернул 42.');
  await expect(page.locator('.message-list .subagent-message')).toHaveCount(1);
  await expect(page.locator('.message-list .subagent-message')).toContainText('Исследователь');
  await expect(page.locator('.message-list .subagent-message')).toContainText('Субагент');
  await expect(page.locator('.message-list .subagent-message .subagent-status')).toContainText('выполняется');
  await page.getByRole('button', { name: 'Открыть субагента: Исследователь' }).click();
  await expect(page.locator('.subagent-view-bar')).toContainText('Исследователь');
  await expect(page.locator('.message-list')).toContainText('Temporary failure');
  await expect(page.locator('.message-list')).toContainText('Собери факты');
  await page.getByRole('button', { name: 'Выйти из субагента' }).first().click();
  await expect(page.locator('.subagent-view-bar')).toHaveCount(0);
  releaseResume();
  await expect(page.locator('.message-list .subagent-message .subagent-status')).toContainText('готово');
  await page.getByRole('button', { name: 'Открыть субагента: Исследователь' }).click();
  await expect(page.locator('.subagent-view-bar')).toContainText('готово');
  await expect(page.locator('.message-list')).toContainText('Факты собраны: 42.');
  await page.locator('.subagent-view-footer').getByRole('button', { name: 'Выйти из субагента' }).click();
  await expect(page.locator('.subagent-view-bar')).toHaveCount(0);
  await expect(page.getByRole('textbox', { name: 'Сообщение', exact: true })).toBeVisible();
});

test('AI plan is visible and updated with task statuses', async ({ extension: { context, page } }) => {
  let mainStep = 0;
  let releaseStep!: () => void, stepStarted!: () => void;
  const gate = new Promise<void>(resolve => { releaseStep = resolve; });
  const started = new Promise<void>(resolve => { stepStarted = resolve; });
  await context.route('https://routerai.ru/api/v1/chat/completions', async route => {
    mainStep++;
    if (mainStep === 1) {
      await route.fulfill({ contentType: 'text/event-stream', body: stream([{ choices: [{ delta: { tool_calls: [{ index: 0, id: 'plan1', function: { name: 'set_plan', arguments: JSON.stringify({ tasks: [
        { content: 'Проверить страницу', status: 'in_progress', priority: 'high' },
        { content: 'Сообщить результат', status: 'pending' },
      ] }) } }] }, finish_reason: 'tool_calls' }] }]) });
    } else if (mainStep === 2) {
      stepStarted(); await gate;
      await route.fulfill({ contentType: 'text/event-stream', body: stream([{ choices: [{ delta: { tool_calls: [{ index: 0, id: 'plan2', function: { name: 'set_plan', arguments: JSON.stringify({ tasks: [
        { content: 'Проверить страницу', status: 'completed', priority: 'high' },
        { content: 'Сообщить результат', status: 'completed' },
      ] }) } }] }, finish_reason: 'tool_calls' }] }]) });
    } else {
      await route.fulfill({ contentType: 'text/event-stream', body: stream([{ choices: [{ delta: { content: 'План выполнен.' }, finish_reason: 'stop' }] }]) });
    }
  });
  const input = page.getByRole('textbox', { name: 'Сообщение', exact: true });
  await input.fill('Составь план и выполни'); await page.getByRole('button', { name: 'Отправить', exact: true }).click();
  await started;
  await expect(page.locator('.plan-panel')).toBeVisible();
  await expect(page.locator('.plan-panel')).toContainText('Проверить страницу');
  await expect(page.locator('.plan-panel')).toContainText('0/2');
  await expect(page.locator('.plan-panel')).toContainText('Проверить страницу');
  await expect(page.locator('.plan-item.in_progress')).toContainText('Проверить страницу');
  await expect(page.locator('.plan-item.pending')).toContainText('Сообщить результат');
  releaseStep();
  await expect(page.locator('.message-list')).toContainText('План выполнен.');
  await expect(page.locator('.plan-panel')).toHaveCount(0);
  await expect(page.locator('.message-list .plan-card')).toContainText('План выполнен');
  await expect(page.locator('.message-list .plan-card')).toContainText('2/2');
  await expect(page.locator('.message-list .plan-card .plan-item.completed')).toHaveCount(2);
  await expect(page.locator('.message-list .plan-card')).toContainText('Проверить страницу');
  await page.reload();
  await page.getByRole('button', { name: 'История', exact: true }).click();
  await page.getByRole('button').filter({ has: page.getByText('Составь план и выполни', { exact: true }) }).click();
  await expect(page.locator('.message-list .plan-card')).toContainText('Проверить страницу');
  await expect(page.locator('.plan-panel')).toHaveCount(0);
});

test('code sandbox runs JavaScript, Python and enforces timeouts', async ({ extension: { context, page } }) => {
  let step = 0;
  const results: any[] = [];
  await context.route('https://sandbox.test/**', route => route.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ answer: 42 }) }));
  await context.route('https://routerai.ru/api/v1/chat/completions', async route => {
    const body = route.request().postDataJSON();
    const messages: any[] = body.messages || [];
    step++;
    if (step > 1) {
      const lastTool = [...messages].reverse().find((message: any) => message.role === 'tool');
      results.push(JSON.parse(lastTool.content));
    }
    if (step === 1) {
      await route.fulfill({ contentType: 'text/event-stream', body: stream([{ choices: [{ delta: { tool_calls: [{ index: 0, id: 'sandbox1', function: { name: 'run_code', arguments: JSON.stringify({ language: 'javascript', code: 'console.log("js", 2+2); return { sum: 3 * 3 };' }) } }] }, finish_reason: 'tool_calls' }] }]) });
    } else if (step === 2) {
      await route.fulfill({ contentType: 'text/event-stream', body: stream([{ choices: [{ delta: { tool_calls: [{ index: 0, id: 'sandbox2', function: { name: 'run_code', arguments: JSON.stringify({ language: 'python', code: 'import math\nprint("py", math.sqrt(16))\n6 * 7' }) } }] }, finish_reason: 'tool_calls' }] }]) });
    } else if (step === 3) {
      await route.fulfill({ contentType: 'text/event-stream', body: stream([{ choices: [{ delta: { tool_calls: [{ index: 0, id: 'sandbox3', function: { name: 'run_code', arguments: JSON.stringify({ language: 'javascript', code: 'while (true) {}', timeoutMs: 400 }) } }] }, finish_reason: 'tool_calls' }] }]) });
    } else if (step === 4) {
      await route.fulfill({ contentType: 'text/event-stream', body: stream([{ choices: [{ delta: { tool_calls: [{ index: 0, id: 'sandbox4', function: { name: 'run_code', arguments: JSON.stringify({ language: 'javascript', code: 'return await (await fetch("https://sandbox.test/data.json")).json();' }) } }] }, finish_reason: 'tool_calls' }] }]) });
    } else if (step === 5) {
      await route.fulfill({ contentType: 'text/event-stream', body: stream([{ choices: [{ delta: { tool_calls: [{ index: 0, id: 'sandbox5', function: { name: 'run_code', arguments: JSON.stringify({ language: 'javascript', allowNetwork: true, code: 'return await (await fetch("https://sandbox.test/data.json")).json();' }) } }] }, finish_reason: 'tool_calls' }] }]) });
    } else {
      await route.fulfill({ contentType: 'text/event-stream', body: stream([{ choices: [{ delta: { content: 'Sandbox done.' }, finish_reason: 'stop' }] }]) });
    }
  });
  const input = page.getByRole('textbox', { name: 'Сообщение', exact: true });
  await input.fill('Проверь песочницу'); await page.getByRole('button', { name: 'Отправить', exact: true }).click();
  await expect(page.locator('.message-list')).toContainText('Sandbox done.', { timeout: 25000 });
  expect(results.map(result => result.ok)).toEqual([true, true, false, false, true]);
  expect(results[0].data.stdout).toContain('js 4');
  expect(results[0].data.result.sum).toBe(9);
  expect(results[1].data.stdout).toContain('py 4.0');
  expect(String(results[1].data.result)).toBe('42');
  expect(results[2].data.timedOut).toBe(true);
  expect(results[2].data.error).toContain('timed out');
  expect(results[3].data.error).toContain('Network access is disabled');
  expect(results[4].data.result.answer).toBe(42);
});

test('code sandbox Python uses numpy and the HTTP bridge; notes persist', async ({ extension: { context, page } }) => {
  let step = 0;
  const results: any[] = [];
  await context.route('https://sandbox.test/**', route => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ answer: 42 }) }));
  await context.route('https://routerai.ru/api/v1/chat/completions', async route => {
    const body = route.request().postDataJSON();
    const messages: any[] = body.messages || [];
    step++;
    if (step > 1) {
      const lastTool = [...messages].reverse().find((message: any) => message.role === 'tool');
      results.push(JSON.parse(lastTool.content));
    }
    if (step === 1) {
      const code = 'import http.client, json, urllib.request\nimport numpy as np\ndata = json.loads(urllib.request.urlopen("https://sandbox.test/data.json").read())\nprint(int(np.sum(np.array([1, 2, 3, 4]))), data["answer"])\nconn = http.client.HTTPSConnection("sandbox.test", timeout=5)\nconn.request("GET", "/data.json")\nresp = conn.getresponse()\nprint("hc", resp.status, json.loads(resp.read())["answer"])';
      await route.fulfill({ contentType: 'text/event-stream', body: stream([{ choices: [{ delta: { tool_calls: [{ index: 0, id: 'numpy1', function: { name: 'run_code', arguments: JSON.stringify({ language: 'python', allowNetwork: true, artifactName: 'analysis.txt', code }) } }] }, finish_reason: 'tool_calls' }] }]) });
    } else if (step === 2) {
      const lastTool = [...messages].reverse().find((message: any) => message.role === 'tool');
      const artifactId = JSON.parse(lastTool.content).artifact.id;
      await route.fulfill({ contentType: 'text/event-stream', body: stream([{ choices: [{ delta: { tool_calls: [{ index: 0, id: 'export1', function: { name: 'artifact_export', arguments: JSON.stringify({ artifactId, name: 'exported-analysis.txt' }) } }] }, finish_reason: 'tool_calls' }] }]) });
    } else if (step === 3) {
      const lastTool = [...messages].reverse().find((message: any) => message.role === 'tool');
      const downloadId = JSON.parse(lastTool.content).data.downloadId;
      await route.fulfill({ contentType: 'text/event-stream', body: stream([{ choices: [{ delta: { tool_calls: [{ index: 0, id: 'downloads1', function: { name: 'downloads_list', arguments: JSON.stringify({ downloadId }) } }] }, finish_reason: 'tool_calls' }] }]) });
    } else if (step === 4) {
      const downloadId = results[1].data.downloadId;
      await route.fulfill({ contentType: 'text/event-stream', body: stream([{ choices: [{ delta: { tool_calls: [{ index: 0, id: 'import1', function: { name: 'artifact_import', arguments: JSON.stringify({ downloadId }) } }] }, finish_reason: 'tool_calls' }] }]) });
    } else if (step === 5) {
      const path = results[1].data.path;
      await route.fulfill({ contentType: 'text/event-stream', body: stream([{ choices: [{ delta: { tool_calls: [{ index: 0, id: 'import2', function: { name: 'artifact_import', arguments: JSON.stringify({ path, name: 'from-disk.txt' }) } }] }, finish_reason: 'tool_calls' }] }]) });
    } else if (step === 6) {
      await route.fulfill({ contentType: 'text/event-stream', body: stream([{ choices: [{ delta: { tool_calls: [{ index: 0, id: 'export2', function: { name: 'artifact_export', arguments: JSON.stringify({ name: 'inline-report.txt', content: 'saved inline' }) } }] }, finish_reason: 'tool_calls' }] }]) });
    } else {
      await route.fulfill({ contentType: 'text/event-stream', body: stream([{ choices: [{ delta: { content: 'Data done.' }, finish_reason: 'stop' }] }]) });
    }
  });
  const input = page.getByRole('textbox', { name: 'Сообщение', exact: true });
  await input.fill('Собери данные и посчитай'); await page.getByRole('button', { name: 'Отправить', exact: true }).click();
  await expect(page.locator('.message-list')).toContainText('Data done.', { timeout: 25000 });
  expect(results[0].ok).toBe(true);
  expect(results[0].data.stdout).toContain('10 42');
  expect(results[0].data.stdout).toContain('hc 200 42');
  expect(results[0].artifact.name).toBe('analysis.txt');
  expect(results[1].ok).toBe(true);
  expect(results[1].data.requestedName).toBe('exported-analysis.txt');
  expect(results[1].data.fileName).toBe(results[1].data.path.split('/').pop());
  expect(results[1].data.renamed).toBe(results[1].data.fileName !== results[1].data.requestedName);
  expect(results[1].data.downloadId).toBeGreaterThan(0);
  expect(results[1].data.download.state).toBe('complete');
  expect(results[1].data.download.exists).toBe(true);
  expect(results[2].ok).toBe(true);
  expect(results[2].data.total).toBe(1);
  expect(results[2].data.items[0].downloadId).toBe(results[1].data.downloadId);
  expect(results[2].data.items[0].state).toBe('complete');
  expect(results[2].data.items[0].exists).toBe(true);
  expect(results[1].artifact.name).toBe('analysis.txt');
  expect(results[2].ok).toBe(true);
  expect(results[2].data.items[0].fileName).toBe(results[1].data.fileName);
  expect(results[2].data.items[0].path).toBe(results[1].data.path);
  expect(results[2].data.items[0].path).toContain('/downloads/');
  expect(results[3].ok).toBe(true);
  expect(results[3].data.source).toBe('download');
  expect(results[3].artifact.name).toBe(results[1].data.fileName);
  expect(results[3].artifact.bytes).toBe(results[1].data.bytes);
  expect(results[3].data.path).toBe(results[1].data.path);
  expect(results[4].ok).toBe(true);
  expect(results[4].data.source).toBe('path');
  expect(results[4].artifact.name).toBe('from-disk.txt');
  expect(results[4].artifact.sha256).toBe(results[3].artifact.sha256);
  expect(results[5].ok).toBe(true);
  expect(results[5].artifact.name).toBe('inline-report.txt');
  expect(results[5].artifact.bytes).toBe(12);
  expect(results[5].data.requestedName).toBe('inline-report.txt');
  const notes = await page.evaluate(async () => {
    const active = await chrome.runtime.sendMessage({ action: 'GET_ACTIVE_TAB' });
    const runId = 'notes-' + Date.now();
    const call = (args: any) => chrome.runtime.sendMessage({ action: 'EXECUTE_DEVTOOLS_TOOL', payload: { toolName: 'notes', args, tabId: active.tab.id, sessionId: 'notes-e2e', runId } });
    const created = await call({ action: 'write', title: 'Saved research', content: 'alpha', tags: ['e2e'] });
    const id = created.result.data.id;
    const appended = await call({ action: 'append', id, content: 'beta' });
    const read = await call({ action: 'read', id });
    const listed = await call({ action: 'list', text: 'beta' });
    const removed = await call({ action: 'delete', id });
    await chrome.runtime.sendMessage({ action: 'RELEASE_RUN', runId });
    return { created: created.result, appended: appended.result, read: read.result, listed: listed.result, removed: removed.result };
  });
  expect(notes.created.ok).toBe(true);
  expect(notes.appended.data.content).toBe('alpha\nbeta');
  expect(notes.read.data.title).toBe('Saved research');
  expect(notes.listed.data.items).toHaveLength(1);
  expect(notes.removed.ok).toBe(true);
});

test('browser_tabs manages multiple tabs in parallel', async ({ extension: { page } }) => {
  const result = await page.evaluate(async origin => {
    const active = await chrome.runtime.sendMessage({ action: 'GET_ACTIVE_TAB' });
    const tabId = active.tab.id;
    const runId = 'tabs-' + Date.now();
    const call = (toolName: string, args: any) => chrome.runtime.sendMessage({ action: 'EXECUTE_DEVTOOLS_TOOL', payload: { toolName, args, tabId, sessionId: 'tabs-test', runId } });
    const created = await call('browser_tabs', { action: 'create', urls: [origin + '/one', origin + '/two', origin + '/three'] });
    const tabIds = created.result.data.tabIds;
    const waited = await call('browser_tabs', { action: 'wait', tabIds, timeoutMs: 5000 });
    const navigated = await call('browser_tabs', { action: 'navigate', tabIds, urls: [origin + '/a', origin + '/b', origin + '/c'] });
    const waitedAgain = await call('browser_tabs', { action: 'wait', tabIds, timeoutMs: 5000 });
    const closed = await call('browser_tabs', { action: 'close', tabIds });
    await chrome.runtime.sendMessage({ action: 'RELEASE_RUN', runId });
    return { created: created.result, waited: waited.result, navigated: navigated.result, waitedAgain: waitedAgain.result, closed: closed.result };
  }, origin);
  expect(result.created.ok).toBe(true);
  expect(result.created.data.total).toBe(3);
  expect(result.created.data.tabIds).toHaveLength(3);
  expect(result.waited.data.tabIds).toHaveLength(3);
  expect(result.navigated.data.tabIds).toHaveLength(3);
  expect(result.waitedAgain.data.tabIds).toHaveLength(3);
  expect(result.closed.data.closedTabIds).toHaveLength(3);
});

test('multiple subagents run in parallel while the main agent keeps working', async ({ extension: { context, page } }) => {
  let mainStep = 0;
  let releaseA!: () => void, releaseB!: () => void, startedA!: () => void, startedB!: () => void;
  const gateA = new Promise<void>(resolve => { releaseA = resolve; });
  const gateB = new Promise<void>(resolve => { releaseB = resolve; });
  const startedAP = new Promise<void>(resolve => { startedA = resolve; });
  const startedBP = new Promise<void>(resolve => { startedB = resolve; });
  await context.route('https://routerai.ru/api/v1/chat/completions', async route => {
    const body = route.request().postDataJSON();
    const messages: any[] = body.messages || [];
    const prompt = [...messages].reverse().find((message: any) => message.role === 'user')?.content;
    if (prompt === 'Задача A') {
      startedA(); await gateA;
      await route.fulfill({ contentType: 'text/event-stream', body: stream([{ choices: [{ delta: { content: 'Результат A' }, finish_reason: 'stop' }] }]) });
      return;
    }
    if (prompt === 'Задача B') {
      startedB(); await gateB;
      await route.fulfill({ contentType: 'text/event-stream', body: stream([{ choices: [{ delta: { content: 'Результат B' }, finish_reason: 'stop' }] }]) });
      return;
    }
    mainStep++;
    if (mainStep === 1) {
      await route.fulfill({ contentType: 'text/event-stream', body: stream([{ choices: [{ delta: { tool_calls: [
        { index: 0, id: 'spawnA', function: { name: 'spawn_subagent', arguments: JSON.stringify({ name: 'Агент A', task: 'Задача A' }) } },
        { index: 1, id: 'spawnB', function: { name: 'spawn_subagent', arguments: JSON.stringify({ name: 'Агент B', task: 'Задача B' }) } },
      ] }, finish_reason: 'tool_calls' }] }]) });
    } else if (mainStep === 2) {
      await route.fulfill({ contentType: 'text/event-stream', body: stream([{ choices: [{ delta: { tool_calls: [{ index: 0, id: 'waitAll', function: { name: 'wait_subagent', arguments: '{}' } }] }, finish_reason: 'tool_calls' }] }]) });
    } else {
      await route.fulfill({ contentType: 'text/event-stream', body: stream([{ choices: [{ delta: { content: 'Оба субагента завершены.' }, finish_reason: 'stop' }] }]) });
    }
  });
  const input = page.getByRole('textbox', { name: 'Сообщение', exact: true });
  await input.fill('Запусти двух субагентов'); await page.getByRole('button', { name: 'Отправить', exact: true }).click();
  await Promise.all([startedAP, startedBP]);
  await expect(page.locator('.message-list .subagent-message')).toHaveCount(2);
  await expect(page.locator('.message-list .subagent-message .subagent-status')).toHaveText(['выполняется', 'выполняется']);
  releaseA();
  await expect.poll(() => page.locator('.message-list .subagent-message .subagent-status').first().textContent()).toContain('готово');
  await expect(page.locator('.message-list .subagent-message .subagent-status').last()).toContainText('выполняется');
  await expect(page.locator('.message-list')).not.toContainText('Оба субагента завершены.');
  releaseB();
  await expect(page.locator('.message-list')).toContainText('Оба субагента завершены.');
  await expect(page.locator('.message-list .subagent-message .subagent-status')).toHaveText(['готово', 'готово']);
  await expect(page.getByRole('button', { name: 'Отправить', exact: true })).toBeVisible();
});

test('chat tools finish with text; compression and reload retain the transcript', async ({ extension: { context, page } }) => {
  let responseIndex = 0;
  const requests: any[] = [];
  await context.route('https://routerai.ru/api/v1/chat/completions', async route => {
    const body = route.request().postDataJSON(); requests.push(body);
    let events: any[];
    if (!body.tools) events = [{ choices: [{ delta: { content: 'Сводка: пользователь проверяет каталог; заголовок Test catalog.' }, finish_reason: 'stop' }] }];
    else if (responseIndex++ === 0) events = [{ choices: [{ delta: { content: 'Сначала проверю страницу.', tool_calls: [{ index: 0, id: 'call1', function: { name: 'devtools_get_page_summary', arguments: '{}' } }] }, finish_reason: 'tool_calls' }] }];
    else if (responseIndex === 2) events = [{ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call2', function: { name: 'devtools_inspect_dom', arguments: '{"selector":"#action"}' } }] }, finish_reason: 'tool_calls' }] }];
    else events = [{ choices: [{ delta: { content: 'Проверил каталог. Заголовок: Test catalog.' }, finish_reason: 'stop' }] }];
    await route.fulfill({ contentType: 'text/event-stream', body: stream(events) });
  });
  const input = page.getByRole('textbox', { name: 'Сообщение', exact: true });
  await input.fill('Проверь страницу'); await page.getByRole('button', { name: 'Отправить', exact: true }).click();
  await expect(page.locator('.message-list')).toContainText('Проверил каталог.');
  await expect(page.locator('.message-list')).toContainText('Сначала проверю страницу.');
  await expect(page.locator('.action-summary[open]')).toHaveCount(0);
  expect(requests[1].messages.some((m: any) => m.role === 'tool')).toBe(true);
  await expect(page.locator('.message.assistant')).toHaveCount(1);
  await expect(page.locator('.message.assistant .usage')).toHaveCount(1);
  await expect(page.locator('.action-summary')).toHaveCount(2);
  await expect(page.locator('.action-summary > summary').first()).toContainText('Свод действий · 1');
  await expect(page.locator('.action-summary > summary').last()).toContainText('1/1 выполнено');
  const sequence = await page.locator('.message.assistant').evaluate(element => Array.from(element.children)
    .map(child => child.classList.contains('prose-agent') ? 'text' : child.classList.contains('action-summary') ? 'actions' : '')
    .filter(Boolean));
  expect(sequence).toEqual(['text', 'actions', 'actions', 'text']);
  await expect(page.locator('.tool-card')).toHaveCount(2);
  await page.locator('.action-summary > summary').first().click();
  await expect(page.locator('.action-summary').first().locator('.tool-card')).toBeVisible();
  await page.locator('.action-summary > summary').last().click();
  await expect(page.locator('.action-summary').last().locator('.tool-card')).toBeVisible();
  await page.getByRole('button', { name: 'Контекст модели', exact: true }).click();
  await expect(page.locator('.context-popover')).toContainText('2 сообщений в истории');
  await page.getByRole('button', { name: 'Контекст модели', exact: true }).press('Escape');
  await input.fill('Что было проверено?'); await page.getByRole('button', { name: 'Отправить', exact: true }).click();
  await expect(page.locator('.message.assistant').last()).toContainText('Проверил каталог.');
  await expect(page.getByRole('button', { name: 'Отправить', exact: true })).toBeVisible();
  await input.fill('/compact'); await input.press('Enter');
  await expect(page.locator('.compression-card')).toBeVisible();
  await expect(page.locator('.message.assistant')).toHaveCount(2);
  await expect(page.locator('.message-list')).toContainText('Проверь страницу');
  await expect(page.locator('.message-list')).toContainText('Что было проверено?');
  await expect(page.getByRole('button', { name: 'Отправить', exact: true })).toBeVisible();
  await page.reload();
  await page.getByRole('button', { name: 'История', exact: true }).click();
  await page.getByRole('button').filter({ has: page.getByText('Проверь страницу', { exact: true }) }).click();
  await expect(page.locator('.message-list')).toContainText('Что было проверено?');
  await expect(page.locator('.compression-card')).toBeVisible();
});

test('round chat widget can be moved and dropped on the close target', async ({ extension: { fixture, worker } }) => {
  const button = fixture.locator('#__browser_agent_root__ .agent-btn');
  await expect(button).toBeVisible();
  expect(await button.evaluate(element => getComputedStyle(element).borderRadius)).toBe('50%');
  await expect.poll(() => button.locator('img').evaluate(image => (image as HTMLImageElement).complete && (image as HTMLImageElement).naturalWidth > 0)).toBe(true);
  const first = (await button.boundingBox())!;
  await fixture.mouse.move(first.x + first.width / 2, first.y + first.height / 2);
  await fixture.mouse.down(); await fixture.mouse.move(120, 160, { steps: 12 }); await fixture.mouse.up();
  const moved = (await button.boundingBox())!;
  expect(moved.x).toBeLessThan(first.x - 50);
  await fixture.mouse.move(moved.x + moved.width / 2, moved.y + moved.height / 2); await fixture.mouse.down();
  const target = fixture.locator('#__browser_agent_root__ .drop-zone');
  await fixture.mouse.move(195, 778, { steps: 16 });
  await expect(target).toHaveClass(/active/);
  await fixture.screenshot({ path: 'test-results/widget-drop-target.png' });
  await fixture.mouse.up(); await expect(button).toHaveCount(0);
  await expect.poll(() => worker.evaluate(async () => Object.values(await chrome.storage.session.get(null)).includes(true))).toBe(true);
  await worker.evaluate(async () => {
    const { browser_agent_settings: settings } = await chrome.storage.local.get('browser_agent_settings');
    await chrome.storage.local.set({ browser_agent_settings: { ...settings, widgetEnabled: false } });
    await chrome.storage.local.set({ browser_agent_settings: { ...settings, widgetEnabled: true } });
  });
  await expect(button).toBeVisible();
});

test('missing language preference follows the browser; an explicit choice is retained', async ({ extension: { page, worker } }) => {
  const browserLanguage = await worker.evaluate(async () => {
    const { browser_agent_settings: settings } = await chrome.storage.local.get('browser_agent_settings');
    delete settings.language; await chrome.storage.local.set({ browser_agent_settings: settings });
    return chrome.i18n.getUILanguage();
  });
  const expected = /^ru/i.test(browserLanguage) ? 'ru' : 'en';
  await page.reload(); await expect(page.locator('html')).toHaveAttribute('lang', expected);
  await expect(page.getByRole('textbox', { name: expected === 'ru' ? 'Сообщение' : 'Message', exact: true })).toBeEnabled();
  const manual = expected === 'ru' ? 'en' : 'ru';
  await worker.evaluate(async language => {
    const { browser_agent_settings: settings } = await chrome.storage.local.get('browser_agent_settings');
    await chrome.storage.local.set({ browser_agent_settings: { ...settings, language } });
  }, manual);
  await page.reload(); await expect(page.locator('html')).toHaveAttribute('lang', manual);
});

test('real CDP actions, bounded screenshots and disabled tools', async ({ extension: { page, fixture } }) => {
  const response = await page.evaluate(async () => chrome.runtime.sendMessage({ action: 'GET_ACTIVE_TAB' }));
  const tabId = response.tab.id;
  const tool = (name: string, args: any = {}) => page.evaluate(async ({ name, args, tabId }) => {
    const response = await chrome.runtime.sendMessage({ action: 'EXECUTE_DEVTOOLS_TOOL', payload: { toolName: name, args, tabId, sessionId: 'cdp-test', runId: 'cdp-run' } });
    return response.result;
  }, { name, args, tabId });
  expect((await tool('devtools_click_element', { selector: '#action' })).ok).toBe(true);
  await expect(fixture.locator('#action')).toHaveText('Clicked');
  expect((await tool('devtools_type_text', { selector: '#query', text: 'Hello', clearFirst: true })).ok).toBe(true);
  await expect(fixture.locator('#query')).toHaveValue('Hello');
  expect((await tool('devtools_set_value', { selector: '#choice', value: 'b' })).ok).toBe(true);
  await expect(fixture.locator('#choice')).toHaveValue('b');
  const screenshot = await tool('devtools_capture_screenshot');
  expect(screenshot.ok).toBe(true); expect(screenshot.artifact.mime).toBe('image/jpeg');
  expect(JSON.stringify(screenshot).length).toBeLessThan(7200);
  expect(JSON.stringify(screenshot)).not.toContain('base64');
  await fixture.evaluate(async () => { await fetch('/api'); console.error('fixture repeated error'); console.error('fixture repeated error'); });
  const network = await tool('devtools_get_network_requests');
  expect(network.data.total).toBeGreaterThanOrEqual(1);
  const har = await tool('devtools_get_network_requests', { mode: 'har' });
  expect(har.artifact.name).toBe('network.har');
  const original = await tool('artifact_read', { id: har.artifact.id, path: 'log.entries', limit: 1 });
  expect(original.ok).toBe(true); expect(original.data.total).toBeGreaterThanOrEqual(1);
  const snapshot = await tool('devtools_inspect_dom', { selector: '#action' });
  expect(snapshot.data.snapshot.ref).toMatch(/^@/);
  expect((await tool('devtools_click_element', { selector: snapshot.data.snapshot.ref })).ok).toBe(true);
  const cyclic = await tool('devtools_evaluate_js', { code: '(() => {const value={title:document.title,count:1n};value.self=value;return value;})()' });
  expect(cyclic.ok).toBe(true); expect(cyclic.data.count).toBe('1');
  expect(cyclic.truncated).toBe(true); expect(cyclic.artifact.id).toBeTruthy();
  await fixture.goto(`${origin}/second`);
  const stale = await tool('devtools_click_element', { selector: snapshot.data.snapshot.ref });
  expect(stale.ok).toBe(false); expect(stale.data.error).toContain('Stale element reference');
  await page.evaluate(async () => { const data = await chrome.storage.local.get('browser_agent_settings'); await chrome.storage.local.set({ browser_agent_settings: { ...data.browser_agent_settings, disabledTools: ['devtools_evaluate_js'] } }); });
  const disabled = await tool('devtools_evaluate_js', { code: 'document.title' });
  expect(disabled.ok).toBe(false); expect(disabled.data.error).toContain('disabled');
});

test('switching chats during a request prevents a late answer from leaking into the new chat', async ({ extension: { context, page } }) => {
  let release!: () => void, started!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  const requestStarted = new Promise<void>(resolve => { started = resolve; });
  await context.route('https://routerai.ru/api/v1/chat/completions', async route => {
    started(); await pending;
    await route.fulfill({ contentType: 'text/event-stream', body: stream([{ choices: [{ delta: { content: 'LATE ANSWER' }, finish_reason: 'stop' }] }]) }).catch(() => {});
  });
  await page.getByRole('textbox', { name: 'Сообщение', exact: true }).fill('Old task');
  await page.getByRole('button', { name: 'Отправить', exact: true }).click();
  await requestStarted;
  await page.getByRole('button', { name: 'Новый чат', exact: true }).click();
  release();
  await expect(page.locator('.empty-chat')).toBeVisible();
  await expect(page.locator('.message-list')).not.toContainText('LATE ANSWER');
  await page.getByRole('button', { name: 'История', exact: true }).click();
  await page.getByRole('button').filter({ has: page.getByText('Old task', { exact: true }) }).click();
  await expect(page.locator('.message-list')).toContainText('Выполнение остановлено');
});
