import React, { useEffect, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { ChevronDown, Copy, FileText, Undo2 } from 'lucide-react';
import { Attachment, ChatMessage, PLAN_PRIORITIES, PLAN_STATUSES, PlanTask, SubagentRecord, ToolCallRecord } from '../../types';
import { attachmentDataUrl, formatBytes } from '../../services/attachments';
import { i18n, tr } from '../../services/i18n';
import { ToolStepCard } from './ToolStepCard';
import { SubagentMessage } from './SubagentPanel';
import { PlanCard } from './PlanPanel';
import { groupTranscript } from '../../services/transcript';
import { TOOLS, toolLabel } from '../../services/tools';
import { AgentLogo } from './AgentLogo';

const Attachments: React.FC<{ attachments: Attachment[] }> = ({ attachments }) => {
  if (!attachments.length) return null;
  return <div className="message-attachments">{attachments.map(attachment => attachment.kind === 'image'
    ? <div className="message-attachment image" key={attachment.id}><img src={attachmentDataUrl(attachment)} alt={attachment.name} /><small title={attachment.name}>{attachment.name} · {formatBytes(attachment.size)}</small></div>
    : <span className="message-attachment" key={attachment.id}><FileText size={14} /><span title={attachment.name}>{attachment.name}</span><small>{formatBytes(attachment.size)}</small></span>)}</div>;
};

const AssistantMarkdown: React.FC<{ content: string }> = ({ content }) => <ReactMarkdown remarkPlugins={[remarkGfm]} components={{
  a: ({ children, ...props }) => <a {...props} target="_blank" rel="noopener noreferrer">{children}</a>,
  img: ({ src, alt }) => <a href={src} target="_blank" rel="noopener noreferrer">{alt || tr('Изображение', 'Image')}</a>,
}}>{content}</ReactMarkdown>;

interface Props { messages: ChatMessage[]; sessionId?: string; isGenerating: boolean; agentName?: string; subagents?: SubagentRecord[]; onOpenSubagent?: (id: string) => void; onOpenSettings?: () => void; onRollback?: (index: number, content: string) => void }
export const MessageList: React.FC<Props> = ({ messages, sessionId, isGenerating, agentName, subagents, onOpenSubagent, onOpenSettings, onRollback }) => {
  const scroller = useRef<HTMLDivElement>(null), follow = useRef(true);
  const [copied, setCopied] = useState(''), [copyError, setCopyError] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => { if (follow.current && scroller.current) scroller.current.scrollTop = scroller.current.scrollHeight; }, [messages, isGenerating, subagents]);
  useEffect(() => { follow.current = true; }, [sessionId]);
  useEffect(() => () => clearTimeout(timer.current), []);
  const groups = groupTranscript(messages);
  const findSubagent = (call: ToolCallRecord) => {
    if (!subagents?.length || !['spawn_subagent', 'resume_subagent'].includes(call.name)) return undefined;
    const id = call.result?.data?.subagentId || call.args?.subagentId;
    return (typeof id === 'string' && subagents.find(subagent => subagent.id === id)) || subagents.find(subagent => subagent.toolCallId === call.id);
  };
  const completedPlanFromCall = (call: ToolCallRecord): PlanTask[] | undefined => {
    if (call.name !== 'set_plan' || !Array.isArray(call.args?.tasks)) return undefined;
    const tasks: PlanTask[] = call.args.tasks.filter((raw: any) => raw && typeof raw.content === 'string' && raw.content.trim()).map((raw: any, index: number) => ({
      id: typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : `plan-${call.id}-${index}`,
      content: raw.content.trim().slice(0, 500),
      status: (PLAN_STATUSES as readonly string[]).includes(raw.status) ? raw.status : 'pending',
      priority: (PLAN_PRIORITIES as readonly string[]).includes(raw.priority) ? raw.priority : undefined,
    }));
    if (!tasks.length) return undefined;
    const done = tasks.every(task => task.status === 'completed' || task.status === 'cancelled');
    return done && tasks.some(task => task.status === 'completed') ? tasks : undefined;
  };
  const matchedSubagents = new Set<string>();
  for (const group of groups) {
    if (group.role !== 'assistant') continue;
    for (const call of group.messages.flatMap(message => message.toolCalls || [])) {
      const found = findSubagent(call);
      if (found) matchedSubagents.add(found.id);
    }
  }
  const unplacedSubagents = (subagents || []).filter(subagent => !matchedSubagents.has(subagent.id));
  const compression = (message: ChatMessage) => <details className="compression-card" key={message.id}><summary>{tr('Контекст сжат · история сохранена', 'Context compacted · transcript preserved')}</summary><p>{message.summaryText || message.content}</p></details>;
  return <div className="message-list" ref={scroller} onScroll={() => { const el = scroller.current!; follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 100; }}>
    {!messages.length && <div className="empty-chat"><AgentLogo className="welcome-logo" /><h2>Browser Agent</h2><p>{tr('Задайте вопрос или поручите действие в браузере.', 'Ask a question or request an action in the browser.')}</p><button className="button" type="button" onClick={onOpenSettings}>{tr('Настроить модель', 'Configure model')}</button><small>{tr('Команды: /help', 'Commands: /help')}</small></div>}
    {groups.map((group, groupIndex) => {
      const parts = group.messages.filter(m => !m.isCompressionCard);
      if (!parts.length) return group.messages.map(compression);
      const content = parts.filter(m => m.content.trim()).map(m => m.content.trim()).join('\n\n');
      const active = isGenerating && groupIndex === groups.length - 1 && group.role === 'assistant';
      const usage = parts.flatMap(m => m.usage ? [m.usage] : []);
      const status = [...parts].reverse().find(m => m.status)?.status;
      const seenSubagents = new Set<string>();
      const steps: React.ReactNode[] = [];
      for (const part of parts) {
        if (part.content.trim()) steps.push(<div className={`prose-agent${part.toolCalls?.length ? ' intermediate' : ''}`} key={`text:${part.id}`}><AssistantMarkdown content={part.content} /></div>);
        const calls = part.toolCalls || [];
        if (!calls.length) continue;
        const current = calls.find(call => call.status === 'running') || calls.find(call => call.status === 'pending');
        const failed = calls.filter(call => call.status === 'error').length;
        const completed = calls.filter(call => call.status === 'success').length;
        const summary = current ? toolLabel(TOOLS.find(tool => tool.name === current.name)?.title || current.name, i18n.getLanguage())
          : `${completed}/${calls.length} ${tr('выполнено', 'completed')}${failed ? ` · ${failed} ${tr('с ошибкой', 'failed')}` : ''}`;
        steps.push(<details className="action-summary" key={`actions:${part.id}`}>
          <summary><span>{tr('Свод действий', 'Actions')} · {calls.length}</span><small>{summary}</small><ChevronDown size={14} /></summary>
          <div className="action-steps">{calls.map(call => <ToolStepCard key={call.id} toolCall={call} sessionId={sessionId} />)}</div>
        </details>);
        for (const call of calls) {
          const completedPlan = completedPlanFromCall(call);
          if (completedPlan) steps.push(<PlanCard key={`plan:${call.id}`} tasks={completedPlan} />);
          const related = findSubagent(call);
          if (related && !seenSubagents.has(related.id)) {
            seenSubagents.add(related.id);
            steps.push(<SubagentMessage key={`subagent:${part.id}:${related.id}`} subagent={related} onOpen={onOpenSubagent || (() => {})} />);
          }
        }
      }
      return <article className={`message ${group.role}`} key={group.id}>
        <header><div className="message-identity">{group.role === 'assistant' && <AgentLogo />}<strong>{group.role === 'user' ? tr('Вы', 'You') : (agentName || 'Browser Agent')}</strong></div><div className="message-actions">
          {content && <button type="button" aria-label={tr('Копировать сообщение', 'Copy message')} title={tr('Копировать', 'Copy')} onClick={() => {
            void navigator.clipboard.writeText(content).then(() => { setCopied(group.id); clearTimeout(timer.current); timer.current = setTimeout(() => setCopied(''), 1500); }).catch(() => setCopyError(tr('Не удалось скопировать текст.', 'Could not copy text.')));
          }}>{copied === group.id ? tr('Скопировано', 'Copied') : <Copy size={14} />}</button>}
          {group.role === 'user' && onRollback && <button type="button" disabled={isGenerating} aria-label={tr('Редактировать с этого сообщения', 'Edit from this message')} onClick={() => onRollback(group.index, content)}><Undo2 size={14} /></button>}
        </div></header>
        {group.role === 'user' && <Attachments attachments={parts.flatMap(message => message.attachments || [])} />}
        {group.role === 'user' ? content && <div className="prose-agent"><AssistantMarkdown content={content} /></div> : steps}
        {active && <small role="status">{parts.some(m => m.isStreaming) ? tr('Генерация…', 'Generating…') : tr('Выполнение задачи…', 'Working…')}</small>}
        {!active && usage.length > 0 && <small className="usage" title={tr('Суммарное использование API для этого ответа, включая промежуточные запросы.', 'Total API usage for this reply, including intermediate requests.')}>
          {tr('Всего за ответ', 'Reply total')} · {usage.length > 1 ? `${usage.length} ${tr('запр.', 'requests')} · ` : ''}{usage.some(u => u.estimated) ? '~' : ''}{usage.reduce((sum, u) => sum + u.input, 0).toLocaleString()} in · {usage.reduce((sum, u) => sum + u.output, 0).toLocaleString()} out
        </small>}
        {status && status !== 'completed' && <small className="status-label">{({ stopped: tr('Остановлено', 'Stopped'), error: tr('Ошибка', 'Error'), limit: tr('Лимит', 'Limit') })[status]}</small>}
        {group.messages.filter(m => m.isCompressionCard).map(compression)}
      </article>;
    })}
    {unplacedSubagents.map(subagent => <SubagentMessage key={`subagent:${subagent.id}`} subagent={subagent} onOpen={onOpenSubagent || (() => {})} />)}
    {isGenerating && groups.at(-1)?.role !== 'assistant' && <p className="hint" role="status">{tr('Выполнение задачи…', 'Working…')}</p>}
    {copyError && <p className="error-text" role="status">{copyError}</p>}
  </div>;
};
