<div align="center">

<img src="public/icons/logo.svg" alt="Browser Agent Logo" width="128" height="128" />

# Browser Agent

**An AI assistant for Chromium browsers with bounded Chrome DevTools Protocol tools.**

[![Chromium](https://img.shields.io/badge/Chromium-MV3-blue.svg?logo=googlechrome&logoColor=white)](https://developer.chrome.com/docs/extensions/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5-3178c6.svg?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![React](https://img.shields.io/badge/React-18-61dafb.svg?logo=react&logoColor=black)](https://react.dev/)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Translations](https://img.shields.io/badge/i18n-English%20%7C%20Русский-purple.svg)](#localization)

[Русская версия (README_ru.md)](README_ru.md)

</div>

<div align="center">

<table>
  <tr>
    <td align="center"><b>Main</b><br><img src="docs/main.png" alt="Main chat panel" width="300" /></td>
    <td align="center"><b>Settings</b><br><img src="docs/settings.png" alt="Settings" width="300" /></td>
  </tr>
</table>

</div>

---

## Overview

**Browser Agent** is a side-panel AI assistant for Chromium browsers, including Chrome and Yandex Browser. It reads pages, clicks, types, switches tabs, inspects console and network through the DevTools Protocol, and searches the web. Tool output is bounded, large data is stored as artifacts, and your full chat history is never deleted by compaction.

---

## What you can use it for

- **Website analysis** — inspect the DOM, open Shadow DOM, iframes, console errors, network requests and performance metrics to understand how a page works.
- **Network and API debugging** — see failed 4xx/5xx requests, inspect request/response metadata, and block or mock API responses to test UI behavior.
- **QA and bug reports** — reproduce a scenario, capture console and network evidence, and get a structured report with a likely cause and fix.
- **Workflow automation** — fill forms, click through dashboards, switch tabs and repeat routine steps, with optional confirmation before dangerous actions.
- **Data extraction** — pull tables, cards and lists into structured JSON or CSV artifacts for further use.
- **Reading and research** — summarize a page or link, explain selected text, translate fragments and compare up to five tabs.
- **Developer tools** — evaluate JavaScript, inspect storage and cookies, set breakpoints and use raw CDP commands when high-level tools are not enough.

---

## Features

- **Any provider** — RouterAI, AItunnel, PlusVibe, OpenAI, DeepSeek, Google Gemini, Anthropic, or any OpenAI-compatible endpoint (OpenRouter, Groq, Ollama).
- **44 tools** — 34 browser and DevTools tools, web search, artifacts, persistent notes, file export/import, downloads listing, chat history, tool help, subagent tools, task planning and a code sandbox. Each tool can be turned off.
- **Code sandbox** — run JavaScript or Python in an isolated extension sandbox worker (`run_code`) with stdout, result, error and timeout; Python uses bundled Pyodide with offline numpy. No access to page DOM, cookies or extension APIs. Outbound HTTP(S) network is blocked by default and can be enabled with `allowNetwork: true`: requests go through the browser HTTP stack (TLS supported) without cookies, and Python can use `urllib.request`, `http.client`, `pyodide.http.open_url`/`pyfetch`, or the `http_get`/`http_post`/`fetch_url` helpers.
- **Persistent notes** — `notes` stores durable findings, API results, computation outputs and preferences across chats and browser sessions (list/search/read/write/append/delete, up to 100,000 characters per note).
- **File export/import** — `artifact_export` saves chat artifacts or generated text as real files through Chrome Downloads (Downloads folder or Save As dialog), keeps inline content as a chat artifact and returns the actual saved filename (including Chrome’s `(1)` uniquify suffix, with `requestedName` kept separately), path, state and `exists`; `downloads_list` searches Chrome Downloads history via `chrome.downloads.search` with filters (`downloadId`, `text`, `state`) and pagination; `artifact_import` loads a local file back into the chat as an artifact by `downloadId` or absolute `path`/`file://` URL (with a file picker fallback) so it can be read with `artifact_read` or attached with `devtools_set_file_input`. `run_code` can attach its output as an artifact via `artifactName`.
- **Parallel tabs** — `browser_tabs` creates multiple tabs at once, runs close/reload/navigate/back/forward/wait over `tabIds` concurrently and reads summaries in parallel.
- **Subagents** — the AI can create multiple subagents in parallel with their own fresh context and keep working while they run (`wait_subagent` returns their results). They are shown as messages in the chat, can be expanded to inspect every step, and exited back to the main chat. Interrupted or failed subagents stay in the chat and history; the AI can list and resume them with their preserved transcript.
- **Task plan** — for multi-step work the AI maintains a checklist with `pending / in_progress / completed / cancelled` statuses via `set_plan`. The active plan is shown above the composer; when completed it is replaced by a completed-plan card kept in the chat history. The plan is injected into the model context and saved with the chat history.
- **Automatic context size** — the model context window is taken from the provider API when available (model list metadata, Gemini `inputTokenLimit`, OpenAI-compatible limits such as `context_length`); manual override and *Detect context via API* remain in settings.
- **Complex pages** — open Shadow DOM, iframes, native `alert` / `confirm` / `prompt` dialogs, and element search by role, accessible name or visible text.
- **Context menu actions** — explain or translate selected text, summarize a link or the current page. The panel opens automatically and the text or URL is inserted into the input.
- **Safety controls** — passwords and payment fields are protected; optional confirmation before clicks, typing, navigation, JavaScript/CDP and storage changes; post-action verification and a repeated-action guard.
- **Network and forms** — block or mock API responses, and attach chat artifacts (JSON, CSV, screenshots) to file inputs up to 2 MiB.
- **Multi-tab work** — create several tabs at once, batch tab actions in parallel, and collect short summaries of up to 5 tabs for comparison.
- **Data workflow** — HTTP fetch/API collection in the sandbox, numpy analysis, persistent notes, artifact export/download verification/import round trips, and structured JSON/CSV outputs.
- **Web search** — DuckDuckGo by default, Tavily optional. Public URLs can be read without opening a tab.
- **Bounded output** — every tool result fits a lean / balanced / full profile. Large payloads go to IndexedDB artifacts and are referenced by ID.
- **Context you control** — full transcript kept separately from what the model sees. `/compact` adds a summary card; visible messages stay.
- **Chat attachments** — attach up to 8 images or text files with the paperclip; they are sent with the message and shown in history.
- **Reasoning effort** — choose `auto`, `low`, `medium` or `high` with the brain button in the chat bar, in Behavior settings, or with `/reasoning <level>`; sent as `reasoning_effort` to OpenAI-compatible providers.
- **Slash commands** — `/compact`, `/debug`, `/extract`, `/perf`, `/clear`, `/new`, `/model`, `/reasoning`, `/tools`, `/settings`, `/help`.
- **Action summary** — all steps of one task collapse into a single expandable block inside the reply.
- **Floating page button** — round chat button on pages. Drag it onto the close target to hide it on that tab.
- **Adaptive UI** — works from 320 px wide panels up to desktop, light and dark themes, completion sound.
- **Two languages** — English and Русский. The interface and context menu follow the extension language setting.

---

## Tech Stack

- **Platform:** Chromium Manifest V3 (side panel, `chrome.debugger`, service worker)
- **UI:** [React](https://react.dev/) + [Tailwind CSS](https://tailwindcss.com/)
- **Build:** [Vite](https://vitejs.dev/), TypeScript
- **Tests:** [Vitest](https://vitest.dev/) for units, [Playwright](https://playwright.dev/) for browser scenarios

---

## Installation

### Quick install (no build)

1. Download the release archive from the [latest release](https://github.com/Matvel007/browser-agent/releases/latest).
2. Unzip it into a folder you will keep (the extension runs from this folder).
3. Open `chrome://extensions`, enable **Developer mode**, click **Load unpacked**, and select that folder.

### From source

```bash
git clone https://github.com/Matvel007/browser-agent.git
cd browser-agent
npm ci
npm run build
```

Then open `chrome://extensions`, enable **Developer mode**, click **Load unpacked**, and select the `dist` folder. Other Chromium browsers use the same flow on their extensions page.

> Requires Node.js 22.12+, 24 or 26+.

### Opening the panel

- Toolbar button
- `Alt+C` (change it in browser shortcut settings)
- Right-click context menu
- Floating button on the page

---

## Configuration

Open **Settings** in the panel:

- **Model** — provider, API key, model, vision, connection test; reasoning effort, temperature and output reserve; context window (detected from the model API when available, or manual / *Detect via API*), compaction and message thresholds, output detail and history storage; a collapsible instructions drawer, step limit, automatic CDP attachment and confirmation before dangerous actions.
- **Tools** — enable or disable each tool, configure search.
- **Interface** — theme, language, floating button, sound and shortcuts.
- **Diagnostics** — capability checks, artifact storage, configuration export without keys.

API keys stay in local extension storage and are never written to chat history or exports.

---

## Known limits

- `chrome.debugger` exposes only the CDP domains Chromium allows for extensions.
- Console and network capture start when the debugger attaches.
- Opening the built-in DevTools can detach the extension's debugger.
- DuckDuckGo may block programmatic queries; a CAPTCHA is reported as an error.
- The floating button is unavailable on browser-internal pages, the extension store and some PDF viewers.
- Only open Shadow DOM is accessible; closed shadow roots are hidden by the browser.
- File uploads are limited to 2 MiB; inputs that require a native picker may reject synthetic files.
- Mocked network responses are limited to 100 KB.
- Code sandbox is isolated from pages; network is disabled unless `allowNetwork: true` (requests go through the extension HTTP stack without cookies; raw Python sockets are unavailable, use `urllib.request`, `http.client`, `pyodide.http`, or `http_get`/`fetch_url`). Python uses bundled Pyodide with numpy, output is limited to 20,000 characters per stream, and runs stop at the timeout (max 60 s).
- Notes are stored locally in extension storage and do not sync between browser profiles; exports go through Chrome Downloads and existing files are uniquified. Chrome updates the `exists` flag in downloads search at most about once every 10 seconds. Reading local files directly requires “Allow access to file URLs” in `chrome://extensions`; when disabled, `artifact_import` asks the user to choose the file.
- Confirmation before dangerous actions is optional and off by default.
- Some Chromium builds may block auto-loaded unpacked extensions; load `dist` manually from the extensions page.

---

## Development

```bash
npm run typecheck    # TypeScript
npm test             # unit tests
npm run icons        # regenerate PNG icons from logo.svg
npx playwright install chromium
npm run test:e2e     # browser tests against dist
```

Browser tests use a temporary profile and mocked model responses. No real API keys are required.

---

## Project structure

```text
src/services/     agent loop, context, providers, tools, CDP, storage, artifacts
src/background/   service worker: routing, targets, cancellation
src/content/      floating page widget
src/sidepanel/    React interface
tests/unit/       unit tests
tests/e2e/        browser scenarios
```

---

## License

Distributed under the **MIT License**. See [`LICENSE`](LICENSE) for details.
