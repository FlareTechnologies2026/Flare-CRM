import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { PlusIcon, MagnifyingGlassIcon, TrashIcon } from '@heroicons/react/24/outline';
import { Card, CardBody } from '../components/common/Card';
import { Table, TableHead, TableBody, TableRow, TableHeader, TableCell, Pagination } from '../components/common/Table';
import { StatusBadge } from '../components/common/Badge';
import { HealthCell, getHealthConfig } from '../components/common/HealthIndicator';
import { projectAPI, dashboardAPI } from '../services/api';
import { useAuth } from '../context/AuthContext';
import toast from 'react-hot-toast';
import { formatDate } from '../utils/dateUtils';

const HEALTH_ORDER = ['critical', 'average', 'good', 'perfect'];

const Projects = () => {
  const navigate = useNavigate();
  const { isSuperAdmin, user } = useAuth();
  const [projects, setProjects] = useState([]);
  const [loading, setLoading] = useState(true);
  const [pagination, setPagination] = useState({ page: 1, limit: 10, total: 0, totalPages: 1 });
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [healthSummary, setHealthSummary] = useState({ critical: 0, average: 0, good: 0, perfect: 0 });

  useEffect(() => {
    fetchProjects();
  }, [pagination.page, statusFilter]);

  useEffect(() => {
    fetchHealthSummary();
  }, []);

  const fetchHealthSummary = async () => {
    try {
      const response = await dashboardAPI.getProjectHealth();
      setHealthSummary(response.data.data.summary || { critical: 0, average: 0, good: 0, perfect: 0 });
    } catch (error) {
      console.error('Error fetching project health summary:', error);
    }
  };

  const fetchProjects = async () => {
    try {
      setLoading(true);
      const params = { page: pagination.page, limit: pagination.limit, search, status: statusFilter };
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
        <div>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white">Projects</h1>
          <p className="text-gray-500 dark:text-gray-400">Track and manage your projects</p>
        </div>
        {(isSuperAdmin || user?.permissions?.includes('projects.create')) && (
          <button onClick={() => navigate('/projects/new')} className="btn btn-primary mt-4 sm:mt-0">
            <PlusIcon className="h-5 w-5 mr-2" />
            New Project
          </button>
        )}
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {HEALTH_ORDER.map((status) => {
          const cfg = getHealthConfig(status);
          return (
            <Card key={status}>
              <CardBody>
                <div className="flex items-center gap-3">
                  <div className={`h-10 w-10 rounded-lg flex items-center justify-center text-xl bg-gray-50 dark:bg-gray-700/60`}>
                    <span aria-hidden="true">{cfg.emoji}</span>
                  </div>
                  <div>
                    <p className={`text-2xl font-bold ${cfg.text}`}>{healthSummary[status] || 0}</p>
                    <p className="text-sm text-gray-500 dark:text-gray-400">{cfg.label}</p>
                  </div>
                </div>
              </CardBody>
            </Card>
          );
        })}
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
              <TableHeader>Client</TableHeader>
              <TableHeader>Status</TableHeader>
              <TableHeader>Health</TableHeader>
              <TableHeader>Start Date</TableHeader>
              {isSuperAdmin && <TableHeader>Actions</TableHeader>}
            </TableRow>
          </TableHead>
          <TableBody>
            {loading ? (
              <TableRow>
                <TableCell colSpan={isSuperAdmin ? 6 : 5} className="text-center py-8">
                  <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary-900 mx-auto"></div>
                </TableCell>
              </TableRow>
            ) : projects.length === 0 ? (
              <TableRow>
                <TableCell colSpan={isSuperAdmin ? 6 : 5} className="text-center py-8 text-gray-500">No projects found</TableCell>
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
                  <TableCell>{project.client?.companyName}</TableCell>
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
                        onClick={(e) => { e.stopPropagation(); if (window.confirm(`Delete "${project.name}"?`)) { projectAPI.delete(project._id).then(() => { toast.success('Project deleted'); fetchProjects(); fetchHealthSummary(); }).catch(() => toast.error('Failed to delete')); } }}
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

export default Projects;
