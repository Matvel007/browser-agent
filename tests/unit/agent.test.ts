import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, DEFAULT_SYSTEM_PROMPT, migrateSettings, selectProvider } from '../../src/services/storage';
import { buildContext, summaryForRollback } from '../../src/services/context';
import { compactSession, runAgent } from '../../src/services/agent';
import { LLMClient } from '../../src/services/llm';
import { ChatResult } from '../../src/services/llm';
import { ChatSession } from '../../src/types';
import { envelope } from '../../src/services/budget';

const settings = { ...DEFAULT_SETTINGS, model: 'test', apiKey: 'key', maxSteps: 1 };
const initial = (): ChatSession => ({ id: 'session', title: 'test', createdAt: 1, updatedAt: 1, messages: [{ id: 'u1', role: 'user', content: 'Task', timestamp: 1 }] });
const result = (content: string): ChatResult => ({ content, usage: { input: 10, output: 5, estimated: false } });
afterEach(() => vi.restoreAllMocks());

describe('history and agent lifecycle', () => {
  it('can manually compact one completed turn without erasing it', async () => {
    const session = initial(); session.messages.push({ id: 'a1', role: 'assistant', content: 'Done', timestamp: 2 });
    vi.spyOn(LLMClient, 'summarizeHistory').mockResolvedValue('The task was completed.');
    const compacted = await compactSession(settings, session, undefined, 0);
    expect(compacted.messages).toHaveLength(3);
    expect(buildContext(compacted)).toHaveLength(1);
    expect(compacted.summary?.throughId).toBe('a1');
  });
  it('compacts without deleting messages and includes the previous summary', async () => {
    const session = initial();
    session.messages.push({ id: 'a1', role: 'assistant', content: 'Old fact', timestamp: 2 }, { id: 'u2', role: 'user', content: 'Next task', timestamp: 3 }, { id: 'a2', role: 'assistant', content: 'Next answer', timestamp: 4 });
    const before = structuredClone(session);
    vi.spyOn(LLMClient, 'summarizeHistory').mockResolvedValue('Summary with old fact');
    const compacted = await compactSession(settings, session, undefined, 2);
    expect(session).toEqual(before);
    expect(compacted.messages.filter(m => !m.isCompressionCard)).toEqual(before.messages);
    expect(buildContext(compacted).map(m => m.id)).toEqual(['context-summary', 'u2', 'a2']);
    compacted.messages.push({ id: 'u3', role: 'user', content: 'Third', timestamp: 5 }, { id: 'a3', role: 'assistant', content: 'Third answer', timestamp: 6 });
    await compactSession(settings, compacted, undefined, 2);
    expect(LLMClient.summarizeHistory).toHaveBeenLastCalledWith(settings, expect.any(Array), undefined, 'Summary with old fact');
    expect(summaryForRollback(compacted.summary, before.messages.slice(0, 1))).toBeUndefined();
  });
  it('makes a final tool-free request when the action limit is reached', async () => {
    const chat = vi.spyOn(LLMClient, 'chat').mockResolvedValueOnce({ ...result(''), toolCalls: [{ id: 'c1', name: 'devtools_get_page_summary', args: {}, status: 'pending', timestamp: 2 }] }).mockResolvedValueOnce(result('Checked the page.'));
    const execute = vi.fn().mockResolvedValue(envelope({ title: 'Example' }));
    const session = await runAgent(settings, initial(), new AbortController().signal, { update() {}, chunk() {}, execute, settings: async () => settings }, true);
    expect(execute).toHaveBeenCalledTimes(1);
    expect(chat.mock.calls[1][4]).toMatchObject({ tools: false, finalize: true });
    expect(session.messages.at(-1)?.content).toBe('Checked the page.');
  });
  it('continues after malformed tool arguments so the model can correct the call', async () => {
    const invalid = { id: 'bad1', name: 'run_code', args: {}, status: 'error' as const, timestamp: 2,
      error: 'Invalid tool arguments for run_code; action was not executed',
      result: envelope({ error: 'Invalid tool arguments for run_code; action was not executed', hint: 'Retry with valid JSON.' }, { ok: false, profile: 'lean', summary: 'Invalid tool arguments: run_code' }) };
    const chat = vi.spyOn(LLMClient, 'chat')
      .mockResolvedValueOnce({ ...result(''), toolCalls: [invalid] })
      .mockResolvedValueOnce(result('Retried and finished.'));
    const execute = vi.fn();
    const runSettings = { ...DEFAULT_SETTINGS, model: 'test', apiKey: 'key', maxSteps: 5 };
    const session = await runAgent(runSettings, initial(), new AbortController().signal, { update() {}, chunk() {}, execute, settings: async () => runSettings }, true);
    expect(execute).not.toHaveBeenCalled();
    expect(chat).toHaveBeenCalledTimes(2);
    expect(session.messages.at(-1)?.content).toBe('Retried and finished.');
    expect(session.messages.at(-1)?.status).toBe('completed');
    const recorded = session.messages.flatMap(message => message.toolCalls || []);
    expect(recorded[0].status).toBe('error');
    expect(recorded[0].result?.ok).toBe(false);
  });
  it('blocks subagent management tools inside subagent runs', async () => {
    const chat = vi.spyOn(LLMClient, 'chat').mockResolvedValue(result('Done'));
    const subSettings = { ...settings, maxSteps: 5 };
    const blocked = ['spawn_subagent', 'resume_subagent', 'list_subagents', 'wait_subagent'];
    await runAgent(subSettings, initial(), new AbortController().signal, { update() {}, chunk() {}, execute: vi.fn(), settings: async () => ({ ...subSettings, disabledTools: [] }) }, false, blocked);
    expect(chat.mock.calls[0][0].disabledTools).toEqual(expect.arrayContaining(blocked));
  });
  it('does not finish silently on an empty response', async () => {
    vi.spyOn(LLMClient, 'chat').mockResolvedValueOnce(result('')).mockResolvedValueOnce(result('Finished without additional actions.'));
    const session = await runAgent(settings, initial(), new AbortController().signal, { update() {}, chunk() {}, execute: vi.fn(), settings: async () => settings }, false);
    expect(session.messages.at(-1)?.content).toBeTruthy();
  });
  it('preserves partial output and ends stopped after cancellation', async () => {
    const controller = new AbortController();
    vi.spyOn(LLMClient, 'chat').mockImplementation(async (_settings, _messages, callbacks) => {
      callbacks?.onChunk?.('Partial answer'); controller.abort(); throw new DOMException('Stopped', 'AbortError');
    });
    const session = await runAgent(settings, initial(), controller.signal, { update() {}, chunk() {}, execute: vi.fn(), settings: async () => settings }, false);
    expect(session.messages.some(m => m.content === 'Partial answer')).toBe(true);
    expect(session.messages.at(-1)?.status).toBe('stopped');
    expect(session.messages.every(m => !m.isStreaming)).toBe(true);
  });
  it('reports failures without inventing success', async () => {
    vi.spyOn(LLMClient, 'chat').mockRejectedValue(new Error('HTTP 429'));
    const session = await runAgent(settings, initial(), new AbortController().signal, { update() {}, chunk() {}, execute: vi.fn(), settings: async () => settings }, false);
    expect(session.messages.at(-1)?.status).toBe('error');
    expect(session.messages.at(-1)?.content).toContain('429');
  });
  it('includes subagent and planning guidance in the built-in system prompt', () => {
    for (const tool of ['spawn_subagent', 'resume_subagent', 'list_subagents', 'wait_subagent', 'set_plan', 'run_code', 'artifact_export', 'artifact_import', 'downloads_list', 'notes']) expect(DEFAULT_SYSTEM_PROMPT).toContain(tool);
    for (const hint of ['allowNetwork=true', 'numpy', 'urllib.request', 'TLS', 'devtools_set_file_input']) expect(DEFAULT_SYSTEM_PROMPT).toContain(hint);
    expect(DEFAULT_SYSTEM_PROMPT).toContain('parallel');
    expect(DEFAULT_SYSTEM_PROMPT).toContain('Only the main agent');
    expect(DEFAULT_SYSTEM_PROMPT).toContain('PLANNING');
  });
  it('injects the current task plan into model context', () => {
    const session = initial();
    session.plan = [
      { id: 'p1', content: 'Inspect page', status: 'completed' },
      { id: 'p2', content: 'Fix bug', status: 'in_progress' },
      { id: 'p3', content: 'Report result', status: 'pending' },
      { id: 'p4', content: 'Old step', status: 'cancelled' },
    ];
    const planMessage = buildContext(session).find(message => message.id === 'context-plan');
    expect(planMessage?.role).toBe('system');
    expect(planMessage?.content).toContain('[x] Inspect page');
    expect(planMessage?.content).toContain('[~] Fix bug');
    expect(planMessage?.content).toContain('[ ] Report result');
    expect(planMessage?.content).toContain('[-] Old step (cancelled)');
  });
  it('migrates settings and keeps provider credentials separate', () => {
    const migrated = migrateSettings({ maxContextTokens: 252000, provider: 'routerai', apiKey: 'router-key', model: 'old' });
    expect(migrated.maxContextTokens).toBe(64000);
    const changed = selectProvider(migrated, 'anthropic'); expect(changed.apiKey).toBe('');
    expect(selectProvider(changed, 'routerai').apiKey).toBe('router-key');
    expect(migrateSettings({ provider: 'plusvibe' }).provider).toBe('plusvibe');
    expect(migrateSettings({ reasoningEffort: 'high' }).reasoningEffort).toBe('high');
    expect(migrateSettings({ reasoningEffort: 'extreme' as any }).reasoningEffort).toBe('auto');
    const custom = 'You are Browser Agent, a neutral and precise AI browser assistant.\nMy custom instructions.';
    expect(migrateSettings({ systemPrompt: custom }).systemPrompt).toBe(custom);
  });
  it('retries an empty length-limited response with a larger output budget', async () => {
    const retrySettings = { ...DEFAULT_SETTINGS, model: 'test', apiKey: 'key', maxSteps: 5, maxContextTokens: 64000 };
    const chat = vi.spyOn(LLMClient, 'chat')
      .mockResolvedValueOnce({ content: '', finishReason: 'length', usage: { input: 100, output: 4096, estimated: false } })
      .mockResolvedValueOnce({ content: '', finishReason: 'length', usage: { input: 100, output: 4096, estimated: false } })
      .mockResolvedValueOnce({ content: 'Final answer', finishReason: 'stop', usage: { input: 100, output: 10, estimated: false } });
    const session = await runAgent(retrySettings, initial(), new AbortController().signal, { update() {}, chunk() {}, execute: vi.fn(), settings: async () => retrySettings }, false);
    expect(chat).toHaveBeenCalledTimes(3);
    const budgets = chat.mock.calls.map(call => (call[0] as any).maxOutputTokens);
    expect(budgets[1]).toBeGreaterThan(budgets[0]);
    expect(budgets[2]).toBeGreaterThan(budgets[1]);
    expect(session.messages.at(-1)?.content).toBe('Final answer');
  });
  it('returns a limit message instead of throwing when the model keeps returning no text', async () => {
    const retrySettings = { ...DEFAULT_SETTINGS, model: 'test', apiKey: 'key', maxSteps: 5, maxContextTokens: 64000 };
    const chat = vi.spyOn(LLMClient, 'chat').mockResolvedValue({ content: '', finishReason: 'length', usage: { input: 100, output: 4096, estimated: false } });
    const session = await runAgent(retrySettings, initial(), new AbortController().signal, { update() {}, chunk() {}, execute: vi.fn(), settings: async () => retrySettings }, false);
    expect(chat).toHaveBeenCalledTimes(3);
    expect(session.messages.at(-1)?.status).toBe('limit');
    expect(session.messages.at(-1)?.content).toBeTruthy();
  });
  it('blocks the same action after three attempts without progress', async () => {
    const loopSettings = { ...settings, maxSteps: 10 };
    const call = (id: string) => ({ ...result(''), toolCalls: [{ id, name: 'devtools_click_element', args: { selector: '#buy' }, status: 'pending' as const, timestamp: 2 }] });
    const chat = vi.spyOn(LLMClient, 'chat')
      .mockResolvedValueOnce(call('c1'))
      .mockResolvedValueOnce(call('c2'))
      .mockResolvedValueOnce(call('c3'))
      .mockResolvedValueOnce(result('Changed approach.'));
    const execute = vi.fn().mockResolvedValue(envelope({ clicked: true }));
    const session = await runAgent(loopSettings, initial(), new AbortController().signal, { update() {}, chunk() {}, execute, settings: async () => loopSettings }, true);
    expect(chat).toHaveBeenCalledTimes(4);
    expect(execute).toHaveBeenCalledTimes(2);
    expect(session.messages.flatMap(message => message.toolCalls || []).filter(call => call.status === 'error')).toHaveLength(1);
    expect(session.messages.at(-1)?.content).toBe('Changed approach.');
  });
  it('allows steps beyond maxSteps when maxStepsEnabled is false', async () => {
    const noLimitSettings = { ...settings, maxSteps: 1, maxStepsEnabled: false };
    const chat = vi.spyOn(LLMClient, 'chat')
      .mockResolvedValueOnce({ ...result(''), toolCalls: [{ id: 'c1', name: 'devtools_get_page_summary', args: {}, status: 'pending', timestamp: 2 }] })
      .mockResolvedValueOnce({ ...result(''), toolCalls: [{ id: 'c2', name: 'devtools_get_page_summary', args: {}, status: 'pending', timestamp: 3 }] })
      .mockResolvedValueOnce(result('All done without step limit.'));
    const execute = vi.fn().mockResolvedValue(envelope({ ok: true }));
    const session = await runAgent(noLimitSettings, initial(), new AbortController().signal, { update() {}, chunk() {}, execute, settings: async () => noLimitSettings }, true);
    expect(execute).toHaveBeenCalledTimes(2);
    expect(session.messages.at(-1)?.content).toBe('All done without step limit.');
    expect(session.messages.at(-1)?.status).toBe('completed');
  });
});
