import { useMemo } from 'react';
import { useAuth } from '../../context/AuthContext';

// Mirrors services/boards/access.js. The server is the authority: this only decides which controls to show.
export default function useBoardPermissions(board) {
  const { user } = useAuth();
  return useMemo(() => {
    const perms = user?.permissions || [];
    const superadmin = user?.role === 'superadmin';
    const globalAdmin = superadmin || user?.role === 'admin';
    const has = (p) => superadmin || perms.includes(p);
    const myRole = board?.myRole || null;
    const isBoardAdmin = globalAdmin || myRole === 'admin';
    const isMember = globalAdmin || myRole !== null;
    const archived = Boolean(board?.archivedAt);
    return {
      myRole,
      archived,
      canCreateBoard: has('boards.create'),
      canEditCards: has('boards.edit') && isMember && !archived,
      canAdminBoard: has('boards.edit') && isBoardAdmin && !archived,
      canArchiveBoard: has('boards.edit') && isBoardAdmin,
      canDeleteItems: has('boards.delete') && isBoardAdmin,
      canDeleteBoard: superadmin && archived,
      isBoardAdmin,
      isMember,
      isGlobalAdmin: globalAdmin,
      userId: user?._id
    };
  }, [user, board]);
}
