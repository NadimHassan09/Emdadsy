export type ClientPortalRole = 'client_admin' | 'client_staff';

export interface ClientUser {
  id: string;
  email: string | null;
  fullName: string;
  role: ClientPortalRole;
  companyId: string;
  companyName: string;
  avatarUrl?: string | null;
  googleLinked?: boolean;
  googleEmail?: string | null;
  /** The last guide this account closed (data/shop-guide.ts). Undefined: the server did not say. */
  whatsNewSeen?: string | null;
}

export interface ClientLoginPayload {
  access_token: string;
  token_type: 'Bearer';
  expires_in: number;
  user: {
    id: string;
    email: string | null;
    fullName: string | null;
    role: string;
    companyId: string;
    companyName: string | null;
    avatarUrl?: string | null;
    whatsNewSeen?: string | null;
  };
}
