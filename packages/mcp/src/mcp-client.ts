import { Logger } from '@fermata/logging';

/**
 * MCP (Model Context Protocol) client.
 * Allows Fermata to connect to MCP servers and expose tools/resources to agents.
 *
 * TODO: Implement full MCP client using the @modelcontextprotocol/sdk package.
 * See: https://github.com/modelcontextprotocol/typescript-sdk
 */

const log = Logger.create('mcp');

export interface McpServerConfig {
  name: string;
  command: string;
  args?: string[];
  env?: Record<string, string>;
}

export interface McpTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface McpResource {
  uri: string;
  name: string;
  mimeType?: string;
  description?: string;
}

export class McpClient {
  private readonly _servers = new Map<string, McpServerConfig>();
  private _connected = false;

  /** Register an MCP server configuration. Does not connect immediately. */
  addServer(config: McpServerConfig): void {
    this._servers.set(config.name, config);
    log.info('MCP server registered', { name: config.name, command: config.command });
  }

  /** Connect to all registered MCP servers. */
  connect(): Promise<void> {
    if (this._servers.size === 0) {
      log.debug('no MCP servers configured — skipping connect');
      return Promise.resolve();
    }

    // TODO: Use @modelcontextprotocol/sdk StdioClientTransport
    // for (const [name, config] of this._servers) {
    //   const transport = new StdioClientTransport({ command: config.command, args: config.args });
    //   const client = new Client({ name: 'fermata', version: '0.1.0' }, { capabilities: {} });
    //   await client.connect(transport);
    // }

    log.warn('MCP client connect() not yet implemented');
    this._connected = true;
    return Promise.resolve();
  }

  listTools(serverName: string): Promise<McpTool[]> {
    // TODO: client.listTools()
    log.warn('MCP listTools not yet implemented', { serverName });
    return Promise.resolve([]);
  }

  callTool(serverName: string, toolName: string, _args: Record<string, unknown>): Promise<unknown> {
    // TODO: client.callTool()
    log.warn('MCP callTool not yet implemented', { serverName, toolName });
    return Promise.resolve(null);
  }

  listResources(_serverName: string): Promise<McpResource[]> {
    // TODO: client.listResources()
    return Promise.resolve([]);
  }

  readResource(_serverName: string, _uri: string): Promise<string> {
    // TODO: client.readResource()
    return Promise.resolve('');
  }

  get isConnected(): boolean {
    return this._connected;
  }

  disconnect(): Promise<void> {
    // TODO: close all transports
    this._connected = false;
    return Promise.resolve();
  }
}
