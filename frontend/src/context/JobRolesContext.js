import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { jobRoleAPI } from '../services/api';
import { useAuth } from './AuthContext';

// The job roles (what people do: Project Manager, Graphic Designer, ...). They live in the database and admins edit them in
// User Management, so every dropdown and label reads them from here instead of a hard-coded list. Separate from the
// access-level roles (the "Role" in User Management), which this never touches.
const prettify = (key) => String(key).replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

const JobRolesContext = createContext({
  jobRoles: [],
  jobRoleLabel: (key) => (key ? prettify(key) : null),
  reload: async () => {},
});

export const useJobRoles = () => useContext(JobRolesContext);

export const JobRolesProvider = ({ children }) => {
  const { user } = useAuth();
  const [jobRoles, setJobRoles] = useState([]);

  const reload = useCallback(async () => {
    try {
      const res = await jobRoleAPI.getAll();
      setJobRoles(res.data.data);
    } catch (error) {
      // keep whatever we already have; labels fall back to the key
    }
  }, []);

  useEffect(() => {
    if (user) reload();
    else setJobRoles([]);
  }, [user?._id, reload]); // eslint-disable-line react-hooks/exhaustive-deps

  const value = useMemo(() => {
    const names = new Map(jobRoles.map((r) => [r.key, r.name]));
    return {
      jobRoles,
      // null for "no job role"; a deleted/unknown key still shows something readable
      jobRoleLabel: (key) => (key ? names.get(key) || prettify(key) : null),
      reload,
    };
  }, [jobRoles, reload]);

  return <JobRolesContext.Provider value={value}>{children}</JobRolesContext.Provider>;
};
