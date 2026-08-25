import React, { useState, useEffect } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { ArrowLeftIcon, PlusIcon } from '@heroicons/react/24/outline';
import { Card, CardHeader, CardBody } from '../components/common/Card';
import { StatusBadge } from '../components/common/Badge';
import { HealthCell } from '../components/common/HealthIndicator';
import { clientAPI, projectAPI } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { useCurrency } from '../context/CurrencyContext';
import toast from 'react-hot-toast';
import { format } from 'date-fns';

const ClientDetails = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const { formatCurrency } = useCurrency();
  const { user, isSuperAdmin } = useAuth();
  const canEditClient = isSuperAdmin || user?.permissions?.includes('clients.edit');
  const [client, setClient] = useState(null);
  const [loading, setLoading] = useState(true);
  const [updatingField, setUpdatingField] = useState(null);
  const [budgetSummary, setBudgetSummary] = useState(null);
  const [budgetInput, setBudgetInput] = useState('');
  const [monthlyRetainerInput, setMonthlyRetainerInput] = useState('');
  const [clientProjects, setClientProjects] = useState([]);

  useEffect(() => {
    fetchClient();
    fetchClientProjects();
  }, [id]);

  const fetchBudgetSummary = async (clientId) => {
    try {
      const response = await clientAPI.getBudgetSummary(clientId);
      setBudgetSummary(response.data.data);
    } catch (error) {
      console.error('Error fetching budget summary:', error);
      setBudgetSummary(null);
    }
  };

  const fetchClientProjects = async () => {
    try {
      const response = await projectAPI.getAll({ client: id, limit: 100 });
      setClientProjects(response.data.data || []);
    } catch (error) {
      console.error('Error fetching client projects:', error);
      setClientProjects([]);
    }
  };

  const fetchClient = async () => {
    try {
      const response = await clientAPI.getOne(id);
      const data = response.data.data;
      setClient(data);
      setBudgetInput(data.allocatedBudget != null ? String(data.allocatedBudget) : '');
      setMonthlyRetainerInput(data.monthlyRetainer != null ? String(data.monthlyRetainer) : '');
      await fetchBudgetSummary(data._id);
    } catch (error) {
      toast.error('Client not found');
      navigate('/clients');
    } finally {
      setLoading(false);
    }
  };

  const handleStatusChange = async (newStatus) => {
    if (!client || newStatus === client.status) return;
    setUpdatingField('status');
    try {
      await clientAPI.update(client._id, { status: newStatus });
      toast.success('Client status updated');
      await fetchClient();
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to update status');
    } finally {
      setUpdatingField(null);
    }
  };

  const handleTierChange = async (newTier) => {
    if (!client || newTier === client.tier) return;
    setUpdatingField('tier');
    try {
      await clientAPI.update(client._id, { tier: newTier });
      toast.success('Client tier updated');
      await fetchClient();
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to update tier');
    } finally {
      setUpdatingField(null);
    }
  };

  const handleBudgetSave = async () => {
    if (!client) return;
    const parsed = budgetInput === '' ? null : parseFloat(budgetInput);
    if (parsed !== null && (Number.isNaN(parsed) || parsed < 0)) {
      toast.error('Allocated budget must be a non-negative number');
      return;
    }
    setUpdatingField('budget');
    try {
      await clientAPI.update(client._id, { allocatedBudget: parsed });
      toast.success('Allocated budget updated');
      await fetchClient();
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to update budget');
    } finally {
      setUpdatingField(null);
    }
  };

  const handleMonthlyRetainerSave = async () => {
    if (!client) return;
    const parsed = monthlyRetainerInput === '' ? null : parseFloat(monthlyRetainerInput);
    if (parsed !== null && (Number.isNaN(parsed) || parsed < 0)) {
      toast.error('Monthly retainer must be a non-negative number');
      return;
    }
    setUpdatingField('monthlyRetainer');
    try {
      await clientAPI.update(client._id, { monthlyRetainer: parsed });
      toast.success('Monthly retainer updated');
      await fetchClient();
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to update monthly retainer');
    } finally {
      setUpdatingField(null);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-primary-900"></div>
      </div>
    );
  }

  if (!client) return null;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div className="flex items-center">
          <button onClick={() => navigate('/clients')} className="mr-4 text-gray-500 hover:text-gray-700">
            <ArrowLeftIcon className="h-6 w-6" />
          </button>
          <div>
            <h1 className="text-2xl font-bold text-gray-900 dark:text-white">{client.companyName}</h1>
            <p className="text-gray-500 dark:text-gray-400">{client.industry}</p>
            {budgetSummary?.allocatedBudget != null && (
              <p className="text-sm mt-1 text-amber-700 dark:text-amber-400">
                {formatCurrency(budgetSummary.committed || 0)} of {formatCurrency(budgetSummary.allocatedBudget)} allocated
                {budgetSummary.remaining != null && (
                  <span className="text-gray-500 dark:text-gray-400">
                    {' '}({formatCurrency(budgetSummary.remaining)} remaining)
                  </span>
                )}
              </p>
            )}
          </div>
        </div>
        <div className="flex items-center gap-3">
          <StatusBadge status={client.status} />
          <select
            value={client.status}
            onChange={(e) => handleStatusChange(e.target.value)}
            disabled={updatingField === 'status'}
            className="input w-auto text-sm py-1"
            aria-label="Client status"
          >
            <option value="prospect">Prospect</option>
            <option value="active">Active</option>
            <option value="inactive">Inactive</option>
            <option value="churned">Churned</option>
          </select>
          <span className="badge badge-primary capitalize">{client.tier}</span>
          <select
            value={client.tier}
            onChange={(e) => handleTierChange(e.target.value)}
            disabled={updatingField === 'tier'}
            className="input w-auto text-sm py-1"
            aria-label="Client tier"
          >
            <option value="standard">Standard</option>
            <option value="premium">Premium</option>
            <option value="enterprise">Enterprise</option>
          </select>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 space-y-6">
          <Card>
            <CardHeader>
              <h3 className="text-lg font-semibold">Contacts</h3>
            </CardHeader>
            <CardBody>
              <div className="space-y-4">
                {client.contacts?.map((contact, index) => (
                  <div key={index} className="flex items-center justify-between p-4 bg-gray-50 dark:bg-gray-700 rounded-lg">
                    <div>
                      <p className="font-medium text-gray-900 dark:text-white">
                        {contact.firstName} {contact.lastName}
                        {contact.isPrimary && <span className="ml-2 text-xs text-accent-500">(Primary)</span>}
                      </p>
                      <p className="text-sm text-gray-500">{contact.jobTitle || 'No title'}</p>
                      <p className="text-sm text-gray-500">{contact.email} • {contact.phone}</p>
                    </div>
                  </div>
                ))}
              </div>
            </CardBody>
          </Card>

          <Card>
            <CardHeader>
              <h3 className="text-lg font-semibold">Projects</h3>
            </CardHeader>
            <CardBody>
              {clientProjects.length > 0 ? (
                <div className="space-y-3">
                  {clientProjects.map((project) => (
                    <Link
                      key={project._id}
                      to={`/projects/${project._id}`}
                      className="flex items-center justify-between gap-4 p-4 bg-gray-50 dark:bg-gray-700 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-600 transition-colors"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="font-medium text-gray-900 dark:text-white truncate">{project.name}</p>
                        <p className="text-sm text-gray-500 mt-0.5">
                          {project.startDate ? format(new Date(project.startDate), 'MMM d, yyyy') : '—'}
                        </p>
                      </div>
                      <div className="flex items-center gap-3 flex-shrink-0">
                        <HealthCell percentage={project.deadlineHealth} status={project.healthStatus} />
                        <StatusBadge status={project.status} />
                      </div>
                    </Link>
                  ))}
                </div>
              ) : (
                <p className="text-gray-500 text-center py-4">No projects yet</p>
              )}
            </CardBody>
          </Card>
        </div>

        <div className="space-y-6">
          <Card>
            <CardHeader>
              <h3 className="text-lg font-semibold">Overview</h3>
            </CardHeader>
            <CardBody className="space-y-4">
              <div>
                <label className="text-sm text-gray-500 block mb-1">Monthly Retainer</label>
                {canEditClient ? (
                  <div className="flex gap-2">
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={monthlyRetainerInput}
                      onChange={(e) => setMonthlyRetainerInput(e.target.value)}
                      className="input text-sm"
                      placeholder="Not set"
                      disabled={updatingField === 'monthlyRetainer'}
                    />
                    <button
                      type="button"
                      onClick={handleMonthlyRetainerSave}
                      disabled={updatingField === 'monthlyRetainer'}
                      className="btn btn-secondary text-sm whitespace-nowrap"
                    >
                      Save
                    </button>
                  </div>
                ) : (
                  <dd className="text-lg font-medium text-gray-900 dark:text-white">
                    {client.monthlyRetainer != null ? formatCurrency(client.monthlyRetainer) : 'Not set'}
                  </dd>
                )}
              </div>
              <div>
                <label className="text-sm text-gray-500 block mb-1">Budget</label>
                {canEditClient ? (
                  <>
                    <div className="flex gap-2">
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={budgetInput}
                        onChange={(e) => setBudgetInput(e.target.value)}
                        className="input text-sm"
                        placeholder="Not set"
                        disabled={updatingField === 'budget'}
                      />
                      <button
                        type="button"
                        onClick={handleBudgetSave}
                        disabled={updatingField === 'budget'}
                        className="btn btn-secondary text-sm whitespace-nowrap"
                      >
                        Save
                      </button>
                    </div>
                    {budgetSummary?.allocatedBudget != null && (
                      <p className="text-xs text-gray-500 mt-1">
                        Committed: {formatCurrency(budgetSummary.committed || 0)}
                      </p>
                    )}
                  </>
                ) : (
                  <>
                    <dd className="text-lg font-medium text-gray-900 dark:text-white">
                      {client.allocatedBudget != null ? formatCurrency(client.allocatedBudget) : 'Not set'}
                    </dd>
                    {budgetSummary?.allocatedBudget != null && (
                      <p className="text-xs text-gray-500 mt-1">
                        Committed: {formatCurrency(budgetSummary.committed || 0)}
                      </p>
                    )}
                  </>
                )}
              </div>
              <div>
                <dt className="text-sm text-gray-500">Total Projects</dt>
                <dd className="text-lg font-medium">{client.projectsCount || 0}</dd>
              </div>
              <div>
                <dt className="text-sm text-gray-500">Active Projects</dt>
                <dd className="text-lg font-medium">{client.activeProjectsCount || 0}</dd>
              </div>
              <div>
                <dt className="text-sm text-gray-500">Account Manager</dt>
                <dd className="text-sm">
                  {client.accountManager
                    ? `${client.accountManager.firstName} ${client.accountManager.lastName}`
                    : 'Unassigned'}
                </dd>
              </div>
              <div>
                <dt className="text-sm text-gray-500">Payment Terms</dt>
                <dd className="text-sm">{client.paymentTerms || 30} days</dd>
              </div>
            </CardBody>
          </Card>
        </div>
      </div>
    </div>
  );
};

export default ClientDetails;
