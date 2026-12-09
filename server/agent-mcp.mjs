import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import {
  MAX_MCP_SERVERS, mcpToolName, normalizeMcpServers,
} from '../shared/agent-extensions.js';
import { writeAgentRecord } from './agent-history.mjs';
import { ApiError } from './providers.mjs';

const PROTOCOL_VERSION = '2025-06-18';
const RPC_TIMEOUT = 20_000;
const MAX_RESPONSE = 2 * 1024 * 1024;
const MAX_CONTENT = 28_000;
const configFile = (root) => path.join(root, 'mcp.json');

export async function readMcpServers(root) {
  const raw = await readFile(configFile(root), 'utf8').catch((error) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (!raw) return [];
  try {
    return normalizeMcpServers(JSON.parse(raw).servers);
  } catch {
    return [];
  }
}

export async function writeMcpServers(root, servers) {
  const normalized = normalizeMcpServers(servers);
  await mkdir(root, { recursive: true, mode: 0o700 });
  await writeAgentRecord(configFile(root), { servers: normalized });
  return normalized;
}

function headersFor(server, session) {
  return {
    Accept: 'application/json, text/event-stream',
    'Content-Type': 'application/json',
    ...Object.fromEntries(server.headers.filter((header) => header.value)
      .map((header) => [header.name, header.value])),
    ...(session ? { 'Mcp-Session-Id': session } : {}),
  };
}

function decodeMessage(data, id) {
  if (!data || typeof data !== 'object') return null;
  if (data.id !== id) return null;
  if (data.error) throw new ApiError(String(data.error.message || 'The MCP server returned an error.').slice(0, 500), 502);
  return data.result ?? null;
}

async function readMessage(response, id, signal) {
  const type = response.headers.get('content-type') || '';
  if (!response.ok) {
    const body = await response.text().catch(() => '');
    throw new ApiError(
      `The MCP server replied with ${response.status}. ${body.slice(0, 300)}`.trim(),
      response.status === 401 || response.status === 403 ? 401 : 502,
    );
  }
  if (type.includes('application/json')) {
    const data = await response.json();
    if (Array.isArray(data)) {
      for (const item of data) {
        const result = decodeMessage(item, id);
        if (result !== null) return result;
      }
      throw new ApiError('The MCP server did not answer this request.', 502);
    }
    return decodeMessage(data, id);
  }
  if (!response.body || !type.includes('text/event-stream'))
    throw new ApiError('The MCP server returned an unsupported response.', 502);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let total = 0;
  try {
    for (;;) {
      signal?.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > MAX_RESPONSE) throw new ApiError('The MCP server response is too large.', 502);
      buffer += decoder.decode(value, { stream: true });
      let index;
      while ((index = buffer.search(/\r?\n\r?\n/)) >= 0) {
        const block = buffer.slice(0, index);
        buffer = buffer.slice(index + (buffer[index] === '\r' ? 4 : 2));
        const payload = block.replace(/\r/g, '').split('\n').filter((line) => line.startsWith('data:'))
          .map((line) => line.slice(5).replace(/^ /, '')).join('\n');
        if (!payload) continue;
        let data;
        try { data = JSON.parse(payload); } catch { continue; }
        for (const item of Array.isArray(data) ? data : [data]) {
          const result = decodeMessage(item, id);
          if (result !== null) return result;
        }
      }
    }
  } finally {
    reader.releaseLock();
  }
  throw new ApiError('The MCP server ended the stream before answering.', 502);
}

async function openServer(server, fetchImpl, signal) {
  const scoped = AbortSignal.any([signal, AbortSignal.timeout(RPC_TIMEOUT)]);
  const secrets = server.headers.map((header) => header.value).filter(Boolean);
  const clean = (message) => {
    let value = String(message || '');
    for (const secret of secrets) value = value.replaceAll(secret, '[redacted]');
    return value;
  };
  try {
    const initialize = await fetchImpl(server.url, {
      method: 'POST',
      headers: headersFor(server),
      body: JSON.stringify({
        jsonrpc: '2.0', id: 1, method: 'initialize',
        params: {
          protocolVersion: PROTOCOL_VERSION, capabilities: {},
          clientInfo: { name: 'Hydroxide', version: '1.0.0' },
        },
      }),
      redirect: 'error', signal: scoped,
    });
    const session = initialize.headers.get('mcp-session-id') || undefined;
    await readMessage(initialize, 1, scoped);
    await fetchImpl(server.url, {
      method: 'POST',
      headers: headersFor(server, session),
      body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
      redirect: 'error', signal: scoped,
    }).catch(() => {});
    let next = 2;
    async function request(method, params) {
      const id = next++;
      const response = await fetchImpl(server.url, {
        method: 'POST',
        headers: headersFor(server, session),
        body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
        redirect: 'error', signal: scoped,
      });
      return readMessage(response, id, scoped) ?? {};
    }
    async function listTools() {
      const tools = [];
      let cursor;
      for (let page = 0; page < 4; page++) {
        const result = await request('tools/list', cursor ? { cursor } : {});
        if (Array.isArray(result.tools))
          tools.push(...result.tools.filter((tool) => tool && typeof tool.name === 'string'));
        cursor = typeof result.nextCursor === 'string' ? result.nextCursor : null;
        if (!cursor) break;
      }
      return tools;
    }
    function content(result) {
      const parts = (result?.content || []).map((part) => {
        if (typeof part?.text === 'string') return part.text;
        if (part?.type === 'resource' && part.resource)
          return typeof part.resource.text === 'string' ? part.resource.text : JSON.stringify(part.resource);
        if (part?.type === 'image') return '[image result]';
        return part?.type ? `[${part.type} result]` : '';
      }).filter(Boolean);
      const text = parts.join('\n\n').slice(0, MAX_CONTENT);
      return text || '[The MCP tool returned no text content.]';
    }
    return {
      async listTools() { return listTools(); },
      async callTool(name, args) {
        const result = await request('tools/call', { name, arguments: args });
        const text = content(result);
        if (result?.isError) throw new Error(text);
        return text;
      },
    };
  } catch (error) {
    throw new ApiError(clean(error.message || 'The MCP server could not be reached.'), error.status || 502);
  }
}

// Connect enabled servers, advertise their tools, and route calls by tool name.
export async function connectMcpServers(servers, fetchImpl, signal, onError = () => {}) {
  const enabled = servers.filter((server) => server.enabled !== false).slice(0, MAX_MCP_SERVERS);
  const routes = new Map();
  const definitions = [];
  const errors = [];
  await Promise.all(enabled.map(async (server) => {
    try {
      const connection = await openServer(server, fetchImpl, signal);
      const tools = await connection.listTools();
      for (const tool of tools) {
        let name = mcpToolName(server.id, tool.name);
        while (routes.has(name)) name = name.slice(0, 60) + '_' + routes.size;
        routes.set(name, { server, connection, tool });
        definitions.push({
          name,
          description: `[${server.name}] ${String(tool.description || tool.title || tool.name).slice(0, 1000)}`,
          parameters: tool.inputSchema && typeof tool.inputSchema === 'object'
            ? tool.inputSchema : { type: 'object', properties: {} },
        });
      }
    } catch (error) {
      errors.push(`${server.name}: ${error.message}`);
      onError(`${server.name}: ${error.message}`);
    }
  }));
  return {
    definitions,
    errors,
    async call(name, args) {
      const route = routes.get(name);
      if (!route) throw new Error('This MCP tool is not available in the current task.');
      const text = await route.connection.callTool(route.tool.name, args ?? {});
      return { server: route.server.name, tool: route.tool.name, content: text };
    },
  };
}

export async function testMcpServer(server, fetchImpl, signal) {
  const connection = await openServer(server, fetchImpl, signal);
  const tools = await connection.listTools();
  return tools.map((tool) => ({
    name: tool.name,
    description: String(tool.description || '').slice(0, 300),
  }));
}
