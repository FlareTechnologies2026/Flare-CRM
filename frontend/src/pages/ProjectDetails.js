import React, { useState, useEffect } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { ArrowLeftIcon, PlusIcon } from '@heroicons/react/24/outline';
import { Card, CardHeader, CardBody } from '../components/common/Card';
import { StatusBadge } from '../components/common/Badge';
import { projectAPI } from '../services/api';
import { useCurrency } from '../context/CurrencyContext';
import toast from 'react-hot-toast';
import { formatDate } from '../utils/dateUtils';

const ProjectDetails = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const { formatCurrency } = useCurrency();
  const [project, setProject] = useState(null);
  const [loading, setLoading] = useState(true);
  const [updatingField, setUpdatingField] = useState(null);

  useEffect(() => {
    fetchProject();
  }, [id]);

  const fetchProject = async () => {
    try {
      const response = await projectAPI.getOne(id);
      setProject(response.data.data);
    } catch (error) {
      toast.error('Project not found');
      navigate('/projects');
    } finally {
      setLoading(false);
    }
  };

  const handleStatusChange = async (newStatus) => {
    if (!project || newStatus === project.status) return;
    setUpdatingField('status');
    try {
      await projectAPI.update(project._id, { status: newStatus });
      toast.success('Project status updated');
      await fetchProject();
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to update status');
    } finally {
      setUpdatingField(null);
    }
  };

  const handlePriorityChange = async (newPriority) => {
    if (!project || newPriority === project.priority) return;
    setUpdatingField('priority');
    try {
      await projectAPI.update(project._id, { priority: newPriority });
      toast.success('Project priority updated');
      await fetchProject();
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to update priority');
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

  if (!project) return null;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div className="flex items-center">
          <button onClick={() => navigate('/projects')} className="mr-4 text-gray-500 hover:text-gray-700">
            <ArrowLeftIcon className="h-6 w-6" />
          </button>
          <div>
            <div className="flex items-center gap-3">
              <h1 className="text-2xl font-bold text-gray-900 dark:text-white">{project.name}</h1>
              <StatusBadge status={project.status} />
              <select
                value={project.status}
                onChange={(e) => handleStatusChange(e.target.value)}
                disabled={updatingField === 'status'}
                className="input w-auto text-sm py-1"
                aria-label="Project status"
              >
                <option value="planning">Planning</option>
                <option value="in_progress">In Progress</option>
                <option value="on_hold">On Hold</option>
                <option value="review">Review</option>
                <option value="completed">Completed</option>
                <option value="cancelled">Cancelled</option>
              </select>
              <StatusBadge status={project.health} />
            </div>
            <p className="text-gray-500 dark:text-gray-400">{project.code} • {project.client?.companyName}</p>
          </div>
        </div>
      </div>

      {/* Progress Bar */}
      <Card>
        <CardBody>
          <div className="flex items-center justify-between mb-2">
            <span className="text-sm font-medium text-gray-700 dark:text-gray-300">Progress</span>
            <span className="text-sm font-medium text-primary-900 dark:text-accent-500">{project.completionPercentage}%</span>
          </div>
          <div className="w-full h-3 bg-gray-200 dark:bg-gray-700 rounded-full">
            <div
              className="h-3 rounded-full bg-primary-900"
              style={{ width: `${project.completionPercentage}%` }}
            />
          </div>
          <div className="flex justify-between mt-2 text-xs text-gray-500">
            <span>Start: {formatDate(project.startDate, 'MMM d, yyyy')}</span>
            <span>
              {project.actualEndDate
                ? `Ended: ${formatDate(project.actualEndDate, 'MMM d, yyyy')}`
                : 'In progress'}
            </span>
          </div>
        </CardBody>
      </Card>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 space-y-6">
          {/* Milestones */}
          <Card>
            <CardHeader>
              <h3 className="text-lg font-semibold">Milestones</h3>
            </CardHeader>
            <CardBody>
              {project.milestones?.length > 0 ? (
                <div className="space-y-4">
                  {project.milestones.map((milestone, index) => (
                    <div key={index} className="flex items-center justify-between p-4 border border-gray-200 dark:border-gray-700 rounded-lg">
                      <div>
                        <p className="font-medium text-gray-900 dark:text-white">{milestone.name}</p>
                        <p className="text-sm text-gray-500">Due: {formatDate(milestone.dueDate, 'MMM d, yyyy')}</p>
                      </div>
                      <StatusBadge status={milestone.status} />
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-gray-500 text-center py-4">No milestones defined</p>
              )}
            </CardBody>
          </Card>

          {/* Team */}
          <Card>
            <CardHeader>
              <h3 className="text-lg font-semibold">Team</h3>
            </CardHeader>
            <CardBody>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {project.team?.map((member, index) => (
                  <div key={index} className="flex items-center p-3 bg-gray-50 dark:bg-gray-700 rounded-lg">
                    <div className="h-10 w-10 rounded-full bg-primary-100 dark:bg-primary-800 flex items-center justify-center">
                      <span className="text-sm font-medium text-primary-900 dark:text-white">
                        {member.user?.firstName?.[0]}{member.user?.lastName?.[0]}
                      </span>
                    </div>
                    <div className="ml-3">
                      <p className="font-medium text-gray-900 dark:text-white">
                        {member.user?.firstName} {member.user?.lastName}
                      </p>
                      <p className="text-sm text-gray-500 capitalize">{member.role?.replace('_', ' ')}</p>
                    </div>
                    <span className="ml-auto text-sm text-gray-500">{member.allocation}%</span>
                  </div>
                ))}
                {(!project.team || project.team.length === 0) && (
                  <p className="text-gray-500 col-span-2 text-center py-4">No team members assigned</p>
                )}
              </div>
            </CardBody>
          </Card>
        </div>

        <div className="space-y-6">
          <Card>
            <CardHeader>
              <h3 className="text-lg font-semibold">Budget</h3>
            </CardHeader>
            <CardBody className="space-y-4">
              <div>
                <dt className="text-sm text-gray-500">Actual Spent</dt>
                <dd className="text-2xl font-bold text-primary-900 dark:text-white">
                  {formatCurrency(project.budget?.actual || 0)}
                </dd>
              </div>
              {project.budget?.breakdown?.length > 0 && (
                <div className="pt-2 border-t border-gray-200 dark:border-gray-700 space-y-2">
                  <dt className="text-sm text-gray-500">Breakdown</dt>
                  {project.budget.breakdown.map((item, index) => (
                    <div key={index} className="flex justify-between text-sm">
                      <span className="capitalize text-gray-600 dark:text-gray-300">{item.category}</span>
                      <span>{formatCurrency(item.actualAmount || 0)}</span>
                    </div>
                  ))}
                </div>
              )}
            </CardBody>
          </Card>

          <Card>
            <CardHeader>
              <h3 className="text-lg font-semibold">Details</h3>
            </CardHeader>
            <CardBody className="space-y-3 text-sm">
              <div className="flex justify-between">
                <span className="text-gray-500">Project Manager</span>
                <span className="font-medium">
                  {project.projectManager
                    ? `${project.projectManager.firstName} ${project.projectManager.lastName}`
                    : 'Unassigned'}
                </span>
              </div>
              <div className="flex justify-between items-center">
                <span className="text-gray-500">Priority</span>
                <div className="flex items-center gap-2">
                  <StatusBadge status={project.priority} />
                  <select
                    value={project.priority}
                    onChange={(e) => handlePriorityChange(e.target.value)}
                    disabled={updatingField === 'priority'}
                    className="input w-auto text-sm py-1"
                    aria-label="Project priority"
                  >
                    <option value="low">Low</option>
                    <option value="medium">Medium</option>
                    <option value="high">High</option>
                    <option value="critical">Critical</option>
                  </select>
                </div>
              </div>
            </CardBody>
          </Card>
        </div>
      </div>
    </div>
  );
};

export default ProjectDetails;
