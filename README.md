<div align="center">

<img src="public/icons/logo.svg" alt="Browser Agent Logo" width="128" height="128" />

# Browser Agent

### ✨ A helpful AI copilot right in your browser's side panel

**Browser Agent is an auxiliary AI assistant living in the side panel of Chromium browsers, including Chrome and Yandex Browser.** It reads pages, clicks, types, switches tabs, inspects the console and network through the DevTools Protocol, and searches the web. Tool output is bounded, large data is stored as artifacts, and your full chat history is never deleted by compaction.

It's not just a browser agent — it's a full **browser harness**: a model, tools, memory, files and safety controls in one place. 🤖

[![Release](https://img.shields.io/github/v/release/Matvel007/browser-agent?color=7c3aed&label=release&logo=github)](https://github.com/Matvel007/browser-agent/releases/latest)
[![Chromium](https://img.shields.io/badge/Chromium-MV3-blue.svg?logo=googlechrome&logoColor=white)](https://developer.chrome.com/docs/extensions/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5-3178c6.svg?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![React](https://img.shields.io/badge/React-18-61dafb.svg?logo=react&logoColor=black)](https://react.dev/)
[![License](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Translations](https://img.shields.io/badge/i18n-English%20%7C%20Русский-purple.svg)](README_ru.md)

[Русская версия (README_ru.md)](README_ru.md)

</div>

<div align="center">

<table>
  <tr>
    <td align="center"><b>🖥️ Main screen</b><br><img src="docs/main.png" alt="Main chat panel" width="300" /></td>
    <td align="center"><b>⚙️ Settings</b><br><img src="docs/settings.png" alt="Settings" width="300" /></td>
  </tr>
</table>

</div>

---

## 🌟 What is Browser Agent?

Imagine an assistant that lives in your browser's side panel and can actually use the browser: read pages, click buttons, fill forms, open and switch tabs, look into the console and network requests, search the web and come back with a finished result.

Browser Agent is a **harness**, not just a chat with browser commands. It has everything needed to carry a task from start to finish: 🧠 any model, 🛠️ browser and code tools, 🧩 subagents, 📋 a task plan, 📝 memory across sessions and 📦 careful handling of large data. Output stays compact, while your full conversation history stays intact.

---

## 💡 What you can use it for

- 🔍 **Website analysis** — understand page structure, open Shadow DOM, iframes, console errors, requests and performance.
- 🐛 **Network and API debugging** — inspect failed requests and responses, block or mock API calls to test UI behavior.
- 🧪 **QA and bug reports** — reproduce a scenario, gather console and network evidence, and get a clear report with a likely cause and fix.
- ⚡ **Workflow automation** — fill forms, walk through dashboards, switch tabs and repeat routine steps. Dangerous actions can require confirmation.
- 📊 **Data collection and extraction** — pull tables, cards and lists into structured JSON or CSV, fetch API data in the code sandbox and calculate results.
- 📚 **Reading and research** — summarize a page or link, explain selected text, translate fragments and compare up to five tabs.
- 🧑‍💻 **Developer tools** — evaluate JavaScript, inspect storage and cookies, set breakpoints or send raw CDP commands when ordinary tools are not enough.

---

## 🚀 Features

- 🧠 **Any provider** — RouterAI, AITunnel, PlusVibe, OpenAI, DeepSeek, Google Gemini, Anthropic or any OpenAI-compatible endpoint (OpenRouter, Groq, Ollama).
- 🌐 **A real browser under AI control** — read pages, click, type, fill forms, handle open Shadow DOM, iframes, native `alert` / `confirm` / `prompt`, and find elements by role, name or visible text.
- 🗂️ **Parallel tabs** — open several tabs at once, batch navigate/reload/close/wait and compare up to five tabs.
- 🧩 **Subagents** — the AI can run several helpers in parallel, each with a fresh context, while the main chat keeps working. Their steps are visible in chat, and an interrupted subagent can be resumed with its preserved transcript.
- 📋 **Task plan** — a live checklist sits above the composer for multi-step work, and a completed plan card stays in the conversation.
- 🧪 **Code sandbox** — JavaScript and Python (with numpy) in an isolated environment with timeouts. Browser-backed internet access with TLS can be enabled for API calls and data collection. Results can be saved as artifacts.
- 📝 **Persistent notes** — important findings, API results and preferences are saved across chats and browser sessions.
- 📤 **Files both ways** — export artifacts and generated files to Downloads, check the downloads list, and import files from disk back into chat as artifacts for reading or file uploads.
- 🔎 **Web search** — DuckDuckGo by default or Tavily; public links can be read without opening a tab.
- 🛡️ **Safety controls** — password and payment field protection, optional confirmation for dangerous actions, post-action verification and a repeated-action guard.
- 🧠 **Smart context** — the model context window is detected from the provider API when available, extra history is compacted neatly, and your full chat transcript stays intact.
- 🎨 **Thoughtful interface** — compact settings, light and dark themes, completion sound, attachments, a collapsible action summary, a floating page button and layouts from 320 px wide panels up to desktop.
- 🗣️ **Two languages** — English and Русский; the interface and context menu follow the selected language.
- 🧰 **44 tools** — every tool can be toggled on or off in settings.
- 🎚️ **Reasoning effort** — `auto`, `low`, `medium` or `high` via the brain button in the chat bar, in settings or with `/reasoning`.

---

## 🛠️ Installation

### ⚡ Quick install (no build)

1. Download the archive from the [latest release](https://github.com/Matvel007/browser-agent/releases/latest).
2. Unzip it into a folder you will keep — the extension runs from that folder.
3. Open `chrome://extensions`, enable **Developer mode**, click **Load unpacked** and select that folder.

### 🔧 From source

```bash
git clone https://github.com/Matvel007/browser-agent.git
cd browser-agent
npm ci
npm run build
```

Open `chrome://extensions`, enable **Developer mode**, click **Load unpacked** and select the `dist` folder. Other Chromium browsers use the same flow on their extensions page.

> Requires Node.js 22.12+, 24 or 26+.

### 🖱️ Opening the panel

- Toolbar button
- `Alt+C` (configurable in browser shortcut settings)
- Right-click context menu → Browser Agent actions
- Floating round button on the page

---

## ⚙️ Configuration

- 🧠 **Model** — provider, API key, model, vision, connection test, reasoning effort, temperature, context window and auto-detection, history compaction, step limit, automatic debugger attachment and confirmation for dangerous actions.
- 🧰 **Tools** — enable or disable each tool and configure search.
- 🎨 **Interface** — theme, language, floating button, sound and shortcuts.
- 🩺 **Diagnostics** — browser capability checks, artifact storage and configuration export without keys.

🔐 API keys stay in local extension storage and are never written to chat history or exports.

---

## 📸 A closer look

<details>
<summary><b>🧪 Code sandbox — details</b></summary>

- JavaScript and Python run in an isolated worker; Python comes with bundled numpy.
- Python has familiar HTTP clients and handy helpers; requests go through the browser network stack with TLS and without cookies.
- Internet access is off by default and can be enabled for a specific run.
- The sandbox has no access to page DOM, cookies or extension APIs.
- Output is bounded and execution can be stopped by a timeout.

</details>

<details>
<summary><b>📤 Files and memory — details</b></summary>

- Export saves both existing artifacts and plain generated text as real files to Downloads or through a “Save As” dialog.
- The result reports the actual saved filename — even when Chrome renames it to `report (1).txt`.
- The downloads list helps confirm that a file really exists on disk.
- Import brings a local file back into chat as an artifact for reading or attaching to file inputs. If the browser does not allow direct file reading, a file picker appears.
- Notes and artifacts are stored locally in your browser profile.

</details>

<details>
<summary><b>🤖 Subagents and planning — details</b></summary>

- Subagents work in the background without blocking the main chat.
- You can expand them, inspect every step, stop and resume them.
- The task plan is saved in history and included in the model context.
- All steps of one task collapse into a neat action summary inside the reply.

</details>

---

## ⚠️ Known limits

- 🔌 Chrome's debugger exposes only the CDP domains Chromium allows for extensions; opening built-in DevTools can detach it.
- 🕒 Console and network capture start when the debugger attaches.
- 🧱 Closed Shadow DOM is inaccessible. File uploads are limited to 2 MiB; mocked network responses to 100 KB.
- 🧪 The code sandbox is isolated from pages and cookies; network is off by default, and raw Python sockets are unavailable — use HTTP clients and helpers. Output is bounded and runs stop at the timeout.
- 📝 Notes and artifacts do not sync between browser profiles. Reading local files directly may require file URL access permission; otherwise a manual file picker appears.
- 🦆 DuckDuckGo may occasionally show a CAPTCHA instead of results.
- 🎈 The floating button is unavailable on browser-internal pages, the extension store and some PDF viewers.
- 🛡️ Confirmation for dangerous actions is off by default.
- 🧩 Some Chromium builds do not auto-load unpacked extensions — load the `dist` folder manually.

---

## 🧑‍💻 Development

```bash
npm run typecheck    # TypeScript type check
npm test             # unit tests
npm run icons        # regenerate PNG icons from logo.svg
npx playwright install chromium
npm run test:e2e     # browser scenarios against dist
```

Browser tests use a temporary profile and mocked model responses — no real API keys are required.

### 🌱 Tech stack

- **Platform:** Chromium Manifest V3 (side panel, `chrome.debugger`, service worker)
- **UI:** React + Tailwind CSS
- **Build:** Vite, TypeScript
- **Tests:** Vitest and Playwright

---

## 📁 Project structure

```text
src/services/     agent loop, context, providers, tools, CDP, storage, artifacts
src/background/   service worker: routing, tabs, cancellation
src/content/      floating page widget
src/sidepanel/    React interface
tests/unit/       unit tests
tests/e2e/        browser scenarios
```

---

## 📄 License

Distributed under the **MIT License**. See [`LICENSE`](LICENSE) for details.
