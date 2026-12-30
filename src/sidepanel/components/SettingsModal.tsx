import React, { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { AppSettings, ProviderType, SettingsTab } from '../../types';
import { migrateSettings, selectProvider } from '../../services/storage';
import { TOOLS, isToolEnabled, toolLabel } from '../../services/tools';
import { i18n, tr } from '../../services/i18n';
import { LLMClient } from '../../services/llm';
import { artifactStats, pruneArtifacts, dbRequest } from '../../services/artifacts';
import { playCompletion } from '../../services/sound';
import { ModelPicker } from './ModelPicker';

interface Props { settings: AppSettings; isOpen: boolean; initialTab?: SettingsTab; onClose: () => void; onSave: (settings: AppSettings) => Promise<void> | void }
const tabs: { id: SettingsTab; ru: string; en: string }[] = [
  { id: 'models', ru: 'Модель', en: 'Model' }, { id: 'tools', ru: 'Инструменты', en: 'Tools' },
  { id: 'interface', ru: 'Интерфейс', en: 'Interface' }, { id: 'diagnostics', ru: 'Диагностика', en: 'Diagnostics' },
];
const Row: React.FC<{ label: string; hint?: string; children: React.ReactNode }> = ({ label, hint, children }) => <label className="field"><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>;
const Toggle: React.FC<{ label: string; checked: boolean; onChange: (value: boolean) => void }> = ({ label, checked, onChange }) => <label className="toggle-row"><span>{label}</span><input type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)} /></label>;
const normalizeTab = (tab: SettingsTab): SettingsTab => {
  if (tab === 'general' || tab === 'hotkey') return 'interface';
  if (tab === 'behavior' || tab === 'context') return 'models';
  return tab;
};

export const SettingsModal: React.FC<Props> = ({ settings, isOpen, initialTab = 'models', onClose, onSave }) => {
  const [form, setForm] = useState(settings), [active, setActive] = useState<SettingsTab>(normalizeTab(initialTab)), [error, setError] = useState(''), [saving, setSaving] = useState(false);
  const [query, setQuery] = useState(''), [expanded, setExpanded] = useState(''), [testing, setTesting] = useState(false), [diagnostic, setDiagnostic] = useState('');
  const [detecting, setDetecting] = useState(false), [contextInfo, setContextInfo] = useState('');
  const panel = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose); closeRef.current = onClose;
  const testAbort = useRef<AbortController>();
  useEffect(() => {
    if (isOpen) { setForm(settings); setActive(normalizeTab(initialTab)); setError(''); setDiagnostic(''); setContextInfo(''); setDetecting(false); }
    else testAbort.current?.abort();
  }, [isOpen, initialTab]);
  useEffect(() => {
    if (!isOpen) return;
    const previous = document.activeElement as HTMLElement;
    panel.current?.focus();
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); closeRef.current(); }
      if (event.key === 'Tab') {
        const nodes = [...(panel.current?.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),textarea,select,summary,[tabindex="0"]') || [])];
        const first = nodes[0], last = nodes.at(-1);
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
        if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
      }
    };
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('keydown', key); previous?.focus(); testAbort.current?.abort(); };
  }, [isOpen]);
  const patch = (value: Partial<AppSettings>) => setForm(current => ({ ...current, ...value }));
  if (!isOpen) return null;
  const numeric = (key: keyof AppSettings, min: number, max: number, step = 1) => <input type="number" min={min} max={max} step={step} value={Number(form[key])}
    onChange={e => patch({ [key]: e.target.value === '' ? 0 : Number(e.target.value) })} />;
  const detectContext = async () => {
    setDetecting(true); setContextInfo('');
    try {
      const info = await LLMClient.detectModelInfo(migrateSettings(form));
      if (info?.contextLength) {
        patch({ maxContextTokens: info.contextLength });
        setContextInfo(tr(`Контекст модели: ${info.contextLength.toLocaleString()} токенов.`, `Model context: ${info.contextLength.toLocaleString()} tokens.`));
      } else setContextInfo(tr('API не вернул размер контекста — укажите вручную.', 'The API did not return a context size — enter it manually.'));
    } catch (err: any) { setContextInfo(err.message); }
    finally { setDetecting(false); }
  };
  const testConnection = async () => {
    testAbort.current?.abort(); const controller = new AbortController(); testAbort.current = controller;
    setTesting(true); setDiagnostic('');
    try {
      const response = await LLMClient.chat({ ...migrateSettings(form), maxOutputTokens: 64 }, [{ id: 'test', role: 'user', content: 'Reply briefly: connection works.', timestamp: Date.now() }], {}, controller.signal, { tools: false });
      if (!controller.signal.aborted) setDiagnostic(response.content || tr('Соединение установлено, ответ пуст.', 'Connected, but the response was empty.'));
    } catch (err: any) { if (!controller.signal.aborted) setDiagnostic(err.message); }
    finally { if (testAbort.current === controller) setTesting(false); }
  };
  const groups = [...new Set(TOOLS.map(tool => tool.group))];
  return <div className="modal-root" onPointerDown={e => { if (e.target === e.currentTarget) onClose(); }}>
    <div className="settings-panel" role="dialog" aria-modal="true" aria-labelledby="settings-title" ref={panel} tabIndex={-1}>
      <div className="settings-header"><h2 id="settings-title">{tr('Настройки', 'Settings')}</h2><button type="button" aria-label={tr('Закрыть настройки', 'Close settings')} onClick={onClose}><X size={18} /></button></div>
      <nav className="settings-tabs" aria-label={tr('Разделы настроек', 'Settings sections')}>{tabs.map(tab => <button key={tab.id} type="button" aria-current={active === tab.id ? 'page' : undefined} onClick={() => setActive(tab.id)}>{tr(tab.ru, tab.en)}</button>)}</nav>
      <div className="settings-content">
        {active === 'models' && <>
          <h3>{tr('Модель', 'Model')}</h3>
          <Row label={tr('Провайдер', 'Provider')}><select value={form.provider} onChange={e => { setForm(selectProvider(form, e.target.value as ProviderType)); setDiagnostic(''); setContextInfo(''); }}>
            {(['routerai', 'aitunnel', 'plusvibe', 'openai', 'deepseek', 'gemini', 'anthropic', 'custom'] as const).map(p => <option key={p} value={p}>{({ routerai: 'RouterAI', aitunnel: 'AItunnel', plusvibe: 'PlusVibe', openai: 'OpenAI', deepseek: 'DeepSeek', gemini: 'Google Gemini', anthropic: 'Anthropic', custom: 'Custom / OpenAI compatible' })[p]}</option>)}
          </select></Row>
          <Row label="API key" hint={tr('Хранится локально.', 'Stored locally.')}><input type="password" autoComplete="off" value={form.apiKey} onChange={e => patch({ apiKey: e.target.value })} /></Row>
          {form.provider === 'custom' && <Row label="Base URL"><input type="url" placeholder="http://localhost:11434/v1" value={form.customBaseUrl || ''} onChange={e => patch({ customBaseUrl: e.target.value })} /></Row>}
          <Row label={tr('ID модели', 'Model ID')}><input value={form.model} placeholder="provider/model" onChange={e => patch({ model: e.target.value })} /></Row>
          <div className="field"><span>{tr('Список моделей', 'Model list')}</span><ModelPicker settings={form}
            onSelect={(model, info) => { patch(info?.contextLength ? { model, maxContextTokens: info.contextLength } : { model }); if (info?.contextLength) setContextInfo(tr(`Контекст модели: ${info.contextLength.toLocaleString()} токенов.`, `Model context: ${info.contextLength.toLocaleString()} tokens.`)); }}
            onModelInfo={info => { if (info.contextLength && info.contextLength !== form.maxContextTokens) patch({ maxContextTokens: info.contextLength }); }} /></div>
          <Toggle label={tr('Поддержка изображений (vision)', 'Image support (vision)')} checked={form.supportsVision} onChange={supportsVision => patch({ supportsVision })} />
          <button type="button" className="button" disabled={testing || !form.model} onClick={() => { void testConnection(); }}>{testing ? tr('Проверка…', 'Testing…') : tr('Проверить подключение', 'Test connection')}</button>
          {diagnostic && <p className="notice" role="status">{diagnostic}</p>}
          <h3>{tr('Параметры модели', 'Model parameters')}</h3>
          <Row label={tr('Уровень рассуждения', 'Reasoning effort')} hint={tr('reasoning_effort для OpenAI-совместимых. В чате: мозг или /reasoning.', 'reasoning_effort for OpenAI-compatible APIs. In chat: brain icon or /reasoning.')}>
            <select value={form.reasoningEffort} onChange={e => patch({ reasoningEffort: e.target.value as AppSettings['reasoningEffort'] })}>
              <option value="auto">{tr('Авто', 'Auto')}</option>
              <option value="low">{tr('Низкий · low', 'Low · low')}</option>
              <option value="medium">{tr('Средний · medium', 'Medium · medium')}</option>
              <option value="high">{tr('Высокий · high', 'High · high')}</option>
            </select>
          </Row>
          <Row label={tr('Температура', 'Temperature')}>{numeric('temperature', 0, 2, 0.1)}</Row>
          <Row label={tr('Резерв ответа, токены', 'Output reserve, tokens')}>{numeric('maxOutputTokens', 256, 32768, 256)}</Row>
          <h3>{tr('Контекст', 'Context')}</h3>
          <Row label={tr('Окно контекста, токены', 'Context window, tokens')} hint={tr('Из API или вручную. Учитывает инструкции, инструменты и резерв ответа.', 'From API or manual. Includes instructions, tools and output reserve.')}>{numeric('maxContextTokens', 4096, 2000000, 1000)}</Row>
          <button type="button" className="button" disabled={detecting || !form.model} onClick={() => { void detectContext(); }}>{detecting ? tr('Определение…', 'Detecting…') : tr('Определить по API', 'Detect via API')}</button>
          {contextInfo && <p className="hint" role="status">{contextInfo}</p>}
          <Row label={tr('Автосжатие, %', 'Auto-compact, %')}>{numeric('compressionThreshold', 40, 90)}</Row>
          <Row label={tr('Порог сообщений', 'Message threshold')}>{numeric('maxHistoryMessages', 4, 200)}</Row>
          <Row label={tr('Детализация вывода', 'Output detail')}><select value={form.toolProfile} onChange={e => patch({ toolProfile: e.target.value as AppSettings['toolProfile'] })}><option value="lean">Lean</option><option value="balanced">Balanced</option><option value="full">Full · artifacts</option></select></Row>
          <Toggle label={tr('Сохранять историю', 'Save history')} checked={form.saveSessionHistory} onChange={saveSessionHistory => patch({ saveSessionHistory })} />
          <p className="hint">{tr('Сжатие меняет только контекст модели. Артефакты: до 8 МиБ, 64 МиБ всего, 7 дней.', 'Compaction changes only model context. Artifacts: up to 8 MiB, 64 MiB total, 7 days.')}</p>
          <button type="button" className="button" onClick={() => { void pruneArtifacts().then(() => setDiagnostic(tr('Просроченные артефакты удалены.', 'Expired artifacts removed.'))).catch(err => setError(err.message)); }}>{tr('Очистить просроченные', 'Remove expired')}</button>
          <h3>{tr('Поведение агента', 'Agent behavior')}</h3>
          <details className="settings-drawer">
            <summary><span>{tr('Дополнительные инструкции', 'Additional instructions')}</span><small>{form.systemPrompt?.trim() ? tr('заданы', 'set') : tr('не заданы', 'none')}</small></summary>
            <div className="settings-drawer-body">
              <textarea aria-label={tr('Дополнительные инструкции', 'Additional instructions')} rows={6} value={form.systemPrompt || ''} placeholder={tr('Например: отвечай кратко и по делу…', 'For example: keep answers short…')} onChange={e => patch({ systemPrompt: e.target.value })} />
              <small>{tr('Встроенный промпт уже покрывает инструменты, субагентов и планирование.', 'Built-in instructions already cover tools, subagents and planning.')}</small>
            </div>
          </details>
          <Toggle label={tr('Ограничивать шаги задачи', 'Limit task steps')} checked={form.maxStepsEnabled} onChange={maxStepsEnabled => patch({ maxStepsEnabled })} />
          {form.maxStepsEnabled && <Row label={tr('Максимум шагов', 'Max steps')}>{numeric('maxSteps', 1, 200)}</Row>}
          <Toggle label={tr('Автоподключение CDP', 'Auto-connect CDP')} checked={form.autoAttachDebugger} onChange={autoAttachDebugger => patch({ autoAttachDebugger })} />
          <Toggle label={tr('Подтверждать опасные действия', 'Confirm dangerous actions')} checked={form.confirmDangerousActions} onChange={confirmDangerousActions => patch({ confirmDangerousActions })} />
          {form.confirmDangerousActions && <p className="hint">{tr('Подтверждение: клики, ввод, переходы, JS/CDP, хранилище.', 'Confirms clicks, typing, navigation, JS/CDP and storage.')}</p>}
          {diagnostic && <p className="hint" role="status">{diagnostic}</p>}
        </>}
        {active === 'tools' && <>
          <h3>{tr('Веб-поиск', 'Web search')}</h3>
          <Toggle label={tr('Поиск и чтение ссылок', 'Web search and URL reading')} checked={form.searchEnabled} onChange={searchEnabled => patch({ searchEnabled })} />
          <Row label={tr('Поисковый сервис', 'Search provider')}><select value={form.searchProvider} onChange={e => patch({ searchProvider: e.target.value as AppSettings['searchProvider'] })}><option value="duckduckgo">DuckDuckGo</option><option value="tavily">Tavily</option></select></Row>
          {form.searchProvider === 'tavily' && <Row label="Tavily API key"><input type="password" autoComplete="off" value={form.tavilyApiKey} onChange={e => patch({ tavilyApiKey: e.target.value })} /></Row>}
          <p className="hint">{tr('DuckDuckGo может запросить CAPTCHA.', 'DuckDuckGo may ask for CAPTCHA.')}</p>
          <h3>{tr('Каталог', 'Catalog')} · {TOOLS.filter(tool => isToolEnabled(form, tool.name)).length}/{TOOLS.length}</h3>
          <p className="hint">{tr('Применяется после сохранения. JS/CDP дают широкий доступ.', 'Applied after saving. JS/CDP grant broad access.')}</p>
          <input aria-label={tr('Найти инструмент', 'Find tool')} placeholder={tr('Найти инструмент', 'Find tool')} value={query} onChange={e => setQuery(e.target.value)} />
          {groups.map(group => {
            const rows = TOOLS.filter(tool => tool.group === group && `${toolLabel(tool.title, i18n.getLanguage())} ${tool.name} ${tool.description}`.toLowerCase().includes(query.toLowerCase()));
            return rows.length ? <section className="tool-group" key={group}><h4>{toolLabel(group, i18n.getLanguage())}</h4>{rows.map(tool => <div className="tool-row" key={tool.name}>
              <div className="tool-row-header"><button type="button" aria-expanded={expanded === tool.name} onClick={() => setExpanded(expanded === tool.name ? '' : tool.name)}><strong>{toolLabel(tool.title, i18n.getLanguage())}</strong><small>{tool.description}</small></button>
                <input type="checkbox" aria-label={`${tr('Включить', 'Enable')} ${tool.name}`} checked={isToolEnabled(form, tool.name)} disabled={!form.searchEnabled && ['web_search', 'web_read'].includes(tool.name)} onChange={e => patch({ disabledTools: e.target.checked ? form.disabledTools.filter(n => n !== tool.name) : [...new Set([...form.disabledTools, tool.name])] })} /></div>
              {expanded === tool.name && <div className="tool-details"><code>{tool.name}</code><p>{tool.details}</p><pre>{JSON.stringify(tool.parameters, null, 2)}</pre></div>}
            </div>)}</section> : null;
          })}
        </>}
        {active === 'interface' && <>
          <Row label={tr('Тема', 'Theme')}><select value={form.theme} onChange={e => patch({ theme: e.target.value as AppSettings['theme'] })}><option value="system">{tr('Системная', 'System')}</option><option value="light">{tr('Светлая', 'Light')}</option><option value="dark">{tr('Тёмная', 'Dark')}</option></select></Row>
          <Row label={tr('Язык', 'Language')}><select value={form.language} onChange={e => patch({ language: e.target.value as AppSettings['language'] })}><option value="auto">{tr('Автоматически', 'Automatic')}</option><option value="ru">Русский</option><option value="en">English</option></select></Row>
          <Toggle label={tr('Плавающая кнопка на страницах', 'Floating page button')} checked={form.widgetEnabled} onChange={widgetEnabled => patch({ widgetEnabled })} />
          <Toggle label={tr('Звук завершения', 'Completion sound')} checked={form.soundEnabled} onChange={soundEnabled => patch({ soundEnabled })} />
          <Row label={tr('Громкость', 'Volume')}><input type="range" min="0" max="1" step="0.05" value={form.soundVolume} onChange={e => patch({ soundVolume: Number(e.target.value) })} /></Row>
          <button type="button" className="button" onClick={() => { void playCompletion(form.soundVolume); }}>{tr('Прослушать', 'Preview')}</button>
          <p className="hint">{tr('Горячая клавиша по умолчанию: Alt+C.', 'Default shortcut: Alt+C.')}</p>
          <button type="button" className="button" onClick={() => { void chrome.runtime.sendMessage({ action: 'OPEN_SHORTCUTS_SETTINGS' }).catch(err => setError(err.message)); }}>{tr('Настроить клавишу', 'Configure shortcut')}</button>
          <p className="hint">{tr('Версия', 'Version')}: {__APP_VERSION__}</p>
        </>}
        {active === 'diagnostics' && <>
          <dl className="metrics"><dt>{tr('Версия', 'Version')}</dt><dd>{__APP_VERSION__}</dd></dl>
          <p>{tr('Возможности браузера', 'Browser capabilities')}</p>
          <dl className="metrics"><dt>chrome.debugger</dt><dd>{String(typeof chrome !== 'undefined' && Boolean(chrome.debugger))}</dd><dt>sidePanel</dt><dd>{String(typeof chrome !== 'undefined' && Boolean(chrome.sidePanel))}</dd><dt>IndexedDB</dt><dd>{String(typeof indexedDB !== 'undefined')}</dd></dl>
          <button type="button" className="button" onClick={() => { void artifactStats().then(stats => setDiagnostic(`${stats.count} artifacts · ${(stats.bytes / 1048576).toFixed(2)} MiB`)).catch(err => setError(err.message)); }}>{tr('Проверить хранилище', 'Inspect storage')}</button>
          <button type="button" className="button" onClick={() => {
            const blob = new Blob([JSON.stringify({ extensionVersion: __APP_VERSION__, schemaVersion: 2, provider: form.provider, model: form.model, profile: form.toolProfile, disabledTools: form.disabledTools,
              debugger: typeof chrome !== 'undefined' && Boolean(chrome.debugger), sidePanel: typeof chrome !== 'undefined' && Boolean(chrome.sidePanel) }, null, 2)], { type: 'application/json' });
            const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = 'browser-agent-diagnostics.json'; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
          }}>{tr('Скачать диагностику', 'Download diagnostics')}</button>
          <button type="button" className="button danger" onClick={() => { if (confirm(tr('Удалить все артефакты? Переписка останется.', 'Delete all artifacts? The transcript will remain.'))) void dbRequest('artifacts', 'readwrite', store => store.clear()).then(() => setDiagnostic(tr('Артефакты удалены.', 'Artifacts deleted.'))).catch(err => setError(err.message)); }}>{tr('Удалить все артефакты', 'Delete all artifacts')}</button>
          {diagnostic && <p className="notice" role="status">{diagnostic}</p>}
          <p className="hint">{tr('Gemini/Anthropic требуют свои ключи.', 'Gemini/Anthropic need their own keys.')}</p>
        </>}
      </div>
      {error && <p className="error-text" role="alert">{error}</p>}
      <footer className="settings-footer"><button className="button" type="button" onClick={onClose}>{tr('Отмена', 'Cancel')}</button><button className="button primary" type="button" disabled={saving} onClick={async () => {
        setError(''); setSaving(true);
        try { await onSave(migrateSettings(form)); onClose(); } catch (err: any) { setError(err.message); } finally { setSaving(false); }
      }}>{saving ? tr('Сохранение…', 'Saving…') : tr('Сохранить', 'Save')}</button></footer>
    </div>
  </div>;
};
