import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeftIcon } from '@heroicons/react/24/outline';
import { Card, CardHeader, CardBody } from '../components/common/Card';
import { projectAPI, clientAPI, serviceAPI, userAPI } from '../services/api';
import toast from 'react-hot-toast';

const ProjectCreate = () => {
  const navigate = useNavigate();
  const [saving, setSaving] = useState(false);
  const [clients, setClients] = useState([]);
  const [services, setServices] = useState([]);
  const [users, setUsers] = useState([]);
  const [formData, setFormData] = useState({
    name: '',
    code: '',
    description: '',
    service: '',
    client: '',
    projectManager: '',
    startDate: '',
    estimatedEndDate: '',
    priority: 'medium',
    billingType: 'fixed',
    budget: { estimated: '' },
    technologies: '',
    notes: ''
  });

  useEffect(() => {
    const fetchData = async () => {
      try {
        const [clientRes, serviceRes, userRes] = await Promise.all([
          clientAPI.getAll({ limit: 100 }),
          serviceAPI.getActive(),
          userAPI.getAll({ limit: 100 })
        ]);
        setClients(clientRes.data.data);
        setServices(serviceRes.data.data);
        setUsers(userRes.data.data);
      } catch (error) {
        console.error('Error loading form data:', error);
      }
    };
    fetchData();
  }, []);

  const handleChange = (e) => {
    const { name, value } = e.target;
    if (name === 'budget.estimated') {
      setFormData(prev => ({ ...prev, budget: { ...prev.budget, estimated: value } }));
    } else {
      setFormData(prev => ({ ...prev, [name]: value }));
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      const payload = {
        ...formData,
        code: formData.code.toUpperCase(),
        budget: { estimated: parseFloat(formData.budget.estimated) || 0 },
        technologies: formData.technologies ? formData.technologies.split(',').map(t => t.trim()) : []
      };
      const response = await projectAPI.create(payload);
      toast.success('Project created successfully');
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
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Project Name *</label>
                <input type="text" name="name" value={formData.name} onChange={handleChange} className="input" required />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Project Code *</label>
                <input type="text" name="code" value={formData.code} onChange={handleChange} className="input" placeholder="e.g. PROJ-001" required />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Description</label>
                <textarea name="description" value={formData.description} onChange={handleChange} className="input" rows={3} />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Client *</label>
                <select name="client" value={formData.client} onChange={handleChange} className="input" required>
                  <option value="">Select Client</option>
                  {clients.map(c => <option key={c._id} value={c._id}>{c.companyName}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Service *</label>
                <select name="service" value={formData.service} onChange={handleChange} className="input" required>
                  <option value="">Select Service</option>
                  {services.map(s => <option key={s._id} value={s._id}>{s.name}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Technologies</label>
                <input type="text" name="technologies" value={formData.technologies} onChange={handleChange} className="input" placeholder="React, Node.js, MongoDB (comma-separated)" />
              </div>
            </CardBody>
          </Card>

          <Card>
            <CardHeader><h3 className="text-lg font-semibold">Schedule & Budget</h3></CardHeader>
            <CardBody className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Project Manager</label>
                <select name="projectManager" value={formData.projectManager} onChange={handleChange} className="input">
                  <option value="">Select Manager</option>
                  {users.filter(u => ['admin', 'project_manager'].includes(u.role)).map(u => (
                    <option key={u._id} value={u._id}>{u.firstName} {u.lastName}</option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Start Date *</label>
                  <input type="date" name="startDate" value={formData.startDate} onChange={handleChange} className="input" required />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">End Date *</label>
                  <input type="date" name="estimatedEndDate" value={formData.estimatedEndDate} onChange={handleChange} className="input" required />
                </div>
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
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Billing Type</label>
                <select name="billingType" value={formData.billingType} onChange={handleChange} className="input">
                  <option value="fixed">Fixed Price</option>
                  <option value="hourly">Hourly</option>
                  <option value="milestone">Milestone</option>
                  <option value="retainer">Retainer</option>
                </select>
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Estimated Budget *</label>
                <input type="number" name="budget.estimated" value={formData.budget.estimated} onChange={handleChange} className="input" min="0" step="0.01" required />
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
