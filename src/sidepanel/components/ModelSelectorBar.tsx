import React from 'react';
import { AppSettings, ReasoningEffort } from '../../types';
import { ContextGauge } from './ContextGauge';
import { ModelPicker } from './ModelPicker';
import { ReasoningMenu } from './ReasoningMenu';

interface Props {
  settings: AppSettings; onSelectModel: (model: string) => void; onSelectReasoning: (effort: ReasoningEffort) => void;
  onTriggerCompact?: () => void; usedTokens: number; messageCount: number; busy?: boolean;
  costs?: Record<string, number>;
  toolCosts?: [string, number][];
}
export const ModelSelectorBar: React.FC<Props> = ({ settings, onSelectModel, onSelectReasoning, onTriggerCompact, usedTokens, messageCount, busy, costs, toolCosts }) => <div className="model-bar">
  <span className="provider-label">{settings.provider}</span>
  <ModelPicker settings={settings} onSelect={onSelectModel} disabled={busy} direction="up" />
  <ReasoningMenu value={settings.reasoningEffort} onChange={onSelectReasoning} disabled={busy} />
  <ContextGauge usedTokens={usedTokens} maxTokens={settings.maxContextTokens} messageCount={messageCount} costs={costs} toolCosts={toolCosts} onTriggerCompact={busy ? undefined : onTriggerCompact} />
</div>;
