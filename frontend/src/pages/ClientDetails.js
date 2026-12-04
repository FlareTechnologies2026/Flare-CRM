import React, { useState, useEffect } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { ArrowLeftIcon, PlusIcon, TrashIcon, PencilIcon } from '@heroicons/react/24/outline';
import { Card, CardHeader, CardBody } from '../components/common/Card';
import ClientKpisPanel from '../components/clientKpis/ClientKpisPanel';
import { StatusBadge } from '../components/common/Badge';
import Modal from '../components/common/Modal';
import DocumentFileActions from '../components/common/DocumentFileActions';
import { clientAPI, boardAPI, credentialFolderAPI } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { useCurrency } from '../context/CurrencyContext';
import toast from 'react-hot-toast';

const emptyCredentialRow = () => ({ identifier: '', password: '' });

const DOC_DESCRIPTION_MAX = 50;
const emptyDocForm = { title: '', driveLink: '', description: '' };
const isValidHttpUrl = (value) => {
  try {
    const u = new URL(value);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch (_) {
    return false;
  }
};

const ClientDetails = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const { formatCurrency } = useCurrency();
  const { user, isSuperAdmin } = useAuth();
  const canEditClient = isSuperAdmin || user?.permissions?.includes('clients.edit');
  const canViewCredentials = isSuperAdmin || user?.permissions?.includes('credentials.view');
  const canCreateCredentials = isSuperAdmin || user?.permissions?.includes('credentials.create');
  const [client, setClient] = useState(null);
  const [loading, setLoading] = useState(true);
  const [updatingField, setUpdatingField] = useState(null);
  const [budgetSummary, setBudgetSummary] = useState(null);
  const [budgetInput, setBudgetInput] = useState('');
  const [monthlyRetainerInput, setMonthlyRetainerInput] = useState('');
  const [clientBoards, setClientBoards] = useState([]);
  const [credentialFolders, setCredentialFolders] = useState([]);
  const [showCredentialModal, setShowCredentialModal] = useState(false);
  const [savingFolder, setSavingFolder] = useState(false);
  const [folderName, setFolderName] = useState('');
  const [credentialRows, setCredentialRows] = useState([emptyCredentialRow()]);
  const [showDocModal, setShowDocModal] = useState(false);
  const [editingDoc, setEditingDoc] = useState(null);
  const [docForm, setDocForm] = useState(emptyDocForm);
  const [savingDoc, setSavingDoc] = useState(false);

  useEffect(() => {
    fetchClient();
    fetchClientBoards();
  }, [id]);

  useEffect(() => {
    if (canViewCredentials) {
      fetchCredentialFolders();
    } else {
      setCredentialFolders([]);
    }
  }, [id, canViewCredentials]);

  const fetchBudgetSummary = async (clientId) => {
    try {
      const response = await clientAPI.getBudgetSummary(clientId);
      setBudgetSummary(response.data.data);
    } catch (error) {
      console.error('Error fetching budget summary:', error);
      setBudgetSummary(null);
    }
  };

  const fetchClientBoards = async () => {
    try {
      const response = await boardAPI.getAll({ client: id });
      setClientBoards(response.data.data || []);
    } catch (error) {
      console.error('Error fetching client boards:', error);
      setClientBoards([]);
    }
  };

  const fetchCredentialFolders = async () => {
    try {
      const response = await credentialFolderAPI.getAll(id);
      setCredentialFolders(response.data.data || []);
    } catch (error) {
      console.error('Error fetching credential folders:', error);
      setCredentialFolders([]);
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

  const openDocModal = (doc = null) => {
    setEditingDoc(doc);
    setDocForm(doc
      ? { title: doc.title, driveLink: doc.driveLink, description: doc.description || '' }
      : emptyDocForm);
    setShowDocModal(true);
  };

  const closeDocModal = () => {
    setShowDocModal(false);
    setEditingDoc(null);
    setDocForm(emptyDocForm);
  };

  const handleSaveDoc = async (e) => {
    e.preventDefault();
    const isFile = editingDoc?.kind === 'file';
    const payload = {
      title: docForm.title.trim(),
      description: docForm.description.trim()
    };
    if (!isFile) payload.driveLink = docForm.driveLink.trim();
    if (!payload.title) {
      toast.error('File title is required');
      return;
    }
    if (!isFile && (!payload.driveLink || !isValidHttpUrl(payload.driveLink))) {
      toast.error('Please enter a valid link starting with http:// or https://');
      return;
    }
    if (payload.description.length > DOC_DESCRIPTION_MAX) {
      toast.error(`Description can be at most ${DOC_DESCRIPTION_MAX} characters`);
      return;
    }
    setSavingDoc(true);
    try {
      const response = editingDoc
        ? await clientAPI.updateDocumentation(id, editingDoc._id, payload)
        : await clientAPI.addDocumentation(id, payload);
      setClient((prev) => ({ ...prev, documentation: response.data.data }));
      toast.success(editingDoc ? 'File updated' : 'File added');
      closeDocModal();
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to save file');
    } finally {
      setSavingDoc(false);
    }
  };

  const handleDeleteDoc = async (doc) => {
    const note = doc.kind === 'file' ? ' It can be recovered by an admin for 30 days.' : '';
    if (!window.confirm(`Remove "${doc.title}" from Documentation?${note}`)) return;
    try {
      const response = await clientAPI.deleteDocumentation(id, doc._id);
      setClient((prev) => ({ ...prev, documentation: response.data.data }));
      toast.success('File removed');
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to remove file');
    }
  };

  const resetCredentialModal = () => {
    setFolderName('');
    setCredentialRows([emptyCredentialRow()]);
  };

  const handleCredentialFieldChange = (index, field, value) => {
    setCredentialRows((prev) => {
      const updated = [...prev];
      updated[index] = { ...updated[index], [field]: value };
      return updated;
    });
  };

  const addCredentialRow = () => {
    setCredentialRows((prev) => [...prev, emptyCredentialRow()]);
  };

  const removeCredentialRow = (index) => {
    if (credentialRows.length === 1) return;
    setCredentialRows((prev) => prev.filter((_, i) => i !== index));
  };

  const handleCreateCredentialFolder = async (e) => {
    e.preventDefault();
    if (!folderName.trim()) {
      toast.error('Parent folder name is required');
      return;
    }
    if (credentialRows.some((row) => !row.identifier.trim() || !row.password)) {
      toast.error('Each credential needs an identifier and password');
      return;
    }
    setSavingFolder(true);
    try {
      await credentialFolderAPI.create(id, {
        name: folderName.trim(),
        credentials: credentialRows.map((row) => ({
          identifier: row.identifier.trim(),
          password: row.password
        }))
      });
      toast.success('Credentials folder created');
      setShowCredentialModal(false);
      resetCredentialModal();
      await fetchCredentialFolders();
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to create credentials folder');
    } finally {
      setSavingFolder(false);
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
        <div className="spinner !h-10 !w-10" aria-label="Loading"></div>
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
            {client.convertedFromLead?._id && (
              <p className="text-sm mt-1">
                <Link to={`/leads/${client.convertedFromLead._id}`} className="underline text-primary-800 dark:text-primary-300">View the lead this client came from</Link>
              </p>
            )}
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
          {canEditClient && (
            <button
              type="button"
              onClick={() => navigate(`/clients/${id}/edit`)}
              className="btn btn-secondary text-sm"
            >
              Edit Client
            </button>
          )}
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
                  <div key={index} className="flex items-center justify-between p-4 rounded-2xl border border-white/80 bg-white/70 dark:border-white/[0.06] dark:bg-white/[0.04]">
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
            <CardHeader
              action={
                canEditClient ? (
                  <button type="button" onClick={() => openDocModal()} className="btn btn-secondary text-sm">
                    <PlusIcon className="h-4 w-4 mr-1" /> Add File
                  </button>
                ) : null
              }
            >
              <h3 className="text-lg font-semibold">Documentation</h3>
            </CardHeader>
            <CardBody className="py-2">
              {client.documentation?.length > 0 ? (
                <ul className="divide-y divide-gray-100 dark:divide-gray-700">
                  {client.documentation.map((doc) => (
                    <li key={doc._id} className="py-2 flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-4">
                      <p className="font-medium text-sm text-gray-900 dark:text-white truncate sm:w-1/3" title={doc.title}>
                        {doc.title}
                      </p>
                      <div className="flex items-center gap-4 sm:flex-1 min-w-0">
                        {doc.kind === 'file' ? (
                          <DocumentFileActions doc={doc} fetchFile={(docId, inline) => clientAPI.downloadDocumentationFile(id, docId, { inline })} />
                        ) : (
                          <a
                            href={doc.driveLink}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-xs font-semibold text-blue-600 hover:text-blue-800 dark:text-blue-400 flex-shrink-0"
                          >
                            FILE LINK
                          </a>
                        )}
                        <p className="text-sm text-gray-500 dark:text-gray-400 truncate flex-1 min-w-0" title={doc.description || undefined}>
                          {doc.description || '—'}
                        </p>
                        {canEditClient && (
                          <div className="flex items-center gap-1 flex-shrink-0">
                            <button type="button" onClick={() => openDocModal(doc)} className="p-1 text-gray-400 hover:text-blue-600 dark:hover:text-blue-400" title="Edit">
                              <PencilIcon className="h-4 w-4" />
                            </button>
                            <button type="button" onClick={() => handleDeleteDoc(doc)} className="p-1 text-gray-400 hover:text-red-600 dark:hover:text-red-400" title="Delete">
                              <TrashIcon className="h-4 w-4" />
                            </button>
                          </div>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-gray-500 text-center py-3">No files added yet</p>
              )}
            </CardBody>
          </Card>

          {canViewCredentials && (
          <Card>
            <CardHeader
              action={
                canCreateCredentials ? (
                  <button
                    type="button"
                    onClick={() => {
                      resetCredentialModal();
                      setShowCredentialModal(true);
                    }}
                    className="btn btn-secondary text-sm"
                  >
                    <PlusIcon className="h-4 w-4 mr-1" /> Add Credentials
                  </button>
                ) : null
              }
            >
              <h3 className="text-lg font-semibold">Credentials</h3>
            </CardHeader>
            <CardBody>
              {credentialFolders.length > 0 ? (
                <div className="space-y-4">
                  {credentialFolders.map((folder) => (
                    <Link
                      key={folder._id}
                      to={`/clients/${id}/credentials/${folder._id}`}
                      className="flex items-center justify-between p-4 rounded-2xl border border-white/80 bg-white/70 dark:border-white/[0.06] dark:bg-white/[0.04] hover:bg-white hover:shadow-glass dark:hover:bg-white/[0.07] transition-all"
                    >
                      <p className="font-medium text-gray-900 dark:text-white">{folder.name}</p>
                      <p className="text-sm text-gray-500">
                        {folder.credentialCount} credential{folder.credentialCount === 1 ? '' : 's'}
                      </p>
                    </Link>
                  ))}
                </div>
              ) : (
                <p className="text-gray-500 text-center py-4">No credential folders yet</p>
              )}
            </CardBody>
          </Card>
          )}

          <Card>
            <CardHeader>
              <h3 className="text-lg font-semibold">Boards</h3>
            </CardHeader>
            <CardBody>
              {clientBoards.length > 0 ? (
                <div className="space-y-3">
                  {clientBoards.map((board) => (
                    <Link
                      key={board._id}
                      to={`/boards/${board._id}`}
                      className="flex items-center justify-between gap-4 p-4 rounded-2xl border border-white/80 bg-white/70 dark:border-white/[0.06] dark:bg-white/[0.04] hover:bg-white hover:shadow-glass dark:hover:bg-white/[0.07] transition-all"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="font-medium text-gray-900 dark:text-white truncate">{board.name}</p>
                        <p className="text-sm text-gray-500 mt-0.5">{board.members?.length || 0} members</p>
                      </div>
                      <div className="flex items-center gap-3 flex-shrink-0 text-sm">
                        <span className="text-gray-600 dark:text-gray-300">{board.openCards} open</span>
                        {board.overdueCards > 0 && <span className="font-semibold text-red-600">{board.overdueCards} overdue</span>}
                      </div>
                    </Link>
                  ))}
                </div>
              ) : (
                <p className="text-gray-500 text-center py-4">No boards yet</p>
              )}
            </CardBody>
          </Card>

          <ClientKpisPanel clientId={id} />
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
                <dt className="text-sm text-gray-500">Boards</dt>
                <dd className="text-lg font-medium">{clientBoards.length}</dd>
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

      <Modal isOpen={showDocModal} onClose={closeDocModal} title={editingDoc ? 'Edit File' : 'Add File'} size="md">
        <form onSubmit={handleSaveDoc} className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
              File Title <span className="text-red-500">*</span>
            </label>
            <input
              type="text"
              value={docForm.title}
              onChange={(e) => setDocForm((p) => ({ ...p, title: e.target.value }))}
              maxLength={100}
              placeholder="e.g., Client Contract"
              className="input"
              required
            />
          </div>
          {editingDoc?.kind !== 'file' && (
            <div>
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                Drive Link <span className="text-red-500">*</span>
              </label>
              <input
                type="url"
                value={docForm.driveLink}
                onChange={(e) => setDocForm((p) => ({ ...p, driveLink: e.target.value }))}
                placeholder="https://drive.google.com/..."
                className="input"
                required
              />
            </div>
          )}
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
              Description / Use
            </label>
            <input
              type="text"
              value={docForm.description}
              onChange={(e) => setDocForm((p) => ({ ...p, description: e.target.value }))}
              maxLength={DOC_DESCRIPTION_MAX}
              placeholder="e.g., Signed agreement"
              className="input"
            />
            <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
              Maximum {DOC_DESCRIPTION_MAX} characters ({docForm.description.length}/{DOC_DESCRIPTION_MAX})
            </p>
          </div>
          <div className="flex justify-end gap-3 pt-2">
            <button type="button" onClick={closeDocModal} className="btn btn-secondary">Cancel</button>
            <button type="submit" disabled={savingDoc} className="btn btn-primary">
              {savingDoc ? 'Saving...' : 'Save'}
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        isOpen={showCredentialModal}
        onClose={() => {
          setShowCredentialModal(false);
          resetCredentialModal();
        }}
        title="Add Credentials"
        size="lg"
      >
        <form onSubmit={handleCreateCredentialFolder} className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
              Parent Folder Name
            </label>
            <input
              type="text"
              value={folderName}
              onChange={(e) => setFolderName(e.target.value)}
              className="input"
              placeholder="e.g. Production Hosting"
              required
            />
          </div>

          <div>
            <div className="flex items-center justify-between mb-2">
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300">
                Credentials
              </label>
              <button type="button" onClick={addCredentialRow} className="btn btn-secondary text-sm">
                <PlusIcon className="h-4 w-4 mr-1" /> Add Row
              </button>
            </div>
            <div className="space-y-3">
              {credentialRows.map((row, index) => (
                <div key={index} className="flex gap-3 items-start p-3 rounded-2xl border border-white/80 bg-white/70 dark:border-white/[0.06] dark:bg-white/[0.04]">
                  <div className="flex-1">
                    <input
                      type="text"
                      value={row.identifier}
                      onChange={(e) => handleCredentialFieldChange(index, 'identifier', e.target.value)}
                      className="input"
                      placeholder="Identifier"
                      required
                    />
                  </div>
                  <div className="flex-1">
                    <input
                      type="text"
                      value={row.password}
                      onChange={(e) => handleCredentialFieldChange(index, 'password', e.target.value)}
                      className="input"
                      placeholder="Password"
                      required
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => removeCredentialRow(index)}
                    className="p-2 text-red-500 hover:text-red-700"
                    disabled={credentialRows.length === 1}
                  >
                    <TrashIcon className="h-4 w-4" />
                  </button>
                </div>
              ))}
            </div>
          </div>

          <div className="flex justify-end gap-3 pt-4">
            <button
              type="button"
              onClick={() => {
                setShowCredentialModal(false);
                resetCredentialModal();
              }}
              className="btn btn-secondary"
            >
              Cancel
            </button>
            <button type="submit" disabled={savingFolder} className="btn btn-primary">
              {savingFolder ? 'Saving...' : 'Save'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};

export default ClientDetails;
