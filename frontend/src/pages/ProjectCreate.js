import React, { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeftIcon } from '@heroicons/react/24/outline';
import { Card, CardHeader, CardBody } from '../components/common/Card';
import { projectAPI, clientAPI, userAPI } from '../services/api';
import toast from 'react-hot-toast';

const lettersOnly = (value) => (value || '').replace(/[^a-zA-Z]/g, '');

const deriveNameClientPart = (companyName) =>
  (companyName || '').trim().replace(/\s+/g, '-');

const deriveCodeClientPrefix = (companyName) =>
  lettersOnly(companyName).toUpperCase().slice(0, 3);

const validateMotive = (rawMotive) => {
  const motive = (rawMotive || '').trim();
  if (!motive) {
    return { valid: false, error: 'Motive is required.' };
  }
  if (lettersOnly(motive).length < 3) {
    return {
      valid: false,
      error: 'The motive part (after the hyphen) must contain at least 3 letters.'
    };
  }
  return { valid: true, motive };
};

const ProjectCreate = () => {
  const navigate = useNavigate();
  const [saving, setSaving] = useState(false);
  const [clients, setClients] = useState([]);
  const [users, setUsers] = useState([]);
  const [motiveTouched, setMotiveTouched] = useState(false);
  const [formData, setFormData] = useState({
    client: '',
    motive: '',
    description: '',
    projectManager: '',
    startDate: '',
    priority: 'medium',
    notes: ''
  });

  useEffect(() => {
    const fetchData = async () => {
      try {
        const [clientRes, userRes] = await Promise.all([
          clientAPI.getAll({ limit: 100 }),
          userAPI.getAssignable()
        ]);
        setClients(clientRes.data.data);
        setUsers(userRes.data.data);
      } catch (error) {
        console.error('Error loading form data:', error);
      }
    };
    fetchData();
  }, []);

  const selectedClient = useMemo(
    () => clients.find((c) => c._id === formData.client),
    [clients, formData.client]
  );

  const nameClientPart = selectedClient ? deriveNameClientPart(selectedClient.companyName) : '';
  const motiveResult = validateMotive(formData.motive);
  const clientCode = selectedClient ? deriveCodeClientPrefix(selectedClient.companyName) : '';
  const motiveCode = lettersOnly(formData.motive).toUpperCase().slice(0, 3);
  const codePreview = clientCode
    ? `${clientCode}-${motiveCode || '•••'}-•••`
    : 'ABC-DEF-•••';

  const handleChange = (e) => {
    const { name, value } = e.target;
    setFormData((prev) => ({ ...prev, [name]: value }));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setMotiveTouched(true);
    if (!formData.client) {
      toast.error('Please select a client');
      return;
    }
    if (!motiveResult.valid) {
      toast.error(motiveResult.error);
      return;
    }
    setSaving(true);
    try {
      const payload = {
        client: formData.client,
        motive: formData.motive.trim(),
        description: formData.description,
        projectManager: formData.projectManager || null,
        startDate: formData.startDate,
        priority: formData.priority,
        notes: formData.notes
      };
      const response = await projectAPI.create(payload);
      toast.success(`Project created (${response.data.data.code})`);
      navigate(`/projects/${response.data.data._id}`);
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to create project');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center">
        <button onClick={() => navigate('/projects')} className="mr-4 text-gray-500 hover:text-gray-700">
          <ArrowLeftIcon className="h-6 w-6" />
        </button>
        <div>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white">New Project</h1>
          <p className="text-gray-500 dark:text-gray-400">Create a new project</p>
        </div>
      </div>

      <form onSubmit={handleSubmit}>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <Card>
            <CardHeader><h3 className="text-lg font-semibold">Project Details</h3></CardHeader>
            <CardBody className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Client *</label>
                <select name="client" value={formData.client} onChange={handleChange} className="input" required>
                  <option value="">Select Client</option>
                  {clients.map((c) => (
                    <option key={c._id} value={c._id}>{c.companyName}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Project Name *</label>
                {formData.client && nameClientPart ? (
                  <>
                    <div className="flex">
                      <span className="inline-flex items-center px-3 rounded-l-lg border border-r-0 border-gray-300 dark:border-gray-600 bg-gray-50 dark:bg-gray-700 text-gray-600 dark:text-gray-300 text-sm whitespace-nowrap">
                        {nameClientPart}-
                      </span>
                      <input
                        type="text"
                        name="motive"
                        value={formData.motive}
                        onChange={handleChange}
                        onBlur={() => setMotiveTouched(true)}
                        className="input rounded-l-none"
                        placeholder="e.g. Design"
                        required
                      />
                    </div>
                    <p className="text-xs text-gray-500 mt-1">
                      Motive must contain at least 3 letters.
                    </p>
                    {motiveTouched && formData.motive && !motiveResult.valid && (
                      <p className="text-xs text-red-600 mt-1">{motiveResult.error}</p>
                    )}
                  </>
                ) : (
                  <input
                    type="text"
                    className="input"
                    disabled
                    placeholder="Select a client first."
                  />
                )}
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Project Code</label>
                <div className="input bg-gray-50 dark:bg-gray-700/50 text-gray-600 dark:text-gray-300 font-mono">
                  {codePreview}
                </div>
                <p className="text-xs text-gray-500 mt-1">
                  Assigned automatically from the client and motive when you save.
                </p>
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Description</label>
                <textarea name="description" value={formData.description} onChange={handleChange} className="input" rows={3} />
              </div>
            </CardBody>
          </Card>

          <Card>
            <CardHeader><h3 className="text-lg font-semibold">Schedule</h3></CardHeader>
            <CardBody className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Project Manager</label>
                <select name="projectManager" value={formData.projectManager} onChange={handleChange} className="input">
                  <option value="">Select Manager</option>
                  {users.filter((u) => ['admin', 'fte', 'superadmin'].includes(u.role)).map((u) => (
                    <option key={u._id} value={u._id}>{u.firstName} {u.lastName}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Start Date *</label>
                <input type="date" name="startDate" value={formData.startDate} onChange={handleChange} className="input" required />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Priority</label>
                <select name="priority" value={formData.priority} onChange={handleChange} className="input">
                  <option value="low">Low</option>
                  <option value="medium">Medium</option>
                  <option value="high">High</option>
                  <option value="critical">Critical</option>
                </select>
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Notes</label>
                <textarea name="notes" value={formData.notes} onChange={handleChange} className="input" rows={3} />
              </div>
            </CardBody>
          </Card>
        </div>

        <div className="flex justify-end gap-3 mt-6">
          <button type="button" onClick={() => navigate('/projects')} className="btn btn-secondary">Cancel</button>
          <button type="submit" disabled={saving} className="btn btn-primary">
            {saving ? 'Creating...' : 'Create Project'}
          </button>
        </div>
      </form>
    </div>
  );
};

export default ProjectCreate;
