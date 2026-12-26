import { randomUUID } from 'node:crypto';
import type { ServerResponse } from 'node:http';
import { nowIso } from '../util/validate.ts';

export interface BusEvent<P = unknown> {
  type: string;
  payload: P;
  ts: string;
}

interface SseClient {
  id: string;
  res: ServerResponse;
}

/**
 * SSE 实时事件总线：服务端 -> 前端的事件推送（ui_* 控制指令 / 求助状态 / 标签确认 / 数据变更）。
 * 同时负责心跳保活与优雅关闭。
 */
export class EventBus {
  private readonly clients = new Map<string, SseClient>();
  private readonly observers = new Set<(event: BusEvent) => void>();
  private readonly heartbeat: NodeJS.Timeout;
  private closed = false;

  constructor(heartbeatMs = 20000) {
    this.heartbeat = setInterval(() => this.sendHeartbeat(), heartbeatMs);
    this.heartbeat.unref?.();
  }

  get clientCount(): number {
    return this.clients.size;
  }

  /** 注册本地事件观察者（不依赖 SSE 客户端；TUI 活动流等使用）。返回取消订阅函数。 */
  observe(listener: (event: BusEvent) => void): () => void {
    this.observers.add(listener);
    return () => {
      this.observers.delete(listener);
    };
  }

  private notifyObservers(event: BusEvent): void {
    for (const listener of [...this.observers]) {
      try {
        listener(event);
      } catch {
        // 观察者异常不能影响实时推送
      }
    }
  }

  /** 接入一个 SSE 连接（自动写响应头并发送 system:connected） */
  addClient(res: ServerResponse, meta?: Record<string, unknown>): string {
    const id = randomUUID();
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.write('retry: 3000\n\n');

    if (this.closed) {
      res.end();
      return id;
    }

    this.clients.set(id, { id, res });
    this.writeTo(res, { type: 'system:connected', payload: { client_id: id, ...meta }, ts: nowIso() });

    res.on('close', () => {
      this.clients.delete(id);
    });
    return id;
  }

  /** 广播事件，返回成功写入的客户端数量 */
  broadcast(type: string, payload: unknown = null): number {
    if (this.closed) return 0;
    const event: BusEvent = { type, payload, ts: nowIso() };
    this.notifyObservers(event);
    let delivered = 0;
    for (const client of [...this.clients.values()]) {
      if (client.res.destroyed || client.res.writableEnded) {
        this.clients.delete(client.id);
        continue;
      }
      try {
        this.writeTo(client.res, event);
        delivered += 1;
      } catch {
        this.clients.delete(client.id);
      }
    }
    return delivered;
  }

  private writeTo(res: ServerResponse, event: BusEvent): void {
    res.write(`data: ${JSON.stringify(event)}\n\n`);
  }

  private sendHeartbeat(): void {
    if (this.closed) return;
    for (const client of [...this.clients.values()]) {
      if (client.res.destroyed || client.res.writableEnded) {
        this.clients.delete(client.id);
        continue;
      }
      try {
        client.res.write(': keep-alive\n\n');
      } catch {
        this.clients.delete(client.id);
      }
    }
  }

  /** 关闭全部 SSE 连接（先发 system:shutdown 再 end），停止心跳 */
  closeAll(): void {
    if (this.closed) return;
    this.closed = true;
    clearInterval(this.heartbeat);
    const shutdownEvent: BusEvent = {
      type: 'system:shutdown',
      payload: { message: 'MistakeBook 正在退出' },
      ts: nowIso(),
    };
    for (const client of this.clients.values()) {
      try {
        if (!client.res.writableEnded) {
          this.writeTo(client.res, shutdownEvent);
          client.res.end();
        }
      } catch {
        // 忽略
      }
    }
    this.clients.clear();
  }
}
