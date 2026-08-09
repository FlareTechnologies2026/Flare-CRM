import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { PlusIcon, MagnifyingGlassIcon, TrashIcon } from '@heroicons/react/24/outline';
import { Card, CardBody } from '../components/common/Card';
import { Table, TableHead, TableBody, TableRow, TableHeader, TableCell, Pagination } from '../components/common/Table';
import { StatusBadge } from '../components/common/Badge';
import { projectAPI } from '../services/api';
import { useAuth } from '../context/AuthContext';
import toast from 'react-hot-toast';
import { format } from 'date-fns';

const Projects = () => {
  const navigate = useNavigate();
  const { isSuperAdmin } = useAuth();
  const [projects, setProjects] = useState([]);
  const [loading, setLoading] = useState(true);
  const [pagination, setPagination] = useState({ page: 1, limit: 10, total: 0, totalPages: 1 });
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');

  useEffect(() => {
    fetchProjects();
  }, [pagination.page, statusFilter]);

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
        {isSuperAdmin && (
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
              <TableHeader>Client</TableHeader>
              <TableHeader>Service</TableHeader>
              <TableHeader>Status</TableHeader>
              <TableHeader>Health</TableHeader>
              <TableHeader>Progress</TableHeader>
              <TableHeader>End Date</TableHeader>
              {isSuperAdmin && <TableHeader>Actions</TableHeader>}
            </TableRow>
          </TableHead>
          <TableBody>
            {loading ? (
              <TableRow>
                <TableCell colSpan={7} className="text-center py-8">
                  <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary-900 mx-auto"></div>
                </TableCell>
              </TableRow>
            ) : projects.length === 0 ? (
              <TableRow>
                <TableCell colSpan={7} className="text-center py-8 text-gray-500">No projects found</TableCell>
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
                  <TableCell>
                    <span className="badge" style={{ backgroundColor: project.service?.color + '20', color: project.service?.color }}>
                      {project.service?.name}
                    </span>
                  </TableCell>
                  <TableCell><StatusBadge status={project.status} /></TableCell>
                  <TableCell><StatusBadge status={project.health} /></TableCell>
                  <TableCell>
                    <div className="flex items-center">
                      <div className="w-16 h-2 bg-gray-200 dark:bg-gray-700 rounded-full mr-2">
                        <div
                          className="h-2 rounded-full bg-primary-900"
                          style={{ width: `${project.completionPercentage || 0}%` }}
                        />
                      </div>
                      <span className="text-sm">{project.completionPercentage || 0}%</span>
                    </div>
                  </TableCell>
                  <TableCell>{format(new Date(project.estimatedEndDate), 'MMM d, yyyy')}</TableCell>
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

export default Projects;
