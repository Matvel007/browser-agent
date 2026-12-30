import React from 'react';
import { AppSettings, ModelInfo, ReasoningEffort } from '../../types';
import { ContextGauge } from './ContextGauge';
import { ModelPicker } from './ModelPicker';
import { ReasoningMenu } from './ReasoningMenu';

interface Props {
  settings: AppSettings; onSelectModel: (model: string, info?: ModelInfo) => void; onModelInfo?: (info: ModelInfo) => void; onSelectReasoning: (effort: ReasoningEffort) => void;
  onTriggerCompact?: () => void; usedTokens: number; messageCount: number; busy?: boolean;
  costs?: Record<string, number>;
  toolCosts?: [string, number][];
}
export const ModelSelectorBar: React.FC<Props> = ({ settings, onSelectModel, onModelInfo, onSelectReasoning, onTriggerCompact, usedTokens, messageCount, busy, costs, toolCosts }) => <div className="model-bar">
  <span className="provider-label">{settings.provider}</span>
  <ModelPicker settings={settings} onSelect={onSelectModel} onModelInfo={onModelInfo} disabled={busy} direction="up" />
  <ReasoningMenu value={settings.reasoningEffort} onChange={onSelectReasoning} disabled={busy} />
  <ContextGauge usedTokens={usedTokens} maxTokens={settings.maxContextTokens} messageCount={messageCount} costs={costs} toolCosts={toolCosts} onTriggerCompact={busy ? undefined : onTriggerCompact} />
</div>;
