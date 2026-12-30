import React from 'react';
import { ArrowLeft, Bot, ChevronRight, Loader2, Square } from 'lucide-react';
import { SubagentRecord, SubagentStatus } from '../../types';
import { tr } from '../../services/i18n';

export function subagentStatusLabel(status: SubagentStatus) {
  return ({
    running: tr('выполняется', 'running'),
    completed: tr('готово', 'done'),
    error: tr('ошибка', 'error'),
    stopped: tr('остановлен', 'stopped'),
    limit: tr('лимит', 'limit'),
  })[status] || status;
}

export const SubagentMessage: React.FC<{ subagent: SubagentRecord; onOpen: (id: string) => void }> = ({ subagent, onOpen }) => <div className={`subagent-message ${subagent.status}`}>
  <header>
    <div className="message-identity"><Bot size={16} /><strong>{tr('Субагент', 'Subagent')}</strong></div>
    <span className={`subagent-status ${subagent.status}`}><Loader2 size={13} className={subagent.status === 'running' ? 'animate-spin' : ''} />{subagentStatusLabel(subagent.status)}</span>
  </header>
  <button type="button" className="subagent-message-card" aria-label={`${tr('Открыть субагента', 'Open subagent')}: ${subagent.name}`} onClick={() => onOpen(subagent.id)}>
    <span className="subagent-card-text"><strong>{subagent.name}</strong><small>{subagent.task}</small></span>
    <span className="subagent-open-label">{tr('Открыть', 'Open')}<ChevronRight size={15} /></span>
  </button>
</div>;

export const SubagentViewBar: React.FC<{ subagent: SubagentRecord; onExit: () => void; onStop?: () => void; canStop?: boolean }> = ({ subagent, onExit, onStop, canStop }) => <div className="subagent-view-bar">
  <button type="button" className="button" onClick={onExit}><ArrowLeft size={14} />{tr('Выйти из субагента', 'Exit subagent')}</button>
  <span className="subagent-title"><Bot size={15} /><strong>{subagent.name}</strong><small className={`subagent-status ${subagent.status}`}>{subagentStatusLabel(subagent.status)}</small></span>
  {canStop && subagent.status === 'running' && <button type="button" className="button" aria-label={tr('Остановить', 'Stop')} onClick={onStop}><Square size={13} /></button>}
</div>;
