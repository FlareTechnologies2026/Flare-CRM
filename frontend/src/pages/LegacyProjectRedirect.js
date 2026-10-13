import React, { useEffect } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import toast from 'react-hot-toast';
import { boardAPI } from '../services/api';

// Old links (bookmarks and assignment emails) point at /projects/:id. Each project became a board, so look the board up.
export function LegacyProjectRedirect() {
  const { id } = useParams();
  const navigate = useNavigate();
  useEffect(() => {
    let active = true;
    boardAPI.byLegacyProject(id)
      .then((res) => { if (active) navigate(`/boards/${res.data.data.boardId}`, { replace: true }); })
      .catch(() => {
        if (!active) return;
        toast.error('That project is now a board, but we could not find it. Here are your boards.');
        navigate('/boards', { replace: true });
      });
    return () => { active = false; };
  }, [id, navigate]);
  return <p className="p-6 text-sm text-gray-500" role="status">Taking you to the board…</p>;
}

export function LegacyClientProjectsRedirect() {
  const { clientId } = useParams();
  return <Navigate to={`/boards?client=${clientId}`} replace />;
}
