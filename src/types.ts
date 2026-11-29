export type Project = {id: string; name: string; path: string; openedAt?: string; singleFile?: string};
export type Entry = {name: string; path: string; directory: boolean; text: boolean};
export type BufferFile = {
  path: string; content: string; savedContent: string; version: string;
  saving?: boolean; conflict?: boolean; error?: string;
};
export type Mode = 'source' | 'split' | 'live' | 'read';
export type GitFile = {path: string; originalPath?: string; index: string; worktree: string; conflict: boolean};
export type GitIdentityValue = {value: string; scope: string; origin?: string; key: string};
export type GitIdentity = {name: GitIdentityValue; email: GitIdentityValue; committer?: {name: string; email: string}; ready: boolean; error?: string; editable: boolean; reason?: string; hasOverrides: boolean; configFile: string};
export type GitAutomation = {scope: 'off' | 'staged' | 'all'; push: boolean; pull: boolean};
export type GitStatus = {available: boolean; branch: string; ahead?: number; behind?: number; files: GitFile[]; identity?: GitIdentity; identityError?: string; automation?: GitAutomation};
export type GitBranch = {ref: string; name: string; remote: boolean; localName: string; upstream: string; worktree: string; current: boolean};
export type GitBranches = {branch: string; head: string; branches: GitBranch[]};
export type GitOperation = {id: string; action: string; phase: string; started: number; phaseStarted: number; finished?: number; output: string; done: boolean; error?: string; exitCode?: number | string; signal?: string; timeout?: boolean; logError?: string; steps: {phase: string; duration: number}[]};
export type SearchHit = {path: string; line: number; column: number; text: string; offset: number};
