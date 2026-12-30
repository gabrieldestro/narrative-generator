import { SseStreamParser } from './sse-parser';

describe('SseStreamParser', () => {
  it('should parse fragmented chunks across event boundaries and ignore heartbeat pings', () => {
    const parser = new SseStreamParser();

    const first = parser.push(': ping\n\nevent: narrative:delta\nda');
    expect(first).toEqual([]);

    const second = parser.push('ta: {"turnId":"t1","token":"Olá "}\n\nevent: narrative:delta\ndata: {"turnId":"t1","token":"mundo"}\n\n');
    expect(second).toEqual([
      { event: 'narrative:delta', data: { turnId: 't1', token: 'Olá ' } },
      { event: 'narrative:delta', data: { turnId: 't1', token: 'mundo' } },
    ]);
  });

  it('should handle CRLF line endings and flush trailing event', () => {
    const parser = new SseStreamParser();
    const mid = parser.push('event: turn:cancelled\r\ndata: {"turnId":"t2","reason":"client_aborted"}');
    expect(mid).toEqual([]);

    const flushed = parser.flush();
    expect(flushed).toEqual([
      { event: 'turn:cancelled', data: { turnId: 't2', reason: 'client_aborted' } },
    ]);
  });
});
