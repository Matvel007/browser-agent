import React, { useEffect, useRef, useState } from 'react';
import { Brain, Check } from 'lucide-react';
import { REASONING_EFFORTS, ReasoningEffort } from '../../types';
import { tr } from '../../services/i18n';

const LABELS: Record<ReasoningEffort, { ru: string; en: string }> = {
  auto: { ru: 'Авто (по умолчанию)', en: 'Auto (default)' },
  low: { ru: 'Низкий', en: 'Low' },
  medium: { ru: 'Средний', en: 'Medium' },
  high: { ru: 'Высокий', en: 'High' },
};

interface Props { value: ReasoningEffort; onChange: (value: ReasoningEffort) => void; disabled?: boolean }

export const ReasoningMenu: React.FC<Props> = ({ value, onChange, disabled }) => {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open]);
  const current = LABELS[value] || LABELS.auto;
  const title = `${tr('Уровень рассуждения', 'Reasoning effort')}: ${tr(current.ru, current.en)} (${value})`;
  return <div className="reasoning-menu" ref={root} onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); setOpen(false); } }}>
    <button type="button" aria-label={tr('Уровень рассуждения', 'Reasoning effort')} title={title} aria-haspopup="menu" aria-expanded={open}
      className={value !== 'auto' ? 'reasoning-trigger active' : 'reasoning-trigger'} disabled={disabled}
      onClick={() => setOpen(!open)}><Brain size={16} /></button>
    {open && <div className="reasoning-popover" role="menu" aria-label={tr('Уровень рассуждения', 'Reasoning effort')}>
      <strong>{tr('Уровень рассуждения', 'Reasoning effort')}</strong>
      {REASONING_EFFORTS.map(level => <button key={level} type="button" role="menuitemradio" aria-checked={value === level}
        className="reasoning-option" onClick={() => { onChange(level); setOpen(false); }}>
        <span>{tr(LABELS[level].ru, LABELS[level].en)}</span>
        <span className="reasoning-option-value">{value === level && <Check size={13} />}<code>{level}</code></span>
      </button>)}
    </div>}
  </div>;
};
