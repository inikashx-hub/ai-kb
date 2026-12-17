/**
 * Curated OAuth MCP Connector Directory (Slack, Notion, GitHub, Linear).
 * Pure runtime-agnostic catalog, OAuth URL builder helpers, and directory status
 * normalizers shared across Express, browser UI, and unit tests.
 */
export declare const CURATED_EXECUTION_MODES: string[];
export declare const CURATED_MCP_DIRECTORY: ({
    providerId: string;
    connectorId: string;
    name: string;
    tagline: string;
    authorizeUrl: string;
    tokenUrl: string;
    tokenAuthMethod: string;
    clientIdEnv: string;
    clientSecretEnv: string;
    scopes: string[];
    scopeSeparator: string;
    extraAuthorizeParams: {
        owner?: undefined;
    };
    remoteMcpUrl: string;
    defaultExecutionMode: string;
    supportsCustomRemoteUrl: boolean;
    tokenHint: string;
    developerPortalUrl: string;
    standingRuleNote: string;
    tools: ({
        name: string;
        description: string;
        annotations: {
            readOnlyHint: boolean;
            destructiveHint?: undefined;
        };
        inputSchema: {
            type: string;
            properties: {
                types: {
                    type: string;
                    description: string;
                };
                limit: {
                    type: string;
                    description: string;
                };
                query?: undefined;
                count?: undefined;
                user?: undefined;
                channel?: undefined;
                text?: undefined;
                thread_ts?: undefined;
            };
            required?: undefined;
        };
    } | {
        name: string;
        description: string;
        annotations: {
            readOnlyHint: boolean;
            destructiveHint?: undefined;
        };
        inputSchema: {
            type: string;
            properties: {
                types?: undefined;
                channel: {
                    type: string;
                    description: string;
                };
                limit: {
                    type: string;
                    description: string;
                };
                query?: undefined;
                count?: undefined;
                user?: undefined;
                text?: undefined;
                thread_ts?: undefined;
            };
            required: string[];
        };
    } | {
        name: string;
        description: string;
        annotations: {
            readOnlyHint: boolean;
            destructiveHint?: undefined;
        };
        inputSchema: {
            type: string;
            properties: {
                types?: undefined;
                limit?: undefined;
                query: {
                    type: string;
                    description: string;
                };
                count: {
                    type: string;
                    description: string;
                };
                user?: undefined;
                channel?: undefined;
                text?: undefined;
                thread_ts?: undefined;
            };
            required: string[];
        };
    } | {
        name: string;
        description: string;
        annotations: {
            readOnlyHint: boolean;
            destructiveHint?: undefined;
        };
        inputSchema: {
            type: string;
            properties: {
                types?: undefined;
                limit?: undefined;
                query?: undefined;
                count?: undefined;
                user: {
                    type: string;
                    description: string;
                };
                channel?: undefined;
                text?: undefined;
                thread_ts?: undefined;
            };
            required: string[];
        };
    } | {
        name: string;
        description: string;
        annotations: {
            readOnlyHint: boolean;
            destructiveHint: boolean;
        };
        inputSchema: {
            type: string;
            properties: {
                types?: undefined;
                limit?: undefined;
                query?: undefined;
                count?: undefined;
                user?: undefined;
                channel: {
                    type: string;
                    description: string;
                };
                text: {
                    type: string;
                    description: string;
                };
                thread_ts: {
                    type: string;
                    description: string;
                };
            };
            required: string[];
        };
    })[];
    resources: {
        uri: string;
        name: string;
        description: string;
        mimeType: string;
    }[];
} | {
    providerId: string;
    connectorId: string;
    name: string;
    tagline: string;
    authorizeUrl: string;
    tokenUrl: string;
    tokenAuthMethod: string;
    clientIdEnv: string;
    clientSecretEnv: string;
    scopes: any[];
    scopeSeparator: string;
    extraAuthorizeParams: {
        owner: string;
    };
    remoteMcpUrl: string;
    defaultExecutionMode: string;
    supportsCustomRemoteUrl: boolean;
    tokenHint: string;
    developerPortalUrl: string;
    standingRuleNote: string;
    tools: ({
        name: string;
        description: string;
        annotations: {
            destructiveHint?: undefined;
            readOnlyHint: boolean;
        };
        inputSchema: {
            required?: undefined;
            type: string;
            properties: {
                text?: undefined;
                query: {
                    type: string;
                    description: string;
                };
                filter_type: {
                    type: string;
                    enum: string[];
                    description: string;
                };
                page_size: {
                    type: string;
                    description: string;
                };
                database_id?: undefined;
                parent_page_id?: undefined;
                title?: undefined;
                content?: undefined;
                page_id?: undefined;
            };
        };
    } | {
        name: string;
        description: string;
        annotations: {
            destructiveHint?: undefined;
            readOnlyHint: boolean;
        };
        inputSchema: {
            type: string;
            properties: {
                query?: undefined;
                text?: undefined;
                filter_type?: undefined;
                page_id: {
                    type: string;
                    description: string;
                };
                page_size?: undefined;
                database_id?: undefined;
                parent_page_id?: undefined;
                title?: undefined;
                content?: undefined;
            };
            required: string[];
        };
    } | {
        name: string;
        description: string;
        annotations: {
            destructiveHint?: undefined;
            readOnlyHint: boolean;
        };
        inputSchema: {
            type: string;
            properties: {
                query?: undefined;
                text?: undefined;
                filter_type?: undefined;
                database_id: {
                    type: string;
                    description: string;
                };
                page_size: {
                    type: string;
                    description: string;
                };
                parent_page_id?: undefined;
                title?: undefined;
                content?: undefined;
                page_id?: undefined;
            };
            required: string[];
        };
    } | {
        name: string;
        description: string;
        annotations: {
            readOnlyHint: boolean;
            destructiveHint: boolean;
        };
        inputSchema: {
            type: string;
            properties: {
                query?: undefined;
                text?: undefined;
                filter_type?: undefined;
                page_size?: undefined;
                database_id: {
                    type: string;
                    description: string;
                };
                parent_page_id: {
                    type: string;
                    description: string;
                };
                title: {
                    type: string;
                    description: string;
                };
                content: {
                    type: string;
                    description: string;
                };
                page_id?: undefined;
            };
            required: string[];
        };
    } | {
        name: string;
        description: string;
        annotations: {
            readOnlyHint: boolean;
            destructiveHint: boolean;
        };
        inputSchema: {
            type: string;
            properties: {
                query?: undefined;
                filter_type?: undefined;
                page_size?: undefined;
                database_id?: undefined;
                parent_page_id?: undefined;
                title?: undefined;
                content?: undefined;
                page_id: {
                    type: string;
                    description: string;
                };
                text: {
                    type: string;
                    description: string;
                };
            };
            required: string[];
        };
    })[];
    resources: {
        uri: string;
        name: string;
        description: string;
        mimeType: string;
    }[];
} | {
    providerId: string;
    connectorId: string;
    name: string;
    tagline: string;
    authorizeUrl: string;
    tokenUrl: string;
    tokenAuthMethod: string;
    clientIdEnv: string;
    clientSecretEnv: string;
    scopes: string[];
    scopeSeparator: string;
    extraAuthorizeParams: {
        owner?: undefined;
    };
    remoteMcpUrl: string;
    defaultExecutionMode: string;
    supportsCustomRemoteUrl: boolean;
    tokenHint: string;
    developerPortalUrl: string;
    standingRuleNote: string;
    tools: ({
        name: string;
        description: string;
        annotations: {
            destructiveHint?: undefined;
            readOnlyHint: boolean;
        };
        inputSchema: {
            type: string;
            properties: {
                body?: undefined;
                title?: undefined;
                query: {
                    type: string;
                    description: string;
                };
                kind: {
                    type: string;
                    enum: string[];
                    description: string;
                };
                per_page: {
                    type: string;
                    description: string;
                };
                state?: undefined;
                path?: undefined;
                ref?: undefined;
                repo?: undefined;
                issue_number?: undefined;
            };
            required: string[];
        };
    } | {
        name: string;
        description: string;
        annotations: {
            destructiveHint?: undefined;
            readOnlyHint: boolean;
        };
        inputSchema: {
            type: string;
            properties: {
                body?: undefined;
                query?: undefined;
                title?: undefined;
                kind?: undefined;
                repo: {
                    type: string;
                    description: string;
                };
                state: {
                    type: string;
                    enum: string[];
                    description: string;
                };
                per_page: {
                    type: string;
                    description: string;
                };
                path?: undefined;
                ref?: undefined;
                issue_number?: undefined;
            };
            required: string[];
        };
    } | {
        name: string;
        description: string;
        annotations: {
            destructiveHint?: undefined;
            readOnlyHint: boolean;
        };
        inputSchema: {
            type: string;
            properties: {
                body?: undefined;
                query?: undefined;
                title?: undefined;
                kind?: undefined;
                state?: undefined;
                per_page?: undefined;
                repo: {
                    type: string;
                    description: string;
                };
                issue_number: {
                    type: string;
                    description: string;
                };
                path?: undefined;
                ref?: undefined;
            };
            required: string[];
        };
    } | {
        name: string;
        description: string;
        annotations: {
            destructiveHint?: undefined;
            readOnlyHint: boolean;
        };
        inputSchema: {
            type: string;
            properties: {
                body?: undefined;
                query?: undefined;
                title?: undefined;
                kind?: undefined;
                state?: undefined;
                per_page?: undefined;
                repo: {
                    type: string;
                    description: string;
                };
                path: {
                    type: string;
                    description: string;
                };
                ref: {
                    type: string;
                    description: string;
                };
                issue_number?: undefined;
            };
            required: string[];
        };
    } | {
        name: string;
        description: string;
        annotations: {
            readOnlyHint: boolean;
            destructiveHint: boolean;
        };
        inputSchema: {
            type: string;
            properties: {
                query?: undefined;
                kind?: undefined;
                state?: undefined;
                per_page?: undefined;
                path?: undefined;
                ref?: undefined;
                repo: {
                    type: string;
                    description: string;
                };
                title: {
                    type: string;
                    description: string;
                };
                body: {
                    type: string;
                    description: string;
                };
                issue_number?: undefined;
            };
            required: string[];
        };
    } | {
        name: string;
        description: string;
        annotations: {
            readOnlyHint: boolean;
            destructiveHint: boolean;
        };
        inputSchema: {
            type: string;
            properties: {
                query?: undefined;
                title?: undefined;
                kind?: undefined;
                state?: undefined;
                per_page?: undefined;
                path?: undefined;
                ref?: undefined;
                repo: {
                    type: string;
                    description: string;
                };
                issue_number: {
                    type: string;
                    description: string;
                };
                body: {
                    type: string;
                    description: string;
                };
            };
            required: string[];
        };
    })[];
    resources: {
        uri: string;
        name: string;
        description: string;
        mimeType: string;
    }[];
} | {
    providerId: string;
    connectorId: string;
    name: string;
    tagline: string;
    authorizeUrl: string;
    tokenUrl: string;
    tokenAuthMethod: string;
    clientIdEnv: string;
    clientSecretEnv: string;
    scopes: string[];
    scopeSeparator: string;
    extraAuthorizeParams: {
        owner?: undefined;
    };
    remoteMcpUrl: string;
    defaultExecutionMode: string;
    supportsCustomRemoteUrl: boolean;
    tokenHint: string;
    developerPortalUrl: string;
    standingRuleNote: string;
    tools: ({
        name: string;
        description: string;
        annotations: {
            destructiveHint?: undefined;
            readOnlyHint: boolean;
        };
        inputSchema: {
            required?: undefined;
            type: string;
            properties: {
                body?: undefined;
                query?: undefined;
                title?: undefined;
                first: {
                    type: string;
                    description: string;
                };
                team_id?: undefined;
                description?: undefined;
                priority?: undefined;
                state_id?: undefined;
                issue_id?: undefined;
            };
        };
    } | {
        name: string;
        description: string;
        annotations: {
            destructiveHint?: undefined;
            readOnlyHint: boolean;
        };
        inputSchema: {
            type: string;
            properties: {
                body?: undefined;
                title?: undefined;
                query: {
                    type: string;
                    description: string;
                };
                first: {
                    type: string;
                    description: string;
                };
                team_id?: undefined;
                description?: undefined;
                priority?: undefined;
                state_id?: undefined;
                issue_id?: undefined;
            };
            required: string[];
        };
    } | {
        name: string;
        description: string;
        annotations: {
            destructiveHint?: undefined;
            readOnlyHint: boolean;
        };
        inputSchema: {
            type: string;
            properties: {
                body?: undefined;
                query?: undefined;
                title?: undefined;
                first?: undefined;
                issue_id: {
                    type: string;
                    description: string;
                };
                team_id?: undefined;
                description?: undefined;
                priority?: undefined;
                state_id?: undefined;
            };
            required: string[];
        };
    } | {
        name: string;
        description: string;
        annotations: {
            readOnlyHint: boolean;
            destructiveHint: boolean;
        };
        inputSchema: {
            type: string;
            properties: {
                body?: undefined;
                query?: undefined;
                first?: undefined;
                team_id: {
                    type: string;
                    description: string;
                };
                title: {
                    type: string;
                    description: string;
                };
                description: {
                    type: string;
                    description: string;
                };
                priority: {
                    type: string;
                    description: string;
                };
                state_id?: undefined;
                issue_id?: undefined;
            };
            required: string[];
        };
    } | {
        name: string;
        description: string;
        annotations: {
            readOnlyHint: boolean;
            destructiveHint: boolean;
        };
        inputSchema: {
            type: string;
            properties: {
                body?: undefined;
                query?: undefined;
                title?: undefined;
                first?: undefined;
                team_id?: undefined;
                description?: undefined;
                priority?: undefined;
                issue_id: {
                    type: string;
                    description: string;
                };
                state_id: {
                    type: string;
                    description: string;
                };
            };
            required: string[];
        };
    } | {
        name: string;
        description: string;
        annotations: {
            readOnlyHint: boolean;
            destructiveHint: boolean;
        };
        inputSchema: {
            type: string;
            properties: {
                query?: undefined;
                title?: undefined;
                first?: undefined;
                team_id?: undefined;
                description?: undefined;
                priority?: undefined;
                state_id?: undefined;
                issue_id: {
                    type: string;
                    description: string;
                };
                body: {
                    type: string;
                    description: string;
                };
            };
            required: string[];
        };
    })[];
    resources: {
        uri: string;
        name: string;
        description: string;
        mimeType: string;
    }[];
})[];
export declare function listCuratedDirectorySpecs(): ({
    providerId: string;
    connectorId: string;
    name: string;
    tagline: string;
    authorizeUrl: string;
    tokenUrl: string;
    tokenAuthMethod: string;
    clientIdEnv: string;
    clientSecretEnv: string;
    scopes: string[];
    scopeSeparator: string;
    extraAuthorizeParams: {
        owner?: undefined;
    };
    remoteMcpUrl: string;
    defaultExecutionMode: string;
    supportsCustomRemoteUrl: boolean;
    tokenHint: string;
    developerPortalUrl: string;
    standingRuleNote: string;
    tools: ({
        name: string;
        description: string;
        annotations: {
            readOnlyHint: boolean;
            destructiveHint?: undefined;
        };
        inputSchema: {
            type: string;
            properties: {
                types: {
                    type: string;
                    description: string;
                };
                limit: {
                    type: string;
                    description: string;
                };
                query?: undefined;
                count?: undefined;
                user?: undefined;
                channel?: undefined;
                text?: undefined;
                thread_ts?: undefined;
            };
            required?: undefined;
        };
    } | {
        name: string;
        description: string;
        annotations: {
            readOnlyHint: boolean;
            destructiveHint?: undefined;
        };
        inputSchema: {
            type: string;
            properties: {
                types?: undefined;
                channel: {
                    type: string;
                    description: string;
                };
                limit: {
                    type: string;
                    description: string;
                };
                query?: undefined;
                count?: undefined;
                user?: undefined;
                text?: undefined;
                thread_ts?: undefined;
            };
            required: string[];
        };
    } | {
        name: string;
        description: string;
        annotations: {
            readOnlyHint: boolean;
            destructiveHint?: undefined;
        };
        inputSchema: {
            type: string;
            properties: {
                types?: undefined;
                limit?: undefined;
                query: {
                    type: string;
                    description: string;
                };
                count: {
                    type: string;
                    description: string;
                };
                user?: undefined;
                channel?: undefined;
                text?: undefined;
                thread_ts?: undefined;
            };
            required: string[];
        };
    } | {
        name: string;
        description: string;
        annotations: {
            readOnlyHint: boolean;
            destructiveHint?: undefined;
        };
        inputSchema: {
            type: string;
            properties: {
                types?: undefined;
                limit?: undefined;
                query?: undefined;
                count?: undefined;
                user: {
                    type: string;
                    description: string;
                };
                channel?: undefined;
                text?: undefined;
                thread_ts?: undefined;
            };
            required: string[];
        };
    } | {
        name: string;
        description: string;
        annotations: {
            readOnlyHint: boolean;
            destructiveHint: boolean;
        };
        inputSchema: {
            type: string;
            properties: {
                types?: undefined;
                limit?: undefined;
                query?: undefined;
                count?: undefined;
                user?: undefined;
                channel: {
                    type: string;
                    description: string;
                };
                text: {
                    type: string;
                    description: string;
                };
                thread_ts: {
                    type: string;
                    description: string;
                };
            };
            required: string[];
        };
    })[];
    resources: {
        uri: string;
        name: string;
        description: string;
        mimeType: string;
    }[];
} | {
    providerId: string;
    connectorId: string;
    name: string;
    tagline: string;
    authorizeUrl: string;
    tokenUrl: string;
    tokenAuthMethod: string;
    clientIdEnv: string;
    clientSecretEnv: string;
    scopes: any[];
    scopeSeparator: string;
    extraAuthorizeParams: {
        owner: string;
    };
    remoteMcpUrl: string;
    defaultExecutionMode: string;
    supportsCustomRemoteUrl: boolean;
    tokenHint: string;
    developerPortalUrl: string;
    standingRuleNote: string;
    tools: ({
        name: string;
        description: string;
        annotations: {
            destructiveHint?: undefined;
            readOnlyHint: boolean;
        };
        inputSchema: {
            required?: undefined;
            type: string;
            properties: {
                text?: undefined;
                query: {
                    type: string;
                    description: string;
                };
                filter_type: {
                    type: string;
                    enum: string[];
                    description: string;
                };
                page_size: {
                    type: string;
                    description: string;
                };
                database_id?: undefined;
                parent_page_id?: undefined;
                title?: undefined;
                content?: undefined;
                page_id?: undefined;
            };
        };
    } | {
        name: string;
        description: string;
        annotations: {
            destructiveHint?: undefined;
            readOnlyHint: boolean;
        };
        inputSchema: {
            type: string;
            properties: {
                query?: undefined;
                text?: undefined;
                filter_type?: undefined;
                page_id: {
                    type: string;
                    description: string;
                };
                page_size?: undefined;
                database_id?: undefined;
                parent_page_id?: undefined;
                title?: undefined;
                content?: undefined;
            };
            required: string[];
        };
    } | {
        name: string;
        description: string;
        annotations: {
            destructiveHint?: undefined;
            readOnlyHint: boolean;
        };
        inputSchema: {
            type: string;
            properties: {
                query?: undefined;
                text?: undefined;
                filter_type?: undefined;
                database_id: {
                    type: string;
                    description: string;
                };
                page_size: {
                    type: string;
                    description: string;
                };
                parent_page_id?: undefined;
                title?: undefined;
                content?: undefined;
                page_id?: undefined;
            };
            required: string[];
        };
    } | {
        name: string;
        description: string;
        annotations: {
            readOnlyHint: boolean;
            destructiveHint: boolean;
        };
        inputSchema: {
            type: string;
            properties: {
                query?: undefined;
                text?: undefined;
                filter_type?: undefined;
                page_size?: undefined;
                database_id: {
                    type: string;
                    description: string;
                };
                parent_page_id: {
                    type: string;
                    description: string;
                };
                title: {
                    type: string;
                    description: string;
                };
                content: {
                    type: string;
                    description: string;
                };
                page_id?: undefined;
            };
            required: string[];
        };
    } | {
        name: string;
        description: string;
        annotations: {
            readOnlyHint: boolean;
            destructiveHint: boolean;
        };
        inputSchema: {
            type: string;
            properties: {
                query?: undefined;
                filter_type?: undefined;
                page_size?: undefined;
                database_id?: undefined;
                parent_page_id?: undefined;
                title?: undefined;
                content?: undefined;
                page_id: {
                    type: string;
                    description: string;
                };
                text: {
                    type: string;
                    description: string;
                };
            };
            required: string[];
        };
    })[];
    resources: {
        uri: string;
        name: string;
        description: string;
        mimeType: string;
    }[];
} | {
    providerId: string;
    connectorId: string;
    name: string;
    tagline: string;
    authorizeUrl: string;
    tokenUrl: string;
    tokenAuthMethod: string;
    clientIdEnv: string;
    clientSecretEnv: string;
    scopes: string[];
    scopeSeparator: string;
    extraAuthorizeParams: {
        owner?: undefined;
    };
    remoteMcpUrl: string;
    defaultExecutionMode: string;
    supportsCustomRemoteUrl: boolean;
    tokenHint: string;
    developerPortalUrl: string;
    standingRuleNote: string;
    tools: ({
        name: string;
        description: string;
        annotations: {
            destructiveHint?: undefined;
            readOnlyHint: boolean;
        };
        inputSchema: {
            type: string;
            properties: {
                body?: undefined;
                title?: undefined;
                query: {
                    type: string;
                    description: string;
                };
                kind: {
                    type: string;
                    enum: string[];
                    description: string;
                };
                per_page: {
                    type: string;
                    description: string;
                };
                state?: undefined;
                path?: undefined;
                ref?: undefined;
                repo?: undefined;
                issue_number?: undefined;
            };
            required: string[];
        };
    } | {
        name: string;
        description: string;
        annotations: {
            destructiveHint?: undefined;
            readOnlyHint: boolean;
        };
        inputSchema: {
            type: string;
            properties: {
                body?: undefined;
                query?: undefined;
                title?: undefined;
                kind?: undefined;
                repo: {
                    type: string;
                    description: string;
                };
                state: {
                    type: string;
                    enum: string[];
                    description: string;
                };
                per_page: {
                    type: string;
                    description: string;
                };
                path?: undefined;
                ref?: undefined;
                issue_number?: undefined;
            };
            required: string[];
        };
    } | {
        name: string;
        description: string;
        annotations: {
            destructiveHint?: undefined;
            readOnlyHint: boolean;
        };
        inputSchema: {
            type: string;
            properties: {
                body?: undefined;
                query?: undefined;
                title?: undefined;
                kind?: undefined;
                state?: undefined;
                per_page?: undefined;
                repo: {
                    type: string;
                    description: string;
                };
                issue_number: {
                    type: string;
                    description: string;
                };
                path?: undefined;
                ref?: undefined;
            };
            required: string[];
        };
    } | {
        name: string;
        description: string;
        annotations: {
            destructiveHint?: undefined;
            readOnlyHint: boolean;
        };
        inputSchema: {
            type: string;
            properties: {
                body?: undefined;
                query?: undefined;
                title?: undefined;
                kind?: undefined;
                state?: undefined;
                per_page?: undefined;
                repo: {
                    type: string;
                    description: string;
                };
                path: {
                    type: string;
                    description: string;
                };
                ref: {
                    type: string;
                    description: string;
                };
                issue_number?: undefined;
            };
            required: string[];
        };
    } | {
        name: string;
        description: string;
        annotations: {
            readOnlyHint: boolean;
            destructiveHint: boolean;
        };
        inputSchema: {
            type: string;
            properties: {
                query?: undefined;
                kind?: undefined;
                state?: undefined;
                per_page?: undefined;
                path?: undefined;
                ref?: undefined;
                repo: {
                    type: string;
                    description: string;
                };
                title: {
                    type: string;
                    description: string;
                };
                body: {
                    type: string;
                    description: string;
                };
                issue_number?: undefined;
            };
            required: string[];
        };
    } | {
        name: string;
        description: string;
        annotations: {
            readOnlyHint: boolean;
            destructiveHint: boolean;
        };
        inputSchema: {
            type: string;
            properties: {
                query?: undefined;
                title?: undefined;
                kind?: undefined;
                state?: undefined;
                per_page?: undefined;
                path?: undefined;
                ref?: undefined;
                repo: {
                    type: string;
                    description: string;
                };
                issue_number: {
                    type: string;
                    description: string;
                };
                body: {
                    type: string;
                    description: string;
                };
            };
            required: string[];
        };
    })[];
    resources: {
        uri: string;
        name: string;
        description: string;
        mimeType: string;
    }[];
} | {
    providerId: string;
    connectorId: string;
    name: string;
    tagline: string;
    authorizeUrl: string;
    tokenUrl: string;
    tokenAuthMethod: string;
    clientIdEnv: string;
    clientSecretEnv: string;
    scopes: string[];
    scopeSeparator: string;
    extraAuthorizeParams: {
        owner?: undefined;
    };
    remoteMcpUrl: string;
    defaultExecutionMode: string;
    supportsCustomRemoteUrl: boolean;
    tokenHint: string;
    developerPortalUrl: string;
    standingRuleNote: string;
    tools: ({
        name: string;
        description: string;
        annotations: {
            destructiveHint?: undefined;
            readOnlyHint: boolean;
        };
        inputSchema: {
            required?: undefined;
            type: string;
            properties: {
                body?: undefined;
                query?: undefined;
                title?: undefined;
                first: {
                    type: string;
                    description: string;
                };
                team_id?: undefined;
                description?: undefined;
                priority?: undefined;
                state_id?: undefined;
                issue_id?: undefined;
            };
        };
    } | {
        name: string;
        description: string;
        annotations: {
            destructiveHint?: undefined;
            readOnlyHint: boolean;
        };
        inputSchema: {
            type: string;
            properties: {
                body?: undefined;
                title?: undefined;
                query: {
                    type: string;
                    description: string;
                };
                first: {
                    type: string;
                    description: string;
                };
                team_id?: undefined;
                description?: undefined;
                priority?: undefined;
                state_id?: undefined;
                issue_id?: undefined;
            };
            required: string[];
        };
    } | {
        name: string;
        description: string;
        annotations: {
            destructiveHint?: undefined;
            readOnlyHint: boolean;
        };
        inputSchema: {
            type: string;
            properties: {
                body?: undefined;
                query?: undefined;
                title?: undefined;
                first?: undefined;
                issue_id: {
                    type: string;
                    description: string;
                };
                team_id?: undefined;
                description?: undefined;
                priority?: undefined;
                state_id?: undefined;
            };
            required: string[];
        };
    } | {
        name: string;
        description: string;
        annotations: {
            readOnlyHint: boolean;
            destructiveHint: boolean;
        };
        inputSchema: {
            type: string;
            properties: {
                body?: undefined;
                query?: undefined;
                first?: undefined;
                team_id: {
                    type: string;
                    description: string;
                };
                title: {
                    type: string;
                    description: string;
                };
                description: {
                    type: string;
                    description: string;
                };
                priority: {
                    type: string;
                    description: string;
                };
                state_id?: undefined;
                issue_id?: undefined;
            };
            required: string[];
        };
    } | {
        name: string;
        description: string;
        annotations: {
            readOnlyHint: boolean;
            destructiveHint: boolean;
        };
        inputSchema: {
            type: string;
            properties: {
                body?: undefined;
                query?: undefined;
                title?: undefined;
                first?: undefined;
                team_id?: undefined;
                description?: undefined;
                priority?: undefined;
                issue_id: {
                    type: string;
                    description: string;
                };
                state_id: {
                    type: string;
                    description: string;
                };
            };
            required: string[];
        };
    } | {
        name: string;
        description: string;
        annotations: {
            readOnlyHint: boolean;
            destructiveHint: boolean;
        };
        inputSchema: {
            type: string;
            properties: {
                query?: undefined;
                title?: undefined;
                first?: undefined;
                team_id?: undefined;
                description?: undefined;
                priority?: undefined;
                state_id?: undefined;
                issue_id: {
                    type: string;
                    description: string;
                };
                body: {
                    type: string;
                    description: string;
                };
            };
            required: string[];
        };
    })[];
    resources: {
        uri: string;
        name: string;
        description: string;
        mimeType: string;
    }[];
})[];
export declare function getCuratedDirectorySpec(providerOrConnectorId?: string): {
    providerId: string;
    connectorId: string;
    name: string;
    tagline: string;
    authorizeUrl: string;
    tokenUrl: string;
    tokenAuthMethod: string;
    clientIdEnv: string;
    clientSecretEnv: string;
    scopes: string[];
    scopeSeparator: string;
    extraAuthorizeParams: {
        owner?: undefined;
    };
    remoteMcpUrl: string;
    defaultExecutionMode: string;
    supportsCustomRemoteUrl: boolean;
    tokenHint: string;
    developerPortalUrl: string;
    standingRuleNote: string;
    tools: ({
        name: string;
        description: string;
        annotations: {
            readOnlyHint: boolean;
            destructiveHint?: undefined;
        };
        inputSchema: {
            type: string;
            properties: {
                types: {
                    type: string;
                    description: string;
                };
                limit: {
                    type: string;
                    description: string;
                };
                query?: undefined;
                count?: undefined;
                user?: undefined;
                channel?: undefined;
                text?: undefined;
                thread_ts?: undefined;
            };
            required?: undefined;
        };
    } | {
        name: string;
        description: string;
        annotations: {
            readOnlyHint: boolean;
            destructiveHint?: undefined;
        };
        inputSchema: {
            type: string;
            properties: {
                types?: undefined;
                channel: {
                    type: string;
                    description: string;
                };
                limit: {
                    type: string;
                    description: string;
                };
                query?: undefined;
                count?: undefined;
                user?: undefined;
                text?: undefined;
                thread_ts?: undefined;
            };
            required: string[];
        };
    } | {
        name: string;
        description: string;
        annotations: {
            readOnlyHint: boolean;
            destructiveHint?: undefined;
        };
        inputSchema: {
            type: string;
            properties: {
                types?: undefined;
                limit?: undefined;
                query: {
                    type: string;
                    description: string;
                };
                count: {
                    type: string;
                    description: string;
                };
                user?: undefined;
                channel?: undefined;
                text?: undefined;
                thread_ts?: undefined;
            };
            required: string[];
        };
    } | {
        name: string;
        description: string;
        annotations: {
            readOnlyHint: boolean;
            destructiveHint?: undefined;
        };
        inputSchema: {
            type: string;
            properties: {
                types?: undefined;
                limit?: undefined;
                query?: undefined;
                count?: undefined;
                user: {
                    type: string;
                    description: string;
                };
                channel?: undefined;
                text?: undefined;
                thread_ts?: undefined;
            };
            required: string[];
        };
    } | {
        name: string;
        description: string;
        annotations: {
            readOnlyHint: boolean;
            destructiveHint: boolean;
        };
        inputSchema: {
            type: string;
            properties: {
                types?: undefined;
                limit?: undefined;
                query?: undefined;
                count?: undefined;
                user?: undefined;
                channel: {
                    type: string;
                    description: string;
                };
                text: {
                    type: string;
                    description: string;
                };
                thread_ts: {
                    type: string;
                    description: string;
                };
            };
            required: string[];
        };
    })[];
    resources: {
        uri: string;
        name: string;
        description: string;
        mimeType: string;
    }[];
} | {
    providerId: string;
    connectorId: string;
    name: string;
    tagline: string;
    authorizeUrl: string;
    tokenUrl: string;
    tokenAuthMethod: string;
    clientIdEnv: string;
    clientSecretEnv: string;
    scopes: any[];
    scopeSeparator: string;
    extraAuthorizeParams: {
        owner: string;
    };
    remoteMcpUrl: string;
    defaultExecutionMode: string;
    supportsCustomRemoteUrl: boolean;
    tokenHint: string;
    developerPortalUrl: string;
    standingRuleNote: string;
    tools: ({
        name: string;
        description: string;
        annotations: {
            destructiveHint?: undefined;
            readOnlyHint: boolean;
        };
        inputSchema: {
            required?: undefined;
            type: string;
            properties: {
                text?: undefined;
                query: {
                    type: string;
                    description: string;
                };
                filter_type: {
                    type: string;
                    enum: string[];
                    description: string;
                };
                page_size: {
                    type: string;
                    description: string;
                };
                database_id?: undefined;
                parent_page_id?: undefined;
                title?: undefined;
                content?: undefined;
                page_id?: undefined;
            };
        };
    } | {
        name: string;
        description: string;
        annotations: {
            destructiveHint?: undefined;
            readOnlyHint: boolean;
        };
        inputSchema: {
            type: string;
            properties: {
                query?: undefined;
                text?: undefined;
                filter_type?: undefined;
                page_id: {
                    type: string;
                    description: string;
                };
                page_size?: undefined;
                database_id?: undefined;
                parent_page_id?: undefined;
                title?: undefined;
                content?: undefined;
            };
            required: string[];
        };
    } | {
        name: string;
        description: string;
        annotations: {
            destructiveHint?: undefined;
            readOnlyHint: boolean;
        };
        inputSchema: {
            type: string;
            properties: {
                query?: undefined;
                text?: undefined;
                filter_type?: undefined;
                database_id: {
                    type: string;
                    description: string;
                };
                page_size: {
                    type: string;
                    description: string;
                };
                parent_page_id?: undefined;
                title?: undefined;
                content?: undefined;
                page_id?: undefined;
            };
            required: string[];
        };
    } | {
        name: string;
        description: string;
        annotations: {
            readOnlyHint: boolean;
            destructiveHint: boolean;
        };
        inputSchema: {
            type: string;
            properties: {
                query?: undefined;
                text?: undefined;
                filter_type?: undefined;
                page_size?: undefined;
                database_id: {
                    type: string;
                    description: string;
                };
                parent_page_id: {
                    type: string;
                    description: string;
                };
                title: {
                    type: string;
                    description: string;
                };
                content: {
                    type: string;
                    description: string;
                };
                page_id?: undefined;
            };
            required: string[];
        };
    } | {
        name: string;
        description: string;
        annotations: {
            readOnlyHint: boolean;
            destructiveHint: boolean;
        };
        inputSchema: {
            type: string;
            properties: {
                query?: undefined;
                filter_type?: undefined;
                page_size?: undefined;
                database_id?: undefined;
                parent_page_id?: undefined;
                title?: undefined;
                content?: undefined;
                page_id: {
                    type: string;
                    description: string;
                };
                text: {
                    type: string;
                    description: string;
                };
            };
            required: string[];
        };
    })[];
    resources: {
        uri: string;
        name: string;
        description: string;
        mimeType: string;
    }[];
} | {
    providerId: string;
    connectorId: string;
    name: string;
    tagline: string;
    authorizeUrl: string;
    tokenUrl: string;
    tokenAuthMethod: string;
    clientIdEnv: string;
    clientSecretEnv: string;
    scopes: string[];
    scopeSeparator: string;
    extraAuthorizeParams: {
        owner?: undefined;
    };
    remoteMcpUrl: string;
    defaultExecutionMode: string;
    supportsCustomRemoteUrl: boolean;
    tokenHint: string;
    developerPortalUrl: string;
    standingRuleNote: string;
    tools: ({
        name: string;
        description: string;
        annotations: {
            destructiveHint?: undefined;
            readOnlyHint: boolean;
        };
        inputSchema: {
            type: string;
            properties: {
                body?: undefined;
                title?: undefined;
                query: {
                    type: string;
                    description: string;
                };
                kind: {
                    type: string;
                    enum: string[];
                    description: string;
                };
                per_page: {
                    type: string;
                    description: string;
                };
                state?: undefined;
                path?: undefined;
                ref?: undefined;
                repo?: undefined;
                issue_number?: undefined;
            };
            required: string[];
        };
    } | {
        name: string;
        description: string;
        annotations: {
            destructiveHint?: undefined;
            readOnlyHint: boolean;
        };
        inputSchema: {
            type: string;
            properties: {
                body?: undefined;
                query?: undefined;
                title?: undefined;
                kind?: undefined;
                repo: {
                    type: string;
                    description: string;
                };
                state: {
                    type: string;
                    enum: string[];
                    description: string;
                };
                per_page: {
                    type: string;
                    description: string;
                };
                path?: undefined;
                ref?: undefined;
                issue_number?: undefined;
            };
            required: string[];
        };
    } | {
        name: string;
        description: string;
        annotations: {
            destructiveHint?: undefined;
            readOnlyHint: boolean;
        };
        inputSchema: {
            type: string;
            properties: {
                body?: undefined;
                query?: undefined;
                title?: undefined;
                kind?: undefined;
                state?: undefined;
                per_page?: undefined;
                repo: {
                    type: string;
                    description: string;
                };
                issue_number: {
                    type: string;
                    description: string;
                };
                path?: undefined;
                ref?: undefined;
            };
            required: string[];
        };
    } | {
        name: string;
        description: string;
        annotations: {
            destructiveHint?: undefined;
            readOnlyHint: boolean;
        };
        inputSchema: {
            type: string;
            properties: {
                body?: undefined;
                query?: undefined;
                title?: undefined;
                kind?: undefined;
                state?: undefined;
                per_page?: undefined;
                repo: {
                    type: string;
                    description: string;
                };
                path: {
                    type: string;
                    description: string;
                };
                ref: {
                    type: string;
                    description: string;
                };
                issue_number?: undefined;
            };
            required: string[];
        };
    } | {
        name: string;
        description: string;
        annotations: {
            readOnlyHint: boolean;
            destructiveHint: boolean;
        };
        inputSchema: {
            type: string;
            properties: {
                query?: undefined;
                kind?: undefined;
                state?: undefined;
                per_page?: undefined;
                path?: undefined;
                ref?: undefined;
                repo: {
                    type: string;
                    description: string;
                };
                title: {
                    type: string;
                    description: string;
                };
                body: {
                    type: string;
                    description: string;
                };
                issue_number?: undefined;
            };
            required: string[];
        };
    } | {
        name: string;
        description: string;
        annotations: {
            readOnlyHint: boolean;
            destructiveHint: boolean;
        };
        inputSchema: {
            type: string;
            properties: {
                query?: undefined;
                title?: undefined;
                kind?: undefined;
                state?: undefined;
                per_page?: undefined;
                path?: undefined;
                ref?: undefined;
                repo: {
                    type: string;
                    description: string;
                };
                issue_number: {
                    type: string;
                    description: string;
                };
                body: {
                    type: string;
                    description: string;
                };
            };
            required: string[];
        };
    })[];
    resources: {
        uri: string;
        name: string;
        description: string;
        mimeType: string;
    }[];
} | {
    providerId: string;
    connectorId: string;
    name: string;
    tagline: string;
    authorizeUrl: string;
    tokenUrl: string;
    tokenAuthMethod: string;
    clientIdEnv: string;
    clientSecretEnv: string;
    scopes: string[];
    scopeSeparator: string;
    extraAuthorizeParams: {
        owner?: undefined;
    };
    remoteMcpUrl: string;
    defaultExecutionMode: string;
    supportsCustomRemoteUrl: boolean;
    tokenHint: string;
    developerPortalUrl: string;
    standingRuleNote: string;
    tools: ({
        name: string;
        description: string;
        annotations: {
            destructiveHint?: undefined;
            readOnlyHint: boolean;
        };
        inputSchema: {
            required?: undefined;
            type: string;
            properties: {
                body?: undefined;
                query?: undefined;
                title?: undefined;
                first: {
                    type: string;
                    description: string;
                };
                team_id?: undefined;
                description?: undefined;
                priority?: undefined;
                state_id?: undefined;
                issue_id?: undefined;
            };
        };
    } | {
        name: string;
        description: string;
        annotations: {
            destructiveHint?: undefined;
            readOnlyHint: boolean;
        };
        inputSchema: {
            type: string;
            properties: {
                body?: undefined;
                title?: undefined;
                query: {
                    type: string;
                    description: string;
                };
                first: {
                    type: string;
                    description: string;
                };
                team_id?: undefined;
                description?: undefined;
                priority?: undefined;
                state_id?: undefined;
                issue_id?: undefined;
            };
            required: string[];
        };
    } | {
        name: string;
        description: string;
        annotations: {
            destructiveHint?: undefined;
            readOnlyHint: boolean;
        };
        inputSchema: {
            type: string;
            properties: {
                body?: undefined;
                query?: undefined;
                title?: undefined;
                first?: undefined;
                issue_id: {
                    type: string;
                    description: string;
                };
                team_id?: undefined;
                description?: undefined;
                priority?: undefined;
                state_id?: undefined;
            };
            required: string[];
        };
    } | {
        name: string;
        description: string;
        annotations: {
            readOnlyHint: boolean;
            destructiveHint: boolean;
        };
        inputSchema: {
            type: string;
            properties: {
                body?: undefined;
                query?: undefined;
                first?: undefined;
                team_id: {
                    type: string;
                    description: string;
                };
                title: {
                    type: string;
                    description: string;
                };
                description: {
                    type: string;
                    description: string;
                };
                priority: {
                    type: string;
                    description: string;
                };
                state_id?: undefined;
                issue_id?: undefined;
            };
            required: string[];
        };
    } | {
        name: string;
        description: string;
        annotations: {
            readOnlyHint: boolean;
            destructiveHint: boolean;
        };
        inputSchema: {
            type: string;
            properties: {
                body?: undefined;
                query?: undefined;
                title?: undefined;
                first?: undefined;
                team_id?: undefined;
                description?: undefined;
                priority?: undefined;
                issue_id: {
                    type: string;
                    description: string;
                };
                state_id: {
                    type: string;
                    description: string;
                };
            };
            required: string[];
        };
    } | {
        name: string;
        description: string;
        annotations: {
            readOnlyHint: boolean;
            destructiveHint: boolean;
        };
        inputSchema: {
            type: string;
            properties: {
                query?: undefined;
                title?: undefined;
                first?: undefined;
                team_id?: undefined;
                description?: undefined;
                priority?: undefined;
                state_id?: undefined;
                issue_id: {
                    type: string;
                    description: string;
                };
                body: {
                    type: string;
                    description: string;
                };
            };
            required: string[];
        };
    })[];
    resources: {
        uri: string;
        name: string;
        description: string;
        mimeType: string;
    }[];
};
export declare function buildCuratedConnectorId(providerId?: string): string;
export declare function parseCuratedProviderIdFromConnectorId(connectorId?: string): string;
export declare function normalizeCuratedExecutionMode(rawMode?: string, providerId?: string): string;
export declare function getCuratedProviderEnvStatus(providerId?: string, env?: Record<string, any>): {
    oauthConfigured: boolean;
    hasClientId: boolean;
    hasClientSecret: boolean;
    clientIdEnv: string;
    clientSecretEnv: string;
};
export declare function buildProviderAuthorizeUrl(spec: any, { clientId, redirectUri, state }?: {
    clientId?: string;
    redirectUri?: string;
    state?: string;
}): string;
export declare function normalizeCuratedTokenInput(providerId?: string, body?: any): {
    ok: boolean;
    error: string;
    providerId?: undefined;
    token?: undefined;
    executionMode?: undefined;
    customEndpoint?: undefined;
    writePolicy?: undefined;
    enabledRoles?: undefined;
} | {
    error?: undefined;
    ok: boolean;
    providerId: string;
    token: string;
    executionMode: string;
    customEndpoint: string;
    writePolicy: string;
    enabledRoles: any;
};
export declare function buildCuratedDirectoryStatusList({ connectors, env, appUrl, }?: {
    connectors?: any[];
    env?: Record<string, any>;
    appUrl?: string;
}): {
    providerId: string;
    connectorId: string;
    name: string;
    tagline: string;
    developerPortalUrl: string;
    tokenHint: string;
    standingRuleNote: string;
    remoteMcpUrl: string;
    supportsCustomRemoteUrl: boolean;
    defaultExecutionMode: string;
    scopes: any[];
    toolCount: number;
    readToolCount: number;
    writeToolCount: number;
    oauthConfigured: boolean;
    clientIdEnv: string;
    clientSecretEnv: string;
    callbackUrl: string;
    connected: boolean;
    enabled: boolean;
    status: string;
    authMethod: string;
    executionMode: string;
    activeBackend: string;
    accountMeta: any;
    lastSyncedAt: any;
    lastError: any;
}[];
//# sourceMappingURL=mcp-directory.d.ts.map