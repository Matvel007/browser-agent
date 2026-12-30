<div align="center">

<img src="public/icons/logo.svg" alt="Browser Agent Logo" width="128" height="128" />

# Browser Agent

**Browser Agent is an auxiliary AI assistant in the side panel of Chromium browsers, including Chrome and Yandex Browser.** It reads pages, clicks, types, switches tabs, inspects the console and network through the DevTools Protocol, and searches the web. Tool output is bounded, large data is stored as artifacts, and your full chat history is never deleted by compaction.

In short, it's a **browser harness**: a model, tools, memory, files and safety controls in one extension.

[![Release](https://img.shields.io/github/v/release/Matvel007/browser-agent?color=7c3aed&label=release&logo=github)](https://github.com/Matvel007/browser-agent/releases/latest)
[![Chromium](https://img.shields.io/badge/Chromium-MV3-blue.svg?logo=googlechrome&logoColor=white)](https://developer.chrome.com/docs/extensions/)
[![License](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

[Русская версия (README_ru.md)](README_ru.md)

</div>

<div align="center">

<table>
  <tr>
    <td align="center"><b>Main screen</b><br><img src="docs/main.png" alt="Main chat panel" width="300" /></td>
    <td align="center"><b>Settings</b><br><img src="docs/settings.png" alt="Settings" width="300" /></td>
  </tr>
</table>

</div>

---

## ✨ Features

- **Any model** — RouterAI, AITunnel, PlusVibe, OpenAI, DeepSeek, Gemini, Anthropic or any OpenAI-compatible endpoint.
- **Browser control** — read pages, click, type, fill forms, handle Shadow DOM, iframes and dialogs, plus parallel tabs and comparison of up to five tabs.
- **Code sandbox** — JavaScript and Python with numpy and timeouts; optional internet access through the browser's TLS-capable network stack.
- **Subagents and planning** — parallel background helpers with fresh context and preserved transcripts, a live task checklist and a completed plan card.
- **Notes and files** — persistent notes across chats, export to Downloads with downloads-list verification, and import files back into chat.
- **Context and safety** — automatic context-window detection, compaction without losing history, password/payment field protection and confirmation for dangerous actions.
- **Interface** — compact settings, light and dark themes, attachments, action summaries, floating page button, two languages and 44 toggleable tools.

---

## 📦 Installation

1. Download the archive from the [latest release](https://github.com/Matvel007/browser-agent/releases/latest) and unzip it into a permanent folder.
2. Open `chrome://extensions`, enable **Developer mode**, click **Load unpacked** and select that folder.

From source:

```bash
git clone https://github.com/Matvel007/browser-agent.git
cd browser-agent
npm ci
npm run build
```

Then load the `dist` folder the same way. Requires Node.js 22.12+, 24 or 26+.

Open the panel from the toolbar button, `Alt+C`, the context menu or the floating button on a page.

---

## ⚙️ Settings

- **Model** — provider, API key, model, reasoning, temperature, context window, compaction, step limit and confirmation for dangerous actions.
- **Tools** — enable or disable any tool and configure search.
- **Interface** — theme, language, floating button, sound and shortcuts.
- **Diagnostics** — browser capability checks, artifact storage and key-free configuration export.

API keys stay local and never appear in chat history or exports.

---

## 🧑‍💻 Development

```bash
npm run typecheck
npm test
npm run test:e2e
```

Stack: Chromium MV3, React, Tailwind CSS, Vite, TypeScript, Vitest and Playwright. Tests use a temporary profile and mocked model responses.

```text
src/services/     agent, context, tools, CDP, storage, artifacts
src/background/   service worker and tabs
src/content/      floating widget
src/sidepanel/    interface
tests/            unit and browser tests
```

---

## Known limits

- Chrome's debugger works only with allowed CDP domains; built-in DevTools can detach it.
- Console and network capture begin after the debugger attaches. Closed Shadow DOM is inaccessible.
- File uploads are limited to 2 MiB; mocked network responses to 100 KB.
- The code sandbox is isolated from pages and cookies; network is off by default, raw Python sockets are unavailable, output is bounded and runs stop at the timeout.
- Notes and artifacts are stored locally in your profile. Reading local files may require file URL access permission or a manual file picker.
- DuckDuckGo may show a CAPTCHA. The floating button does not work on browser-internal pages or the extension store.
- Some Chromium builds require loading the unpacked extension manually.

---

## License

MIT. See [`LICENSE`](LICENSE) for details.
