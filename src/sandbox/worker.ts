const scope = self as any;
const OUTPUT_LIMIT = 20000;
const nativeFetch = typeof scope.fetch === 'function' ? scope.fetch.bind(scope) : undefined;
let networkRequestSeq = 0;
const networkPending = new Map<string, { resolve: (value: any) => void; reject: (error: any) => void }>();

function bytesToBase64(bytes: Uint8Array) {
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return btoa(binary);
}

function base64ToBytes(value: string) {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function installNetwork(allowNetwork: boolean, runtimeBase: string) {
  if (nativeFetch) {
    scope.fetch = async (input: any, init?: any) => {
      let url = '';
      try {
        url = typeof input === 'string' ? new URL(input, runtimeBase).href : input instanceof URL ? input.href : String(input?.url || '');
      } catch { url = ''; }
      const internal = url.startsWith(runtimeBase) || url.startsWith('blob:') || url.startsWith('data:');
      if (internal) return nativeFetch(input, init);
      if (!allowNetwork) throw new TypeError('Network access is disabled in the sandbox. Set allowNetwork=true to enable it.');
      const request = new Request(input, init);
      let bodyBase64: string | undefined;
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        const buffer = await request.clone().arrayBuffer();
        if (buffer.byteLength) bodyBase64 = bytesToBase64(new Uint8Array(buffer));
      }
      const headers: Record<string, string> = {};
      request.headers.forEach((value, key) => { headers[key] = value; });
      const signal: AbortSignal | undefined = request.signal;
      if (signal?.aborted) throw new DOMException('The operation was aborted.', 'AbortError');
      const response = await new Promise<any>((resolve, reject) => {
        const requestId = `net-${++networkRequestSeq}`;
        const onAbort = () => {
          networkPending.delete(requestId);
          reject(new DOMException('The operation was aborted.', 'AbortError'));
        };
        networkPending.set(requestId, {
          resolve: value => { signal?.removeEventListener('abort', onAbort); resolve(value); },
          reject: error => { signal?.removeEventListener('abort', onAbort); reject(error); },
        });
        signal?.addEventListener('abort', onAbort, { once: true });
        scope.postMessage({ type: 'sandbox-network-request', requestId,
          request: { url: request.url, method: request.method, headers, bodyBase64, redirect: request.redirect } });
      });
      const status = Number(response.status) || 0;
      const bytes = response.bodyBase64 ? base64ToBytes(String(response.bodyBase64)) : new Uint8Array();
      const noBody = status === 204 || status === 205 || status === 304;
      return new Response(noBody ? null : bytes, { status, statusText: String(response.statusText || ''), headers: response.headers || {} });
    };
  }
  if (!allowNetwork) {
    const blocked = (name: string) => function () {
      throw new Error(`Network access (${name}) is disabled in the sandbox. Set allowNetwork=true to enable it.`);
    };
    for (const name of ['WebSocket', 'XMLHttpRequest', 'EventSource', 'Worker', 'SharedWorker', 'WebTransport']) {
      if (name in scope) {
        try { scope[name] = blocked(name); } catch {}
      }
    }
  }
}

function formatValue(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'bigint') return `${value}n`;
  if (value instanceof Error) return value.stack || value.message;
  if (typeof value === 'undefined') return 'undefined';
  try { return JSON.stringify(value) ?? String(value); } catch { return String(value); }
}

function safeResult(value: unknown): unknown {
  if (value === undefined) return undefined;
  if (typeof value === 'bigint') return value.toString();
  try {
    return JSON.parse(JSON.stringify(value, (_key, item) => {
      if (typeof item === 'bigint') return item.toString();
      if (typeof item === 'function') return `[Function ${item.name || 'anonymous'}]`;
      if (typeof item === 'undefined') return null;
      return item;
    }));
  } catch { return String(value); }
}

function captureOutput() {
  let stdout = '', stderr = '', truncated = false;
  const append = (target: 'out' | 'err', text: string) => {
    const current = target === 'out' ? stdout : stderr;
    if (current.length >= OUTPUT_LIMIT) { truncated = true; return; }
    const next = (current ? current + '\n' : '') + text;
    if (next.length > OUTPUT_LIMIT) { truncated = true; }
    if (target === 'out') stdout = next.slice(0, OUTPUT_LIMIT);
    else stderr = next.slice(0, OUTPUT_LIMIT);
  };
  return { append, get stdout() { return stdout; }, get stderr() { return stderr; }, get truncated() { return truncated; } };
}

async function runJavaScript(code: string) {
  const out = captureOutput();
  const sandboxConsole = {
    log: (...args: unknown[]) => out.append('out', args.map(formatValue).join(' ')),
    info: (...args: unknown[]) => out.append('out', args.map(formatValue).join(' ')),
    debug: (...args: unknown[]) => out.append('out', args.map(formatValue).join(' ')),
    warn: (...args: unknown[]) => out.append('err', args.map(formatValue).join(' ')),
    error: (...args: unknown[]) => out.append('err', args.map(formatValue).join(' ')),
  };
  try {
    const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor as new (...args: string[]) => (...values: unknown[]) => Promise<unknown>;
    const fn = new AsyncFunction('console', `"use strict";\n${code}`);
    const value = await fn(sandboxConsole);
    return { ok: true, stdout: out.stdout, stderr: out.stderr, result: safeResult(value), truncated: out.truncated };
  } catch (err: any) {
    return { ok: false, stdout: out.stdout, stderr: out.stderr, error: String(err?.stack || err?.message || err), truncated: out.truncated };
  }
}

async function loadPyodideModule(runtimeBase: string) {
  const response = await fetch(`${runtimeBase}pyodide.mjs`);
  if (!response.ok) throw new Error(`Failed to load Pyodide loader: HTTP ${response.status}`);
  const source = await response.text();
  const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
  try {
    return await import(/* @vite-ignore */ url);
  } finally {
    URL.revokeObjectURL(url);
  }
}

const PYTHON_NETWORK_PRELUDE = String.raw`
import io as _agent_io
import urllib.error as _agent_urllib_error
import urllib.request as _agent_urllib_request

class _AgentHeaders:
    def __init__(self, data):
        self._data = data

    def items(self):
        return list(self._data.items())

    def get(self, key, default=None):
        return self._data.get(str(key).lower(), default)

    def get_all(self, key, default=None):
        value = self.get(key)
        return [value] if value is not None else (default or [])

    def __getitem__(self, key):
        return self.get(key)

    def __contains__(self, key):
        return str(key).lower() in self._data

    def __iter__(self):
        return iter(self._data)

    def keys(self):
        return self._data.keys()

    def values(self):
        return self._data.values()

class _AgentHTTPResponse(_agent_io.BytesIO):
    def __init__(self, url, status, reason, headers, body):
        super().__init__(body)
        self.url = url
        self.status = status
        self.code = status
        self.reason = reason or ""
        self.msg = self.reason
        self.headers = headers if isinstance(headers, _AgentHeaders) else _AgentHeaders(headers)
        self.version = 11
        self.will_close = True
        self.chunked = False
        self.length = len(body)
        self.debuglevel = 0

    def getcode(self):
        return self.status

    def geturl(self):
        return self.url

    def info(self):
        return self.headers

    def getheader(self, name, default=None):
        return self.headers.get(name, default)

    def getheaders(self):
        return self.headers.items()

    def __enter__(self):
        return self

    def __exit__(self, *args):
        self.close()

def _agent_http_request(url, method="GET", headers=None, body=None, timeout=30, raise_for_status=True):
    from js import AbortSignal, Object, Uint8Array, fetch
    from pyodide.ffi import run_sync, to_js
    if isinstance(url, _agent_urllib_request.Request):
        req = url
        target = req.full_url
        method = req.get_method()
        req_headers = {k: v for k, v in req.header_items()}
        payload = req.data
    else:
        target = str(url)
        req_headers = dict(headers or {})
        payload = body
    if payload is not None and isinstance(payload, str):
        payload = payload.encode("utf-8")
    options = {"method": str(method).upper()}
    options["headers"] = to_js(req_headers, dict_converter=Object.fromEntries)
    if payload is not None and str(method).upper() not in ("GET", "HEAD"):
        if isinstance(payload, (bytes, bytearray)):
            options["body"] = Uint8Array.new(bytes(payload))
        else:
            options["body"] = str(payload)
    try:
        seconds = max(0.1, float(timeout or 30))
        options["signal"] = AbortSignal.timeout(int(seconds * 1000))
    except Exception:
        pass
    js_options = to_js(options, dict_converter=Object.fromEntries)
    response = run_sync(fetch(target, js_options))
    status = int(response.status)
    reason = str(response.statusText or "")
    body_bytes = bytes(run_sync(response.arrayBuffer()).to_py())
    response_headers = {}
    keys = response.headers.keys()
    while True:
        step = keys.next()
        if step.done:
            break
        key = str(step.value)
        response_headers[key.lower()] = str(response.headers.get(key))
    final_url = str(response.url or target)
    if status >= 400 and raise_for_status:
        raise _agent_urllib_error.HTTPError(final_url, status, reason, _AgentHeaders(response_headers), _agent_io.BytesIO(body_bytes))
    return {"status": status, "reason": reason, "url": final_url, "headers": response_headers, "body": body_bytes}

def _agent_urlopen(url, data=None, timeout=30, *, cafile=None, capath=None, cadefault=False, context=None, method=None):
    if isinstance(url, _agent_urllib_request.Request):
        req = url
        if data is not None:
            req.data = data
        if method is not None:
            req.method = method
        target = req.full_url
        req_method = req.get_method()
        req_headers = {k: v for k, v in req.header_items()}
        body = req.data
    else:
        target = str(url)
        req_method = method or ("POST" if data is not None else "GET")
        req_headers = {}
        body = data
    result = _agent_http_request(target, req_method, req_headers, body, timeout or 30)
    return _AgentHTTPResponse(result["url"], result["status"], result["reason"], result["headers"], result["body"])

_agent_urllib_request.urlopen = _agent_urlopen

import http.client as _agent_http_client

class _AgentHTTPConnection:
    scheme = "http"
    default_port = 80
    debuglevel = 0
    _http_vsn = 11
    _http_vsn_str = "HTTP/1.1"

    @staticmethod
    def _get_content_length(body, method):
        if body is None:
            return None
        if isinstance(body, (bytes, bytearray)):
            return len(body)
        if isinstance(body, str):
            return len(body.encode("utf-8"))
        return None

    def __init__(self, host, port=None, timeout=30, source_address=None, blocksize=8192, **kwargs):
        self.host = str(host)
        self.port = int(port or self.default_port)
        self.timeout = timeout if timeout is not None else 30
        self.source_address = source_address
        self.blocksize = blocksize
        self.sock = None
        self._pending = None

    def set_debuglevel(self, level):
        pass

    def set_tunnel(self, host, port=None, headers=None):
        pass

    def connect(self):
        pass

    def close(self):
        self.sock = None

    def __enter__(self):
        return self

    def __exit__(self, *args):
        self.close()

    def _absolute_url(self, url):
        text = str(url)
        if text.startswith("http://") or text.startswith("https://"):
            return text
        host = self.host
        if ":" in host and not host.startswith("["):
            host = "[" + host + "]"
        netloc = host
        if self.port and self.port != self.default_port:
            netloc = host + ":" + str(self.port)
        path = text if text.startswith("/") else "/" + text
        return self.scheme + "://" + netloc + path

    def request(self, method, url, body=None, headers=None, *, encode_chunked=False):
        self._pending = (str(method).upper(), self._absolute_url(url), body, dict(headers or {}))

    def getresponse(self):
        if self._pending is None:
            raise _agent_http_client.ResponseNotReady("Request-sent")
        method, target, body, headers = self._pending
        self._pending = None
        payload = _agent_http_request(target, method, headers, body, self.timeout or 30, raise_for_status=False)
        return _AgentHTTPResponse(target, payload["status"], payload["reason"], payload["headers"], payload["body"])

class _AgentHTTPSConnection(_AgentHTTPConnection):
    scheme = "https"
    default_port = 443

    def __init__(self, host, port=None, timeout=30, source_address=None, context=None, **kwargs):
        super().__init__(host, port=port, timeout=timeout, source_address=source_address, **kwargs)

_agent_http_client.HTTPConnection = _AgentHTTPConnection
_agent_http_client.HTTPSConnection = _AgentHTTPSConnection

try:
    import socket as _agent_socket
    def _agent_blocked_socket(*args, **kwargs):
        raise OSError("Raw sockets are not supported in the browser sandbox; use urllib.request, http.client, pyodide.http, http_get or fetch_url")
    def _agent_blocked_connect(self, address):
        raise OSError("Raw sockets are not supported in the browser sandbox; use urllib.request, http.client, pyodide.http, http_get or fetch_url")
    _agent_socket.socket.connect = _agent_blocked_connect
    _agent_socket.create_connection = _agent_blocked_socket
except Exception:
    pass

def fetch_url(url, method="GET", headers=None, body=None, timeout=30):
    """Synchronous HTTP(S) request through the browser fetch proxy. Returns status, url, headers, body(bytes), text."""
    result = _agent_http_request(url, method, headers or {}, body, timeout)
    result["text"] = result["body"].decode("utf-8", "replace")
    return result

def http_get(url, headers=None, timeout=30):
    """Synchronous HTTP(S) GET returning response text."""
    return fetch_url(url, "GET", headers or {}, None, timeout)["text"]

def http_post(url, data=None, headers=None, timeout=30):
    """Synchronous HTTP(S) POST returning response text."""
    return fetch_url(url, "POST", headers or {}, data, timeout)["text"]

try:
    import pyodide.http as _agent_pyhttp
    def _agent_open_url(url):
        return _agent_io.StringIO(fetch_url(str(url), "GET")["text"])
    _agent_pyhttp.open_url = _agent_open_url
except Exception:
    pass
`;

async function runPython(code: string, runtimeBase: string) {
  const out = captureOutput();
  try {
    const module = await loadPyodideModule(runtimeBase);
    const loadPyodide = module.loadPyodide || module.default?.loadPyodide;
    if (!loadPyodide) throw new Error('Pyodide loader is unavailable');
    const pyodide = await loadPyodide({ indexURL: runtimeBase });
    await pyodide.loadPackagesFromImports(code);
    await pyodide.runPythonAsync(PYTHON_NETWORK_PRELUDE);
    pyodide.setStdout({ batched: (text: string) => out.append('out', text) });
    pyodide.setStderr({ batched: (text: string) => out.append('err', text) });
    let value: any;
    try { value = await pyodide.runPythonAsync(code); }
    catch (err: any) { return { ok: false, stdout: out.stdout, stderr: out.stderr, error: String(err?.message || err), truncated: out.truncated }; }
    let result: unknown = value;
    if (value && typeof value === 'object' && typeof value.toJs === 'function') {
      try { result = value.toJs({ dict_converter: Object.fromEntries }); }
      catch { result = String(value); }
      try { value.destroy?.(); } catch {}
    } else if (typeof value === 'function') result = String(value);
    return { ok: true, stdout: out.stdout, stderr: out.stderr, result: safeResult(result), truncated: out.truncated };
  } catch (err: any) {
    return { ok: false, stdout: out.stdout, stderr: out.stderr, error: String(err?.stack || err?.message || err), truncated: out.truncated };
  }
}

scope.onmessage = async (event: MessageEvent) => {
  const data = event.data || {};
  if (data.type === 'sandbox-network-response' && typeof data.requestId === 'string') {
    const pending = networkPending.get(data.requestId);
    if (!pending) return;
    networkPending.delete(data.requestId);
    if (data.ok) pending.resolve(data.response);
    else pending.reject(new TypeError(String(data.error || 'Network request failed')));
    return;
  }
  const { language, code, runtimeBase, allowNetwork } = data;
  const base = String(runtimeBase || '');
  installNetwork(allowNetwork === true, base);
  if (language === 'python') scope.postMessage(await runPython(String(code || ''), base));
  else scope.postMessage(await runJavaScript(String(code || '')));
};
