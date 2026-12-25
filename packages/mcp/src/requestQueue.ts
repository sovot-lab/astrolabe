import { handleJsonRpcRequest, type JsonRpcRequest } from './mcpServer.ts';
import type { AstrolabeAgentEngine } from './agentEngine.ts';

async function dispatchLine(engine: AstrolabeAgentEngine, line: string): Promise<string | null> {
  try {
    const res = await handleJsonRpcRequest(engine, JSON.parse(line) as JsonRpcRequest);
    return res ? JSON.stringify(res) : null;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: msg } });
  }
}

/** Runs requests one at a time in arrival order so a pipelined write never races an earlier one. */
export function createSerialDispatcher(engine: AstrolabeAgentEngine): (line: string) => Promise<string | null> {
  let tail: Promise<unknown> = Promise.resolve();
  return (line) => {
    const run = tail.then(() => dispatchLine(engine, line));
    tail = run;
    return run;
  };
}
