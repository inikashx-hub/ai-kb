/**
 * Curated OAuth MCP Connector Directory (Slack, Notion, GitHub, Linear).
 * Pure runtime-agnostic catalog, OAuth URL builder helpers, and directory status
 * normalizers shared across Express, browser UI, and unit tests.
 */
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
    return CURATED_MCP_DIRECTORY.map(spec => ({ ...spec }));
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
export function buildProviderAuthorizeUrl(spec, { clientId = '', redirectUri = '', state = '' } = {}) {
    if (!spec || !spec.authorizeUrl)
        throw new Error('Unknown curated OAuth provider.');
    if (!clientId)
        throw new Error(`${spec.clientIdEnv} is not configured.`);
    if (!redirectUri)
        throw new Error('redirectUri is required.');
    if (!state)
        throw new Error('state is required.');
    const params = new URLSearchParams({
        client_id: String(clientId),
        redirect_uri: String(redirectUri),
        response_type: 'code',
        state: String(state),
    });
    if (Array.isArray(spec.scopes) && spec.scopes.length > 0) {
        params.set('scope', spec.scopes.join(spec.scopeSeparator || ' '));
    }
    if (spec.extraAuthorizeParams && typeof spec.extraAuthorizeParams === 'object') {
        for (const [k, v] of Object.entries(spec.extraAuthorizeParams)) {
            if (v !== undefined && v !== null && String(v) !== '') {
                params.set(k, String(v));
            }
        }
    }
    return `${spec.authorizeUrl}?${params.toString()}`;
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
    const customEndpoint = String(raw.customEndpoint || '').trim();
    if (customEndpoint) {
        try {
            const parsed = new URL(customEndpoint);
            if (parsed.protocol !== 'https:') {
                return { ok: false, error: 'Custom remote MCP URL must use https://.' };
            }
        }
        catch {
            return { ok: false, error: 'Custom remote MCP URL is invalid.' };
        }
    }
    const writePolicy = raw.writePolicy === 'deny' ? 'deny' : 'ask';
    const enabledRoles = Array.isArray(raw.enabledRoles)
        ? raw.enabledRoles.filter((r) => r === 'coordinator' || r === 'worker')
        : ['coordinator', 'worker'];
    return {
        ok: true,
        providerId: spec.providerId,
        token: token.slice(0, 2048),
        executionMode,
        customEndpoint,
        writePolicy,
        enabledRoles: enabledRoles.length ? enabledRoles : ['coordinator', 'worker'],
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
//# sourceMappingURL=mcp-directory.js.map