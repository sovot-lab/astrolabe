import type { AstrolabeAgentEngine } from './agentEngine.ts';
import { validateArgs } from './argSchema.ts';
import { CORE_MCP_TOOL_DEFS, type McpToolDef } from './mcpToolDefsCore.ts';
import { STUDIO_MCP_TOOL_DEFS } from './mcpToolDefsStudio.ts';
import { PARITY_TOOL_DEFS } from './parityToolDefs.ts';
import { ASTROLABE_VERSION, READ_ONLY_TOOLS } from './toolPolicy.ts';

export type { McpToolDef } from './mcpToolDefsCore.ts';

export interface JsonRpcRequest {
  jsonrpc: '2.0';
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcResponse {
  jsonrpc: '2.0';
  id: string | number | null;
  result?: unknown;
  error?: { code: number; message: string };
}

export const MCP_TOOLS: McpToolDef[] = [
  ...CORE_MCP_TOOL_DEFS,
  ...STUDIO_MCP_TOOL_DEFS,
  ...PARITY_TOOL_DEFS,
];

const INVALID_REQUEST = { code: -32600, message: 'Invalid JSON-RPC request' };
const TOOL_SCHEMAS = new Map(MCP_TOOLS.map((t) => [t.name, t.inputSchema]));

/** The message for arguments the tool schema refuses, or null; tools/call and batch_transact share it. */
export function invalidToolArgs(name: string, args: unknown): string | null {
  const schema = TOOL_SCHEMAS.get(name);
  const bad = schema ? validateArgs(schema, args) : null;
  return bad ? `Invalid arguments for ${name}: ${bad}` : null;
}

/** A capture goes out as an MCP image block, with the other fields as text. */
function toolContent(data: unknown): unknown[] {
  const { dataBase64, mime, ...rest } = (data ?? {}) as { dataBase64?: unknown; mime?: unknown };
  if (typeof dataBase64 !== 'string' || typeof mime !== 'string') return [{ type: 'text', text: JSON.stringify(data) }];
  return [{ type: 'image', data: dataBase64, mimeType: mime }, { type: 'text', text: JSON.stringify(rest) }];
}

function isEnvelope(req: unknown): req is JsonRpcRequest {
  if (typeof req !== 'object' || req === null || Array.isArray(req)) return false;
  const r = req as Record<string, unknown>;
  const idOk = r.id === undefined || r.id === null || typeof r.id === 'string' || typeof r.id === 'number';
  return r.jsonrpc === '2.0' && typeof r.method === 'string' && idOk;
}

function toolError(id: string | number | null, text: string): JsonRpcResponse {
  return { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text }], isError: true } };
}

async function handleOne(engine: AstrolabeAgentEngine, req: unknown): Promise<JsonRpcResponse | null> {
  if (!isEnvelope(req)) {
    const id = (req as { id?: unknown } | null)?.id;
    const safeId = typeof id === 'string' || typeof id === 'number' ? id : null;
    return { jsonrpc: '2.0', id: safeId, error: INVALID_REQUEST };
  }
  if (req.id === undefined) {
    // Notifications require no response.
    return null;
  }
  const id = req.id;
  try {
    if (req.method === 'initialize') {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: '2024-11-05',
          capabilities: { tools: {} },
          serverInfo: { name: 'astrolabe-mcp', version: ASTROLABE_VERSION },
        },
      };
    }
    if (req.method === 'ping') {
      return { jsonrpc: '2.0', id, result: {} };
    }
    if (req.method === 'tools/list') {
      const tools = MCP_TOOLS.map((t) => {
        if (READ_ONLY_TOOLS.has(t.name)) return t;
        const props = (t.inputSchema.properties as Record<string, unknown> | undefined) ?? {};
        return {
          ...t,
          inputSchema: {
            ...t.inputSchema,
            properties: {
              ...props,
              expectedRevision: {
                type: 'number',
                description: 'Optional optimistic lock revision; rejects with REVISION_CONFLICT if stale.',
              },
            },
          },
        };
      });
      return {
        jsonrpc: '2.0',
        id,
        result: { tools },
      };
    }
    if (req.method === 'tools/call') {
      const params = req.params ?? {};
      if (typeof params !== 'object' || Array.isArray(params) || typeof (params as { name?: unknown }).name !== 'string') {
        return { jsonrpc: '2.0', id, error: { code: -32602, message: 'tools/call requires a string params.name' } };
      }
      const toolName = (params as { name: string }).name;
      const rawArgs = (params as { arguments?: unknown }).arguments;
      const args = rawArgs === undefined ? {} : rawArgs;
      const bad = invalidToolArgs(toolName, args);
      if (bad) return toolError(id, bad);
      try {
        const data = await engine.callTool(toolName, args as Record<string, unknown>);
        return { jsonrpc: '2.0', id, result: { content: toolContent(data) } };
      } catch (err) {
        return toolError(id, err instanceof Error ? err.message : String(err));
      }
    }
    return {
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Method not found: ${req.method}` },
    };
  } catch (err) {
    return {
      jsonrpc: '2.0',
      id,
      error: { code: -32603, message: err instanceof Error ? err.message : String(err) },
    };
  }
}

export function handleJsonRpcRequest(engine: AstrolabeAgentEngine, req: JsonRpcRequest | null | undefined): Promise<JsonRpcResponse | null>;
export function handleJsonRpcRequest(engine: AstrolabeAgentEngine, req: unknown): Promise<JsonRpcResponse | JsonRpcResponse[] | null>;
export async function handleJsonRpcRequest(
  engine: AstrolabeAgentEngine,
  req: unknown,
): Promise<JsonRpcResponse | JsonRpcResponse[] | null> {
  if (!Array.isArray(req)) return handleOne(engine, req);
  if (req.length === 0) return { jsonrpc: '2.0', id: null, error: INVALID_REQUEST };
  const out: JsonRpcResponse[] = [];
  for (const item of req) {
    const res = await handleOne(engine, item);
    if (res) out.push(res);
  }
  return out.length > 0 ? out : null;
}
