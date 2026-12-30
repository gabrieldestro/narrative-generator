import type { TurnStreamEvent } from '../models/api-payloads.model';

/**
 * Parser incremental de Server-Sent Events (SSE) resistente a chunks fragmentados
 * no meio de linhas UTF-8 e múltiplos eventos no mesmo chunk.
 */
export class SseStreamParser {
  private buffer = '';

  push(chunk: string): TurnStreamEvent[] {
    this.buffer += chunk;
    const events: TurnStreamEvent[] = [];
    const normalized = this.buffer.replace(/\r\n/g, '\n');
    const parts = normalized.split('\n\n');
    this.buffer = parts.pop() ?? '';

    for (const block of parts) {
      const parsed = this.parseBlock(block);
      if (parsed) events.push(parsed);
    }
    return events;
  }

  flush(): TurnStreamEvent[] {
    if (!this.buffer.trim()) {
      this.buffer = '';
      return [];
    }
    const parsed = this.parseBlock(this.buffer.replace(/\r\n/g, '\n'));
    this.buffer = '';
    return parsed ? [parsed] : [];
  }

  private parseBlock(block: string): TurnStreamEvent | null {
    const trimmed = block.trim();
    if (!trimmed) return null;

    let eventName = '';
    const dataLines: string[] = [];

    for (const line of trimmed.split('\n')) {
      if (line.startsWith(':')) continue; // heartbeat / comentário SSE
      if (line.startsWith('event:')) {
        eventName = line.slice(6).trim();
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trimStart());
      }
    }

    if (!eventName || dataLines.length === 0) return null;
    try {
      const data = JSON.parse(dataLines.join('\n')) as unknown;
      return { event: eventName, data } as TurnStreamEvent;
    } catch {
      return null;
    }
  }
}
