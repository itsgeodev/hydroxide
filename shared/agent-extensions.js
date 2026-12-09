// Shared contracts for Agent extensions: MCP servers and reusable skills.
// Both the local Node agent and the hosted Worker validate the same values.

export const MCP_MASK = '••••••••';
export const MAX_MCP_SERVERS = 8;
export const MAX_MCP_HEADERS = 8;
export const MAX_SKILLS = 40;
export const MAX_SKILL_INSTRUCTIONS = 40_000;

const namePattern = /^[a-z0-9][a-z0-9 _-]{0,39}$/i;

function text(value, label, maximum, { required = true, empty = false } = {}) {
  if (value == null) {
    if (!required) return '';
    throw new Error(`Enter ${label}.`);
  }
  if (typeof value !== 'string') throw new Error(`Enter ${label} as text.`);
  const clean = empty ? value : value.trim();
  if (!required && !clean.trim()) return '';
  if ((!empty && !clean.trim()) || clean.length > maximum)
    throw new Error(`Enter ${label} up to ${maximum.toLocaleString()} characters.`);
  return clean;
}

export function mcpSlug(value) {
  return String(value ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '').slice(0, 24) || 'server';
}

export function mcpToolName(serverId, toolName) {
  const server = mcpSlug(serverId);
  const tool = String(toolName ?? '').replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 48);
  return ('mcp__' + server + '__' + (tool || 'tool')).slice(0, 64);
}

export function isMcpTool(name) {
  return typeof name === 'string' && name.startsWith('mcp__');
}

function normalizeMcpUrl(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error('Enter a valid MCP server URL.');
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.hash)
    throw new Error('Enter an MCP server URL that starts with https:// or http://.');
  const local = ['localhost', '127.0.0.1', '[::1]', '::1'].includes(url.hostname);
  if (url.protocol === 'http:' && !local) throw new Error('Use an https:// URL for a remote MCP server.');
  if (url.pathname === '/' && url.search) throw new Error('Enter the full MCP server URL with a path.');
  return url.toString();
}

function normalizeHeaders(value) {
  if (value == null) return [];
  if (!Array.isArray(value) || value.length > MAX_MCP_HEADERS)
    throw new Error(`Provide up to ${MAX_MCP_HEADERS} MCP headers.`);
  const seen = new Set();
  return value.map((header) => {
    const name = text(header?.name, 'a header name', 80).replace(/:$/, '');
    if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(name) || /^(host|content-length|connection)$/i.test(name))
      throw new Error('Enter a valid MCP header name.');
    if (seen.has(name.toLowerCase())) throw new Error('Use each MCP header name once.');
    seen.add(name.toLowerCase());
    const value = text(header?.value, 'a header value', 4000, { required: false });
    return { name, value, hasValue: Boolean(value) || header?.hasValue === true };
  });
}

export function normalizeMcpServers(value) {
  if (value == null) return [];
  if (!Array.isArray(value) || value.length > MAX_MCP_SERVERS)
    throw new Error(`Provide up to ${MAX_MCP_SERVERS} MCP servers.`);
  const ids = new Set();
  return value.map((server) => {
    const name = text(server?.name, 'an MCP server name', 40);
    if (!namePattern.test(name)) throw new Error('Use letters, numbers, spaces, or dashes in an MCP server name.');
    let id = typeof server.id === 'string' && /^[a-z0-9_-]{1,40}$/i.test(server.id)
      ? server.id.toLowerCase() : mcpSlug(name);
    while (ids.has(id)) id += '_';
    ids.add(id);
    return {
      id,
      name,
      url: normalizeMcpUrl(text(server?.url, 'an MCP server URL', 2000)),
      headers: normalizeHeaders(server?.headers),
      enabled: server?.enabled !== false,
    };
  });
}

export function maskMcpServers(servers) {
  return servers.map((server) => ({
    ...server,
    headers: server.headers.map((header) => ({
      ...header,
      value: header.value || header.hasValue ? MCP_MASK : '',
      configured: Boolean(header.value || header.hasValue),
      hasValue: Boolean(header.value || header.hasValue),
    })),
  }));
}

// Keep stored credentials when the settings screen sends its masked value back.
export function mergeMcpSecrets(next, previous) {
  const old = new Map(previous.map((server) => [server.id, server]));
  return next.map((server) => {
    const before = old.get(server.id);
    if (!before) return server;
    return {
      ...server,
      headers: server.headers.map((header) => {
        if (header.value && header.value !== MCP_MASK)
          return { name: header.name, value: header.value, hasValue: true };
        const saved = before.headers.find((item) => item.name.toLowerCase() === header.name.toLowerCase());
        const value = saved?.value || '';
        return { name: header.name, value, hasValue: Boolean(value) };
      }),
    };
  });
}

export function normalizeSkills(value) {
  if (value == null) return [];
  if (!Array.isArray(value) || value.length > MAX_SKILLS)
    throw new Error(`Provide up to ${MAX_SKILLS} skills.`);
  const seen = new Set();
  return value.map((skill) => {
    const name = text(skill?.name, 'a skill name', 60);
    const key = name.toLowerCase();
    if (seen.has(key)) throw new Error('Use each skill name once.');
    seen.add(key);
    return {
      id: typeof skill.id === 'string' && /^[a-z0-9_-]{1,60}$/i.test(skill.id)
        ? skill.id : 'sk_' + crypto.randomUUID().replaceAll('-', ''),
      name,
      description: text(skill?.description, 'a skill description', 300, { required: false }),
      instructions: text(skill?.instructions, 'skill instructions', MAX_SKILL_INSTRUCTIONS, { empty: true }),
      enabled: skill?.enabled !== false,
    };
  });
}

export function normalizeAgentExtensions(value) {
  return {
    skills: normalizeSkills(value?.skills),
    mcp: normalizeMcpServers(value?.mcp),
  };
}

export function skillSummary(skills) {
  return skills.filter((skill) => skill.enabled !== false && skill.instructions.trim())
    .map((skill) => `- ${skill.name}${skill.description ? ': ' + skill.description : ''}`);
}
