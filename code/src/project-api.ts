import type { Command, DiskDocStatus, Project } from './domain';

export interface ProjectResult {
  project: Project;
  location: string;
  diskStatuses: DiskDocStatus[];
  backedUpVersion?: number;
}

export interface ProjectRequest {
  sessionId: string;
  action:
    | 'read'
    | 'command'
    | 'import'
    | 'stage'
    | 'saveDoc'
    | 'syncDiskDoc'
    | 'restoreDoc'
    | 'createDoc';
  revision?: number;
  command?: Command;
  branchId?: string;
  docId?: string;
  versionNumber?: number;
  path?: string;
  title?: string;
  content?: string;
  writeToDisk?: boolean;
  paths?: string[];
  note?: string;
  parentBranchId?: string;
  forkTurn?: number;
  forkAtSeq?: number;
  forkKind?: 'branch' | 'rewrite';
  turn?: number;
}

export interface ProjectApi {
  read(sessionId: string): Promise<ProjectResult>;
  stage(
    sessionId: string,
    options?: { branchId?: string; parentBranchId?: string; forkTurn?: number; forkAtSeq?: number; forkKind?: 'branch' | 'rewrite'; title?: string },
  ): Promise<ProjectResult>;
  command(sessionId: string, command: Command, revision: number): Promise<ProjectResult>;
  import(sessionId: string, branchId: string, paths: readonly string[], revision: number): Promise<ProjectResult>;
  saveDoc(
    sessionId: string,
    params: { docId: string; branchId: string; content: string; writeToDisk: boolean; revision: number; note?: string },
  ): Promise<ProjectResult>;
  syncDiskDoc(sessionId: string, params: { docId: string; branchId: string; revision: number }): Promise<ProjectResult>;
  restoreDoc(sessionId: string, params: { docId: string; versionNumber: number; branchId?: string; revision: number }): Promise<ProjectResult>;
  createDoc(
    sessionId: string,
    params: { path: string; title?: string; content: string; branchId?: string; turn?: number; revision: number; note?: string },
  ): Promise<ProjectResult>;
}
