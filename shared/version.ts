export const APP_NAME = 'MistakeBook';
export const APP_ID = 'mistake-book';
export const APP_VERSION = '0.1.0';

/** MCP Streamable HTTP 支持的协议版本（2026-07-28 现代无状态 + 2025-11-25 及之前的 legacy initialize） */
export const MCP_MODERN_VERSIONS = ['2026-07-28'] as const;
export const MCP_LEGACY_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26'] as const;
export const MCP_SUPPORTED_VERSIONS = [...MCP_MODERN_VERSIONS, ...MCP_LEGACY_VERSIONS] as const;

export type McpModernVersion = (typeof MCP_MODERN_VERSIONS)[number];
export type McpLegacyVersion = (typeof MCP_LEGACY_VERSIONS)[number];
