/**
 * Curated OAuth MCP Connector Directory (Slack, Notion, GitHub, Linear).
 * Pure runtime-agnostic catalog, OAuth URL builder helpers, and directory status
 * normalizers shared across Express, browser UI, and unit tests.
 */
import { isPrivateOrLocalHostname } from '../security/primitives.js';
export const CURATED_EXECUTION_MODES = ['hybrid', 'remote_mcp', 'builtin_api'];
export const CURATED_MCP_DIRECTORY = [
    {
        providerId: 'slack',
        connectorId: 'curated-slack',
        name: 'Slack',
        tagline: 'Channels, threads, message search, and team replies',
        authorizeUrl: 'https://slack.com/oauth/v2/authorize',
        tokenUrl: 'https://slack.com/api/oauth.v2.access',
        tokenAuthMethod: 'form',
        clientIdEnv: 'SLACK_CLIENT_ID',
        clientSecretEnv: 'SLACK_CLIENT_SECRET',
        scopes: [
            'channels:read',
            'groups:read',
            'im:read',
            'channels:history',
            'search:read',
            'users:read',
            'chat:write',
        ],
        scopeSeparator: ',',
        extraAuthorizeParams: {},
        remoteMcpUrl: '',
        defaultExecutionMode: 'builtin_api',
        supportsCustomRemoteUrl: true,
        tokenHint: 'Bot User OAuth Token (xoxb-...) or User Token (xoxp-...)',
        developerPortalUrl: 'https://api.slack.com/apps',
        standingRuleNote: 'Reads auto-run; posting messages is HITL-gated and hard-blocked from Standing Rules.',
        tools: [
            {
                name: 'slack_list_channels',
                description: 'List accessible Slack channels (public and private) with IDs, names, topics, and member counts.',
                annotations: { readOnlyHint: true },
                inputSchema: {
                    type: 'object',
                    properties: {
                        types: { type: 'string', description: 'Comma-separated types (default public_channel,private_channel)' },
                        limit: { type: 'integer', description: 'Maximum channels to return (default 30)' },
                    },
                },
            },
            {
                name: 'slack_read_channel_history',
                description: 'Read recent messages from a Slack channel by channel ID.',
                annotations: { readOnlyHint: true },
                inputSchema: {
                    type: 'object',
                    properties: {
                        channel: { type: 'string', description: 'Slack channel ID (e.g. C01234567)' },
                        limit: { type: 'integer', description: 'Number of messages to read (default 20)' },
                    },
                    required: ['channel'],
                },
            },
            {
                name: 'slack_search_messages',
                description: 'Search Slack messages across channels using a keyword query.',
                annotations: { readOnlyHint: true },
                inputSchema: {
                    type: 'object',
                    properties: {
                        query: { type: 'string', description: 'Search query string' },
                        count: { type: 'integer', description: 'Max matching messages (default 15)' },
                    },
                    required: ['query'],
                },
            },
            {
                name: 'slack_get_user_info',
                description: 'Fetch a Slack workspace member profile by user ID.',
                annotations: { readOnlyHint: true },
                inputSchema: {
                    type: 'object',
                    properties: {
                        user: { type: 'string', description: 'Slack user ID (e.g. U01234567)' },
                    },
                    required: ['user'],
                },
            },
            {
                name: 'slack_post_message',
                description: 'Post a message or threaded reply into a Slack channel (requires explicit HITL approval).',
                annotations: { readOnlyHint: false, destructiveHint: false },
                inputSchema: {
                    type: 'object',
                    properties: {
                        channel: { type: 'string', description: 'Target Slack channel ID' },
                        text: { type: 'string', description: 'Message text to post' },
                        thread_ts: { type: 'string', description: 'Optional parent thread timestamp for replies' },
                    },
                    required: ['channel', 'text'],
                },
            },
        ],
        resources: [
            {
                uri: 'slack://channels',
                name: 'Slack Workspace Channels',
                description: 'Active channels accessible to the connected Slack workspace token.',
                mimeType: 'text/markdown',
            },
        ],
    },
    {
        providerId: 'notion',
        connectorId: 'curated-notion',
        name: 'Notion',
        tagline: 'Workspace search, pages, databases, and structured notes',
        authorizeUrl: 'https://api.notion.com/v1/oauth/authorize',
        tokenUrl: 'https://api.notion.com/v1/oauth/token',
        tokenAuthMethod: 'basic',
        clientIdEnv: 'NOTION_CLIENT_ID',
        clientSecretEnv: 'NOTION_CLIENT_SECRET',
        scopes: [],
        scopeSeparator: ' ',
        extraAuthorizeParams: { owner: 'user' },
        remoteMcpUrl: 'https://mcp.notion.com/mcp',
        defaultExecutionMode: 'hybrid',
        supportsCustomRemoteUrl: true,
        tokenHint: 'Internal Integration Secret (ntn_... or secret_...)',
        developerPortalUrl: 'https://www.notion.so/profile/integrations',
        standingRuleNote: 'Reads auto-run; page/block writes ask or promote scoped by database_id or page_id.',
        tools: [
            {
                name: 'notion_search',
                description: 'Search Notion pages and databases by title or keyword.',
                annotations: { readOnlyHint: true },
                inputSchema: {
                    type: 'object',
                    properties: {
                        query: { type: 'string', description: 'Search text' },
                        filter_type: { type: 'string', enum: ['page', 'database'], description: 'Optional object type filter' },
                        page_size: { type: 'integer', description: 'Max results (default 15)' },
                    },
                },
            },
            {
                name: 'notion_read_page',
                description: 'Read a Notion page metadata and top-level block text content.',
                annotations: { readOnlyHint: true },
                inputSchema: {
                    type: 'object',
                    properties: {
                        page_id: { type: 'string', description: 'Notion page ID' },
                    },
                    required: ['page_id'],
                },
            },
            {
                name: 'notion_query_database',
                description: 'Query rows inside a Notion database.',
                annotations: { readOnlyHint: true },
                inputSchema: {
                    type: 'object',
                    properties: {
                        database_id: { type: 'string', description: 'Notion database ID' },
                        page_size: { type: 'integer', description: 'Max rows to return (default 20)' },
                    },
                    required: ['database_id'],
                },
            },
            {
                name: 'notion_create_page',
                description: 'Create a new page inside a Notion database or parent page.',
                annotations: { readOnlyHint: false, destructiveHint: false },
                inputSchema: {
                    type: 'object',
                    properties: {
                        database_id: { type: 'string', description: 'Parent database ID (if creating a database row)' },
                        parent_page_id: { type: 'string', description: 'Parent page ID (if creating a child page)' },
                        title: { type: 'string', description: 'Page title' },
                        content: { type: 'string', description: 'Markdown or plain text paragraph content' },
                    },
                    required: ['title'],
                },
            },
            {
                name: 'notion_append_blocks',
                description: 'Append paragraph text blocks to an existing Notion page.',
                annotations: { readOnlyHint: false, destructiveHint: false },
                inputSchema: {
                    type: 'object',
                    properties: {
                        page_id: { type: 'string', description: 'Target Notion page ID' },
                        text: { type: 'string', description: 'Paragraph text to append' },
                    },
                    required: ['page_id', 'text'],
                },
            },
        ],
        resources: [
            {
                uri: 'notion://recent-pages',
                name: 'Notion Recent Pages',
                description: 'Recently updated Notion pages and databases visible to the integration.',
                mimeType: 'text/markdown',
            },
        ],
    },
    {
        providerId: 'github',
        connectorId: 'curated-github',
        name: 'GitHub',
        tagline: 'Repositories, code search, issues, pull requests, and reviews',
        authorizeUrl: 'https://github.com/login/oauth/authorize',
        tokenUrl: 'https://github.com/login/oauth/access_token',
        tokenAuthMethod: 'form',
        clientIdEnv: 'GITHUB_CLIENT_ID',
        clientSecretEnv: 'GITHUB_CLIENT_SECRET',
        scopes: ['read:user', 'repo', 'read:org'],
        scopeSeparator: ' ',
        extraAuthorizeParams: {},
        remoteMcpUrl: 'https://api.githubcopilot.com/mcp/',
        defaultExecutionMode: 'hybrid',
        supportsCustomRemoteUrl: true,
        tokenHint: 'Personal Access Token (ghp_... or github_pat_...)',
        developerPortalUrl: 'https://github.com/settings/developers',
        standingRuleNote: 'Reads auto-run; issue/PR writes ask or promote scoped to a specific repo.',
        tools: [
            {
                name: 'github_search_repos_and_issues',
                description: 'Search GitHub repositories or issues using GitHub search syntax.',
                annotations: { readOnlyHint: true },
                inputSchema: {
                    type: 'object',
                    properties: {
                        query: { type: 'string', description: 'Search query (e.g. "is:open label:bug org:acme")' },
                        kind: { type: 'string', enum: ['issues', 'repositories'], description: 'Search target (default issues)' },
                        per_page: { type: 'integer', description: 'Max items (default 15)' },
                    },
                    required: ['query'],
                },
            },
            {
                name: 'github_list_repo_issues',
                description: 'List open or closed issues and pull requests in a repository.',
                annotations: { readOnlyHint: true },
                inputSchema: {
                    type: 'object',
                    properties: {
                        repo: { type: 'string', description: 'Repository in owner/name format' },
                        state: { type: 'string', enum: ['open', 'closed', 'all'], description: 'Issue state (default open)' },
                        per_page: { type: 'integer', description: 'Max items (default 20)' },
                    },
                    required: ['repo'],
                },
            },
            {
                name: 'github_read_issue_or_pr',
                description: 'Read full details and recent comments for a GitHub issue or pull request.',
                annotations: { readOnlyHint: true },
                inputSchema: {
                    type: 'object',
                    properties: {
                        repo: { type: 'string', description: 'Repository in owner/name format' },
                        issue_number: { type: 'integer', description: 'Issue or pull request number' },
                    },
                    required: ['repo', 'issue_number'],
                },
            },
            {
                name: 'github_read_file',
                description: 'Read a text file from a GitHub repository at the default or specified ref.',
                annotations: { readOnlyHint: true },
                inputSchema: {
                    type: 'object',
                    properties: {
                        repo: { type: 'string', description: 'Repository in owner/name format' },
                        path: { type: 'string', description: 'File path inside repository' },
                        ref: { type: 'string', description: 'Optional branch, tag, or commit SHA' },
                    },
                    required: ['repo', 'path'],
                },
            },
            {
                name: 'github_create_issue',
                description: 'Create a new issue in a GitHub repository.',
                annotations: { readOnlyHint: false, destructiveHint: false },
                inputSchema: {
                    type: 'object',
                    properties: {
                        repo: { type: 'string', description: 'Repository in owner/name format' },
                        title: { type: 'string', description: 'Issue title' },
                        body: { type: 'string', description: 'Issue markdown body' },
                    },
                    required: ['repo', 'title'],
                },
            },
            {
                name: 'github_add_issue_comment',
                description: 'Post a comment on an existing GitHub issue or pull request.',
                annotations: { readOnlyHint: false, destructiveHint: false },
                inputSchema: {
                    type: 'object',
                    properties: {
                        repo: { type: 'string', description: 'Repository in owner/name format' },
                        issue_number: { type: 'integer', description: 'Issue or pull request number' },
                        body: { type: 'string', description: 'Comment markdown body' },
                    },
                    required: ['repo', 'issue_number', 'body'],
                },
            },
        ],
        resources: [
            {
                uri: 'github://viewer',
                name: 'GitHub Account & Repos',
                description: 'Authenticated GitHub profile and recent repositories.',
                mimeType: 'text/markdown',
            },
        ],
    },
    {
        providerId: 'linear',
        connectorId: 'curated-linear',
        name: 'Linear',
        tagline: 'Teams, triage queues, issues, cycles, and status updates',
        authorizeUrl: 'https://linear.app/oauth/authorize',
        tokenUrl: 'https://api.linear.app/oauth/token',
        tokenAuthMethod: 'form',
        clientIdEnv: 'LINEAR_CLIENT_ID',
        clientSecretEnv: 'LINEAR_CLIENT_SECRET',
        scopes: ['read', 'write', 'issues:create', 'comments:create'],
        scopeSeparator: ',',
        extraAuthorizeParams: {},
        remoteMcpUrl: 'https://mcp.linear.app/mcp',
        defaultExecutionMode: 'hybrid',
        supportsCustomRemoteUrl: true,
        tokenHint: 'Personal API Key (lin_api_...)',
        developerPortalUrl: 'https://linear.app/settings/api',
        standingRuleNote: 'Reads auto-run; issue creates/updates ask or promote scoped by team_id or issue_id.',
        tools: [
            {
                name: 'linear_list_teams',
                description: 'List Linear teams and their workflow states.',
                annotations: { readOnlyHint: true },
                inputSchema: {
                    type: 'object',
                    properties: {
                        first: { type: 'integer', description: 'Max teams to fetch (default 25)' },
                    },
                },
            },
            {
                name: 'linear_search_issues',
                description: 'Search Linear issues by text query and optional team key.',
                annotations: { readOnlyHint: true },
                inputSchema: {
                    type: 'object',
                    properties: {
                        query: { type: 'string', description: 'Search text across issue titles and descriptions' },
                        first: { type: 'integer', description: 'Max issues to return (default 15)' },
                    },
                    required: ['query'],
                },
            },
            {
                name: 'linear_read_issue',
                description: 'Read full Linear issue details, status, assignee, and comments by ID or identifier (e.g. ENG-42).',
                annotations: { readOnlyHint: true },
                inputSchema: {
                    type: 'object',
                    properties: {
                        issue_id: { type: 'string', description: 'Linear issue UUID or identifier (e.g. ENG-42)' },
                    },
                    required: ['issue_id'],
                },
            },
            {
                name: 'linear_create_issue',
                description: 'Create a new Linear issue in a team.',
                annotations: { readOnlyHint: false, destructiveHint: false },
                inputSchema: {
                    type: 'object',
                    properties: {
                        team_id: { type: 'string', description: 'Target Linear team UUID' },
                        title: { type: 'string', description: 'Issue title' },
                        description: { type: 'string', description: 'Markdown issue description' },
                        priority: { type: 'integer', description: 'Priority 0 (none) to 4 (low) or 1 (urgent)' },
                    },
                    required: ['team_id', 'title'],
                },
            },
            {
                name: 'linear_update_issue_state',
                description: 'Update the workflow state of an existing Linear issue.',
                annotations: { readOnlyHint: false, destructiveHint: false },
                inputSchema: {
                    type: 'object',
                    properties: {
                        issue_id: { type: 'string', description: 'Linear issue UUID' },
                        state_id: { type: 'string', description: 'Target workflow state UUID' },
                    },
                    required: ['issue_id', 'state_id'],
                },
            },
            {
                name: 'linear_add_issue_comment',
                description: 'Add a comment to a Linear issue.',
                annotations: { readOnlyHint: false, destructiveHint: false },
                inputSchema: {
                    type: 'object',
                    properties: {
                        issue_id: { type: 'string', description: 'Linear issue UUID' },
                        body: { type: 'string', description: 'Comment markdown body' },
                    },
                    required: ['issue_id', 'body'],
                },
            },
        ],
        resources: [
            {
                uri: 'linear://teams',
                name: 'Linear Teams & Active Issues',
                description: 'Linear teams, workflow states, and recently updated issues.',
                mimeType: 'text/markdown',
            },
        ],
    },
];
const CURATED_BY_PROVIDER = new Map(CURATED_MCP_DIRECTORY.map(item => [item.providerId, item]));
const CURATED_BY_CONNECTOR_ID = new Map(CURATED_MCP_DIRECTORY.map(item => [item.connectorId, item]));
export function listCuratedDirectorySpecs() {
    return CURATED_MCP_DIRECTORY.map(spec => typeof structuredClone === 'function' ? structuredClone(spec) : JSON.parse(JSON.stringify(spec)));
}
export function getCuratedDirectorySpec(providerOrConnectorId = '') {
    const key = String(providerOrConnectorId || '').trim().toLowerCase();
    if (!key)
        return null;
    return CURATED_BY_PROVIDER.get(key) || CURATED_BY_CONNECTOR_ID.get(key) || null;
}
export function buildCuratedConnectorId(providerId = '') {
    const spec = getCuratedDirectorySpec(providerId);
    return spec ? spec.connectorId : '';
}
export function parseCuratedProviderIdFromConnectorId(connectorId = '') {
    const spec = CURATED_BY_CONNECTOR_ID.get(String(connectorId || '').trim().toLowerCase());
    return spec ? spec.providerId : '';
}
export function normalizeCuratedExecutionMode(rawMode = '', providerId = '') {
    const clean = String(rawMode || '').trim().toLowerCase();
    const spec = getCuratedDirectorySpec(providerId);
    if (CURATED_EXECUTION_MODES.includes(clean)) {
        if (clean === 'remote_mcp' && spec && !spec.remoteMcpUrl) {
            return 'builtin_api';
        }
        return clean;
    }
    return spec?.defaultExecutionMode || 'hybrid';
}
export function getCuratedProviderEnvStatus(providerId = '', env = {}) {
    const spec = getCuratedDirectorySpec(providerId);
    if (!spec) {
        return {
            oauthConfigured: false,
            hasClientId: false,
            hasClientSecret: false,
            clientIdEnv: '',
            clientSecretEnv: '',
        };
    }
    const sourceEnv = env && typeof env === 'object' ? env : {};
    const clientId = String(sourceEnv[spec.clientIdEnv] || '').trim();
    const clientSecret = String(sourceEnv[spec.clientSecretEnv] || '').trim();
    return {
        oauthConfigured: Boolean(clientId && clientSecret),
        hasClientId: Boolean(clientId),
        hasClientSecret: Boolean(clientSecret),
        clientIdEnv: spec.clientIdEnv,
        clientSecretEnv: spec.clientSecretEnv,
    };
}
function validateOAuthRedirectUri(rawRedirectUri = '') {
    const trimmed = String(rawRedirectUri || '').trim();
    if (!trimmed)
        return { ok: false, error: 'redirectUri is required.' };
    let u;
    try {
        u = new URL(trimmed);
    }
    catch {
        return { ok: false, error: 'redirectUri must be a valid URL.' };
    }
    if (u.username || u.password) {
        return { ok: false, error: 'redirectUri must not contain credentials.' };
    }
    const h = u.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    const isLoopback = h === 'localhost' || h === '127.0.0.1' || h === '::1';
    if (u.protocol === 'https:' || (u.protocol === 'http:' && isLoopback)) {
        return { ok: true, url: u.toString() };
    }
    return { ok: false, error: 'redirectUri must use https:// (or http://localhost for local development).' };
}
export function buildProviderAuthorizeUrl(spec, { clientId = '', redirectUri = '', state = '' } = {}) {
    if (!spec || !spec.authorizeUrl)
        throw new Error('Unknown curated OAuth provider.');
    if (!clientId)
        throw new Error(`${spec.clientIdEnv} is not configured.`);
    if (!redirectUri)
        throw new Error('redirectUri is required.');
    if (!state)
        throw new Error('state is required.');
    const authCheck = validateRemoteOAuthUrl(String(spec.authorizeUrl), { allowLocalhost: false });
    if (!authCheck.ok || !authCheck.url) {
        throw new Error(`Invalid provider authorizeUrl: ${authCheck.error || 'disallowed URL'}`);
    }
    const redirectCheck = validateOAuthRedirectUri(String(redirectUri));
    if (!redirectCheck.ok || !redirectCheck.url) {
        throw new Error(redirectCheck.error || 'Invalid redirectUri.');
    }
    const baseUrl = new URL(authCheck.url);
    baseUrl.searchParams.set('client_id', String(clientId));
    baseUrl.searchParams.set('redirect_uri', redirectCheck.url);
    baseUrl.searchParams.set('response_type', 'code');
    baseUrl.searchParams.set('state', String(state));
    if (Array.isArray(spec.scopes) && spec.scopes.length > 0) {
        baseUrl.searchParams.set('scope', spec.scopes.join(spec.scopeSeparator || ' '));
    }
    if (spec.extraAuthorizeParams && typeof spec.extraAuthorizeParams === 'object') {
        const reserved = new Set([
            'client_id',
            'redirect_uri',
            'response_type',
            'state',
            'code_challenge',
            'code_challenge_method',
            'scope',
        ]);
        for (const [k, v] of Object.entries(spec.extraAuthorizeParams)) {
            if (reserved.has(String(k).trim().toLowerCase()))
                continue;
            if (v !== undefined && v !== null && String(v) !== '') {
                baseUrl.searchParams.set(k, String(v));
            }
        }
    }
    return baseUrl.toString();
}
export function normalizeCuratedTokenInput(providerId = '', body = {}) {
    const spec = getCuratedDirectorySpec(providerId);
    if (!spec) {
        return { ok: false, error: `Unknown curated provider "${providerId}".` };
    }
    const raw = body && typeof body === 'object' ? body : {};
    const token = String(raw.token || raw.accessToken || raw.authToken || '').trim();
    if (!token || token.length < 8) {
        return { ok: false, error: `Enter a valid ${spec.name} access token or integration secret.` };
    }
    if (/[\r\n]/.test(token)) {
        return { ok: false, error: 'Token cannot contain line breaks.' };
    }
    const executionMode = normalizeCuratedExecutionMode(raw.executionMode, spec.providerId);
    let customEndpoint = String(raw.customEndpoint || '').trim();
    if (customEndpoint) {
        const endpointCheck = validateRemoteOAuthUrl(customEndpoint, { allowLocalhost: false });
        if (!endpointCheck.ok || !endpointCheck.url) {
            return { ok: false, error: endpointCheck.error || 'Custom remote MCP URL is invalid.' };
        }
        customEndpoint = endpointCheck.url;
    }
    const writePolicy = raw.writePolicy === 'deny' ? 'deny' : 'ask';
    const enabledRoles = Array.isArray(raw.enabledRoles)
        ? raw.enabledRoles.filter((r) => r === 'coordinator' || r === 'worker')
        : ['coordinator', 'worker'];
    if (Array.isArray(raw.enabledRoles) && enabledRoles.length === 0) {
        return { ok: false, error: 'Select at least one enabled role (coordinator or worker).' };
    }
    return {
        ok: true,
        providerId: spec.providerId,
        token: token.slice(0, 2048),
        executionMode,
        customEndpoint,
        writePolicy,
        enabledRoles,
    };
}
export function buildCuratedDirectoryStatusList({ connectors = [], env = {}, appUrl = '', } = {}) {
    const activeById = new Map();
    for (const conn of Array.isArray(connectors) ? connectors : []) {
        if (!conn || !conn.id)
            continue;
        activeById.set(String(conn.id).toLowerCase(), conn);
        if (conn.providerId) {
            activeById.set(`curated-${String(conn.providerId).toLowerCase()}`, conn);
        }
    }
    const cleanAppUrl = String(appUrl || '').replace(/\/+$/, '');
    const callbackUrl = cleanAppUrl ? `${cleanAppUrl}/auth/callback` : '/auth/callback';
    return CURATED_MCP_DIRECTORY.map(spec => {
        const envStatus = getCuratedProviderEnvStatus(spec.providerId, env);
        const conn = activeById.get(spec.connectorId) || null;
        const connected = Boolean(conn && conn.hasAuth);
        return {
            providerId: spec.providerId,
            connectorId: spec.connectorId,
            name: spec.name,
            tagline: spec.tagline,
            developerPortalUrl: spec.developerPortalUrl,
            tokenHint: spec.tokenHint,
            standingRuleNote: spec.standingRuleNote,
            remoteMcpUrl: spec.remoteMcpUrl,
            supportsCustomRemoteUrl: Boolean(spec.supportsCustomRemoteUrl),
            defaultExecutionMode: spec.defaultExecutionMode,
            scopes: [...spec.scopes],
            toolCount: spec.tools.length,
            readToolCount: spec.tools.filter(t => t.annotations?.readOnlyHint === true).length,
            writeToolCount: spec.tools.filter(t => t.annotations?.readOnlyHint !== true).length,
            oauthConfigured: envStatus.oauthConfigured,
            clientIdEnv: envStatus.clientIdEnv,
            clientSecretEnv: envStatus.clientSecretEnv,
            callbackUrl,
            connected,
            enabled: conn ? conn.enabled !== false : false,
            status: conn ? String(conn.status || 'connected') : (envStatus.oauthConfigured ? 'oauth_ready' : 'token_fallback'),
            authMethod: conn ? String(conn.authMethod || 'token') : '',
            executionMode: conn ? String(conn.executionMode || spec.defaultExecutionMode) : spec.defaultExecutionMode,
            activeBackend: conn ? String(conn.activeBackend || '') : '',
            accountMeta: conn?.accountMeta || null,
            lastSyncedAt: conn?.lastSyncedAt || '',
            lastError: conn?.lastError || '',
        };
    });
}
// ============================================================================
// Consolidated from src/research/mcp/mcp-oauth-dcr.ts
// ============================================================================
/**
 * Remote MCP OAuth 2.1 + PKCE + RFC 9728 / RFC 8414 / RFC 7591 DCR / CIMD Helpers
 * & Plug-and-Play Marketplace + Official MCP Registry (server.json) Normalizers.
 * Pure runtime-agnostic ESM (browser + Worker + Node).
 */
export const MCP_REGISTRY_DEFAULT_URL = 'https://registry.modelcontextprotocol.io/v0/servers';
export const MCP_ARXIV_SCALE_REFERENCES = [
    { id: 'arXiv:2612.22756', short: 'ToolDerive / EGCA (Dec 2026)', role: 'Backward prerequisite matching on unmet params' },
    { id: 'arXiv:2611.41880', short: 'Stateless MCP Transitions (Nov 2026)', role: 'Stateless-first with 2025-03-26 fallback' },
    { id: 'arXiv:2610.05319', short: 'MCPacific (Oct 2026)', role: 'Hierarchical functional category taxonomy' },
    { id: 'arXiv:2604.21816', short: 'Tool Attention (Apr 2026)', role: 'ISO gating & lazy schema loading (~95% savings)' },
    { id: 'arXiv:2601.08276', short: 'ToolACE-MCP (Jan 2026)', role: 'History-aware transition routing priors' },
    { id: 'arXiv:2506.01056', short: 'MCP-Zero (Jun 2025)', role: 'Active discovery + coarse-to-fine server-then-tool routing' },
    { id: 'arXiv:2505.06416', short: 'ScaleMCP (May 2025)', role: 'Auto-syncing dynamic connector index' },
    { id: 'arXiv:2505.03275', short: 'RAG-MCP (May 2025)', role: 'Semantic top-K tool retrieval prior to prompt injection' },
];
export const MCP_MARKETPLACE_CATEGORIES = [
    { id: 'all', label: 'All' },
    { id: 'dev_code', label: 'Dev & Code' },
    { id: 'cloud', label: 'Cloud & Data' },
    { id: 'knowledge', label: 'Knowledge' },
    { id: 'communication', label: 'Communication' },
    { id: 'design', label: 'Design' },
];
export const MCP_MARKETPLACE_CATALOG = [
    {
        providerId: 'slack',
        connectorId: 'curated-slack',
        name: 'Slack',
        tagline: 'Channels, threads, message search, and team replies',
        category: 'communication',
        curated: true,
        endpoint: '',
        oauthMode: 'curated',
        oauth21Ready: false,
        supportsDcr: false,
    },
    {
        providerId: 'notion',
        connectorId: 'curated-notion',
        name: 'Notion',
        tagline: 'Workspace search, pages, databases, and structured notes',
        category: 'knowledge',
        curated: true,
        endpoint: 'https://mcp.notion.com/mcp',
        oauthMode: 'oauth21_dcr',
        oauth21Ready: true,
        supportsDcr: true,
    },
    {
        providerId: 'github',
        connectorId: 'curated-github',
        name: 'GitHub',
        tagline: 'Repositories, code search, issues, pull requests, and reviews',
        category: 'dev_code',
        curated: true,
        endpoint: 'https://api.githubcopilot.com/mcp/',
        oauthMode: 'curated',
        oauth21Ready: true,
        supportsDcr: false,
    },
    {
        providerId: 'linear',
        connectorId: 'curated-linear',
        name: 'Linear',
        tagline: 'Teams, triage queues, issues, cycles, and status updates',
        category: 'dev_code',
        curated: true,
        endpoint: 'https://mcp.linear.app/mcp',
        oauthMode: 'oauth21_dcr',
        oauth21Ready: true,
        supportsDcr: true,
    },
    {
        providerId: 'atlassian',
        connectorId: 'remote-atlassian',
        name: 'Atlassian',
        tagline: 'Jira issues, sprints, Confluence spaces, and project docs',
        category: 'dev_code',
        curated: false,
        endpoint: 'https://mcp.atlassian.com/v1/sse',
        oauthMode: 'oauth21_dcr',
        oauth21Ready: true,
        supportsDcr: true,
    },
    {
        providerId: 'cloudflare',
        connectorId: 'remote-cloudflare',
        name: 'Cloudflare',
        tagline: 'Workers, KV, D1, R2 buckets, and edge deployment diagnostics',
        category: 'cloud',
        curated: false,
        endpoint: 'https://bindings.mcp.cloudflare.com/mcp',
        oauthMode: 'oauth21_dcr',
        oauth21Ready: true,
        supportsDcr: true,
    },
    {
        providerId: 'neon',
        connectorId: 'remote-neon',
        name: 'Neon Postgres',
        tagline: 'Serverless Postgres branches, SQL inspection, and schema diffs',
        category: 'cloud',
        curated: false,
        endpoint: 'https://mcp.neon.tech/mcp',
        oauthMode: 'oauth21_dcr',
        oauth21Ready: true,
        supportsDcr: true,
    },
    {
        providerId: 'supabase',
        connectorId: 'remote-supabase',
        name: 'Supabase',
        tagline: 'SQL databases, project tables, auth logs, and edge functions',
        category: 'cloud',
        curated: false,
        endpoint: 'https://mcp.supabase.com/mcp',
        oauthMode: 'oauth21_dcr',
        oauth21Ready: true,
        supportsDcr: true,
    },
    {
        providerId: 'vercel',
        connectorId: 'remote-vercel',
        name: 'Vercel',
        tagline: 'Deployments, build logs, preview URLs, and project domains',
        category: 'cloud',
        curated: false,
        endpoint: 'https://mcp.vercel.com',
        oauthMode: 'oauth21_dcr',
        oauth21Ready: true,
        supportsDcr: true,
    },
    {
        providerId: 'stripe',
        connectorId: 'remote-stripe',
        name: 'Stripe',
        tagline: 'Billing records, invoices, products, and test webhooks',
        category: 'cloud',
        curated: false,
        endpoint: 'https://mcp.stripe.com',
        oauthMode: 'oauth21_dcr',
        oauth21Ready: true,
        supportsDcr: true,
    },
    {
        providerId: 'sentry',
        connectorId: 'remote-sentry',
        name: 'Sentry',
        tagline: 'Production stack traces, error triage, and release regressions',
        category: 'dev_code',
        curated: false,
        endpoint: 'https://mcp.sentry.dev/mcp',
        oauthMode: 'oauth21_dcr',
        oauth21Ready: true,
        supportsDcr: true,
    },
    {
        providerId: 'posthog',
        connectorId: 'remote-posthog',
        name: 'PostHog',
        tagline: 'Product analytics, funnels, feature flags, and session insights',
        category: 'cloud',
        curated: false,
        endpoint: 'https://mcp.posthog.com/mcp',
        oauthMode: 'oauth21_dcr',
        oauth21Ready: true,
        supportsDcr: true,
    },
    {
        providerId: 'figma',
        connectorId: 'remote-figma',
        name: 'Figma',
        tagline: 'Design frames, variables, tokens, and component specs',
        category: 'design',
        curated: false,
        endpoint: 'https://mcp.figma.com/mcp',
        oauthMode: 'oauth21_dcr',
        oauth21Ready: true,
        supportsDcr: true,
    },
    {
        providerId: 'context7',
        connectorId: 'remote-context7',
        name: 'Context7 Docs',
        tagline: 'Up-to-date framework & library documentation lookup',
        category: 'knowledge',
        curated: false,
        endpoint: 'https://mcp.context7.com/mcp',
        oauthMode: 'public',
        oauth21Ready: false,
        supportsDcr: false,
    },
    {
        providerId: 'deepwiki',
        connectorId: 'remote-deepwiki',
        name: 'DeepWiki',
        tagline: 'Repository architecture summaries and codebase Q&A',
        category: 'knowledge',
        curated: false,
        endpoint: 'https://mcp.deepwiki.com/mcp',
        oauthMode: 'public',
        oauth21Ready: false,
        supportsDcr: false,
    },
    {
        providerId: 'playwright',
        connectorId: 'stdio-playwright',
        name: 'Playwright Browser',
        tagline: 'Browser automation, DOM inspection, screenshots, and e2e checks',
        category: 'dev_code',
        curated: false,
        transport: 'stdio',
        endpoint: '',
        command: 'npx',
        args: ['-y', '@playwright/mcp@latest'],
        oauthMode: 'local_stdio',
        oauth21Ready: false,
        supportsDcr: false,
    },
];
const CATEGORY_ALIAS_MAP = {
    dev: 'dev_code',
    dev_repo: 'dev_code',
    'dev_&_code': 'dev_code',
    code: 'dev_code',
    productivity: 'knowledge',
    docs: 'knowledge',
    ai: 'knowledge',
    data_ai: 'cloud',
    data: 'cloud',
    database: 'cloud',
    comms: 'communication',
    chat: 'communication',
};
export function normalizeMarketplaceCategory(rawCategory = 'all') {
    const clean = String(rawCategory || 'all').trim().toLowerCase();
    if (!clean || clean === 'all')
        return 'all';
    if (clean === 'remote_mcp')
        return 'remote_mcp';
    return CATEGORY_ALIAS_MAP[clean] || clean;
}
export function inferMcpacificCategory(text = '') {
    const s = String(text || '').toLowerCase();
    if (/\b(figma|design|sketch|canvas|ui|svg|color|theme|prototype|font)\b/.test(s))
        return 'design';
    if (/\b(slack|discord|mail|gmail|calendar|chat|message|teams|zoom|sms|email|notification)\b/.test(s))
        return 'communication';
    if (/\b(postgres|sql|mysql|redis|mongo|supabase|neon|cloudflare|aws|gcp|azure|vercel|stripe|analytics|posthog|cloud|s3|bucket|billing|db|database)\b/.test(s))
        return 'cloud';
    if (/\b(github|gitlab|linear|jira|atlassian|sentry|playwright|docker|git|code|repo|issue|pr|build|test|debug|ci|cd|terminal)\b/.test(s))
        return 'dev_code';
    return 'knowledge';
}
export function filterMcpMarketplace(catalog = MCP_MARKETPLACE_CATALOG, { query = '', category = 'all' } = {}) {
    const list = Array.isArray(catalog) ? catalog : MCP_MARKETPLACE_CATALOG;
    const q = String(query || '').trim().toLowerCase();
    const cat = normalizeMarketplaceCategory(category);
    return list.filter((item) => {
        if (cat === 'remote_mcp') {
            const hasRemote = Boolean(item?.endpoint && String(item.endpoint).trim());
            if (!hasRemote)
                return false;
        }
        else if (cat && cat !== 'all') {
            if (String(item?.category || '').toLowerCase() !== cat) {
                return false;
            }
        }
        if (!q)
            return true;
        const hay = `${item?.name || ''} ${item?.tagline || ''} ${item?.description || ''} ${item?.providerId || ''} ${item?.registryName || ''} ${item?.category || ''} ${item?.endpoint || ''}`.toLowerCase();
        return hay.includes(q);
    });
}
export function validateRemoteOAuthUrl(rawUrl = '', { allowLocalhost = false } = {}) {
    const trimmed = String(rawUrl || '').trim();
    if (!trimmed)
        return { ok: false, error: 'URL is required.' };
    let u;
    try {
        u = new URL(trimmed);
    }
    catch {
        return { ok: false, error: 'Invalid OAuth or MCP endpoint URL.' };
    }
    const h = u.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    const isLoopback = h === 'localhost' || h === '127.0.0.1' || h === '::1';
    if (u.protocol === 'https:') {
        if (isPrivateOrLocalHostname(h) && !(allowLocalhost && isLoopback)) {
            return { ok: false, error: `Private or metadata host "${u.hostname}" is blocked.` };
        }
    }
    else if (u.protocol === 'http:' && allowLocalhost && isLoopback) {
        // Allowed only when explicitly permitted in local/test harnesses
    }
    else {
        return { ok: false, error: 'Remote OAuth endpoints must use https://.' };
    }
    if (u.username || u.password) {
        return { ok: false, error: 'Credentials inside URL are not permitted.' };
    }
    return {
        ok: true,
        url: u.toString(),
        origin: u.origin,
        hostname: u.hostname,
    };
}
function sanitizeSlug(raw = '', maxLen = 40) {
    return String(raw || '')
        .toLowerCase()
        .replace(/[^a-z0-9_-]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, maxLen);
}
/**
 * Normalize an Official MCP Registry `server.json` record (v0 / v0.1 format: `{ server, _meta }` or direct object)
 * into a 1-click plug-and-play marketplace entry with SSRF-validated endpoints and command extraction.
 */
export function parseMcpRegistryServerEntry(rawEntry = {}, { allowLocalhost = false } = {}) {
    if (!rawEntry || typeof rawEntry !== 'object')
        return null;
    const server = rawEntry.server && typeof rawEntry.server === 'object' ? rawEntry.server : rawEntry;
    const meta = rawEntry._meta && typeof rawEntry._meta === 'object' ? rawEntry._meta : {};
    const registryName = String(server.name || '').trim();
    const displayNameRaw = String(server.title ||
        (registryName.includes('/') ? registryName.split('/').slice(1).join('/') : registryName) ||
        '').trim();
    if (!registryName && !displayNameRaw)
        return null;
    const displayName = displayNameRaw
        .replace(/^mcp[-_]?/i, '')
        .replace(/[-_]+/g, ' ')
        .replace(/\b\w/g, c => c.toUpperCase())
        .trim() || displayNameRaw;
    const description = String(server.description || '').trim().slice(0, 220);
    const version = String(server.version || '').trim().slice(0, 32);
    const remotes = Array.isArray(server.remotes) ? server.remotes : [];
    const packages = Array.isArray(server.packages) ? server.packages : [];
    let chosenEndpoint = '';
    let transport = '';
    let oauthMode = 'public';
    let command = '';
    let args = [];
    for (const r of remotes) {
        if (!r || typeof r !== 'object')
            continue;
        const rType = String(r.type || r.transportType || '').toLowerCase();
        const candidateUrl = String(r.url || '').trim();
        if (!candidateUrl || (rType && !/http|sse/.test(rType)))
            continue;
        const urlCheck = validateRemoteOAuthUrl(candidateUrl, { allowLocalhost });
        if (!urlCheck.ok || !urlCheck.url)
            continue;
        chosenEndpoint = urlCheck.url;
        transport = 'streamable_http';
        const headers = Array.isArray(r.headers) ? r.headers : [];
        const hasAuthHeader = headers.some((h) => /auth|token|key|bearer/i.test(String(h?.name || '')));
        oauthMode = hasAuthHeader ? 'token' : 'oauth21_dcr';
        break;
    }
    if (!chosenEndpoint) {
        for (const p of packages) {
            if (!p || typeof p !== 'object')
                continue;
            const regType = String(p.registryType || p.registry_name || '').toLowerCase();
            const ident = String(p.identifier || p.name || '').trim();
            if (!ident || ident.startsWith('-') || /[;&|`$><\r\n\s]/.test(ident))
                continue;
            if (regType === 'npm') {
                if (!/^(?:@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*(?:@[a-z0-9._+-]+)?$/i.test(ident))
                    continue;
                command = 'npx';
                args = ['-y', ident];
                transport = 'stdio';
                oauthMode = 'local_stdio';
                break;
            }
            if (regType === 'pypi' || regType === 'uv') {
                if (!/^[a-z0-9][a-z0-9._-]*(?:==[a-z0-9._+-]+)?$/i.test(ident))
                    continue;
                command = 'uvx';
                args = [ident];
                transport = 'stdio';
                oauthMode = 'local_stdio';
                break;
            }
        }
    }
    if (!transport)
        return null;
    const slug = sanitizeSlug(registryName || displayName, 36) || 'mcp-server';
    const rawConnectorId = `reg-${slug}`;
    const connectorId = (() => {
        if (rawConnectorId.length <= 28)
            return rawConnectorId;
        const key = `${registryName || displayName}|${chosenEndpoint || command}`;
        let h = 0x811c9dc5;
        for (let i = 0; i < key.length; i += 1) {
            h ^= key.charCodeAt(i);
            h = Math.imul(h, 0x01000193) >>> 0;
        }
        const suffix = h.toString(16).padStart(8, '0').slice(0, 6);
        return `${rawConnectorId.slice(0, 21).replace(/-+$/, '')}-${suffix}`;
    })();
    const category = inferMcpacificCategory(`${registryName} ${displayName} ${description}`);
    const isOfficial = Boolean(meta?.['io.modelcontextprotocol.registry/official']?.status === 'active' ||
        server.repository?.url ||
        remotes.length ||
        packages.length);
    return {
        providerId: slug,
        connectorId,
        registryName,
        name: displayName,
        tagline: description || `${transport === 'streamable_http' ? 'Remote MCP' : 'Local package MCP'} (${registryName})`,
        description,
        version,
        category,
        curated: false,
        source: 'registry',
        isOfficial,
        transport,
        endpoint: chosenEndpoint,
        command,
        args,
        oauthMode,
        oauth21Ready: oauthMode === 'oauth21_dcr',
        supportsDcr: oauthMode === 'oauth21_dcr',
        websiteUrl: (() => {
            const candidate = String(server.websiteUrl || server.repository?.url || '').trim();
            if (!candidate)
                return '';
            const check = validateRemoteOAuthUrl(candidate, { allowLocalhost });
            return check.ok && check.url ? check.url : '';
        })(),
    };
}
export function normalizeMcpRegistrySearchResponse(payload = {}, { query = '', category = 'all', allowLocalhost = false } = {}) {
    const rawList = Array.isArray(payload?.servers)
        ? payload.servers
        : Array.isArray(payload?.items)
            ? payload.items
            : Array.isArray(payload)
                ? payload
                : [];
    const normalized = [];
    const seen = new Set();
    for (const raw of rawList) {
        const parsed = parseMcpRegistryServerEntry(raw, { allowLocalhost });
        if (!parsed)
            continue;
        const dedupeKey = parsed.endpoint ? parsed.endpoint.replace(/\/+$/, '').toLowerCase() : parsed.registryName.toLowerCase();
        if (seen.has(dedupeKey))
            continue;
        seen.add(dedupeKey);
        normalized.push(parsed);
    }
    const filtered = filterMcpMarketplace(normalized, { query, category });
    return {
        items: filtered,
        nextCursor: String(payload?.metadata?.nextCursor || payload?.nextCursor || '').trim(),
    };
}
export function mergeMcpMarketplaceWithRegistry({ catalog = MCP_MARKETPLACE_CATALOG, registryItems = [], connectors = [], query = '', category = 'all', } = {}) {
    const merged = [];
    const seenKeys = new Set();
    const addUnique = (item, defaultSource) => {
        if (!item)
            return;
        const endpointKey = item.endpoint ? String(item.endpoint).replace(/\/+$/, '').toLowerCase() : '';
        const providerKey = String(item.providerId || item.id || '').toLowerCase();
        const regKey = String(item.registryName || '').toLowerCase();
        if ((endpointKey && seenKeys.has(`ep:${endpointKey}`)) || (regKey && seenKeys.has(`reg:${regKey}`)) || (providerKey && seenKeys.has(`pid:${providerKey}`))) {
            return;
        }
        if (endpointKey)
            seenKeys.add(`ep:${endpointKey}`);
        if (regKey)
            seenKeys.add(`reg:${regKey}`);
        if (providerKey)
            seenKeys.add(`pid:${providerKey}`);
        merged.push({ source: defaultSource, ...item });
    };
    for (const item of Array.isArray(catalog) ? catalog : MCP_MARKETPLACE_CATALOG) {
        addUnique(item, item?.curated ? 'curated' : 'marketplace');
    }
    for (const item of Array.isArray(registryItems) ? registryItems : []) {
        addUnique(item, 'registry');
    }
    const byKey = new Map();
    for (const c of Array.isArray(connectors) ? connectors : []) {
        if (!c)
            continue;
        if (c.providerId)
            byKey.set(String(c.providerId).toLowerCase(), c);
        if (c.id)
            byKey.set(String(c.id).toLowerCase(), c);
        if (c.endpoint)
            byKey.set(String(c.endpoint).replace(/\/+$/, '').toLowerCase(), c);
    }
    const filtered = filterMcpMarketplace(merged, { query, category });
    return filtered.map((item) => {
        const conn = byKey.get(String(item.connectorId || '').toLowerCase()) ||
            byKey.get(String(item.id || '').toLowerCase()) ||
            byKey.get(String(item.providerId || '').toLowerCase()) ||
            (item.endpoint ? byKey.get(String(item.endpoint).replace(/\/+$/, '').toLowerCase()) : null) ||
            null;
        const connected = Boolean(conn && (conn.hasAuth || conn.status === 'connected' || conn.transport === 'builtin'));
        return {
            ...item,
            id: item.providerId || item.connectorId || item.id,
            connected,
            connectorStatus: conn ? conn.status : 'available',
            connectorId: conn ? conn.id : item.connectorId || item.id,
            activeToolCount: conn ? (conn.tools || []).length : (item.toolCount || 0),
        };
    });
}
function bytesToBase64Url(bytes) {
    let bin = '';
    for (let i = 0; i < bytes.length; i += 1) {
        bin += String.fromCharCode(bytes[i]);
    }
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}
export async function generatePkcePairAsync() {
    const rand = new Uint8Array(32);
    crypto.getRandomValues(rand);
    const codeVerifier = bytesToBase64Url(rand);
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(codeVerifier));
    const codeChallenge = bytesToBase64Url(new Uint8Array(digest));
    return {
        codeVerifier,
        codeChallenge,
        codeChallengeMethod: 'S256',
    };
}
export function parseWwwAuthenticateResourceMetadata(headerValue = '') {
    const raw = String(headerValue || '').trim();
    if (!raw)
        return { scheme: '', resourceMetadataUrl: '', scope: '', error: '' };
    const schemeMatch = raw.match(/^([A-Za-z0-9_-]+)\s+/);
    const scheme = schemeMatch ? schemeMatch[1] : '';
    const extractParam = (name) => {
        const quotedRe = new RegExp(`(?:^|[\\s,])${name}\\s*=\\s*"([^"]*)"`, 'i');
        const m = raw.match(quotedRe);
        if (m)
            return m[1];
        const unquotedRe = new RegExp(`(?:^|[\\s,])${name}\\s*=\\s*([^,\\s]+)`, 'i');
        const m2 = raw.match(unquotedRe);
        return m2 ? m2[1] : '';
    };
    return {
        scheme,
        resourceMetadataUrl: extractParam('resource_metadata'),
        scope: extractParam('scope'),
        error: extractParam('error'),
    };
}
export function buildProtectedResourceWellKnownUrls(resourceUrl = '') {
    const check = validateRemoteOAuthUrl(String(resourceUrl || ''), { allowLocalhost: true });
    if (!check.ok || !check.url)
        return [];
    let u = null;
    try {
        u = new URL(check.url);
    }
    catch {
        u = null;
    }
    if (!u || (u.protocol !== 'https:' && u.protocol !== 'http:'))
        return [];
    const cleanPath = u.pathname && u.pathname !== '/' ? u.pathname.replace(/\/+$/, '') : '';
    const urls = [];
    if (cleanPath) {
        urls.push(`${u.origin}/.well-known/oauth-protected-resource${cleanPath}`);
    }
    urls.push(`${u.origin}/.well-known/oauth-protected-resource`);
    return Array.from(new Set(urls));
}
export function normalizeProtectedResourceMetadata(raw = {}, fallbackResourceUrl = '', { allowLocalhost = false } = {}) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const validateOpt = (val) => {
        const s = String(val || '').trim();
        if (!s)
            return '';
        const check = validateRemoteOAuthUrl(s, { allowLocalhost });
        return check.ok && check.url ? check.url : '';
    };
    const authServers = Array.isArray(src.authorization_servers)
        ? src.authorization_servers.map((s) => validateOpt(s)).filter(Boolean)
        : [];
    const scopesSupported = Array.isArray(src.scopes_supported)
        ? src.scopes_supported.map((s) => String(s || '').trim()).filter(Boolean)
        : [];
    const resource = validateOpt(src.resource) || validateOpt(fallbackResourceUrl);
    return {
        resource,
        resourceName: String(src.resource_name || src.name || '').trim(),
        authorizationServers: authServers,
        scopesSupported,
        bearerMethodsSupported: Array.isArray(src.bearer_methods_supported) ? src.bearer_methods_supported : ['header'],
    };
}
export function buildAuthServerWellKnownUrls(issuerUrl = '') {
    const check = validateRemoteOAuthUrl(String(issuerUrl || ''), { allowLocalhost: true });
    if (!check.ok || !check.url)
        return [];
    let u = null;
    try {
        u = new URL(check.url);
    }
    catch {
        u = null;
    }
    if (!u || (u.protocol !== 'https:' && u.protocol !== 'http:'))
        return [];
    const cleanPath = u.pathname && u.pathname !== '/' ? u.pathname.replace(/\/+$/, '') : '';
    const urls = [];
    if (cleanPath) {
        urls.push(`${u.origin}/.well-known/oauth-authorization-server${cleanPath}`);
        urls.push(`${u.origin}/.well-known/openid-configuration${cleanPath}`);
        urls.push(`${u.origin}${cleanPath}/.well-known/openid-configuration`);
    }
    else {
        urls.push(`${u.origin}/.well-known/oauth-authorization-server`);
        urls.push(`${u.origin}/.well-known/openid-configuration`);
    }
    return Array.from(new Set(urls));
}
export function normalizeAuthorizationServerMetadata(raw = {}, issuerFallback = '', { allowLocalhost = false } = {}) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const validateOpt = (val, stripBareOriginSlash = false) => {
        const s = String(val || '').trim();
        if (!s)
            return '';
        const check = validateRemoteOAuthUrl(s, { allowLocalhost });
        if (!check.ok || !check.url)
            return '';
        if (stripBareOriginSlash && !s.endsWith('/')) {
            try {
                const parsed = new URL(check.url);
                if (parsed.pathname === '/' && !parsed.search && !parsed.hash) {
                    return parsed.origin;
                }
            }
            catch {
                return check.url;
            }
        }
        return check.url;
    };
    const codeChallengeMethodsSupported = Array.isArray(src.code_challenge_methods_supported)
        ? src.code_challenge_methods_supported.map(String)
        : ['S256'];
    const tokenEndpointAuthMethodsSupported = Array.isArray(src.token_endpoint_auth_methods_supported)
        ? src.token_endpoint_auth_methods_supported.map(String)
        : ['none'];
    return {
        issuer: validateOpt(src.issuer, true) || validateOpt(issuerFallback, true),
        authorizationEndpoint: validateOpt(src.authorization_endpoint),
        tokenEndpoint: validateOpt(src.token_endpoint),
        registrationEndpoint: validateOpt(src.registration_endpoint),
        scopesSupported: Array.isArray(src.scopes_supported) ? src.scopes_supported.map(String) : [],
        tokenEndpointAuthMethodsSupported,
        codeChallengeMethodsSupported,
        supportsPkceS256: codeChallengeMethodsSupported.includes('S256'),
        clientIdMetadataDocumentSupported: Boolean(src.client_id_metadata_document_supported),
    };
}
export function buildDynamicClientRegistrationRequest({ redirectUri = '', clientName = 'AI Workspace MCP Client', clientUri = '', scopes = [], tokenEndpointAuthMethod = 'none', } = {}) {
    const cleanRedirectUri = String(redirectUri || '').trim();
    if (cleanRedirectUri) {
        const rCheck = validateRemoteOAuthUrl(cleanRedirectUri, { allowLocalhost: true });
        if (!rCheck.ok) {
            throw new Error(`Invalid redirectUri: ${rCheck.error || 'unsafe URL'}`);
        }
    }
    const cleanClientUri = String(clientUri || '').trim();
    if (cleanClientUri) {
        const cCheck = validateRemoteOAuthUrl(cleanClientUri, { allowLocalhost: false });
        if (!cCheck.ok) {
            throw new Error(`Invalid clientUri: ${cCheck.error || 'unsafe URL'}`);
        }
    }
    const scopeStr = Array.isArray(scopes) ? scopes.filter(Boolean).join(' ') : String(scopes || '').trim();
    const payload = {
        client_name: String(clientName || 'AI Workspace MCP Client').slice(0, 120),
        redirect_uris: cleanRedirectUri ? [cleanRedirectUri] : [],
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        token_endpoint_auth_method: String(tokenEndpointAuthMethod || 'none'),
    };
    if (cleanClientUri)
        payload.client_uri = cleanClientUri;
    if (scopeStr)
        payload.scope = scopeStr;
    return payload;
}
export function validateDynamicClientRegistrationResponse(json = {}) {
    const src = json && typeof json === 'object' ? json : {};
    const clientId = String(src.client_id || '').trim();
    if (!clientId) {
        return { ok: false, error: 'Dynamic Client Registration response missing client_id.' };
    }
    let clientSecretExpiresAt = 0;
    if (src.client_secret_expires_at !== undefined && src.client_secret_expires_at !== null && src.client_secret_expires_at !== '') {
        if (typeof src.client_secret_expires_at === 'boolean' || (typeof src.client_secret_expires_at === 'string' && src.client_secret_expires_at.trim() === '')) {
            return { ok: false, error: 'Dynamic Client Registration response has invalid client_secret_expires_at.' };
        }
        const exp = Number(src.client_secret_expires_at);
        if (!Number.isFinite(exp) || !Number.isInteger(exp) || exp < 0) {
            return { ok: false, error: 'Dynamic Client Registration response has invalid client_secret_expires_at.' };
        }
        clientSecretExpiresAt = exp;
    }
    return {
        ok: true,
        clientId,
        clientSecret: String(src.client_secret || '').trim(),
        tokenEndpointAuthMethod: String(src.token_endpoint_auth_method || (src.client_secret ? 'client_secret_post' : 'none')).trim(),
        clientSecretExpiresAt,
    };
}
export function buildOAuth21AuthorizeUrl({ authorizationEndpoint = '', clientId = '', redirectUri = '', state = '', codeChallenge = '', codeChallengeMethod = 'S256', resource = '', scopes = [], } = {}) {
    const cleanClientId = String(clientId || '').trim();
    if (!cleanClientId) {
        throw new Error('clientId is required.');
    }
    const authCheck = validateRemoteOAuthUrl(String(authorizationEndpoint), { allowLocalhost: false });
    if (!authCheck.ok || !authCheck.url) {
        throw new Error(`Invalid authorizationEndpoint: ${authCheck.error || 'disallowed URL'}`);
    }
    const url = new URL(authCheck.url);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('client_id', cleanClientId);
    if (redirectUri) {
        const redirectCheck = validateOAuthRedirectUri(String(redirectUri));
        if (!redirectCheck.ok || !redirectCheck.url) {
            throw new Error(redirectCheck.error || 'Invalid redirectUri.');
        }
        url.searchParams.set('redirect_uri', redirectCheck.url);
    }
    if (state)
        url.searchParams.set('state', String(state));
    if (codeChallenge) {
        const method = String(codeChallengeMethod || 'S256').trim();
        if (method !== 'S256') {
            throw new Error(`Unsupported code_challenge_method "${method}". OAuth 2.1 requires S256.`);
        }
        url.searchParams.set('code_challenge', String(codeChallenge));
        url.searchParams.set('code_challenge_method', 'S256');
    }
    if (resource) {
        const resourceCheck = validateRemoteOAuthUrl(String(resource), { allowLocalhost: false });
        if (!resourceCheck.ok || !resourceCheck.url) {
            throw new Error(`Invalid OAuth resource URI: ${resourceCheck.error || 'disallowed URL'}`);
        }
        url.searchParams.set('resource', resourceCheck.url);
    }
    const scopeStr = Array.isArray(scopes) ? scopes.filter(Boolean).join(' ') : String(scopes || '').trim();
    if (scopeStr)
        url.searchParams.set('scope', scopeStr);
    return url.toString();
}
export function buildClientMetadataDocument({ appUrl = '', redirectUri = '', clientName = 'AI Workspace MCP Client', scopes = [], } = {}) {
    const rawAppUrl = String(appUrl || '').trim().replace(/\/+$/, '');
    let cleanAppUrl = '';
    if (rawAppUrl) {
        const appCheck = validateRemoteOAuthUrl(rawAppUrl, { allowLocalhost: true });
        if (!appCheck.ok || !appCheck.url) {
            throw new Error(`Invalid appUrl: ${appCheck.error || 'unsafe URL'}`);
        }
        cleanAppUrl = appCheck.url.replace(/\/+$/, '');
    }
    const rawRedirectUri = String(redirectUri || '').trim();
    let cleanRedirectUri = '';
    if (rawRedirectUri) {
        const rCheck = validateOAuthRedirectUri(rawRedirectUri);
        if (!rCheck.ok || !rCheck.url) {
            throw new Error(`Invalid redirectUri: ${rCheck.error || 'unsafe URL'}`);
        }
        cleanRedirectUri = rCheck.url;
    }
    const clientId = cleanAppUrl ? `${cleanAppUrl}/.well-known/oauth-client.json` : 'https://localhost/.well-known/oauth-client.json';
    return {
        client_id: clientId,
        client_name: String(clientName || 'AI Workspace MCP Client'),
        client_uri: cleanAppUrl || undefined,
        redirect_uris: cleanRedirectUri ? [cleanRedirectUri] : [],
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        token_endpoint_auth_method: 'none',
        scope: Array.isArray(scopes) ? scopes.filter(Boolean).join(' ') : String(scopes || ''),
    };
}
//# sourceMappingURL=mcp-directory.js.map