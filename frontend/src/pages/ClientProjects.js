import React, { useState, useEffect } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { PlusIcon, MagnifyingGlassIcon, TrashIcon, ArrowLeftIcon } from '@heroicons/react/24/outline';
import { Card, CardBody } from '../components/common/Card';
import { Table, TableHead, TableBody, TableRow, TableHeader, TableCell, Pagination } from '../components/common/Table';
import { StatusBadge } from '../components/common/Badge';
import { HealthCell } from '../components/common/HealthIndicator';
import { projectAPI } from '../services/api';
import { useAuth } from '../context/AuthContext';
import toast from 'react-hot-toast';
import { formatDate } from '../utils/dateUtils';

const ClientProjects = () => {
  const navigate = useNavigate();
  const { clientId } = useParams();
  const { isSuperAdmin, user } = useAuth();
  const [projects, setProjects] = useState([]);
  const [loading, setLoading] = useState(true);
  const [pagination, setPagination] = useState({ page: 1, limit: 10, total: 0, totalPages: 1 });
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [clientName, setClientName] = useState('');

  useEffect(() => {
    fetchProjects();
  }, [clientId, pagination.page, statusFilter]);

  useEffect(() => {
    // Name comes from the scoped projects/clients list, so it only needs projects.view.
    projectAPI.getClients()
      .then((res) => setClientName(res.data.data.find((c) => c._id === clientId)?.companyName || ''))
      .catch(() => {});
  }, [clientId]);

  const fetchProjects = async () => {
    try {
      setLoading(true);
      const params = { page: pagination.page, limit: pagination.limit, search, status: statusFilter, client: clientId };
      const response = await projectAPI.getAll(params);
      setProjects(response.data.data);
      setPagination(prev => ({ ...prev, ...response.data.pagination }));
    } catch (error) {
      console.error('Error fetching projects:', error);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center">
          <button onClick={() => navigate('/projects')} className="mr-4 text-gray-500 hover:text-gray-700" title="Back to clients">
            <ArrowLeftIcon className="h-6 w-6" />
          </button>
          <div>
            <h1 className="text-2xl font-bold text-gray-900 dark:text-white">{clientName || 'Projects'}</h1>
            <p className="text-gray-500 dark:text-gray-400">Projects for this client</p>
          </div>
        </div>
        {(isSuperAdmin || user?.permissions?.includes('projects.create')) && (
          <button onClick={() => navigate('/projects/new')} className="btn btn-primary mt-4 sm:mt-0">
            <PlusIcon className="h-5 w-5 mr-2" />
            New Project
          </button>
        )}
      </div>

      <Card>
        <CardBody>
          <div className="flex flex-col sm:flex-row gap-4">
            <div className="relative flex-1 max-w-md">
              <MagnifyingGlassIcon className="h-5 w-5 absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onKeyPress={(e) => e.key === 'Enter' && fetchProjects()}
                placeholder="Search projects..."
                className="input pl-10"
              />
            </div>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="input w-auto"
            >
              <option value="">All Status</option>
              <option value="planning">Planning</option>
              <option value="in_progress">In Progress</option>
              <option value="review">Review</option>
              <option value="completed">Completed</option>
              <option value="on_hold">On Hold</option>
              <option value="cancelled">Cancelled</option>
            </select>
          </div>
        </CardBody>
      </Card>

      <Card>
        <Table>
          <TableHead>
            <TableRow>
              <TableHeader>Project</TableHeader>
              <TableHeader>Status</TableHeader>
              <TableHeader>Health</TableHeader>
              <TableHeader>Start Date</TableHeader>
              {isSuperAdmin && <TableHeader>Actions</TableHeader>}
            </TableRow>
          </TableHead>
          <TableBody>
            {loading ? (
              <TableRow>
                <TableCell colSpan={isSuperAdmin ? 5 : 4} className="text-center py-8">
                  <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary-900 mx-auto"></div>
                </TableCell>
              </TableRow>
            ) : projects.length === 0 ? (
              <TableRow>
                <TableCell colSpan={isSuperAdmin ? 5 : 4} className="text-center py-8 text-gray-500">No projects found</TableCell>
              </TableRow>
            ) : (
              projects.map((project) => (
                <TableRow key={project._id} onClick={() => navigate(`/projects/${project._id}`)}>
                  <TableCell>
                    <div>
                      <p className="font-medium">{project.name}</p>
                      <p className="text-sm text-gray-500">{project.code}</p>
                    </div>
                  </TableCell>
                  <TableCell><StatusBadge status={project.status} /></TableCell>
                  <TableCell>
                    <HealthCell percentage={project.deadlineHealth} status={project.healthStatus} />
                  </TableCell>
                  <TableCell>
                    {formatDate(project.startDate, 'MMM d, yyyy')}
                  </TableCell>
                  {isSuperAdmin && (
                    <TableCell>
                      <button
                        onClick={(e) => { e.stopPropagation(); if (window.confirm(`Delete "${project.name}"?`)) { projectAPI.delete(project._id).then(() => { toast.success('Project deleted'); fetchProjects(); }).catch(() => toast.error('Failed to delete')); } }}
                        className="p-2 text-red-500 hover:text-red-700 hover:bg-red-50 dark:hover:bg-red-900/20 rounded-lg transition-colors"
                        title="Delete project"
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
    </div>
  );
};

export default ClientProjects;
