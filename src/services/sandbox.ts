export type SandboxLanguage = 'javascript' | 'python';

export interface SandboxRunResult {
  ok: boolean;
  stdout: string;
  stderr?: string;
  result?: unknown;
  error?: string;
  truncated?: boolean;
  timedOut?: boolean;
  durationMs: number;
}

interface SandboxNetworkRequest {
  url: string;
  method?: string;
  headers?: Record<string, string>;
  bodyBase64?: string;
  redirect?: string;
}

interface PendingRun {
  resolve: (result: SandboxRunResult) => void;
  timer: ReturnType<typeof setTimeout>;
  allowNetwork: boolean;
  controllers: Set<AbortController>;
}

const MAX_NETWORK_RESPONSE_BYTES = 10 * 1024 * 1024;

function bytesToBase64(buffer: ArrayBuffer) {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return btoa(binary);
}

export class SandboxRunner {
  private frame?: HTMLIFrameElement;
  private ready?: Promise<void>;
  private pending = new Map<string, PendingRun>();
  private chain: Promise<unknown> = Promise.resolve();
  private disposeListener?: () => void;

  private abortPending(pending: PendingRun) {
    for (const controller of pending.controllers) controller.abort();
    pending.controllers.clear();
  }

  private disposeFrame() {
    const frame = this.frame;
    this.frame = undefined;
    this.ready = undefined;
    this.disposeListener?.();
    this.disposeListener = undefined;
    frame?.remove();
    for (const [id, pending] of this.pending) {
      clearTimeout(pending.timer);
      this.abortPending(pending);
      pending.resolve({ ok: false, stdout: '', error: 'Sandbox host closed', durationMs: 0 });
      this.pending.delete(id);
    }
  }

  private ensureFrame(): Promise<void> {
    if (this.ready) return this.ready;
    this.ready = new Promise<void>((resolve, reject) => {
      const frame = document.createElement('iframe');
      frame.src = chrome.runtime.getURL('sandbox.html');
      frame.setAttribute('aria-hidden', 'true');
      frame.tabIndex = -1;
      frame.style.cssText = 'display:none;width:0;height:0;border:0;';
      this.frame = frame;
      let started = false;
      const timeout = setTimeout(() => {
        if (started) return;
        reject(new Error('Sandbox failed to start'));
      }, 8000);
      const onMessage = (event: MessageEvent) => {
        if (event.source !== frame.contentWindow || !event.data) return;
        if (event.data.type === 'sandbox-ready') {
          if (started) return;
          started = true;
          clearTimeout(timeout);
          resolve();
        } else if (event.data.type === 'sandbox-result' && typeof event.data.id === 'string') {
          const pending = this.pending.get(event.data.id);
          if (!pending) return;
          this.pending.delete(event.data.id);
          clearTimeout(pending.timer);
          this.abortPending(pending);
          const { type: _type, id: _id, ...result } = event.data;
          pending.resolve(result as SandboxRunResult);
        } else if (event.data.type === 'sandbox-network-request' && typeof event.data.runId === 'string' && typeof event.data.requestId === 'string') {
          const pending = this.pending.get(event.data.runId);
          if (!pending || !pending.allowNetwork) {
            frame.contentWindow?.postMessage({ type: 'sandbox-network-response', runId: event.data.runId, requestId: event.data.requestId,
              ok: false, error: 'Network access is disabled in the sandbox' }, '*');
            return;
          }
          void this.relayNetwork(frame, event.data.runId, event.data.requestId, event.data.request as SandboxNetworkRequest, pending);
        }
      };
      window.addEventListener('message', onMessage);
      this.disposeListener = () => window.removeEventListener('message', onMessage);
      (document.body || document.documentElement).appendChild(frame);
    }).catch(err => {
      this.disposeFrame();
      throw err;
    });
    return this.ready;
  }

  private async relayNetwork(frame: HTMLIFrameElement, runId: string, requestId: string, request: SandboxNetworkRequest, pending: PendingRun) {
    const reply = (payload: Record<string, any>) => {
      if (!this.pending.has(runId) || this.frame !== frame) return;
      frame.contentWindow?.postMessage({ type: 'sandbox-network-response', runId, requestId, ...payload }, '*');
    };
    try {
      const response = await this.fetchThroughExtension(request, pending);
      reply({ ok: true, response });
    } catch (err: any) {
      reply({ ok: false, error: String(err?.message || err) });
    }
  }

  private async fetchThroughExtension(request: SandboxNetworkRequest, pending: PendingRun) {
    if (!request || typeof request !== 'object' || typeof request.url !== 'string') throw new Error('Invalid sandbox network request');
    const target = new URL(request.url);
    if (!/^https?:$/.test(target.protocol)) throw new Error('Only HTTP(S) URLs are allowed in the sandbox');
    if (target.username || target.password) throw new Error('Credentials in URLs are not allowed in the sandbox');
    const method = String(request.method || 'GET').toUpperCase();
    if (!/^[A-Z]+$/.test(method)) throw new Error('Invalid HTTP method');
    const headers: Record<string, string> = {};
    for (const [key, value] of Object.entries(request.headers || {})) {
      if (typeof value === 'string') headers[key] = value;
    }
    let body: Blob | undefined;
    if (typeof request.bodyBase64 === 'string' && method !== 'GET' && method !== 'HEAD') {
      const binary = atob(request.bodyBase64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      body = new Blob([bytes]);
    }
    const controller = new AbortController();
    pending.controllers.add(controller);
    try {
      const response = await fetch(target.href, {
        method, headers, body, credentials: 'omit', cache: 'no-store', signal: controller.signal,
        redirect: request.redirect === 'manual' ? 'manual' : request.redirect === 'error' ? 'error' : 'follow',
      });
      const buffer = await response.arrayBuffer();
      if (buffer.byteLength > MAX_NETWORK_RESPONSE_BYTES) throw new Error('Sandbox network response exceeds 10 MiB');
      const responseHeaders: Record<string, string> = {};
      response.headers.forEach((value, key) => { responseHeaders[key] = value; });
      return { status: response.status, statusText: response.statusText, headers: responseHeaders, bodyBase64: bytesToBase64(buffer), url: response.url };
    } finally {
      pending.controllers.delete(controller);
    }
  }

  run(language: SandboxLanguage, code: string, timeoutMs = 15000, signal?: AbortSignal, allowNetwork = false): Promise<SandboxRunResult> {
    const task = this.chain.then(() => this.runOne(language, code, timeoutMs, signal, allowNetwork));
    this.chain = task.catch(() => undefined);
    return task;
  }

  private async runOne(language: SandboxLanguage, code: string, timeoutMs: number, signal?: AbortSignal, allowNetwork = false): Promise<SandboxRunResult> {
    const started = Date.now();
    if (signal?.aborted) return { ok: false, stdout: '', error: 'Execution cancelled', durationMs: 0 };
    try { await this.ensureFrame(); }
    catch (err: any) { return { ok: false, stdout: '', error: String(err?.message || err), durationMs: Date.now() - started }; }
    const id = crypto.randomUUID();
    return new Promise<SandboxRunResult>(resolve => {
      const finish = (result: SandboxRunResult) => {
        const pending = this.pending.get(id);
        if (!pending) return;
        this.pending.delete(id);
        clearTimeout(pending.timer);
        this.abortPending(pending);
        signal?.removeEventListener('abort', onAbort);
        resolve(result);
      };
      const onAbort = () => {
        this.frame?.contentWindow?.postMessage({ type: 'sandbox-cancel', id }, '*');
        finish({ ok: false, stdout: '', error: 'Execution cancelled', durationMs: Date.now() - started });
      };
      const timer = setTimeout(() => {
        this.frame?.contentWindow?.postMessage({ type: 'sandbox-cancel', id }, '*');
        finish({ ok: false, stdout: '', error: `Execution timed out after ${timeoutMs} ms`, timedOut: true, durationMs: Date.now() - started });
      }, timeoutMs + 3000);
      this.pending.set(id, { resolve, timer, allowNetwork, controllers: new Set() });
      signal?.addEventListener('abort', onAbort, { once: true });
      this.frame?.contentWindow?.postMessage({ type: 'sandbox-run', id, language, code, timeoutMs, allowNetwork }, '*');
    });
  }
}

export const sandboxRunner = new SandboxRunner();
