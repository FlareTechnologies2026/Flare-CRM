import React, { useState, useEffect } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import {
  ArrowLeftIcon,
  PlusIcon,
  TrashIcon,
  PencilIcon,
  EyeIcon,
  EyeSlashIcon
} from '@heroicons/react/24/outline';
import { Card, CardHeader, CardBody } from '../components/common/Card';
import Modal from '../components/common/Modal';
import { credentialFolderAPI } from '../services/api';
import { useAuth } from '../context/AuthContext';
import toast from 'react-hot-toast';

const CredentialFolderDetails = () => {
  const { clientId, folderId } = useParams();
  const navigate = useNavigate();
  const { user, isSuperAdmin } = useAuth();
  const canViewCredentials = isSuperAdmin || user?.permissions?.includes('credentials.view');
  const canCreateCredentials = isSuperAdmin || user?.permissions?.includes('credentials.create');
  const canEditCredentials = isSuperAdmin || user?.permissions?.includes('credentials.edit');
  const canDeleteCredentials = isSuperAdmin || user?.permissions?.includes('credentials.delete');

  const [folder, setFolder] = useState(null);
  const [credentials, setCredentials] = useState([]);
  const [loading, setLoading] = useState(true);
  const [revealedIds, setRevealedIds] = useState(new Set());

  const [renaming, setRenaming] = useState(false);
  const [renameInput, setRenameInput] = useState('');
  const [savingRename, setSavingRename] = useState(false);

  const [editingId, setEditingId] = useState(null);
  const [editForm, setEditForm] = useState({ identifier: '', password: '' });
  const [savingCredential, setSavingCredential] = useState(false);

  const [showAddModal, setShowAddModal] = useState(false);
  const [addForm, setAddForm] = useState({ identifier: '', password: '' });
  const [addingCredential, setAddingCredential] = useState(false);

  useEffect(() => {
    fetchFolder();
  }, [clientId, folderId]);

  const fetchFolder = async () => {
    try {
      const response = await credentialFolderAPI.getOne(clientId, folderId);
      const data = response.data.data;
      setFolder(data);
      setCredentials(data.credentials || []);
      setRenameInput(data.name || '');
    } catch (error) {
      toast.error('Credential folder not found');
      navigate(`/clients/${clientId}`);
    } finally {
      setLoading(false);
    }
  };

  const toggleReveal = (id) => {
    setRevealedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleRenameSave = async () => {
    if (!renameInput.trim()) {
      toast.error('Folder name is required');
      return;
    }
    setSavingRename(true);
    try {
      const response = await credentialFolderAPI.update(clientId, folderId, {
        name: renameInput.trim()
      });
      setFolder((prev) => ({ ...prev, name: response.data.data.name }));
      setRenaming(false);
      toast.success('Folder renamed');
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to rename folder');
    } finally {
      setSavingRename(false);
    }
  };

  const startEditCredential = (credential) => {
    setEditingId(credential._id);
    setEditForm({ identifier: credential.identifier, password: credential.password });
  };

  const handleCredentialSave = async (credentialId) => {
    if (!editForm.identifier.trim() || !editForm.password) {
      toast.error('Identifier and password are required');
      return;
    }
    setSavingCredential(true);
    try {
      const response = await credentialFolderAPI.updateCredential(
        clientId,
        folderId,
        credentialId,
        {
          identifier: editForm.identifier.trim(),
          password: editForm.password
        }
      );
      setCredentials((prev) =>
        prev.map((c) => (c._id === credentialId ? response.data.data : c))
      );
      setEditingId(null);
      toast.success('Credential updated');
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to update credential');
    } finally {
      setSavingCredential(false);
    }
  };

  const handleDeleteCredential = async (credential) => {
    if (!window.confirm(`Delete credential "${credential.identifier}"?`)) return;
    try {
      await credentialFolderAPI.deleteCredential(clientId, folderId, credential._id);
      setCredentials((prev) => prev.filter((c) => c._id !== credential._id));
      setRevealedIds((prev) => {
        const next = new Set(prev);
        next.delete(credential._id);
        return next;
      });
      toast.success('Credential deleted');
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to delete credential');
    }
  };

  const handleAddCredential = async (e) => {
    e.preventDefault();
    if (!addForm.identifier.trim() || !addForm.password) {
      toast.error('Identifier and password are required');
      return;
    }
    setAddingCredential(true);
    try {
      const response = await credentialFolderAPI.addCredential(clientId, folderId, {
        identifier: addForm.identifier.trim(),
        password: addForm.password
      });
      setCredentials((prev) => [...prev, response.data.data]);
      setShowAddModal(false);
      setAddForm({ identifier: '', password: '' });
      toast.success('Credential added');
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to add credential');
    } finally {
      setAddingCredential(false);
    }
  };

  const handleDeleteFolder = async () => {
    const count = credentials.length;
    if (
      !window.confirm(
        `Delete this folder and its ${count} credential${count === 1 ? '' : 's'}?`
      )
    ) {
      return;
    }
    try {
      await credentialFolderAPI.delete(clientId, folderId);
      toast.success('Folder deleted');
      navigate(`/clients/${clientId}`);
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to delete folder');
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-primary-900"></div>
      </div>
    );
  }

  if (!folder) return null;

  const companyName = folder.client?.companyName || 'Client';

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div className="flex items-center min-w-0">
          <button
            onClick={() => navigate(`/clients/${clientId}`)}
            className="mr-4 text-gray-500 hover:text-gray-700 flex-shrink-0"
            aria-label={`Back to ${companyName}`}
          >
            <ArrowLeftIcon className="h-6 w-6" />
          </button>
          <div className="min-w-0">
            <p className="text-sm text-gray-500 dark:text-gray-400 mb-0.5">
              Back to {companyName}
            </p>
            {renaming && canEditCredentials ? (
              <div className="flex gap-2 items-center">
                <input
                  type="text"
                  value={renameInput}
                  onChange={(e) => setRenameInput(e.target.value)}
                  className="input text-sm"
                  disabled={savingRename}
                />
                <button
                  type="button"
                  onClick={handleRenameSave}
                  disabled={savingRename}
                  className="btn btn-secondary text-sm"
                >
                  Save
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setRenaming(false);
                    setRenameInput(folder.name);
                  }}
                  className="btn btn-secondary text-sm"
                  disabled={savingRename}
                >
                  Cancel
                </button>
              </div>
            ) : (
              <div className="flex items-center gap-2">
                <h1 className="text-3xl font-medium text-gray-900 dark:text-white truncate">
                  {folder.name}
                </h1>
                {canEditCredentials && (
                  <button
                    type="button"
                    onClick={() => {
                      setRenameInput(folder.name);
                      setRenaming(true);
                    }}
                    className="p-1 text-gray-500 hover:text-gray-700"
                    aria-label="Rename folder"
                  >
                    <PencilIcon className="h-5 w-5" />
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
        {canDeleteCredentials && (
          <button
            type="button"
            onClick={handleDeleteFolder}
            className="btn btn-secondary text-sm text-red-600 hover:text-red-700"
          >
            <TrashIcon className="h-4 w-4 mr-1" /> Delete Folder
          </button>
        )}
      </div>

      <Card>
        <CardHeader>
          <h3 className="text-lg font-semibold">Credentials</h3>
        </CardHeader>
        <CardBody>
          {credentials.length > 0 ? (
            <div className="space-y-4">
              {credentials.map((credential) => {
                const isEditing = editingId === credential._id;
                const isRevealed = revealedIds.has(credential._id);

                return (
                  <div
                    key={credential._id}
                    className="p-4 bg-gray-50 dark:bg-gray-700 rounded-lg space-y-3"
                  >
                    {isEditing && canEditCredentials ? (
                      <div className="flex flex-col sm:flex-row gap-3">
                        <div className="flex-1">
                          <label className="text-xs text-gray-500 block mb-1">Identifier</label>
                          <input
                            type="text"
                            value={editForm.identifier}
                            onChange={(e) =>
                              setEditForm((prev) => ({ ...prev, identifier: e.target.value }))
                            }
                            className="input text-sm"
                            disabled={savingCredential}
                          />
                        </div>
                        <div className="flex-1">
                          <label className="text-xs text-gray-500 block mb-1">Password</label>
                          <input
                            type="text"
                            value={editForm.password}
                            onChange={(e) =>
                              setEditForm((prev) => ({ ...prev, password: e.target.value }))
                            }
                            className="input text-sm"
                            disabled={savingCredential}
                          />
                        </div>
                        <div className="flex items-end gap-2">
                          <button
                            type="button"
                            onClick={() => handleCredentialSave(credential._id)}
                            disabled={savingCredential}
                            className="btn btn-secondary text-sm"
                          >
                            Save
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingId(null)}
                            disabled={savingCredential}
                            className="btn btn-secondary text-sm"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex items-start justify-between gap-4">
                        <div className="min-w-0 space-y-1">
                          <p className="text-sm text-gray-500">Identifier</p>
                          <p className="font-medium text-gray-900 dark:text-white break-all">
                            {credential.identifier}
                          </p>
                          <p className="text-sm text-gray-500 mt-2">Password</p>
                          <div className="flex items-center gap-2">
                            <p className="font-mono text-gray-900 dark:text-white break-all">
                              {isRevealed ? credential.password : '••••••••'}
                            </p>
                            <button
                              type="button"
                              onClick={() => toggleReveal(credential._id)}
                              className="p-1 text-gray-500 hover:text-gray-700"
                              aria-label={isRevealed ? 'Hide password' : 'Reveal password'}
                            >
                              {isRevealed ? (
                                <EyeSlashIcon className="h-4 w-4" />
                              ) : (
                                <EyeIcon className="h-4 w-4" />
                              )}
                            </button>
                          </div>
                        </div>
                        {(canEditCredentials || canDeleteCredentials) && (
                          <div className="flex items-center gap-1 flex-shrink-0">
                            {canEditCredentials && (
                            <button
                              type="button"
                              onClick={() => startEditCredential(credential)}
                              className="p-2 text-gray-500 hover:text-gray-700"
                              aria-label="Edit credential"
                            >
                              <PencilIcon className="h-4 w-4" />
                            </button>
                            )}
                            {canDeleteCredentials && (
                            <button
                              type="button"
                              onClick={() => handleDeleteCredential(credential)}
                              className="p-2 text-red-500 hover:text-red-700"
                              aria-label="Delete credential"
                            >
                              <TrashIcon className="h-4 w-4" />
                            </button>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="text-gray-500 text-center py-4">
              No credentials in this folder yet
              {canCreateCredentials && ' — + Add Credential.'}
            </p>
          )}

          {canCreateCredentials && (
            <div className="mt-4">
              <button
                type="button"
                onClick={() => {
                  setAddForm({ identifier: '', password: '' });
                  setShowAddModal(true);
                }}
                className="btn btn-secondary text-sm"
              >
                <PlusIcon className="h-4 w-4 mr-1" /> Add Credential
              </button>
            </div>
          )}
        </CardBody>
      </Card>

      <Modal
        isOpen={showAddModal}
        onClose={() => setShowAddModal(false)}
        title="Add Credential"
      >
        <form onSubmit={handleAddCredential} className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
              Identifier
            </label>
            <input
              type="text"
              value={addForm.identifier}
              onChange={(e) => setAddForm((prev) => ({ ...prev, identifier: e.target.value }))}
              className="input"
              required
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
              Password
            </label>
            <input
              type="text"
              value={addForm.password}
              onChange={(e) => setAddForm((prev) => ({ ...prev, password: e.target.value }))}
              className="input"
              required
            />
          </div>
          <div className="flex justify-end gap-3 pt-4">
            <button
              type="button"
              onClick={() => setShowAddModal(false)}
              className="btn btn-secondary"
            >
              Cancel
            </button>
            <button type="submit" disabled={addingCredential} className="btn btn-primary">
              {addingCredential ? 'Saving...' : 'Save'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};

export default CredentialFolderDetails;
