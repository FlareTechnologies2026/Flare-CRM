import React, { useState, useEffect } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { ArrowLeftIcon, PlusIcon, TrashIcon, PencilIcon } from '@heroicons/react/24/outline';
import { Card, CardHeader, CardBody } from '../components/common/Card';
import Modal from '../components/common/Modal';
import { clientAPI, userAPI } from '../services/api';
import toast from 'react-hot-toast';

const emptyContactForm = () => ({
  firstName: '',
  lastName: '',
  email: '',
  phone: '',
  jobTitle: '',
  department: '',
  isPrimary: false
});

const ClientEdit = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [users, setUsers] = useState([]);
  const [contacts, setContacts] = useState([]);
  const [editingContactId, setEditingContactId] = useState(null);
  const [contactEditForm, setContactEditForm] = useState(emptyContactForm());
  const [savingContact, setSavingContact] = useState(false);
  const [showAddContact, setShowAddContact] = useState(false);
  const [addContactForm, setAddContactForm] = useState(emptyContactForm());
  const [addingContact, setAddingContact] = useState(false);

  const [formData, setFormData] = useState({
    companyName: '',
    displayName: '',
    industry: '',
    companySize: '',
    website: '',
    address: { street: '', city: '', state: '', country: '', zipCode: '' },
    accountManager: '',
    status: 'active',
    tier: 'standard',
    allocatedBudget: '',
    monthlyRetainer: '',
    paymentTerms: '30',
    taxId: '',
    notes: ''
  });

  useEffect(() => {
    fetchData();
  }, [id]);

  const fetchData = async () => {
    try {
      const [clientRes, userRes] = await Promise.all([
        clientAPI.getOne(id),
        userAPI.getAssignable()
      ]);
      const client = clientRes.data.data;
      setFormData({
        companyName: client.companyName || '',
        displayName: client.displayName || '',
        industry: client.industry || '',
        companySize: client.companySize || '',
        website: client.website || '',
        address: {
          street: client.address?.street || '',
          city: client.address?.city || '',
          state: client.address?.state || '',
          country: client.address?.country || '',
          zipCode: client.address?.zipCode || ''
        },
        accountManager: client.accountManager?._id || client.accountManager || '',
        status: client.status || 'active',
        tier: client.tier || 'standard',
        allocatedBudget: client.allocatedBudget != null ? String(client.allocatedBudget) : '',
        monthlyRetainer: client.monthlyRetainer != null ? String(client.monthlyRetainer) : '',
        paymentTerms: client.paymentTerms != null ? String(client.paymentTerms) : '30',
        taxId: client.taxId || '',
        notes: client.notes || ''
      });
      setContacts(client.contacts || []);
      setUsers(userRes.data.data || []);
    } catch (error) {
      toast.error('Client not found');
      navigate('/clients');
    } finally {
      setLoading(false);
    }
  };

  const handleChange = (e) => {
    const { name, value } = e.target;
    setFormData((prev) => ({ ...prev, [name]: value }));
  };

  const handleAddressChange = (e) => {
    const { name, value } = e.target;
    setFormData((prev) => ({
      ...prev,
      address: { ...prev.address, [name]: value }
    }));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!formData.companyName.trim()) {
      toast.error('Company name is required');
      return;
    }
    setSaving(true);
    try {
      const allocatedBudget = formData.allocatedBudget === '' ? null : parseFloat(formData.allocatedBudget);
      const monthlyRetainer = formData.monthlyRetainer === '' ? null : parseFloat(formData.monthlyRetainer);
      const paymentTerms = formData.paymentTerms === '' ? 30 : parseInt(formData.paymentTerms, 10);

      await clientAPI.update(id, {
        companyName: formData.companyName.trim(),
        displayName: formData.displayName.trim(),
        industry: formData.industry.trim(),
        companySize: formData.companySize || undefined,
        website: formData.website.trim(),
        address: formData.address,
        accountManager: formData.accountManager || null,
        status: formData.status,
        tier: formData.tier,
        allocatedBudget: Number.isNaN(allocatedBudget) ? null : allocatedBudget,
        monthlyRetainer: Number.isNaN(monthlyRetainer) ? null : monthlyRetainer,
        paymentTerms: Number.isNaN(paymentTerms) ? 30 : paymentTerms,
        taxId: formData.taxId.trim(),
        notes: formData.notes
      });
      toast.success('Client updated');
      navigate(`/clients/${id}`);
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to update client');
    } finally {
      setSaving(false);
    }
  };

  const startEditContact = (contact) => {
    setEditingContactId(contact._id);
    setContactEditForm({
      firstName: contact.firstName || '',
      lastName: contact.lastName || '',
      email: contact.email || '',
      phone: contact.phone || '',
      jobTitle: contact.jobTitle || '',
      department: contact.department || '',
      isPrimary: !!contact.isPrimary
    });
  };

  const handleSaveContact = async (contactId) => {
    if (!contactEditForm.firstName.trim() || !contactEditForm.lastName.trim() || !contactEditForm.email.trim()) {
      toast.error('First name, last name, and email are required');
      return;
    }
    setSavingContact(true);
    try {
      const response = await clientAPI.updateContact(id, contactId, {
        ...contactEditForm,
        firstName: contactEditForm.firstName.trim(),
        lastName: contactEditForm.lastName.trim(),
        email: contactEditForm.email.trim()
      });
      setContacts(response.data.data.contacts || []);
      setEditingContactId(null);
      toast.success('Contact updated');
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to update contact');
    } finally {
      setSavingContact(false);
    }
  };

  const handleAddContact = async (e) => {
    e.preventDefault();
    if (!addContactForm.firstName.trim() || !addContactForm.lastName.trim() || !addContactForm.email.trim()) {
      toast.error('First name, last name, and email are required');
      return;
    }
    setAddingContact(true);
    try {
      const response = await clientAPI.addContact(id, {
        ...addContactForm,
        firstName: addContactForm.firstName.trim(),
        lastName: addContactForm.lastName.trim(),
        email: addContactForm.email.trim()
      });
      setContacts(response.data.data.contacts || []);
      setShowAddContact(false);
      setAddContactForm(emptyContactForm());
      toast.success('Contact added');
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to add contact');
    } finally {
      setAddingContact(false);
    }
  };

  const handleDeleteContact = async (contact) => {
    if (!window.confirm(`Remove contact ${contact.firstName} ${contact.lastName}?`)) return;
    try {
      const response = await clientAPI.deleteContact(id, contact._id);
      setContacts(response.data.data.contacts || []);
      toast.success('Contact removed');
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to remove contact');
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-primary-900"></div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center">
        <button onClick={() => navigate(`/clients/${id}`)} className="mr-4 text-gray-500 hover:text-gray-700">
          <ArrowLeftIcon className="h-6 w-6" />
        </button>
        <div>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white">Edit Client</h1>
          <p className="text-gray-500 dark:text-gray-400">Update company details and contacts</p>
        </div>
      </div>

      <form onSubmit={handleSubmit}>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <Card>
            <CardHeader><h3 className="text-lg font-semibold">Company Details</h3></CardHeader>
            <CardBody className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Company Name *</label>
                <input type="text" name="companyName" value={formData.companyName} onChange={handleChange} className="input" required />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Display Name</label>
                <input type="text" name="displayName" value={formData.displayName} onChange={handleChange} className="input" />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Industry</label>
                <input type="text" name="industry" value={formData.industry} onChange={handleChange} className="input" />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Company Size</label>
                <select name="companySize" value={formData.companySize} onChange={handleChange} className="input">
                  <option value="">Not set</option>
                  <option value="1-10">1-10</option>
                  <option value="11-50">11-50</option>
                  <option value="51-200">51-200</option>
                  <option value="201-500">201-500</option>
                  <option value="501-1000">501-1000</option>
                  <option value="1000+">1000+</option>
                </select>
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Website</label>
                <input type="text" name="website" value={formData.website} onChange={handleChange} className="input" />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Tax ID</label>
                <input type="text" name="taxId" value={formData.taxId} onChange={handleChange} className="input" />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Notes</label>
                <textarea name="notes" value={formData.notes} onChange={handleChange} className="input" rows={3} />
              </div>
            </CardBody>
          </Card>

          <Card>
            <CardHeader><h3 className="text-lg font-semibold">Status & Commercial</h3></CardHeader>
            <CardBody className="space-y-4">
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Status</label>
                  <select name="status" value={formData.status} onChange={handleChange} className="input">
                    <option value="prospect">Prospect</option>
                    <option value="active">Active</option>
                    <option value="inactive">Inactive</option>
                    <option value="churned">Churned</option>
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Tier</label>
                  <select name="tier" value={formData.tier} onChange={handleChange} className="input">
                    <option value="standard">Standard</option>
                    <option value="premium">Premium</option>
                    <option value="enterprise">Enterprise</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Account Manager</label>
                <select name="accountManager" value={formData.accountManager} onChange={handleChange} className="input">
                  <option value="">Unassigned</option>
                  {users.filter((u) => ['admin', 'fte', 'superadmin'].includes(u.role)).map((u) => (
                    <option key={u._id} value={u._id}>{u.firstName} {u.lastName}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Allocated Budget</label>
                <input type="number" min="0" step="0.01" name="allocatedBudget" value={formData.allocatedBudget} onChange={handleChange} className="input" />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Monthly Retainer</label>
                <input type="number" min="0" step="0.01" name="monthlyRetainer" value={formData.monthlyRetainer} onChange={handleChange} className="input" />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Payment Terms (days)</label>
                <input type="number" min="0" name="paymentTerms" value={formData.paymentTerms} onChange={handleChange} className="input" />
              </div>
            </CardBody>
          </Card>

          <Card className="lg:col-span-2">
            <CardHeader><h3 className="text-lg font-semibold">Address</h3></CardHeader>
            <CardBody className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="md:col-span-2">
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Street</label>
                <input type="text" name="street" value={formData.address.street} onChange={handleAddressChange} className="input" />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">City</label>
                <input type="text" name="city" value={formData.address.city} onChange={handleAddressChange} className="input" />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">State</label>
                <input type="text" name="state" value={formData.address.state} onChange={handleAddressChange} className="input" />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Country</label>
                <input type="text" name="country" value={formData.address.country} onChange={handleAddressChange} className="input" />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Zip Code</label>
                <input type="text" name="zipCode" value={formData.address.zipCode} onChange={handleAddressChange} className="input" />
              </div>
            </CardBody>
          </Card>
        </div>

        <div className="flex justify-end gap-3 mt-6">
          <button type="button" onClick={() => navigate(`/clients/${id}`)} className="btn btn-secondary">Cancel</button>
          <button type="submit" disabled={saving} className="btn btn-primary">
            {saving ? 'Saving...' : 'Save Client'}
          </button>
        </div>
      </form>

      <Card>
        <CardHeader
          action={
            <button
              type="button"
              onClick={() => {
                setAddContactForm(emptyContactForm());
                setShowAddContact(true);
              }}
              className="btn btn-secondary text-sm"
            >
              <PlusIcon className="h-4 w-4 mr-1" /> Add Contact
            </button>
          }
        >
          <h3 className="text-lg font-semibold">Contacts</h3>
        </CardHeader>
        <CardBody>
          {contacts.length === 0 ? (
            <p className="text-gray-500 text-center py-4">No contacts yet</p>
          ) : (
            <div className="space-y-4">
              {contacts.map((contact) => {
                const isEditing = editingContactId === contact._id;
                return (
                  <div key={contact._id} className="p-4 rounded-2xl border border-white/80 bg-white/70 dark:border-white/[0.06] dark:bg-white/[0.04]">
                    {isEditing ? (
                      <div className="space-y-3">
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <input
                            type="text"
                            className="input text-sm"
                            placeholder="First name"
                            value={contactEditForm.firstName}
                            onChange={(e) => setContactEditForm((prev) => ({ ...prev, firstName: e.target.value }))}
                          />
                          <input
                            type="text"
                            className="input text-sm"
                            placeholder="Last name"
                            value={contactEditForm.lastName}
                            onChange={(e) => setContactEditForm((prev) => ({ ...prev, lastName: e.target.value }))}
                          />
                          <input
                            type="email"
                            className="input text-sm"
                            placeholder="Email"
                            value={contactEditForm.email}
                            onChange={(e) => setContactEditForm((prev) => ({ ...prev, email: e.target.value }))}
                          />
                          <input
                            type="text"
                            className="input text-sm"
                            placeholder="Phone"
                            value={contactEditForm.phone}
                            onChange={(e) => setContactEditForm((prev) => ({ ...prev, phone: e.target.value }))}
                          />
                          <input
                            type="text"
                            className="input text-sm"
                            placeholder="Job title"
                            value={contactEditForm.jobTitle}
                            onChange={(e) => setContactEditForm((prev) => ({ ...prev, jobTitle: e.target.value }))}
                          />
                          <input
                            type="text"
                            className="input text-sm"
                            placeholder="Department"
                            value={contactEditForm.department}
                            onChange={(e) => setContactEditForm((prev) => ({ ...prev, department: e.target.value }))}
                          />
                        </div>
                        <label className="inline-flex items-center gap-2 text-sm">
                          <input
                            type="checkbox"
                            checked={contactEditForm.isPrimary}
                            onChange={(e) => setContactEditForm((prev) => ({ ...prev, isPrimary: e.target.checked }))}
                          />
                          Primary contact
                        </label>
                        <div className="flex gap-2">
                          <button type="button" onClick={() => handleSaveContact(contact._id)} disabled={savingContact} className="btn btn-secondary text-sm">
                            Save
                          </button>
                          <button type="button" onClick={() => setEditingContactId(null)} className="btn btn-secondary text-sm">
                            Cancel
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex items-start justify-between gap-4">
                        <div>
                          <p className="font-medium text-gray-900 dark:text-white">
                            {contact.firstName} {contact.lastName}
                            {contact.isPrimary && <span className="ml-2 text-xs text-accent-500">(Primary)</span>}
                          </p>
                          <p className="text-sm text-gray-500">{contact.jobTitle || 'No title'}</p>
                          <p className="text-sm text-gray-500">{contact.email}{contact.phone ? ` • ${contact.phone}` : ''}</p>
                          {contact.department && <p className="text-sm text-gray-500">{contact.department}</p>}
                        </div>
                        <div className="flex items-center gap-1 flex-shrink-0">
                          <button type="button" onClick={() => startEditContact(contact)} className="p-2 text-gray-500 hover:text-gray-700" aria-label="Edit contact">
                            <PencilIcon className="h-4 w-4" />
                          </button>
                          <button type="button" onClick={() => handleDeleteContact(contact)} className="p-2 text-red-500 hover:text-red-700" aria-label="Remove contact">
                            <TrashIcon className="h-4 w-4" />
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </CardBody>
      </Card>

      <Modal
        isOpen={showAddContact}
        onClose={() => setShowAddContact(false)}
        title="Add Contact"
      >
        <form onSubmit={handleAddContact} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <input type="text" className="input" placeholder="First name *" value={addContactForm.firstName} onChange={(e) => setAddContactForm((prev) => ({ ...prev, firstName: e.target.value }))} required />
            <input type="text" className="input" placeholder="Last name *" value={addContactForm.lastName} onChange={(e) => setAddContactForm((prev) => ({ ...prev, lastName: e.target.value }))} required />
            <input type="email" className="input" placeholder="Email *" value={addContactForm.email} onChange={(e) => setAddContactForm((prev) => ({ ...prev, email: e.target.value }))} required />
            <input type="text" className="input" placeholder="Phone" value={addContactForm.phone} onChange={(e) => setAddContactForm((prev) => ({ ...prev, phone: e.target.value }))} />
            <input type="text" className="input" placeholder="Job title" value={addContactForm.jobTitle} onChange={(e) => setAddContactForm((prev) => ({ ...prev, jobTitle: e.target.value }))} />
            <input type="text" className="input" placeholder="Department" value={addContactForm.department} onChange={(e) => setAddContactForm((prev) => ({ ...prev, department: e.target.value }))} />
          </div>
          <label className="inline-flex items-center gap-2 text-sm">
            <input type="checkbox" checked={addContactForm.isPrimary} onChange={(e) => setAddContactForm((prev) => ({ ...prev, isPrimary: e.target.checked }))} />
            Primary contact
          </label>
          <div className="flex justify-end gap-3 pt-2">
            <button type="button" onClick={() => setShowAddContact(false)} className="btn btn-secondary">Cancel</button>
            <button type="submit" disabled={addingContact} className="btn btn-primary">{addingContact ? 'Saving...' : 'Add Contact'}</button>
          </div>
        </form>
      </Modal>
    </div>
  );
};

export default ClientEdit;
