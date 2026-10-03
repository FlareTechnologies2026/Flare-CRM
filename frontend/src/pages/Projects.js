import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { PlusIcon, MagnifyingGlassIcon, BuildingOfficeIcon } from '@heroicons/react/24/outline';
import { Card, CardBody } from '../components/common/Card';
import { getHealthConfig } from '../components/common/HealthIndicator';
import { projectAPI, dashboardAPI } from '../services/api';
import { useAuth } from '../context/AuthContext';

const HEALTH_ORDER = ['critical', 'average', 'good', 'perfect'];

const Projects = () => {
  const navigate = useNavigate();
  const { isSuperAdmin, user } = useAuth();
  const [clients, setClients] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [healthSummary, setHealthSummary] = useState({ critical: 0, average: 0, good: 0, perfect: 0 });

  useEffect(() => {
    fetchClients();
  }, []);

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

  const fetchClients = async () => {
    try {
      setLoading(true);
      const response = await projectAPI.getClients();
      setClients(response.data.data);
    } catch (error) {
      console.error('Error fetching clients:', error);
    } finally {
      setLoading(false);
    }
  };

  const filteredClients = clients.filter(c =>
    !search || (c.companyName || '').toLowerCase().includes(search.toLowerCase())
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white">Projects</h1>
          <p className="text-gray-500 dark:text-gray-400">Pick a client to see their projects</p>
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
          <div className="relative max-w-md">
            <MagnifyingGlassIcon className="h-5 w-5 absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search clients..."
              className="input pl-10"
            />
          </div>
        </CardBody>
      </Card>

      {loading ? (
        <div className="text-center py-8">
          <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary-900 mx-auto"></div>
        </div>
      ) : filteredClients.length === 0 ? (
        <Card>
          <CardBody>
            <p className="text-center py-4 text-gray-500">No clients with projects found</p>
          </CardBody>
        </Card>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {filteredClients.map((client) => (
            <button
              key={client._id}
              type="button"
              onClick={() => navigate(`/projects/client/${client._id}`)}
              className="text-left"
            >
              <Card className="hover:shadow-md transition-shadow">
                <CardBody>
                  <div className="flex items-center gap-3">
                    <div className="h-10 w-10 rounded-lg flex items-center justify-center bg-blue-50 dark:bg-blue-900/30">
                      <BuildingOfficeIcon className="h-5 w-5 text-blue-600 dark:text-blue-400" />
                    </div>
                    <div className="min-w-0">
                      <p className="font-semibold text-gray-900 dark:text-white truncate">{client.companyName}</p>
                      <p className="text-sm text-gray-500 dark:text-gray-400">
                        {client.projectCount} {client.projectCount === 1 ? 'project' : 'projects'}
                      </p>
                    </div>
                  </div>
                </CardBody>
              </Card>
            </button>
          ))}
        </div>
      )}
    </div>
  );
};

export default Projects;
