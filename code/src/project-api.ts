import type { Command, MemberRole, Project } from './domain';

export interface ProjectResult { project: Project; location: string }
export interface ProjectRequest {
  sessionId: string;
  action: 'read' | 'command' | 'import' | 'bind' | 'stage';
  revision?: number;
  command?: Command;
  planId?: string;
  paths?: string[];
  role?: MemberRole;
}
export interface ProjectApi {
  read(sessionId: string): Promise<ProjectResult>;
  bind(sessionId: string, planId: string): Promise<ProjectResult>;
  stage(sessionId: string, planId?: string): Promise<ProjectResult>;
  command(sessionId: string, command: Command, revision: number): Promise<ProjectResult>;
  import(sessionId: string, planId: string, paths: readonly string[], revision: number): Promise<ProjectResult>;
}
