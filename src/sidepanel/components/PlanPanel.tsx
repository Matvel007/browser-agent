import React, { useState } from 'react';
import { CheckCircle2, ChevronDown, Circle, ListTodo, Loader2, XCircle } from 'lucide-react';
import { PlanTask } from '../../types';
import { tr } from '../../services/i18n';

export const PlanCard: React.FC<{ tasks: PlanTask[] }> = ({ tasks }) => {
  const completed = tasks.filter(task => task.status === 'completed').length;
  return <div className="plan-card" role="group" aria-label={tr('Выполненный план', 'Completed plan')}>
    <div className="plan-card-header"><CheckCircle2 size={15} /><strong>{tr('План выполнен', 'Plan completed')}</strong><small>{completed}/{tasks.length}</small></div>
    <ul className="plan-card-list">{tasks.map((task, index) => <li key={task.id || index} className={`plan-item ${task.status}`}>
      <span className="plan-marker">{task.status === 'completed' ? <CheckCircle2 size={14} /> : <XCircle size={14} />}</span>
      <span className="plan-content">{task.content}</span>
    </li>)}</ul>
  </div>;
};

export const PlanPanel: React.FC<{ tasks: PlanTask[] }> = ({ tasks }) => {
  const [open, setOpen] = useState(true);
  if (!tasks.length) return null;
  const completed = tasks.filter(task => task.status === 'completed').length;
  const total = tasks.filter(task => task.status !== 'cancelled').length;
  const active = tasks.find(task => task.status === 'in_progress');
  return <section className="plan-panel" aria-label={tr('План задач', 'Task plan')}>
    <button type="button" className="plan-header" aria-expanded={open} onClick={() => setOpen(!open)}>
      <ListTodo size={15} /><strong>{tr('План', 'Plan')}</strong><small>{completed}/{total}{active ? ` · ${active.content}` : ''}</small>
      <ChevronDown size={14} className={open ? 'open' : ''} />
    </button>
    {open && <ol className="plan-list">{tasks.map(task => <li key={task.id} className={`plan-item ${task.status}`}>
      <span className="plan-marker">{task.status === 'completed' ? <CheckCircle2 size={14} /> : task.status === 'in_progress'
        ? <Loader2 size={14} className="animate-spin" /> : task.status === 'cancelled' ? <XCircle size={14} /> : <Circle size={14} />}</span>
      <span className="plan-content">{task.content}</span>
      {task.priority && <small className={`plan-priority ${task.priority}`}>{task.priority}</small>}
    </li>)}</ol>}
  </section>;
};
