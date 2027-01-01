import type { ClientLoginPayload, ClientUser } from '../types/auth';
import { apiClient } from './apiClient';
import { clearStoredBearer, setStoredBearer } from './authStorage';

function mapUser(row: ClientLoginPayload['user'] | ClientUser): ClientUser {
  const role = row.role === 'client_staff' ? 'client_staff' : 'client_admin';
  return {
    id: row.id,
    email: row.email,
    fullName: row.fullName ?? '',
    role,
    companyId: row.companyId,
    companyName: row.companyName ?? '',
    avatarUrl: 'avatarUrl' in row ? row.avatarUrl ?? null : null,
    googleLinked: 'googleLinked' in row ? row.googleLinked : undefined,
    googleEmail: 'googleEmail' in row ? row.googleEmail ?? null : undefined,
    whatsNewSeen: row.whatsNewSeen,
  };
}

export async function login(
  email: string,
  password: string,
  options?: { persistSession?: boolean },
): Promise<ClientUser> {
  const rememberMe = Boolean(options?.persistSession);
  const body: { email: string; password: string; rememberMe?: boolean } = {
    email,
    password,
  };
  if (rememberMe) {
    body.rememberMe = true;
  }
  const { data } = await apiClient.post<ClientLoginPayload>('/auth/login', body);
  setStoredBearer(data.access_token, rememberMe);
  return mapUser(data.user);
}

export async function fetchCurrentUser(): Promise<ClientUser> {
  const { data } = await apiClient.get<ClientUser>('/auth/me');
  return mapUser(data);
}

/** The account closed this guide, so it is not shown to it again on any device. */
export async function markWhatsNewSeen(id: string): Promise<void> {
  await apiClient.post('/auth/whats-new-seen', { id });
}

export async function logout(): Promise<void> {
  try {
    await apiClient.post('/auth/logout');
  } finally {
    clearStoredBearer();
  }
}

export async function uploadClientAvatar(file: File): Promise<ClientUser> {
  const form = new FormData();
  form.append('file', file);
  const { data } = await apiClient.post<{ avatarUrl: string; user: ClientUser }>('/auth/avatar', form);
  return mapUser(data.user);
}

export async function deleteClientAvatar(): Promise<void> {
  await apiClient.delete('/auth/avatar');
}

export async function updateClientProfile(body: { fullName: string }): Promise<ClientUser> {
  const { data } = await apiClient.patch<ClientUser>('/auth/profile', body);
  return mapUser(data);
}

export async function changeClientPassword(body: {
  currentPassword: string;
  newPassword: string;
}): Promise<{ changed: boolean }> {
  const { data } = await apiClient.post<{ changed: boolean }>('/auth/change-password', body);
  return data;
}

export async function unlinkGoogleAccount(): Promise<void> {
  await apiClient.post('/auth/google/unlink', {});
}
