import { api } from './client';
import type { ReportOutputFormat } from './ai-reports';
import { getRecentClientErrors, type RecentClientError } from '../lib/assistant-recent-errors';

export interface AssistantTurn {
  role: 'user' | 'assistant';
  content: string;
  createdAt?: string;
}

export interface AssistantDraftReport {
  title: string;
  instructions?: string;
  language?: 'en' | 'ar';
  format: ReportOutputFormat;
  sections: Array<{
    title: string;
    querySpec: unknown;
    charts: Array<{ type: 'pie' | 'bar' | 'line'; title?: string }>;
  }>;
}

export interface AssistantSession {
  id: string;
  title: string | null;
  messagesJson: AssistantTurn[];
  draftReportJson?: AssistantDraftReport | null;
  createdAt: string;
  updatedAt: string;
}

export interface AssistantMessageResult {
  session: AssistantSession;
  reply: string;
  toolsUsed?: unknown[];
  draftReport: AssistantDraftReport | null;
  provider?: { name: string; type: string; model: string } | null;
}

export const AssistantApi = {
  sendMessage: (body: {
    sessionId?: string;
    message: string;
    language: 'en' | 'ar';
    recentErrors?: RecentClientError[];
  }) =>
    api
      .post<AssistantMessageResult>('/assistant/chat/message', {
        ...body,
        recentErrors: body.recentErrors ?? getRecentClientErrors(),
      })
      .then((r) => r.data),

  listChats: () => api.get<AssistantSession[]>('/assistant/chat').then((r) => r.data),

  getChat: (id: string) => api.get<AssistantSession>(`/assistant/chat/${id}`).then((r) => r.data),

  /** The only call that builds a file. Returns the report run; download it with AiReportsApi.downloadRun. */
  confirmReport: (id: string, body: { outputFormat: ReportOutputFormat; language: 'en' | 'ar' }) =>
    api
      .post<{ id: string; fileName?: string | null }>(`/assistant/chat/${id}/report/confirm`, body)
      .then((r) => r.data),
};
