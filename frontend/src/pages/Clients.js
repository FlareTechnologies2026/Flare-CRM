import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { PlusIcon, MagnifyingGlassIcon, TrashIcon, ArrowUpTrayIcon } from '@heroicons/react/24/outline';
import { Card, CardBody } from '../components/common/Card';
import { Table, TableHead, TableBody, TableRow, TableHeader, TableCell, Pagination } from '../components/common/Table';
import { StatusBadge } from '../components/common/Badge';
import Modal from '../components/common/Modal';
import ImportClientsModal from '../components/clients/ImportClientsModal';
import { clientAPI } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { useCurrency } from '../context/CurrencyContext';
import toast from 'react-hot-toast';
import { format } from 'date-fns';

const hasPerm = (user, p) => user?.role === 'superadmin' || (user?.permissions || []).includes(p);

const Clients = () => {
  const navigate = useNavigate();
  const { formatCurrency } = useCurrency();
  const { isSuperAdmin, user } = useAuth();
  const [clients, setClients] = useState([]);
  const [loading, setLoading] = useState(true);
  const [pagination, setPagination] = useState({ page: 1, limit: 10, total: 0, totalPages: 1 });
  const [search, setSearch] = useState('');
  const [showModal, setShowModal] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [formData, setFormData] = useState({
    companyName: '', industry: '', website: '', allocatedBudget: '',
    contacts: [{ firstName: '', lastName: '', email: '', phone: '', isPrimary: true }]
  });

  useEffect(() => {
    fetchClients();
  }, [pagination.page]);

  const fetchClients = async () => {
    try {
      setLoading(true);
      const params = { page: pagination.page, limit: pagination.limit, search };
      const response = await clientAPI.getAll(params);
      setClients(response.data.data);
      setPagination(prev => ({ ...prev, ...response.data.pagination }));
    } catch (error) {
      console.error('Error fetching clients:', error);
    } finally {
      setLoading(false);
    }
  };

  const handleCreateClient = async (e) => {
    e.preventDefault();
    try {
      const payload = {
        ...formData,
        allocatedBudget: formData.allocatedBudget === '' || formData.allocatedBudget == null
          ? null
          : parseFloat(formData.allocatedBudget)
      };
      await clientAPI.create(payload);
      toast.success('Client created successfully');
      setShowModal(false);
      setFormData({
        companyName: '', industry: '', website: '', allocatedBudget: '',
        contacts: [{ firstName: '', lastName: '', email: '', phone: '', isPrimary: true }]
      });
      fetchClients();
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to create client');
    }
  };

  const handleDelete = async (e, clientId, clientName) => {
    e.stopPropagation();
    if (!window.confirm(`Are you sure you want to delete "${clientName}"? This action cannot be undone.`)) return;
    try {
      await clientAPI.delete(clientId);
      toast.success('Client deleted');
      fetchClients();
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to delete client');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white">Clients</h1>
          <p className="text-gray-500 dark:text-gray-400">Manage your client relationships</p>
        </div>
        <div className="flex items-center gap-3 mt-4 sm:mt-0">
          {hasPerm(user, 'clients.create') && (
            <button
              onClick={() => setShowImport(true)}
              className="inline-flex items-center px-4 py-2.5 bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-200 text-sm font-medium rounded-lg shadow-sm hover:bg-gray-50 dark:hover:bg-gray-700 transition-all duration-200"
            >
              <ArrowUpTrayIcon className="h-4 w-4 mr-2" />
              Import CSV
            </button>
          )}
          <button onClick={() => setShowModal(true)} className="btn btn-primary">
            <PlusIcon className="h-5 w-5 mr-2" />
            Add Client
          </button>
        </div>
      </div>

      <Card>
        <CardBody>
          <div className="relative max-w-md">
            <MagnifyingGlassIcon className="h-5 w-5 absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyPress={(e) => e.key === 'Enter' && fetchClients()}
              placeholder="Search clients..."
              className="input pl-10"
            />
          </div>
        </CardBody>
      </Card>

      <Card>
        <Table>
          <TableHead>
            <TableRow>
              <TableHeader>Company</TableHeader>
              <TableHeader>Primary Contact</TableHeader>
              <TableHeader>Status</TableHeader>
              <TableHeader>Tier</TableHeader>
              <TableHeader>Total Revenue</TableHeader>
              {isSuperAdmin && <TableHeader>Actions</TableHeader>}
            </TableRow>
          </TableHead>
          <TableBody>
            {loading ? (
              <TableRow>
                <TableCell colSpan={6} className="text-center py-8">
                  <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary-900 mx-auto"></div>
                </TableCell>
              </TableRow>
            ) : clients.length === 0 ? (
              <TableRow>
                <TableCell colSpan={6} className="text-center py-8 text-gray-500">No clients found</TableCell>
              </TableRow>
            ) : (
              clients.map((client) => (
                <TableRow key={client._id} onClick={() => navigate(`/clients/${client._id}`)}>
                  <TableCell>
                    <div>
                      <p className="font-medium">{client.companyName}</p>
                      <p className="text-sm text-gray-500">{client.industry}</p>
                    </div>
                  </TableCell>
                  <TableCell>
                    {client.primaryContact ? (
                      <div>
                        <p>{client.primaryContact.firstName} {client.primaryContact.lastName}</p>
                        <p className="text-sm text-gray-500">{client.primaryContact.email}</p>
                      </div>
                    ) : '-'}
                  </TableCell>
                  <TableCell><StatusBadge status={client.status} /></TableCell>
                  <TableCell className="capitalize">{client.tier}</TableCell>
                  <TableCell>{formatCurrency(client.totalRevenue || 0)}</TableCell>
                  {isSuperAdmin && (
                    <TableCell>
                      <button
                        onClick={(e) => handleDelete(e, client._id, client.companyName)}
                        className="p-2 text-red-500 hover:text-red-700 hover:bg-red-50 dark:hover:bg-red-900/20 rounded-lg transition-colors"
                        title="Delete client"
                      >
                        <TrashIcon className="h-4 w-4" />
                      </button>
                    </TableCell>
                  )}
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
        {pagination.totalPages > 1 && (
          <Pagination
            currentPage={pagination.page}
            totalPages={pagination.totalPages}
            totalItems={pagination.total}
            itemsPerPage={pagination.limit}
            onPageChange={(page) => setPagination(prev => ({ ...prev, page }))}
          />
        )}
      </Card>

      <Modal isOpen={showModal} onClose={() => setShowModal(false)} title="Add New Client" size="lg">
        <form onSubmit={handleCreateClient} className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="md:col-span-2">
              <label className="label">Company Name *</label>
              <input
                type="text"
                value={formData.companyName}
                onChange={(e) => setFormData(prev => ({ ...prev, companyName: e.target.value }))}
                className="input"
                required
              />
            </div>
            <div>
              <label className="label">Industry</label>
              <input
                type="text"
                value={formData.industry}
                onChange={(e) => setFormData(prev => ({ ...prev, industry: e.target.value }))}
                className="input"
              />
            </div>
            <div>
              <label className="label">Website</label>
              <input
                type="text"
                value={formData.website}
                onChange={(e) => setFormData(prev => ({ ...prev, website: e.target.value }))}
                className="input"
              />
            </div>
            <div>
              <label className="label">Allocated Budget</label>
              <input
                type="number"
                min="0"
                step="0.01"
                value={formData.allocatedBudget}
                onChange={(e) => setFormData(prev => ({ ...prev, allocatedBudget: e.target.value }))}
                className="input"
                placeholder="Optional"
              />
            </div>
          </div>
          <hr className="border-gray-200 dark:border-gray-700" />
          <h4 className="font-medium">Primary Contact</h4>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="label">First Name *</label>
              <input
                type="text"
                value={formData.contacts[0].firstName}
                onChange={(e) => setFormData(prev => ({
                  ...prev,
                  contacts: [{ ...prev.contacts[0], firstName: e.target.value }]
                }))}
                className="input"
                required
              />
            </div>
            <div>
              <label className="label">Last Name *</label>
              <input
                type="text"
                value={formData.contacts[0].lastName}
                onChange={(e) => setFormData(prev => ({
                  ...prev,
                  contacts: [{ ...prev.contacts[0], lastName: e.target.value }]
                }))}
                className="input"
                required
              />
            </div>
            <div>
              <label className="label">Email *</label>
              <input
                type="email"
                value={formData.contacts[0].email}
                onChange={(e) => setFormData(prev => ({
                  ...prev,
                  contacts: [{ ...prev.contacts[0], email: e.target.value }]
                }))}
                className="input"
                required
              />
            </div>
            <div>
              <label className="label">Phone</label>
              <input
                type="text"
                value={formData.contacts[0].phone}
                onChange={(e) => setFormData(prev => ({
                  ...prev,
                  contacts: [{ ...prev.contacts[0], phone: e.target.value }]
                }))}
                className="input"
              />
            </div>
          </div>
          <div className="flex justify-end gap-3 pt-4">
            <button type="button" onClick={() => setShowModal(false)} className="btn btn-secondary">Cancel</button>
            <button type="submit" className="btn btn-primary">Create Client</button>
          </div>
        </form>
      </Modal>

      <ImportClientsModal isOpen={showImport} onClose={() => setShowImport(false)} onComplete={fetchClients} />
    </div>
  );
};

export default Clients;
