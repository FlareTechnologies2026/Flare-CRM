import React, { useState, useEffect, useMemo } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { Tab } from '@headlessui/react';
import { ArrowLeftIcon, PlusIcon, TrashIcon, CalendarIcon, PaperClipIcon, ArrowPathIcon, XMarkIcon } from '@heroicons/react/24/outline';
import { Card, CardHeader, CardBody } from '../components/common/Card';
import { StatusBadge, getStatusColorClasses, getStatusLabel } from '../components/common/Badge';
import { getHealthConfig } from '../components/common/HealthIndicator';
import Modal from '../components/common/Modal';
import EmployeePicker from '../components/common/EmployeePicker';
import { projectAPI, cardAPI, userAPI } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { useCurrency } from '../context/CurrencyContext';
import toast from 'react-hot-toast';
import { formatDate } from '../utils/dateUtils';

const TEAM_ROLES = [
  { value: 'project_manager', label: 'Project Manager' },
  { value: 'tech_lead', label: 'Tech Lead' },
  { value: 'developer', label: 'Developer' },
  { value: 'designer', label: 'Designer' },
  { value: 'qa', label: 'QA' },
  { value: 'devops', label: 'DevOps' },
  { value: 'consultant', label: 'Consultant' }
];

const WEEKDAY_LABELS = [
  { value: 0, label: 'Sun' },
  { value: 1, label: 'Mon' },
  { value: 2, label: 'Tue' },
  { value: 3, label: 'Wed' },
  { value: 4, label: 'Thu' },
  { value: 5, label: 'Fri' },
  { value: 6, label: 'Sat' }
];

const HOUR_OPTIONS = Array.from({ length: 12 }, (_, i) => String(i + 1));
const MINUTE_OPTIONS = Array.from({ length: 60 }, (_, i) => String(i).padStart(2, '0'));

const emptyDeadlineFields = () => ({
  deadlineDate: '',
  deadlineHour: '',
  deadlineMinute: '',
  deadlinePeriod: ''
});

const hour12To24 = (hour, period) => {
  const h = parseInt(hour, 10);
  if (period === 'AM') return h === 12 ? 0 : h;
  return h === 12 ? 12 : h + 12;
};

const combineDeadline = ({ deadlineDate, deadlineHour, deadlineMinute, deadlinePeriod }) => {
  if (!deadlineDate) return null;
  const [year, month, day] = deadlineDate.split('-').map(Number);
  const hour24 = hour12To24(deadlineHour, deadlinePeriod);
  const minute = parseInt(deadlineMinute, 10);
  return new Date(year, month - 1, day, hour24, minute, 0).toISOString();
};

const parseDeadlineToFields = (deadline) => {
  if (!deadline) return emptyDeadlineFields();
  const d = new Date(deadline);
  if (Number.isNaN(d.getTime())) return emptyDeadlineFields();
  const hours24 = d.getHours();
  const period = hours24 >= 12 ? 'PM' : 'AM';
  let hour12 = hours24 % 12;
  if (hour12 === 0) hour12 = 12;
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return {
    deadlineDate: `${yyyy}-${mm}-${dd}`,
    deadlineHour: String(hour12),
    deadlineMinute: String(d.getMinutes()).padStart(2, '0'),
    deadlinePeriod: period
  };
};

const deadlineTimeComplete = ({ deadlineHour, deadlineMinute, deadlinePeriod }) =>
  deadlineHour !== '' && deadlineMinute !== '' && !!deadlinePeriod;

const defaultRecurrence = () => ({ type: 'none', daysOfWeek: [], dayOfMonth: '' });
const defaultCardForm = () => ({
  title: '',
  description: '',
  fileLink: '',
  status: 'todo',
  assignees: [],
  ...emptyDeadlineFields(),
  recurrence: defaultRecurrence()
});

const DeadlineFields = ({ values, onChange, required }) => (
  <div className="space-y-2">
    <input
      type="date"
      className="input w-full"
      value={values.deadlineDate}
      required={required}
      onChange={(e) => onChange({ ...values, deadlineDate: e.target.value })}
    />
    <div className="grid grid-cols-3 gap-2">
      <select
        className="input"
        value={values.deadlineHour}
        required={required || !!values.deadlineDate}
        onChange={(e) => onChange({ ...values, deadlineHour: e.target.value })}
        aria-label="Hour"
      >
        <option value="">Hour</option>
        {HOUR_OPTIONS.map((h) => (
          <option key={h} value={h}>{h}</option>
        ))}
      </select>
      <select
        className="input"
        value={values.deadlineMinute}
        required={required || !!values.deadlineDate}
        onChange={(e) => onChange({ ...values, deadlineMinute: e.target.value })}
        aria-label="Minute"
      >
        <option value="">Min</option>
        {MINUTE_OPTIONS.map((m) => (
          <option key={m} value={m}>{m}</option>
        ))}
      </select>
      <select
        className="input"
        value={values.deadlinePeriod}
        required={required || !!values.deadlineDate}
        onChange={(e) => onChange({ ...values, deadlinePeriod: e.target.value })}
        aria-label="AM or PM"
      >
        <option value="">AM/PM</option>
        <option value="AM">AM</option>
        <option value="PM">PM</option>
      </select>
    </div>
  </div>
);

const ProjectDetails = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { formatCurrency } = useCurrency();
  const [project, setProject] = useState(null);
  const [loading, setLoading] = useState(true);
  const [updatingField, setUpdatingField] = useState(null);
  const [cards, setCards] = useState([]);
  const [deadlineHealth, setDeadlineHealth] = useState(100);
  const [healthStatus, setHealthStatus] = useState('perfect');
  const [cardModalOpen, setCardModalOpen] = useState(false);
  const [editingCard, setEditingCard] = useState(null);
  const [cardForm, setCardForm] = useState(defaultCardForm);
  const [savingCard, setSavingCard] = useState(false);
  const [deadlinePromptCard, setDeadlinePromptCard] = useState(null);
  const [deadlinePromptValue, setDeadlinePromptValue] = useState(emptyDeadlineFields);
  const [cardAssigneeFilter, setCardAssigneeFilter] = useState('');
  const [addMemberOpen, setAddMemberOpen] = useState(false);
  const [assignableUsers, setAssignableUsers] = useState([]);
  const [memberForm, setMemberForm] = useState({ user: '', role: 'developer' });
  const [savingMember, setSavingMember] = useState(false);

  const canEditProject = user?.role === 'superadmin' || (user?.permissions || []).includes('projects.edit');
  const canManageCards = user?.role === 'superadmin' || user?.role === 'admin';
  const cardAssignees = useMemo(() => {
    const map = new Map();
    cards.forEach(c => (c.assignees || []).forEach(a => {
      if (a._id) map.set(a._id, `${a.firstName} ${a.lastName}`);
    }));
    return Array.from(map, ([id, name]) => ({ id, name }));
  }, [cards]);
  const visibleCards = cards.filter(c => {
    if (!cardAssigneeFilter) return true;
    const ids = (c.assignees || []).map(a => a._id || a);
    if (cardAssigneeFilter === 'me') return ids.includes(user._id);
    return ids.includes(cardAssigneeFilter);
  });
  const cardAssigneeOptions = useMemo(() => {
    if (!project) return [];
    const map = new Map();
    (project.team || []).forEach((m) => {
      if (m.user?._id) map.set(m.user._id, m.user);
    });
    if (project.projectManager?._id) {
      map.set(project.projectManager._id, project.projectManager);
    }
    return Array.from(map.values());
  }, [project]);

  useEffect(() => {
    fetchProject();
    fetchCards();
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

  const fetchCards = async () => {
    try {
      const response = await cardAPI.getAll(id);
      setCards(response.data.data);
      setDeadlineHealth(response.data.deadlineHealth);
      setHealthStatus(response.data.healthStatus);
    } catch (error) {
      toast.error('Failed to load cards');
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

  const openNewCardModal = () => {
    setEditingCard(null);
    setCardForm(defaultCardForm());
    setCardModalOpen(true);
  };

  const openEditCardModal = (card) => {
    setEditingCard(card);
    setCardForm({
      title: card.title,
      description: card.description || '',
      fileLink: card.fileLink || '',
      status: card.status,
      assignees: card.assignees || [],
      ...parseDeadlineToFields(card.deadline),
      recurrence: {
        type: card.recurrence?.type || 'none',
        daysOfWeek: card.recurrence?.daysOfWeek || [],
        dayOfMonth: card.recurrence?.dayOfMonth != null ? String(card.recurrence.dayOfMonth) : ''
      }
    });
    setCardModalOpen(true);
  };

  const handleSaveCard = async () => {
    if (!cardForm.title.trim()) {
      toast.error('Title is required');
      return;
    }
    if (cardForm.status === 'in_progress' && !cardForm.deadlineDate) {
      toast.error('A deadline is required for an In Progress card');
      return;
    }
    if (cardForm.deadlineDate && !deadlineTimeComplete(cardForm)) {
      toast.error('Please select a deadline time (hour, minute, and AM/PM)');
      return;
    }
    if (cardForm.recurrence.type === 'weekly' && cardForm.recurrence.daysOfWeek.length === 0) {
      toast.error('Select at least one weekday for weekly recurrence');
      return;
    }
    if (cardForm.recurrence.type === 'monthly') {
      const day = parseInt(cardForm.recurrence.dayOfMonth, 10);
      if (!day || day < 1 || day > 31) {
        toast.error('Enter a day of month between 1 and 31');
        return;
      }
    }
    if (cardForm.assignees.length === 0 && (!editingCard || editingCard.assignees.length > 0)) {
      toast.error('Select at least one team member');
      return;
    }
    setSavingCard(true);
    try {
      const recurrence = { type: cardForm.recurrence.type };
      if (cardForm.recurrence.type === 'weekly') {
        recurrence.daysOfWeek = cardForm.recurrence.daysOfWeek;
      }
      if (cardForm.recurrence.type === 'monthly') {
        recurrence.dayOfMonth = parseInt(cardForm.recurrence.dayOfMonth, 10);
      }
      const payload = {
        title: cardForm.title,
        description: cardForm.description,
        fileLink: cardForm.fileLink,
        status: cardForm.status,
        assignees: cardForm.assignees.map(u => u._id),
        deadline: combineDeadline(cardForm),
        recurrence
      };
      if (editingCard) {
        await cardAPI.update(id, editingCard._id, payload);
        toast.success('Card updated');
      } else {
        await cardAPI.create(id, payload);
        toast.success('Card created');
      }
      setCardModalOpen(false);
      await fetchCards();
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to save card');
    } finally {
      setSavingCard(false);
    }
  };

  const handleCardStatusChange = async (card, newStatus) => {
    if (newStatus === 'in_progress' && card.status === 'todo' && !card.deadline) {
      setDeadlinePromptCard(card);
      setDeadlinePromptValue(emptyDeadlineFields());
      return;
    }
    try {
      await cardAPI.update(id, card._id, { status: newStatus });
      await fetchCards();
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to update card status');
    }
  };

  const handleConfirmDeadlinePrompt = async () => {
    if (!deadlinePromptValue.deadlineDate) {
      toast.error('Please select a deadline');
      return;
    }
    if (!deadlineTimeComplete(deadlinePromptValue)) {
      toast.error('Please select a deadline time (hour, minute, and AM/PM)');
      return;
    }
    try {
      await cardAPI.update(id, deadlinePromptCard._id, {
        status: 'in_progress',
        deadline: combineDeadline(deadlinePromptValue)
      });
      setDeadlinePromptCard(null);
      await fetchCards();
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to update card status');
    }
  };

  const handleDeleteCard = async (card) => {
    if (!window.confirm(`Delete card "${card.title}"?`)) return;
    try {
      await cardAPI.delete(id, card._id);
      toast.success('Card deleted');
      await fetchCards();
    } catch (error) {
      toast.error('Failed to delete card');
    }
  };

  const openAddMemberModal = async () => {
    setMemberForm({ user: '', role: 'developer' });
    setAddMemberOpen(true);
    try {
      const response = await userAPI.getAssignable();
      setAssignableUsers(response.data.data || []);
    } catch (error) {
      console.error('Error fetching assignable users:', error);
      toast.error('Failed to load employees');
    }
  };

  const handleAddTeamMember = async (e) => {
    e.preventDefault();
    if (!memberForm.user) {
      toast.error('Select an employee');
      return;
    }
    setSavingMember(true);
    try {
      await projectAPI.addTeamMember(project._id, {
        user: memberForm.user,
        role: memberForm.role
      });
      toast.success('Team member added');
      setAddMemberOpen(false);
      await fetchProject();
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to add team member');
    } finally {
      setSavingMember(false);
    }
  };

  const handleRemoveTeamMember = async (member) => {
    const name = member.user
      ? `${member.user.firstName} ${member.user.lastName}`
      : 'this member';
    if (!window.confirm(`Remove ${name} from the team?`)) return;
    try {
      await projectAPI.removeTeamMember(project._id, member._id);
      toast.success('Team member removed');
      await fetchProject();
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to remove team member');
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

  const isCardOverdue = (card) =>
    card.deadline && card.status !== 'done' && new Date(card.deadline) < new Date();
  const isCardLocked = (card) => card.status === 'done' || project.status === 'completed';

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center">
          <button onClick={() => navigate('/projects')} className="mr-4 text-gray-500 hover:text-gray-700">
            <ArrowLeftIcon className="h-6 w-6" />
          </button>
          <div>
            <div className="flex items-center gap-3">
              <h1 className="text-2xl font-bold text-gray-900 dark:text-white">{project.name}</h1>
              <select
                value={project.status}
                onChange={(e) => handleStatusChange(e.target.value)}
                disabled={updatingField === 'status' || project.status === 'completed'}
                className={`appearance-auto cursor-pointer rounded-full border-0 pl-3 pr-3 py-1.5 text-sm font-medium focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-50 disabled:cursor-not-allowed ${getStatusColorClasses(project.status)}`}
                aria-label="Project status"
              >
                <option value="planning">Planning</option>
                <option value="in_progress">In Progress</option>
                <option value="on_hold">On Hold</option>
                <option value="review">Review</option>
                <option value="completed">Completed</option>
                <option value="cancelled">Cancelled</option>
              </select>
            </div>
            <p className="text-gray-500 dark:text-gray-400">{project.code} • {project.client?.companyName}</p>
          </div>
        </div>
        {project.status === 'completed' ? (
          <button
            onClick={() => handleStatusChange('in_progress')}
            disabled={updatingField === 'status'}
            className="btn btn-secondary text-sm flex-shrink-0"
          >
            Restart Project
          </button>
        ) : (
          <button
            onClick={() => {
              if (window.confirm('End this project? It will become read-only until restarted.')) {
                handleStatusChange('completed');
              }
            }}
            disabled={updatingField === 'status'}
            className="btn btn-danger text-sm flex-shrink-0"
          >
            End Project
          </button>
        )}
      </div>
      {project.status === 'completed' && (
        <div className="rounded-lg bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 px-4 py-3 text-sm text-amber-800 dark:text-amber-300">
          This project has ended and is read-only. Click "Restart Project" to make changes again.
        </div>
      )}

      {/* Project Health */}
      <Card>
        <CardBody>
          <div className="flex items-center justify-between mb-3">
            <span className="text-base font-medium text-gray-700 dark:text-gray-300">
              Project health: <span className={getHealthConfig(healthStatus).text}>{getHealthConfig(healthStatus).label}</span>{' '}
              <span className="text-2xl align-middle" aria-hidden="true">{getHealthConfig(healthStatus).emoji}</span>
            </span>
            <span className={`text-3xl font-bold ${getHealthConfig(healthStatus).text}`}>{deadlineHealth}%</span>
          </div>
          <div className="w-full h-5 bg-gray-200 dark:bg-gray-700 rounded-full overflow-hidden">
            <div
              className={`h-5 rounded-full transition-all duration-500 ${getHealthConfig(healthStatus).bar}`}
              style={{ width: `${deadlineHealth}%` }}
            />
          </div>
          {deadlineHealth <= 20 && (
            <p className="mt-2 text-xs font-medium text-red-600 dark:text-red-400">
              Project health is critically low — resolve missed deadlines before creating new cards.
            </p>
          )}
          <div className="flex justify-between items-center mt-2 text-sm text-gray-500">
            <span>Start: {formatDate(project.startDate, 'MMM d, yyyy')}</span>
            <span className="flex items-center gap-2">
              <StatusBadge status={project.status} />
              {project.status === 'completed' && project.actualEndDate && (
                <span className="text-xs text-gray-400">Ended {formatDate(project.actualEndDate, 'MMM d, yyyy')}</span>
              )}
            </span>
          </div>
        </CardBody>
      </Card>

      {/* Cards board — full width */}
      <Card>
        <CardHeader action={
          <button
            onClick={openNewCardModal}
            disabled={project.status === 'completed'}
            className="btn btn-primary flex items-center gap-1 text-sm disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <PlusIcon className="h-4 w-4" /> Add Card
          </button>
        }>
          <div className="flex items-center gap-4 flex-wrap">
            <h3 className="text-lg font-semibold">Cards</h3>
            {canManageCards ? (
              <select
                value={cardAssigneeFilter}
                onChange={(e) => setCardAssigneeFilter(e.target.value)}
                className="input w-auto text-xs py-1.5"
                aria-label="Filter cards by employee"
              >
                <option value="">All employees</option>
                {cardAssignees.map(a => (
                  <option key={a.id} value={a.id}>{a.name}</option>
                ))}
              </select>
            ) : (
              <button
                onClick={() => setCardAssigneeFilter(cardAssigneeFilter === 'me' ? '' : 'me')}
                className={`btn text-xs ${cardAssigneeFilter === 'me' ? 'btn-primary' : 'btn-secondary'}`}
              >
                {cardAssigneeFilter === 'me' ? 'Showing my cards' : 'My cards'}
              </button>
            )}
          </div>
        </CardHeader>
        <CardBody>
          <Tab.Group>
            <Tab.List className="flex gap-2 border-b border-gray-200 dark:border-gray-700 mb-4">
              {['todo', 'in_progress', 'done'].map(status => (
                <Tab
                  key={status}
                  className={({ selected }) =>
                    `px-4 py-2.5 text-base font-medium border-b-2 -mb-px transition-colors ${
                      selected
                        ? 'border-primary-900 text-primary-900 dark:border-accent-500 dark:text-accent-500'
                        : 'border-transparent text-gray-500 hover:text-gray-700 dark:hover:text-gray-300'
                    }`
                  }
                >
                  <span className="flex items-center gap-2">
                    <span>{getStatusLabel(status)}</span>
                    <span className="text-xs text-gray-400">{visibleCards.filter(c => c.status === status).length}</span>
                  </span>
                </Tab>
              ))}
            </Tab.List>
            <Tab.Panels>
              {['todo', 'in_progress', 'done'].map(status => (
                <Tab.Panel key={status}>
                  <div className="flex gap-3 overflow-x-auto pb-3 -mx-1 px-1 snap-x snap-mandatory scroll-smooth board-scrollbar animate-fade-in">
                    {visibleCards.filter(c => c.status === status).length === 0 ? (
                      <p className="text-sm text-gray-400 py-8">No cards</p>
                    ) : (
                      visibleCards.filter(c => c.status === status).map(card => (
                    <div
                      key={card._id}
                      className="w-72 flex-shrink-0 snap-start p-4 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 shadow-sm hover:shadow-md hover:-translate-y-0.5 transition-all duration-200"
                    >
                      <div className="flex items-start justify-between gap-2">
                        {isCardLocked(card) ? (
                          <div className="flex-1 min-w-0">
                            <p className="font-semibold text-gray-900 dark:text-white break-words">{card.title}</p>
                            {card.description && (
                              <p className="text-xs text-gray-500 dark:text-gray-400 mt-1 break-words">{card.description}</p>
                            )}
                          </div>
                        ) : (
                          <button onClick={() => openEditCardModal(card)} className="text-left flex-1 min-w-0">
                            <p className="font-semibold text-gray-900 dark:text-white break-words">{card.title}</p>
                            {card.description && (
                              <p className="text-xs text-gray-500 dark:text-gray-400 mt-1 break-words">{card.description}</p>
                            )}
                          </button>
                        )}
                        <button onClick={() => handleDeleteCard(card)} className="text-gray-400 hover:text-red-500 flex-shrink-0">
                          <TrashIcon className="h-4 w-4" />
                        </button>
                      </div>

                      {card.deadline && (
                        <span className={`inline-flex items-center gap-1 mt-2 px-2 py-0.5 rounded-full text-[11px] font-medium ${
                          isCardOverdue(card)
                            ? 'bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300'
                            : 'bg-gray-100 text-gray-600 dark:bg-gray-700 dark:text-gray-300'
                        }`}>
                          <CalendarIcon className="h-3 w-3" />
                          Due {formatDate(card.deadline, 'MMM d, yyyy h:mm a')}
                        </span>
                      )}

                      {card.recurrence?.type && card.recurrence.type !== 'none' && (
                        <span className="inline-flex items-center gap-1 mt-2 ml-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-indigo-50 text-indigo-700 dark:bg-indigo-900/40 dark:text-indigo-300">
                          <ArrowPathIcon className="h-3 w-3" />
                          Recurring
                        </span>
                      )}

                      {card.assignees?.length > 0 && (
                        <div className="flex -space-x-1.5 mt-3">
                          {card.assignees.map(u => (
                            <div
                              key={u._id}
                              title={`${u.firstName} ${u.lastName}`}
                              className="h-6 w-6 rounded-full bg-primary-100 dark:bg-primary-800 flex items-center justify-center ring-2 ring-white dark:ring-gray-800"
                            >
                              <span className="text-[10px] font-medium text-primary-900 dark:text-white">
                                {u.firstName?.[0]}{u.lastName?.[0]}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}

                      <p className="text-[11px] text-gray-400 dark:text-gray-500 mt-2">
                        Created By: {card.createdBy
                          ? `${card.createdBy.firstName} ${card.createdBy.lastName}`
                          : 'Unknown'}
                      </p>

                      {card.fileLink && (
                        <a
                          href={card.fileLink}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={(e) => e.stopPropagation()}
                          className="mt-2 inline-flex items-center gap-1 text-[11px] text-primary-600 hover:text-primary-800 dark:text-primary-400 break-all"
                        >
                          <PaperClipIcon className="h-3 w-3 flex-shrink-0" />
                          Attached file
                        </a>
                      )}

                      <select
                        value={card.status}
                        onChange={(e) => handleCardStatusChange(card, e.target.value)}
                        disabled={isCardLocked(card)}
                        className="input w-full text-xs py-1.5 mt-3 disabled:opacity-50 disabled:cursor-not-allowed"
                        aria-label="Card status"
                      >
                        <option value="todo">To Do</option>
                        <option value="in_progress">In Progress</option>
                        <option value="done">Done</option>
                      </select>
                    </div>
                      ))
                    )}
                  </div>
                </Tab.Panel>
              ))}
            </Tab.Panels>
          </Tab.Group>
        </CardBody>
      </Card>

      <div className="space-y-6">
          <Card>
            <CardHeader action={
              canEditProject && project.status !== 'completed' ? (
                <button
                  onClick={openAddMemberModal}
                  className="btn btn-primary flex items-center gap-1 text-sm"
                >
                  <PlusIcon className="h-4 w-4" /> Add member
                </button>
              ) : null
            }>
              <h3 className="text-lg font-semibold">Team</h3>
            </CardHeader>
            <CardBody>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {project.team?.map((member) => (
                  <div key={member._id} className="flex items-center p-3 bg-gray-50 dark:bg-gray-700 rounded-lg">
                    <div className="h-10 w-10 rounded-full bg-primary-100 dark:bg-primary-800 flex items-center justify-center">
                      <span className="text-sm font-medium text-primary-900 dark:text-white">
                        {member.user?.firstName?.[0]}{member.user?.lastName?.[0]}
                      </span>
                    </div>
                    <div className="ml-3 min-w-0 flex-1">
                      <p className="font-medium text-gray-900 dark:text-white">
                        {member.user?.firstName} {member.user?.lastName}
                      </p>
                      <p className="text-sm text-gray-500 capitalize">{member.role?.replace('_', ' ')}</p>
                    </div>
                    <span className="ml-2 text-sm text-gray-500 flex-shrink-0">{member.allocation}%</span>
                    {canEditProject && project.status !== 'completed' && (
                      <button
                        onClick={() => handleRemoveTeamMember(member)}
                        className="ml-2 p-1 text-gray-400 hover:text-red-500 flex-shrink-0"
                        title="Remove from team"
                        aria-label="Remove from team"
                      >
                        <XMarkIcon className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                ))}
                {(!project.team || project.team.length === 0) && (
                  <p className="text-gray-500 col-span-2 text-center py-4">No team members assigned</p>
                )}
              </div>
            </CardBody>
          </Card>

          {/* Disconnected: project budget UI removed per buildspec-18. Backend
          (Project.budget, updateActualBudget, budgetItemSchema) is untouched —
          re-enable by uncommenting this block if budget tracking returns. */}
          {/*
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
          */}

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
              {project.description && (
                <div className="pt-3 border-t border-gray-100 dark:border-gray-700">
                  <p className="text-gray-500 mb-1">Description</p>
                  <p className="text-gray-900 dark:text-gray-100 whitespace-pre-wrap">
                    {project.description}
                  </p>
                </div>
              )}
              {project.notes && (
                <div className="pt-3 border-t border-gray-100 dark:border-gray-700">
                  <p className="text-gray-500 mb-1">Notes</p>
                  <p className="text-gray-900 dark:text-gray-100 whitespace-pre-wrap">
                    {project.notes}
                  </p>
                </div>
              )}
            </CardBody>
          </Card>
      </div>

      <Modal
        isOpen={cardModalOpen}
        onClose={() => setCardModalOpen(false)}
        title={editingCard ? 'Edit Card' : 'Add Card'}
      >
        <div className="space-y-4">
          {editingCard && (
            <p className="text-xs text-gray-400 dark:text-gray-500">
              Created By: {editingCard.createdBy
                ? `${editingCard.createdBy.firstName} ${editingCard.createdBy.lastName}`
                : 'Unknown'}
            </p>
          )}
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Title</label>
            <input
              type="text"
              className="input"
              value={cardForm.title}
              onChange={(e) => setCardForm({ ...cardForm, title: e.target.value })}
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Description</label>
            <textarea
              className="input"
              rows={3}
              maxLength={500}
              value={cardForm.description}
              onChange={(e) => setCardForm({ ...cardForm, description: e.target.value })}
            />
            <p className="mt-1 text-xs text-gray-400 text-right">
              {cardForm.description.length}/500
            </p>
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
              File link <span className="text-gray-400 font-normal">(optional — e.g. Google Drive)</span>
            </label>
            <input
              type="url"
              className="input"
              placeholder="https://drive.google.com/..."
              value={cardForm.fileLink}
              onChange={(e) => setCardForm({ ...cardForm, fileLink: e.target.value })}
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Status</label>
            <select
              className="input"
              value={cardForm.status}
              onChange={(e) => setCardForm({ ...cardForm, status: e.target.value })}
            >
              <option value="todo">To Do</option>
              <option value="in_progress">In Progress</option>
              <option value="done">Done</option>
            </select>
          </div>
          {cardForm.status === 'in_progress' && (
            <div>
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Deadline *</label>
              <DeadlineFields
                required
                values={cardForm}
                onChange={(next) => setCardForm({ ...cardForm, ...next })}
              />
            </div>
          )}
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Recurring</label>
            <select
              className="input"
              value={cardForm.recurrence.type}
              onChange={(e) => setCardForm({
                ...cardForm,
                recurrence: {
                  ...cardForm.recurrence,
                  type: e.target.value,
                  daysOfWeek: e.target.value === 'weekly' ? cardForm.recurrence.daysOfWeek : [],
                  dayOfMonth: e.target.value === 'monthly' ? cardForm.recurrence.dayOfMonth : ''
                }
              })}
            >
              <option value="none">Does not repeat</option>
              <option value="daily">Daily</option>
              <option value="weekly">Weekly</option>
              <option value="monthly">Monthly</option>
            </select>
          </div>
          {cardForm.recurrence.type === 'weekly' && (
            <div>
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">Repeat on</label>
              <div className="flex flex-wrap gap-2">
                {WEEKDAY_LABELS.map(({ value, label }) => {
                  const selected = cardForm.recurrence.daysOfWeek.includes(value);
                  return (
                    <button
                      key={value}
                      type="button"
                      onClick={() => {
                        const days = selected
                          ? cardForm.recurrence.daysOfWeek.filter(d => d !== value)
                          : [...cardForm.recurrence.daysOfWeek, value].sort((a, b) => a - b);
                        setCardForm({
                          ...cardForm,
                          recurrence: { ...cardForm.recurrence, daysOfWeek: days }
                        });
                      }}
                      className={`px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
                        selected
                          ? 'bg-primary-600 text-white border-primary-600'
                          : 'bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-200 border-gray-300 dark:border-gray-600 hover:bg-gray-50 dark:hover:bg-gray-700'
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
          {cardForm.recurrence.type === 'monthly' && (
            <div>
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Day of month</label>
              <input
                type="number"
                min={1}
                max={31}
                className="input"
                placeholder="1–31"
                value={cardForm.recurrence.dayOfMonth}
                onChange={(e) => setCardForm({
                  ...cardForm,
                  recurrence: { ...cardForm.recurrence, dayOfMonth: e.target.value }
                })}
              />
            </div>
          )}
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
              Assigned Team Members <span className="text-red-500">*</span>
            </label>
            {cardAssigneeOptions.length === 0 ? (
              <p className="text-sm text-gray-500 dark:text-gray-400">
                Add team members to this project before assigning cards
              </p>
            ) : (
              <EmployeePicker
                value={cardForm.assignees}
                onChange={(assignees) => setCardForm({ ...cardForm, assignees })}
                options={cardAssigneeOptions}
              />
            )}
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button onClick={() => setCardModalOpen(false)} className="btn btn-secondary">Cancel</button>
            <button onClick={handleSaveCard} disabled={savingCard} className="btn btn-primary">
              {savingCard ? 'Saving...' : 'Save'}
            </button>
          </div>
        </div>
      </Modal>
      <Modal
        isOpen={addMemberOpen}
        onClose={() => setAddMemberOpen(false)}
        title="Add team member"
        size="sm"
      >
        <form onSubmit={handleAddTeamMember} className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
              Employee <span className="text-red-500">*</span>
            </label>
            <select
              className="input"
              value={memberForm.user}
              onChange={(e) => setMemberForm((prev) => ({ ...prev, user: e.target.value }))}
              required
            >
              <option value="">Select employee</option>
              {assignableUsers
                .filter((u) => !(project.team || []).some((m) => String(m.user?._id || m.user) === String(u._id)))
                .map((u) => (
                  <option key={u._id} value={u._id}>
                    {u.firstName} {u.lastName}
                  </option>
                ))}
            </select>
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
              Role <span className="text-red-500">*</span>
            </label>
            <select
              className="input"
              value={memberForm.role}
              onChange={(e) => setMemberForm((prev) => ({ ...prev, role: e.target.value }))}
              required
            >
              {TEAM_ROLES.map((r) => (
                <option key={r.value} value={r.value}>{r.label}</option>
              ))}
            </select>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setAddMemberOpen(false)} className="btn btn-secondary">Cancel</button>
            <button type="submit" disabled={savingMember} className="btn btn-primary disabled:opacity-50">
              {savingMember ? 'Adding...' : 'Add'}
            </button>
          </div>
        </form>
      </Modal>
      <Modal
        isOpen={!!deadlinePromptCard}
        onClose={() => setDeadlinePromptCard(null)}
        title="Set a deadline"
        size="sm"
      >
        <div className="space-y-4">
          <p className="text-sm text-gray-600 dark:text-gray-400">
            Moving "{deadlinePromptCard?.title}" to In Progress needs a deadline.
          </p>
          <DeadlineFields
            required
            values={deadlinePromptValue}
            onChange={setDeadlinePromptValue}
          />
          <div className="flex justify-end gap-2">
            <button onClick={() => setDeadlinePromptCard(null)} className="btn btn-secondary">Cancel</button>
            <button onClick={handleConfirmDeadlinePrompt} className="btn btn-primary">Confirm</button>
          </div>
        </div>
      </Modal>
    </div>
  );
};

export default ProjectDetails;
