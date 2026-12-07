export type Permission = 'VIEW' | 'EDIT';
export type AccessLevel = 'OWNER' | 'EDIT' | 'VIEW';
export type MemberStatus = 'INVITED' | 'ACTIVE' | 'DISABLED';

export interface ShareGrant {
  permission: Permission;
  canExport: boolean;
}

export interface Access {
  level: AccessLevel;
  canEdit: boolean;
  canExport: boolean;
  canManage: boolean;
}

export interface AccessInput {
  isOwner: boolean;
  /** Status of the user's membership in the project's workspace, or null when not a member. */
  memberStatus: MemberStatus | null;
  projectShare?: ShareGrant | null;
  /** Per-document override. Wins over the project share for that document. */
  documentShare?: ShareGrant | null;
}

/** Single source of truth for "what may this user do". Returns null for no access. */
export function resolveAccess(input: AccessInput): Access | null {
  if (input.isOwner) return { level: 'OWNER', canEdit: true, canExport: true, canManage: true };
  if (input.memberStatus !== 'ACTIVE') return null;
  const grant = input.documentShare ?? input.projectShare;
  if (!grant) return null;
  const canEdit = grant.permission === 'EDIT';
  return {
    level: grant.permission,
    canEdit,
    canExport: canEdit || grant.canExport,
    canManage: false,
  };
}
