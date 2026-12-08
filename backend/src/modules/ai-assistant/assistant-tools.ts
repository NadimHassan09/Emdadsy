/**
 * The ONLY tools the AI assistant may call. All of them are read-only:
 * none creates, edits or deletes business data, and none reaches source code or the server.
 * (`design_report` only saves the draft inside the user's own chat; the file is built later, by the user's
 * explicit confirmation, never by a tool.)
 */
export const ASSISTANT_TOOL_NAMES = [
  'list_builtin_reports',
  'design_report',
  'search_manual',
  'explain_error',
  'developer_investigation',
] as const;

export type AssistantToolName = (typeof ASSISTANT_TOOL_NAMES)[number];

export interface AssistantToolDef {
  name: AssistantToolName;
  description: string;
  /** Shape of `args`, shown to the AI. */
  args: string;
  superAdminOnly: boolean;
}

export const ASSISTANT_TOOLS: readonly AssistantToolDef[] = [
  {
    name: 'list_builtin_reports',
    description: 'List the built-in reports the user may run (name, what it shows, formats).',
    args: '{}',
    superAdminOnly: false,
  },
  {
    name: 'design_report',
    description:
      'Save a report design (several tables, several charts) for the user to confirm. First ask the user about topic, tables, columns, charts (pie, bar or line, several allowed), language and format (pdf, xlsx or csv). Call this only when you have those answers. It does not build the file: the user confirms with the Confirm button.',
    args:
      '{"title":"...","instructions":"...","language":"en|ar","format":"pdf|xlsx|csv","sections":[{"title":"...","querySpec":{"entity":"<allowed entity>","fields":[],"filters":[],"dateRange":{},"groupBy":[],"aggregations":[],"orderBy":[],"limit":100},"charts":[{"type":"pie|bar|line","title":"...","labelField":"<column key>","valueField":"<numeric column key>"}]}]}',
    superAdminOnly: false,
  },
  {
    name: 'search_manual',
    description: 'Search the user manual. Returns passages with their source file. Use it for how-to and rule questions.',
    args: '{"query":"..."}',
    superAdminOnly: false,
  },
  {
    name: 'explain_error',
    description:
      "Explain the user's own recent failed requests (page, API path, HTTP status, message, time) that the browser sent with this message.",
    args: '{"question":"optional"}',
    superAdminOnly: false,
  },
  {
    name: 'developer_investigation',
    description:
      'Super admin only. Investigate a problem using the written system map and return where it is, affected pages and workflows, whether the cause is our system, a carrier or the server, a safe fix, and the decisions it must respect. Text only.',
    args: '{"problem":"..."}',
    superAdminOnly: true,
  },
];

export function toolsForRole(role: string | undefined): AssistantToolDef[] {
  return ASSISTANT_TOOLS.filter((t) => !t.superAdminOnly || role === 'super_admin');
}
