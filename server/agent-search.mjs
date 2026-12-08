import { normalizeWebPreference, normalizeWebSettings, WebSearchError } from '../shared/web-search.js';
import { ApiError } from './providers.mjs';
import { executeWebTool } from './web-search.mjs';

export function agentSearchSettings(value, linked) {
  try { return linked ? normalizeWebPreference(value) : normalizeWebSettings(value); }
  catch (error) {
    if (error instanceof WebSearchError) throw new ApiError(error.message, error.status);
    throw error;
  }
}

export async function runAgentSearch(web, name, args, fetchImpl, signal) {
  try { return await executeWebTool(web, name, args, fetchImpl, signal); }
  catch (error) {
    if (error instanceof WebSearchError) {
      if (error.upstreamStatus === 401)
        throw new ApiError(`${web.provider === 'exa' ? 'Exa' : 'Tavily'} rejected the API key (401). Check the key in Web search settings.`, 401);
      throw new ApiError(error.message, error.status);
    }
    throw error;
  }
}

export async function agentSearchResponse(response) {
  const data = await response.json().catch(() => null);
  if (!response.ok || !data)
    throw new ApiError(data?.error || 'Could not use web search for this Agent task.', response.ok ? 502 : response.status);
  return data;
}
