import React, { useEffect, useRef, useState } from 'react';
import { ActiveTabInfo, AppSettings, Attachment, ChatMessage, ChatSession, ModelInfo, PLAN_PRIORITIES, PLAN_STATUSES, PlanTask, REASONING_EFFORTS, ReasoningEffort, SettingsTab, SubagentRecord, SubagentStatus, ToolCallRecord, ToolProfile } from '../types';
import { DEFAULT_SETTINGS, deleteChatSession, getChatSession, getChatSessions, getSettings, saveSettings, saveSingleSession } from '../services/storage';
import { compactSession, runAgent } from '../services/agent';
import { contextCosts, contextToolCosts, summaryForRollback } from '../services/context';
import { i18n, tr } from '../services/i18n';
import { playCompletion, unlockAudio } from '../services/sound';
import { cleanUrl, envelope } from '../services/budget';
import { logicalMessageCount } from '../services/transcript';
import { Header } from './components/Header';
import { MessageList } from './components/MessageList';
import { MessageInput, SLASH_COMMANDS } from './components/MessageInput';
import { SubagentViewBar } from './components/SubagentPanel';
import { PlanPanel } from './components/PlanPanel';
import { ModelSelectorBar } from './components/ModelSelectorBar';
import { SettingsModal } from './components/SettingsModal';
import { SessionsDrawer } from './components/SessionsDrawer';

const PENDING_CONTEXT_KEY = 'browser_agent_pending_context';
type ContextPayload = { action: 'explain' | 'translate' | 'summarize'; text?: string; url?: string; pageUrl?: string; frameId?: number; tabId?: number; createdAt?: number };

function contextDraft(payload: ContextPayload) {
  if (payload.action === 'summarize') return payload.url ? tr('Суммируй эту ссылку: ', 'Summarize this link: ') + payload.url : '';
  const body = (payload.text || payload.url || '').trim();
  if (!body) return '';
  const prefix = payload.action === 'translate' ? tr('Переведи этот фрагмент:\n\n', 'Translate this fragment:\n\n') : tr('Объясни этот фрагмент:\n\n', 'Explain this fragment:\n\n');
  return prefix + body;
}

const DANGEROUS_TOOLS = new Set(['devtools_click_element', 'devtools_type_text', 'devtools_set_value', 'devtools_set_file_input', 'devtools_press_key',
  'devtools_evaluate_js', 'devtools_cdp', 'devtools_storage', 'devtools_navigate', 'devtools_network_intercept', 'browser_tabs']);
type PendingConfirmation = { call: ToolCallRecord; resolve: (allowed: boolean) => void };
const needsConfirmation = (call: ToolCallRecord) => DANGEROUS_TOOLS.has(call.name)
  && !(call.name === 'browser_tabs' && ['list', 'summaries'].includes(String(call.args?.action)));
interface RunTarget { id?: number; url: string }
interface ExecuteContext { runId: string; sessionId: string; target: RunTarget; depth: number; history?: () => ChatMessage[] }

function newSession(): ChatSession {
  return { id: crypto.randomUUID(), title: tr('Новый чат', 'New chat'), createdAt: Date.now(), updatedAt: Date.now(), messages: [], version: 2 };
}

async function runtime(message: any) {
  if (typeof chrome === 'undefined' || !chrome.runtime?.id) throw new Error(tr('Откройте установленное расширение в браузере', 'Open the installed browser extension'));
  const response = await chrome.runtime.sendMessage(message);
  if (!response?.success) throw new Error(response?.error || tr('Нет ответа фонового процесса', 'Background worker did not respond'));
  return response;
}

export const App: React.FC = () => {
  const [settings, setSettings] = useState(DEFAULT_SETTINGS);
  const settingsRef = useRef(settings); settingsRef.current = settings;
  const [ready, setReady] = useState(false);
  const [session, setSession] = useState(newSession);
  const sessionRef = useRef(session);
  const [sessions, setSessions] = useState<ChatSession[]>([]);
  const [activeTab, setActiveTab] = useState<ActiveTabInfo | null>(null);
  const activeTabRef = useRef(activeTab); activeTabRef.current = activeTab;
  const [isGenerating, setGenerating] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('models');
  const [historyOpen, setHistoryOpen] = useState(false);
  const [input, setInput] = useState('');
  const [notice, setNotice] = useState('');
  const [, renderLanguage] = useState(0);
  const [activeSubagentId, setActiveSubagentId] = useState<string | null>(null);
  const operation = useRef<{ id: string; controller: AbortController; subRunIds: Set<string>; tasks: Set<Promise<void>> }>();
  const [confirmation, setConfirmation] = useState<PendingConfirmation | null>(null);
  const confirmationQueue = useRef<PendingConfirmation[]>([]);
  const saveQueue = useRef(Promise.resolve());
  const saveTimer = useRef<ReturnType<typeof setTimeout>>();
  const switchVersion = useRef(0);

  const refreshSessions = async () => { const rows = await getChatSessions(); setSessions(rows); };
  const persist = (value: ChatSession) => {
    if (!settingsRef.current.saveSessionHistory) return;
    saveQueue.current = saveQueue.current.catch(() => {}).then(() => saveSingleSession(value)).then(refreshSessions).catch(err => setNotice(String(err.message)));
  };
  const update = (value: ChatSession, immediate = false) => {
    sessionRef.current = value; setSession(value);
    clearTimeout(saveTimer.current);
    if (immediate) persist(value);
    else saveTimer.current = setTimeout(() => persist(value), 600);
  };
  const refreshTab = async () => {
    try { setActiveTab((await runtime({ action: 'GET_ACTIVE_TAB' })).tab); }
    catch { setActiveTab(null); }
  };

  useEffect(() => {
    let mounted = true;
    void Promise.allSettled([getSettings(), getChatSessions()]).then(([loaded, rows]) => {
      if (!mounted) return;
      if (loaded.status === 'fulfilled') {
        setSettings(loaded.value); settingsRef.current = loaded.value; void i18n.init(loaded.value.language);
      }
      if (rows.status === 'fulfilled') setSessions(rows.value);
      const errors = [loaded, rows].filter(item => item.status === 'rejected').map(item => item.status === 'rejected' ? String(item.reason?.message || item.reason) : '');
      if (errors.length) setNotice(errors.join('\n'));
      setReady(true);
    });
    const unsubscribe = i18n.subscribe(() => renderLanguage(v => v + 1));
    void refreshTab();
    const listener = () => { void refreshTab(); };
    if (typeof chrome !== 'undefined') { chrome.tabs?.onActivated.addListener(listener); chrome.tabs?.onUpdated.addListener(listener); }
    return () => {
      mounted = false; unsubscribe(); clearTimeout(saveTimer.current);
      confirmationQueue.current.forEach(pending => pending.resolve(false)); confirmationQueue.current = [];
      operation.current?.controller.abort();
      if (operation.current) {
        void runtime({ action: 'CANCEL_RUN', runId: operation.current.id }).catch(() => {});
        for (const runId of operation.current.subRunIds) void runtime({ action: 'CANCEL_RUN', runId }).catch(() => {});
      }
      if (typeof chrome !== 'undefined') { chrome.tabs?.onActivated.removeListener(listener); chrome.tabs?.onUpdated.removeListener(listener); }
    };
  }, []);

  useEffect(() => {
    if (activeSubagentId && !(session.subagents || []).some(subagent => subagent.id === activeSubagentId)) setActiveSubagentId(null);
  }, [activeSubagentId, session.subagents]);

  useEffect(() => {
    if (typeof chrome === 'undefined' || !chrome.runtime?.onMessage) return;
    let active = true;
    const consume = (payload?: ContextPayload) => {
      if (!active || !payload) return;
      const draft = contextDraft(payload);
      if (!draft) return;
      setInput(draft);
      setNotice(tr('Контекст из меню добавлен в поле ввода.', 'Context from the menu was added to the input.'));
    };
    const listener = (message: any) => { if (message?.action === 'CONTEXT_MENU_CONTEXT') consume(message.payload); };
    chrome.runtime.onMessage.addListener(listener);
    const storage = chrome.storage.session || chrome.storage.local;
    const onStorage = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area !== 'session' && area !== 'local') return;
      const payload = changes[PENDING_CONTEXT_KEY]?.newValue as ContextPayload | undefined;
      if (payload) { consume(payload); void storage.remove(PENDING_CONTEXT_KEY); }
    };
    chrome.storage.onChanged.addListener(onStorage);
    void storage.get(PENDING_CONTEXT_KEY).then(row => {
      const payload = row?.[PENDING_CONTEXT_KEY] as ContextPayload | undefined;
      if (payload && Date.now() - (payload.createdAt || 0) < 5 * 60 * 1000) {
        consume(payload);
        void storage.remove(PENDING_CONTEXT_KEY);
      }
    }).catch(() => {});
    return () => { active = false; chrome.runtime.onMessage.removeListener(listener); chrome.storage.onChanged.removeListener(onStorage); };
  }, []);

  useEffect(() => {
    const media = matchMedia('(prefers-color-scheme: dark)');
    const apply = () => document.documentElement.classList.toggle('dark', settings.theme === 'dark' || (settings.theme === 'system' && media.matches));
    apply(); media.addEventListener('change', apply); return () => media.removeEventListener('change', apply);
  }, [settings.theme]);

  useEffect(() => {
    if (settings.language !== 'auto') return;
    const refreshLanguage = () => { void i18n.init('auto'); };
    window.addEventListener('languagechange', refreshLanguage);
    return () => window.removeEventListener('languagechange', refreshLanguage);
  }, [settings.language]);

  const requestConfirmation = (call: ToolCallRecord) => new Promise<boolean>(resolve => {
    const pending = { call, resolve };
    const queue = [...confirmationQueue.current, pending];
    confirmationQueue.current = queue;
    setConfirmation(queue[0]);
  });
  const resolveConfirmation = (allowed: boolean, all = false) => {
    const queue = confirmationQueue.current;
    if (!queue.length) return;
    if (all) {
      confirmationQueue.current = [];
      setConfirmation(null);
      queue.forEach(pending => pending.resolve(false));
      return;
    }
    const [head, ...rest] = queue;
    confirmationQueue.current = rest;
    setConfirmation(rest[0] || null);
    head.resolve(allowed);
  };
  const cancel = (detach = false) => {
    if (confirmationQueue.current.length) resolveConfirmation(false, true);
    const op = operation.current;
    if (!op) return;
    op.controller.abort(); void runtime({ action: 'CANCEL_RUN', runId: op.id }).catch(() => {});
    for (const runId of op.subRunIds) void runtime({ action: 'CANCEL_RUN', runId }).catch(() => {});
    if (detach) {
      operation.current = undefined; setGenerating(false);
      const current = sessionRef.current;
      const messages = current.messages.map(m => ({ ...m, isStreaming: false,
        toolCalls: m.toolCalls?.map(call => ['pending', 'running'].includes(call.status) ? { ...call, status: 'cancelled' as const } : call) }));
      const subagents = current.subagents?.map(subagent => subagent.status === 'running' ? { ...subagent, status: 'stopped' as const, updatedAt: Date.now(),
        messages: subagent.messages.map(m => ({ ...m, isStreaming: false,
          toolCalls: m.toolCalls?.map(call => ['pending', 'running'].includes(call.status) ? { ...call, status: 'cancelled' as const } : call) })) } : subagent);
      update({ ...current, messages: [...messages, { id: crypto.randomUUID(), role: 'assistant', content: tr('Выполнение остановлено при смене диалога.', 'Execution stopped when the conversation changed.'), timestamp: Date.now(), status: 'stopped' }], subagents, updatedAt: Date.now() }, true);
    }
  };
  const changeSession = (value: ChatSession) => { switchVersion.current++; cancel(true); clearTimeout(saveTimer.current); sessionRef.current = value; setSession(value); setInput(''); setActiveSubagentId(null); };
  const openSettings = (tab: SettingsTab) => { setSettingsTab(tab); setSettingsOpen(true); };

  const save = async (value: AppSettings) => {
    await saveSettings(value); settingsRef.current = value; setSettings(value); await i18n.init(value.language);
  };

  const compact = async () => {
    if (operation.current) return;
    const op = { id: crypto.randomUUID(), controller: new AbortController(), subRunIds: new Set<string>(), tasks: new Set<Promise<void>>() }; operation.current = op; setGenerating(true);
    try {
      const value = await compactSession(settingsRef.current, sessionRef.current, op.controller.signal, 0);
      if (operation.current === op) update(value, true);
    } catch (err: any) { if (operation.current === op) setNotice(op.controller.signal.aborted ? tr('Сжатие остановлено, история сохранена.', 'Compression stopped; history preserved.') : err.message); }
    finally { if (operation.current === op) { operation.current = undefined; setGenerating(false); } }
  };

  const send = async (text: string, attachments: Attachment[] = []) => {
    if (!ready || operation.current) return;
    void unlockAudio(); setNotice('');
    const current = sessionRef.current;
    const first = !current.messages.some(m => m.role === 'user');
    const title = text || attachments.map(attachment => attachment.name).join(', ');
    const initial: ChatSession = { ...current, title: first ? title.slice(0, 60) : current.title,
      messages: [...current.messages, { id: crypto.randomUUID(), role: 'user', content: text, timestamp: Date.now(), attachments: attachments.length ? attachments : undefined }] };
    update(initial, true);
    const op: { id: string; controller: AbortController; subRunIds: Set<string>; tasks: Set<Promise<void>> } = { id: crypto.randomUUID(), controller: new AbortController(), subRunIds: new Set(), tasks: new Set() };
    operation.current = op; setGenerating(true);
    const hasBrowser = typeof chrome !== 'undefined' && Boolean(chrome.debugger);
    const mainTarget: RunTarget = { id: activeTabRef.current?.id, url: activeTabRef.current?.url || '' };
    const patchSubagent = (subagentId: string, change: (subagent: SubagentRecord) => SubagentRecord, immediate = false) => {
      if (operation.current !== op) return;
      const latest = sessionRef.current;
      const subagents = (latest.subagents || []).map(subagent => subagent.id === subagentId ? change(subagent) : subagent);
      update({ ...latest, subagents, updatedAt: Date.now() }, immediate);
    };
    const executeSubagentRun = async (record: SubagentRecord, parentContext: ExecuteContext): Promise<void> => {
      const { id, name } = record;
      const subRunId = crypto.randomUUID(); op.subRunIds.add(subRunId);
      const target: RunTarget = { id: parentContext.target.id ?? activeTabRef.current?.id, url: parentContext.target.url || activeTabRef.current?.url || '' };
      const initialSubSession: ChatSession = { id, title: name, createdAt: record.createdAt, updatedAt: Date.now(), messages: record.messages, version: 2 };
      let finished = initialSubSession;
      let status: SubagentStatus = 'completed';
      try {
        finished = await runAgent({ ...settingsRef.current, disabledTools: [...settingsRef.current.disabledTools] }, initialSubSession, op.controller.signal, {
          update: value => patchSubagent(id, subagent => ({ ...subagent, messages: value.messages, updatedAt: Date.now() })),
          chunk: value => patchSubagent(id, subagent => ({ ...subagent, messages: value.messages, updatedAt: Date.now() })),
          execute: (subCall, subProfile) => executeToolCall(subCall, subProfile, { runId: subRunId, sessionId: id, target, depth: 1, history: () => sessionRef.current.subagents?.find(subagent => subagent.id === id)?.messages || record.messages }),
          browserState: () => { const currentTab = activeTabRef.current; return JSON.stringify({ tabId: target.id, url: cleanUrl(currentTab && currentTab.id === target.id ? currentTab.url : target.url) }); },
        }, hasBrowser, ['spawn_subagent', 'resume_subagent', 'list_subagents', 'wait_subagent', 'set_plan']);
        const lastStatus = [...finished.messages].reverse().find(message => message.status)?.status;
        status = op.controller.signal.aborted || lastStatus === 'stopped' ? 'stopped' : lastStatus === 'error' ? 'error' : lastStatus === 'limit' ? 'limit' : 'completed';
        patchSubagent(id, subagent => ({ ...subagent, messages: finished.messages, status, updatedAt: Date.now() }), true);
      } catch (err: any) {
        status = op.controller.signal.aborted ? 'stopped' : 'error';
        const message: ChatMessage = { id: crypto.randomUUID(), role: 'assistant', content: String(err?.message || err), timestamp: Date.now(), status };
        finished = { ...finished, messages: [...finished.messages, message] };
        patchSubagent(id, subagent => ({ ...subagent, messages: finished.messages, status, updatedAt: Date.now() }), true);
      } finally {
        op.subRunIds.delete(subRunId);
        void runtime({ action: 'RELEASE_RUN', runId: subRunId }).catch(() => {});
      }
    };
    const startSubagentTask = (record: SubagentRecord, parentContext: ExecuteContext) => {
      const task = executeSubagentRun(record, parentContext).catch(err => {
        patchSubagent(record.id, subagent => ({ ...subagent, status: 'error', updatedAt: Date.now(),
          messages: [...subagent.messages, { id: crypto.randomUUID(), role: 'assistant', content: String(err?.message || err), timestamp: Date.now(), status: 'error' }] }), true);
      }).then(() => undefined);
      op.tasks.add(task);
      void task.finally(() => op.tasks.delete(task));
    };
    const spawnSubagent = (call: ToolCallRecord, parentContext: ExecuteContext, profile: string): any => {
      const task = typeof call.args?.task === 'string' ? call.args.task.trim() : '';
      if (!task) return envelope({ error: 'Required argument: task' }, { ok: false, profile: 'lean', summary: 'Subagent: missing task' });
      const fallbackName = task.split('\n')[0].slice(0, 60) || tr('Субагент', 'Subagent');
      const name = typeof call.args?.name === 'string' && call.args.name.trim() ? call.args.name.trim().slice(0, 80) : fallbackName;
      const createdAt = Date.now();
      const record: SubagentRecord = { id: crypto.randomUUID(), name, task, status: 'running', createdAt, updatedAt: createdAt, toolCallId: call.id,
        messages: [{ id: crypto.randomUUID(), role: 'user', content: task, timestamp: createdAt }] };
      if (operation.current !== op) return envelope({ error: 'Run was stopped' }, { ok: false, profile: 'lean' });
      const latest = sessionRef.current;
      update({ ...latest, subagents: [...(latest.subagents || []), record], updatedAt: Date.now() }, true);
      startSubagentTask(record, parentContext);
      return envelope({ subagentId: record.id, name, status: 'running', message: 'Subagent started in background. Continue working, then call wait_subagent or list_subagents for its result.' },
        { profile: profile as ToolProfile, summary: `Subagent started: ${name}` });
    };
    const resumeSubagent = (call: ToolCallRecord, parentContext: ExecuteContext, profile: string): any => {
      const subagentId = typeof call.args?.subagentId === 'string' ? call.args.subagentId.trim() : '';
      if (!subagentId) return envelope({ error: 'Required argument: subagentId' }, { ok: false, profile: 'lean', summary: 'Subagent: missing id' });
      const existing = (sessionRef.current.subagents || []).find(subagent => subagent.id === subagentId);
      if (!existing) return envelope({ error: `Subagent not found: ${subagentId}. Use list_subagents to see available IDs.` }, { ok: false, profile: 'lean', summary: 'Subagent not found' });
      if (existing.status === 'running') return envelope({ error: `Subagent ${subagentId} is already running` }, { ok: false, profile: 'lean', summary: 'Subagent already running' });
      const note = typeof call.args?.message === 'string' ? call.args.message.trim() : '';
      const continuation = note || tr('Продолжи выполнение задачи. Учитывай уже полученные результаты и не повторяй выполненные действия.', 'Continue the task. Use the results already obtained and do not repeat completed actions.');
      const updated: SubagentRecord = { ...existing, status: 'running', updatedAt: Date.now(),
        messages: [...existing.messages, { id: crypto.randomUUID(), role: 'user', content: continuation, timestamp: Date.now() }] };
      patchSubagent(subagentId, () => updated, true);
      startSubagentTask(updated, parentContext);
      return envelope({ subagentId, name: existing.name, status: 'running', message: 'Subagent resumed in background. Continue working, then call wait_subagent or list_subagents for its result.' },
        { profile: profile as ToolProfile, summary: `Subagent resumed: ${existing.name}` });
    };
    const summarizeSubagent = (subagent: SubagentRecord) => {
      const last = [...subagent.messages].reverse().find(message => message.role === 'assistant' && message.content.trim());
      return { subagentId: subagent.id, name: subagent.name, task: subagent.task, status: subagent.status, updatedAt: subagent.updatedAt,
        messageCount: subagent.messages.length, lastResult: last ? last.content.slice(0, 1200) : undefined };
    };
    const listSubagents = (profile: string) => {
      const rows = (sessionRef.current.subagents || []).map(summarizeSubagent);
      return envelope({ subagents: rows, total: rows.length }, { profile: profile as ToolProfile, summary: `${rows.length} subagent(s)` });
    };
    const waitSubagent = async (call: ToolCallRecord, profile: string): Promise<any> => {
      const subagentId = typeof call.args?.subagentId === 'string' ? call.args.subagentId.trim() : '';
      const timeout = Math.min(60000, Math.max(100, Number(call.args?.timeoutMs) || 30000));
      const deadline = Date.now() + timeout;
      const initial = sessionRef.current.subagents || [];
      if (subagentId && !initial.some(subagent => subagent.id === subagentId)) {
        return envelope({ error: `Subagent not found: ${subagentId}. Use list_subagents to see available IDs.` }, { ok: false, profile: 'lean', summary: 'Subagent not found' });
      }
      const targetIds = new Set(initial.filter(subagent => subagentId ? subagent.id === subagentId : subagent.status === 'running').map(subagent => subagent.id));
      if (!targetIds.size) {
        const rows = initial.map(summarizeSubagent);
        return envelope({ subagents: rows, total: rows.length, timedOut: false }, { profile: profile as ToolProfile, summary: 'No running subagents' });
      }
      while (true) {
        if (op.controller.signal.aborted) throw new DOMException('Stopped', 'AbortError');
        const current = sessionRef.current.subagents || [];
        const pending = current.filter(subagent => targetIds.has(subagent.id) && subagent.status === 'running');
        if (!pending.length) {
          const rows = current.filter(subagent => targetIds.has(subagent.id)).map(summarizeSubagent);
          return envelope({ subagents: rows, total: rows.length, timedOut: false }, { profile: profile as ToolProfile, summary: `${rows.length} subagent(s) finished` });
        }
        if (Date.now() >= deadline) {
          const rows = current.filter(subagent => targetIds.has(subagent.id)).map(summarizeSubagent);
          return envelope({ subagents: rows, total: rows.length, timedOut: true }, { profile: profile as ToolProfile, summary: 'Subagent wait timed out' });
        }
        await new Promise<void>((resolve, reject) => {
          const onAbort = () => { clearTimeout(timer); reject(new DOMException('Stopped', 'AbortError')); };
          const timer = setTimeout(() => { op.controller.signal.removeEventListener('abort', onAbort); resolve(); }, 120);
          op.controller.signal.addEventListener('abort', onAbort, { once: true });
        });
      }
    };
    const setPlan = (call: ToolCallRecord, profile: string): any => {
      const rawTasks = call.args?.tasks;
      if (!Array.isArray(rawTasks)) return envelope({ error: 'Required argument: tasks (array)' }, { ok: false, profile: 'lean', summary: 'Plan: missing tasks' });
      if (rawTasks.length > 50) return envelope({ error: 'Plan supports at most 50 tasks' }, { ok: false, profile: 'lean', summary: 'Plan: too many tasks' });
      const existing = sessionRef.current.plan || [];
      const usedIds = new Set<string>();
      const tasks: PlanTask[] = [];
      for (const raw of rawTasks) {
        const content = typeof raw?.content === 'string' ? raw.content.trim().slice(0, 500) : '';
        if (!content) return envelope({ error: 'Each task requires non-empty content' }, { ok: false, profile: 'lean', summary: 'Plan: invalid task' });
        const status = (PLAN_STATUSES as readonly string[]).includes(raw?.status) ? raw.status as PlanTask['status'] : 'pending';
        const priority = (PLAN_PRIORITIES as readonly string[]).includes(raw?.priority) ? raw.priority as PlanTask['priority'] : undefined;
        let id = typeof raw?.id === 'string' && raw.id.trim() ? raw.id.trim().slice(0, 80) : existing.find(task => task.content === content)?.id || crypto.randomUUID();
        if (usedIds.has(id)) id = crypto.randomUUID();
        usedIds.add(id);
        tasks.push({ id, content, status, priority, updatedAt: Date.now() });
      }
      const latest = sessionRef.current;
      update({ ...latest, plan: tasks.length ? tasks : undefined, updatedAt: Date.now() }, true);
      const completed = tasks.filter(task => task.status === 'completed').length;
      return envelope({ tasks, total: tasks.length, completed, activeTask: tasks.find(task => task.status === 'in_progress')?.content },
        { profile: profile as ToolProfile, summary: `Plan updated: ${completed}/${tasks.length} completed` });
    };
    const executeToolCall = async (call: ToolCallRecord, profile: string, context: ExecuteContext): Promise<any> => {
      if (call.name === 'set_plan') {
        if (context.depth > 0) return envelope({ error: 'Subagents cannot update the main plan' }, { ok: false, profile: 'lean', summary: 'Plan update blocked' });
        return setPlan(call, profile);
      }
      if (['spawn_subagent', 'resume_subagent', 'list_subagents', 'wait_subagent'].includes(call.name)) {
        if (context.depth > 0) return envelope({ error: 'Subagents cannot create, resume, list or wait for other subagents' }, { ok: false, profile: 'lean', summary: 'Subagent management blocked' });
        if (call.name === 'spawn_subagent') return spawnSubagent(call, context, profile);
        if (call.name === 'resume_subagent') return resumeSubagent(call, context, profile);
        if (call.name === 'list_subagents') return listSubagents(profile);
        return waitSubagent(call, profile);
      }
      if (settingsRef.current.confirmDangerousActions && needsConfirmation(call)) {
        const allowed = await requestConfirmation(call);
        if (!allowed) return envelope({ error: tr('Действие отклонено пользователем.', 'Action denied by the user.') },
          { ok: false, profile: 'lean', summary: `${call.name}: denied` });
      }
      const response = await runtime({ action: 'EXECUTE_DEVTOOLS_TOOL', payload: { tabId: context.target.id ?? activeTabRef.current?.id, toolName: call.name,
        args: { ...call.args, profile: call.args.profile || profile }, runId: context.runId, sessionId: context.sessionId,
        history: call.name === 'history_read' ? context.history?.() : undefined } });
      if (response.result.ok) {
        if (response.result.data?.selectedTabId != null) { context.target.id = response.result.data.selectedTabId; context.target.url = response.result.data.url || ''; }
        if (call.name === 'devtools_navigate') context.target.url = response.result.data?.url || context.target.url;
      }
      return response.result;
    };
    const mainContext: ExecuteContext = { runId: op.id, sessionId: initial.id, target: mainTarget, depth: 0, history: () => sessionRef.current.messages };
    try {
      const withSessionExtras = (value: ChatSession): ChatSession => ({ ...value, subagents: sessionRef.current.subagents, plan: sessionRef.current.plan });
      const finished = await runAgent(settingsRef.current, initial, op.controller.signal, {
        update: value => { if (operation.current === op) update(withSessionExtras(value)); },
        chunk: value => { if (operation.current === op) update(withSessionExtras(value)); },
        execute: (call, profile) => executeToolCall(call, profile, mainContext),
        browserState: () => { const currentTab = activeTabRef.current; return JSON.stringify({ tabId: mainContext.target.id, url: cleanUrl(currentTab && currentTab.id === mainContext.target.id ? currentTab.url : mainContext.target.url) }); },
        plan: () => sessionRef.current.plan,
      }, hasBrowser);
      if (operation.current === op) update({ ...finished, subagents: sessionRef.current.subagents, plan: sessionRef.current.plan }, true);
      await Promise.allSettled([...op.tasks]);
      if (operation.current === op && !op.controller.signal.aborted && settingsRef.current.soundEnabled) void playCompletion(settingsRef.current.soundVolume);
    } finally {
      void runtime({ action: 'RELEASE_RUN', runId: op.id }).catch(() => {});
      for (const runId of op.subRunIds) void runtime({ action: 'RELEASE_RUN', runId }).catch(() => {});
      if (operation.current === op) { operation.current = undefined; setGenerating(false); void refreshTab(); }
    }
  };

  const runPrompt = (text: string) => { void send(text).catch(err => setNotice(err.message)); };
  const command = (value: string) => {
    const [name = '', ...rest] = value.trim().split(/\s+/);
    const arg = rest.join(' ').toLowerCase();
    switch (name.toLowerCase()) {
      case '/compact': void compact(); break;
      case '/debug': runPrompt(tr('Собери отчёт об ошибках на текущей странице. Используй devtools_get_console_logs (level: "error") и devtools_get_network_requests (mode: "list"), затем проверь DOM вокруг проблемных элементов. Верни: 1) ошибки консоли, 2) упавшие запросы 4xx/5xx, 3) вероятную причину, 4) конкретные шаги исправления. Не меняй страницу.', 'Build a bug report for the current page. Use devtools_get_console_logs (level: "error") and devtools_get_network_requests (mode: "list"), then inspect the DOM around the failing elements. Return: 1) console errors, 2) failed 4xx/5xx requests, 3) likely cause, 4) concrete fix steps. Do not modify the page.')); break;
      case '/extract': runPrompt(tr('Извлеки структурированные данные с текущей страницы. Сначала определи повторяющиеся элементы (таблицы, карточки, списки), затем собери их в JSON-массив с понятными полями. Если данных много, сохрани полный JSON как артефакт и покажи краткое резюме и первые 5 записей. Не меняй страницу.', 'Extract structured data from the current page. First identify repeating elements (tables, cards, lists), then collect them into a JSON array with clear field names. If there is a lot of data, save the full JSON as an artifact and show a short summary plus the first 5 records. Do not modify the page.')); break;
      case '/perf': runPrompt(tr('Проанализируй производительность текущей страницы. Используй devtools_performance (metrics) и devtools_get_network_requests, при необходимости devtools_get_console_logs. Найди 5 главных узких мест: медленные запросы, тяжёлые ресурсы, ошибки, блокирующие скрипты. Для каждого дай конкретное исправление. Не меняй страницу.', 'Analyze the current page performance. Use devtools_performance (metrics) and devtools_get_network_requests, and devtools_get_console_logs if needed. Find the top 5 bottlenecks: slow requests, heavy resources, errors, blocking scripts. Give a concrete fix for each. Do not modify the page.')); break;
      case '/new': changeSession(newSession()); break;
      case '/clear': cancel(true); setActiveSubagentId(null); update({ ...sessionRef.current, messages: [], summary: undefined, subagents: undefined, plan: undefined, updatedAt: Date.now() }, true); break;
      case '/settings': openSettings('interface'); break;
      case '/model': openSettings('models'); break;
      case '/reasoning': {
        const levels = REASONING_EFFORTS.join(' | ');
        if (!arg) {
          setNotice(tr(`Текущий уровень рассуждения: ${settingsRef.current.reasoningEffort}. Доступно: ${levels}. Использование: /reasoning <уровень>`,
            `Current reasoning effort: ${settingsRef.current.reasoningEffort}. Available: ${levels}. Usage: /reasoning <level>`));
        } else if ((REASONING_EFFORTS as readonly string[]).includes(arg)) {
          void save({ ...settingsRef.current, reasoningEffort: arg as ReasoningEffort })
            .then(() => setNotice(tr(`Уровень рассуждения установлен: ${arg}`, `Reasoning effort set to: ${arg}`)))
            .catch(err => setNotice(err.message));
        } else setNotice(tr(`Неизвестный уровень рассуждения: ${arg}. Доступно: ${levels}.`, `Unknown reasoning effort: ${arg}. Available: ${levels}.`));
        break;
      }
      case '/tools': openSettings('tools'); break;
      case '/help': setNotice(SLASH_COMMANDS.map(c => `${c.command} — ${tr(c.ru, c.en)}`).join('\n')); break;
      default: setNotice(tr('Неизвестная команда. Введите /help.', 'Unknown command. Enter /help.'));
    }
  };
  const costs = contextCosts(settings, session, { hasBrowser: typeof chrome !== 'undefined' && Boolean(chrome.debugger) });
  const activeSubagent = activeSubagentId ? session.subagents?.find(subagent => subagent.id === activeSubagentId) : undefined;
  const planActive = (session.plan || []).some(task => task.status === 'pending' || task.status === 'in_progress');
  return <div className="app-shell">
    <Header activeTab={activeTab} onOpenSettings={() => openSettings('models')} onOpenHistory={() => setHistoryOpen(true)}
      onNewChat={() => changeSession(newSession())} onClearChat={() => command('/clear')}
      onToggleAttachDebugger={() => { if (activeTab) void runtime({ action: activeTab.isAttached ? 'DETACH_DEBUGGER' : 'ATTACH_DEBUGGER', payload: { tabId: activeTab.id } }).then(refreshTab).catch(err => setNotice(err.message)); }} />
    {notice && <div className="notice" role="status"><span>{notice}</span><button aria-label={tr('Закрыть уведомление', 'Dismiss notice')} onClick={() => setNotice('')}>×</button></div>}
    {activeSubagent ? <>
      <SubagentViewBar subagent={activeSubagent} onExit={() => setActiveSubagentId(null)} onStop={() => cancel()} canStop={isGenerating} />
      <MessageList messages={activeSubagent.messages} sessionId={activeSubagent.id} isGenerating={activeSubagent.status === 'running'} agentName={activeSubagent.name} />
      <div className="subagent-view-footer"><button type="button" className="button" onClick={() => setActiveSubagentId(null)}>{tr('Выйти из субагента', 'Exit subagent')}</button></div>
    </> : <>
      <MessageList messages={session.messages} sessionId={session.id} isGenerating={isGenerating} subagents={session.subagents} onOpenSubagent={setActiveSubagentId} onOpenSettings={() => openSettings('models')}
        onRollback={(index, content) => {
          cancel(true); const current = sessionRef.current; const remaining = current.messages.slice(0, index);
          update({ ...current, messages: remaining, summary: summaryForRollback(current.summary, remaining), updatedAt: Date.now() }, true); setInput(content);
        }} />
      {planActive && <PlanPanel tasks={session.plan || []} />}
      <MessageInput key={session.id} onSendMessage={(text, attachments) => { void send(text, attachments).catch(err => { setNotice(err.message); }); }} onStop={() => cancel()} isGenerating={isGenerating}
        disabled={!ready} supportsVision={settings.supportsVision} initialText={input} onTextConsumed={() => setInput('')} onExecuteCommand={command} />
      <ModelSelectorBar settings={settings} usedTokens={costs.total} messageCount={logicalMessageCount(session.messages)}
        costs={costs} toolCosts={contextToolCosts(session)} busy={isGenerating} onTriggerCompact={() => { void compact(); }}
        onSelectModel={(model, info) => { void save({ ...settings, model, ...(info?.contextLength ? { maxContextTokens: info.contextLength } : {}) }).catch(err => setNotice(err.message)); }}
        onModelInfo={info => { if (info.contextLength && info.contextLength !== settings.maxContextTokens) void save({ ...settings, maxContextTokens: info.contextLength }).catch(err => setNotice(err.message)); }}
        onSelectReasoning={reasoningEffort => { void save({ ...settings, reasoningEffort }).catch(err => setNotice(err.message)); }} />
    </>}
    <SettingsModal isOpen={settingsOpen} settings={settings} initialTab={settingsTab} onSave={save} onClose={() => setSettingsOpen(false)} />
    {confirmation && <div className="modal-root" onPointerDown={event => { if (event.target === event.currentTarget) resolveConfirmation(false); }}>
      <div className="confirm-panel" role="dialog" aria-modal="true" aria-labelledby="confirm-title">
        <h3 id="confirm-title">{tr('Подтвердить действие?', 'Allow this action?')}</h3>
        <p>{tr('Агент хочет выполнить:', 'The agent wants to run:')} <code>{confirmation.call.name}</code></p>
        <pre>{JSON.stringify(confirmation.call.args, null, 2).slice(0, 1200)}</pre>
        <div className="confirm-actions">
          <button type="button" className="button" onClick={() => resolveConfirmation(false)}>{tr('Отклонить', 'Deny')}</button>
          <button type="button" className="button primary" onClick={() => resolveConfirmation(true)}>{tr('Разрешить', 'Allow')}</button>
        </div>
      </div>
    </div>}
    <SessionsDrawer isOpen={historyOpen} onClose={() => setHistoryOpen(false)} sessions={sessions} currentSessionId={session.id}
      onSelectSession={selected => {
        const version = ++switchVersion.current; cancel(true); setReady(false);
        void saveQueue.current.then(() => getChatSession(selected.id)).then(value => { if (switchVersion.current === version) changeSession(value); })
          .catch(err => setNotice(err.message)).finally(() => setReady(true));
      }} onNewChat={() => changeSession(newSession())} onDeleteSession={id => {
        if (sessionRef.current.id === id) changeSession(newSession());
        void saveQueue.current.then(() => deleteChatSession(id)).then(refreshSessions).catch(err => setNotice(err.message));
      }} />
  </div>;
};
