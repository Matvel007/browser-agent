import SandboxWorker from './worker?worker&inline';

const runtimeBase = new URL('./pyodide/', location.href).href;
const workers = new Map<string, { worker: Worker; timer: ReturnType<typeof setTimeout>; finish: (result: any) => void }>();

function run(id: string, language: 'javascript' | 'python', code: string, timeoutMs: number, allowNetwork: boolean) {
  let settled = false;
  const started = Date.now();
  const finish = (result: any) => {
    if (settled) return;
    settled = true;
    const active = workers.get(id);
    if (active) {
      clearTimeout(active.timer);
      active.worker.terminate();
      workers.delete(id);
    }
    window.parent.postMessage({ type: 'sandbox-result', id, durationMs: Date.now() - started, ...result }, '*');
  };
  const worker = new SandboxWorker();
  const timer = setTimeout(() => finish({ ok: false, stdout: '', error: `Execution timed out after ${timeoutMs} ms`, timedOut: true }), timeoutMs);
  workers.set(id, { worker, timer, finish });
  worker.onmessage = event => {
    const data = event.data || {};
    if (data.type === 'sandbox-network-request' && typeof data.requestId === 'string') {
      if (settled) return;
      window.parent.postMessage({ type: 'sandbox-network-request', runId: id, requestId: data.requestId, request: data.request }, '*');
      return;
    }
    finish(data);
  };
  worker.onerror = event => finish({ ok: false, stdout: '', error: event.message || 'Sandbox worker error' });
  worker.postMessage({ language, code, runtimeBase, allowNetwork });
}

window.addEventListener('message', event => {
  const data = event.data;
  if (!data || event.source !== window.parent) return;
  if (data.type === 'sandbox-run' && typeof data.id === 'string') {
    const language = data.language === 'python' ? 'python' : 'javascript';
    const code = typeof data.code === 'string' ? data.code : '';
    const timeoutMs = Math.min(60000, Math.max(200, Number(data.timeoutMs) || 15000));
    run(data.id, language, code, timeoutMs, data.allowNetwork === true);
  } else if (data.type === 'sandbox-cancel' && typeof data.id === 'string') {
    workers.get(data.id)?.finish({ ok: false, stdout: '', error: 'Execution cancelled' });
  } else if (data.type === 'sandbox-network-response' && typeof data.runId === 'string' && typeof data.requestId === 'string') {
    workers.get(data.runId)?.worker.postMessage({ type: 'sandbox-network-response', requestId: data.requestId, ok: data.ok, response: data.response, error: data.error });
  }
});

window.parent.postMessage({ type: 'sandbox-ready' }, '*');
