/** What every {@link TabSession} keeps: support, issues, the tool list and the listeners. */
import { emit, subscribe } from '../core/listeners';
import type { ActivityEvent, Support, ToolDescriptor, ToolsChangeEvent, WebMCPIssue } from '../core/types';
import { deepFreeze } from '../rpc/remote';
import type { TabSession } from './types';

/** Frame + name: an id without its version. */
function slotOf(id: string): string {
  return id.slice(0, id.lastIndexOf(':'));
}

/** State of one session. */
export class SessionState {
  support: Support = { supported: true };
  issues: WebMCPIssue[] = [];
  tools: ToolDescriptor[] = [];
  readonly ready: Promise<void>;
  private isReady = false;
  private resolveReady!: () => void;
  private readonly toolListeners = new Set<(event: ToolsChangeEvent) => void>();
  private readonly issueListeners = new Set<(issue: WebMCPIssue) => void>();
  private readonly activityListeners = new Set<(event: ActivityEvent) => void>();
  private readonly pageListeners = new Set<(value: undefined) => void>();

  constructor() {
    this.ready = new Promise((resolve) => {
      this.resolveReady = resolve;
    });
  }

  /** The first list, or the reason why there is none, is in. No change events before this, as in the core. */
  markReady(): void {
    this.isReady = true;
    this.resolveReady();
  }

  /** Replaces the list and tells the listeners what changed. */
  setTools(tools: ToolDescriptor[]): void {
    const before = new Map(this.tools.map((tool) => [slotOf(tool.id), tool]));
    const next = deepFreeze(tools);
    const added: ToolDescriptor[] = [];
    const changed: ToolsChangeEvent['changed'] = [];
    for (const tool of next) {
      const old = before.get(slotOf(tool.id));
      before.delete(slotOf(tool.id));
      if (!old) added.push(tool);
      else if (old.id !== tool.id) changed.push({ before: old, after: tool });
    }
    const removed = [...before.values()];
    this.tools = next;
    if (this.isReady && added.length + removed.length + changed.length > 0) {
      emit(this.toolListeners, deepFreeze({ tools: next, added, removed, changed }));
    }
  }

  /** The session has another page, or none. `issues` replace the ones of the previous page. */
  setPage(support: Support, issues: WebMCPIssue[]): void {
    this.support = support;
    this.issues = issues;
    if (this.isReady) emit(this.pageListeners, undefined);
  }

  emitIssue(issue: WebMCPIssue): void {
    emit(this.issueListeners, issue);
  }

  emitActivity(event: ActivityEvent): void {
    emit(this.activityListeners, event);
  }

  /** Nobody hears anything from now on. */
  clearListeners(): void {
    this.toolListeners.clear();
    this.issueListeners.clear();
    this.activityListeners.clear();
    this.pageListeners.clear();
  }

  /** The public object. */
  session(own: { tabId(): number } & Pick<TabSession, 'execute' | 'destroy'>): TabSession {
    const state = this;
    return {
      get tabId() {
        return own.tabId();
      },
      get support() {
        return state.support;
      },
      get issues() {
        return [...state.issues];
      },
      ready: state.ready,
      get tools() {
        return state.tools;
      },
      onToolsChange: (listener) => subscribe(state.toolListeners, listener),
      onIssue: (listener) => subscribe(state.issueListeners, listener),
      onActivity: (listener) => subscribe(state.activityListeners, listener),
      onPageChange: (listener) => subscribe(state.pageListeners, () => listener()),
      execute: own.execute,
      destroy: own.destroy,
    };
  }
}
