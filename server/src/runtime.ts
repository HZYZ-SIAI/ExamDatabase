import type { RuntimeConfig } from './config.ts';
import type { DbHandle } from './db/sqlite.ts';
import type { EventBus } from './realtime/event-bus.ts';
import type { AiRequestCenter } from './services/ai-requests.ts';

/** 进程内共享运行时（路由 / MCP / 服务层共用） */
export interface AppRuntime {
  config: RuntimeConfig;
  dbHandle: DbHandle;
  events: EventBus;
  aiRequests: AiRequestCenter;
  startedAt: string;
  /** 实际监听端口（测试可使用临时端口；启动前为 null） */
  listeningPort: number | null;
}
