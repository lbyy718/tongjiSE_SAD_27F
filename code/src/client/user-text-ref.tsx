import { useCallback, useSyncExternalStore } from 'react';
import { ReferenceChip } from '@deepseek-ai/dsh-client-ui-primitives';
import { describeTraceSpaceRef } from '../tracespace-ref';
import { openTraceSpaceRef } from './input-trigger';
import { runtimeBus } from './runtime-bus';

export interface TraceSpaceUserTextNodeProps {
  node: {
    id: string;
    start: number;
    end: number;
    data: {
      label: string;
      ref: string;
      appearance: 'file' | 'session';
    };
  };
  raw: string;
  interactive?: boolean;
}

export function TraceSpaceUserRefChip({ node, raw, interactive }: TraceSpaceUserTextNodeProps) {
  const bus = useSyncExternalStore(runtimeBus.subscribe, runtimeBus.getState, runtimeBus.getState);
  const { label, ref, appearance } = node.data;
  const activate = useCallback(() => {
    openTraceSpaceRef(ref);
  }, [ref]);
  const tooltip = describeTraceSpaceRef(bus.project, ref) || raw;

  return (
    <ReferenceChip
      appearance={appearance}
      label={label}
      title={tooltip}
      {...(interactive !== false ? { onActivate: activate } : {})}
    />
  );
}
