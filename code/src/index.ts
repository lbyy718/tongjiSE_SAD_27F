import type { Context } from '@deepseek-ai/cordis';
import type {} from '@deepseek-ai/dsh-typert-registry';
import { projectRemote } from './remote';
import { installSessionBridge } from './session-bridge';
import { TraceSpaceService } from './host/project-service';
import { registerWorkspaceTool } from './host/workspace-tool';

export const name = 'tracespace';
export const inject = ['typert', 'tools', 'sessions', 'sessionPersistence', 'systemPrompt'];

export function apply(ctx: Context): void {
  new TraceSpaceService(ctx);
  installSessionBridge(ctx);
  ctx.effect(() => ctx.typert.register({
    package: 'dsh-tracespace', face: 'host', schemas: [], invocations: projectRemote.descriptors,
    model: { services: [], events: [], objects: [] },
  }));
  registerWorkspaceTool(ctx);
}
