import React, { useState, useEffect } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { ArrowLeftIcon, PencilIcon, PlusIcon, TrashIcon } from '@heroicons/react/24/outline';
import DocumentFileActions from '../components/common/DocumentFileActions';
import { DEFAULT_MAX_PDF_BYTES, formatFileSize, pdfProblem } from '../utils/documentFiles';
import { Card, CardHeader, CardBody } from '../components/common/Card';
import { StatusBadge } from '../components/common/Badge';
import EmailActivity from '../components/common/EmailActivity';
import { CategoryBadge } from '../components/leads/CategoryBadge';
import { LEAD_CATEGORIES } from '../utils/leadCategories';
import Modal from '../components/common/Modal';
import ElementBackground from '../components/ElementBackground';
import { leadAPI, userAPI, serviceAPI, documentsAPI } from '../services/api';
import { useCurrency } from '../context/CurrencyContext';
import { useAuth } from '../context/AuthContext';
import toast from 'react-hot-toast';
import { formatDate } from '../utils/dateUtils';

// Documentation and Links: same fields and limits as on a client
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

const LeadDetails = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const { formatCurrency } = useCurrency();
  const { user, isSuperAdmin } = useAuth();
  const canEditLead = isSuperAdmin || user?.permissions?.includes('leads.edit');
  const [showDocModal, setShowDocModal] = useState(false);
  const [editingDoc, setEditingDoc] = useState(null);
  const [docForm, setDocForm] = useState(emptyDocForm);
  const [savingDoc, setSavingDoc] = useState(false);
  const [docMode, setDocMode] = useState('link'); // 'link' | 'file' (adding only)
  const [docFile, setDocFile] = useState(null);
  const [uploadPct, setUploadPct] = useState(0);
  const [docUsage, setDocUsage] = useState(null);
  const [lead, setLead] = useState(null);
  const [loading, setLoading] = useState(true);
  const [showStageModal, setShowStageModal] = useState(false);
  const [showAssignModal, setShowAssignModal] = useState(false);
  const [showEditModal, setShowEditModal] = useState(false);
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [selectedStage, setSelectedStage] = useState('');
  const [lostReason, setLostReason] = useState('');
  const [teamMembers, setTeamMembers] = useState([]);
  const [selectedAssignee, setSelectedAssignee] = useState('');
  const [services, setServices] = useState([]);
  const [editForm, setEditForm] = useState({
    category: '',
    firstName: '',
    lastName: '',
    email: '',
    phone: '',
    company: '',
    jobTitle: '',
    companySize: '',
    industry: '',
    website: '',
    requirements: '',
    priority: 'medium',
    source: 'website',
    servicesInterested: [],
    estimatedBudget: { min: 0, max: 0 },
    expectedTimeline: ''
  });

  useEffect(() => {
    fetchLead();
    fetchTeamMembers();
    fetchServices();
  }, [id]);

  const fetchTeamMembers = async () => {
    try {
      const response = await userAPI.getAssignable();
      setTeamMembers(response.data.data || []);
    } catch (error) {
      console.error('Error fetching team members:', error);
    }
  };

  const fetchServices = async () => {
    try {
      const response = await serviceAPI.getActive();
      setServices(response.data.data || []);
    } catch (error) {
      console.error('Error fetching services:', error);
    }
  };

  const fetchLead = async () => {
    try {
      const response = await leadAPI.getOne(id);
      setLead(response.data.data);
      setSelectedStage(response.data.data.stage);
    } catch (error) {
      toast.error('Lead not found');
      navigate('/leads');
    } finally {
      setLoading(false);
    }
  };

  const openDocModal = (doc = null) => {
    setEditingDoc(doc);
    setDocForm(doc ? { title: doc.title, driveLink: doc.driveLink || '', description: doc.description || '' } : emptyDocForm);
    setDocMode('link');
    setDocFile(null);
    setUploadPct(0);
    setShowDocModal(true);
  };

  const closeDocModal = () => {
    if (savingDoc) return;
    setShowDocModal(false);
    setEditingDoc(null);
    setDocForm(emptyDocForm);
    setDocFile(null);
  };

  const chooseDocMode = (mode) => {
    setDocMode(mode);
    if (mode === 'file' && !docUsage) {
      documentsAPI.getUsage().then((r) => setDocUsage(r.data.data)).catch(() => {});
    }
  };

  const handlePickFile = (e) => {
    const file = e.target.files?.[0] || null;
    if (!file) {
      setDocFile(null);
      return;
    }
    const problem = pdfProblem(file, docUsage?.maxFileBytes);
    if (problem) {
      toast.error(problem);
      e.target.value = '';
      setDocFile(null);
      return;
    }
    setDocFile(file);
    setDocForm((p) => ({ ...p, title: p.title || file.name.replace(/\.pdf$/i, '').slice(0, 100) }));
  };

  const handleSaveDoc = async (e) => {
    e.preventDefault();
    const editingFile = editingDoc?.kind === 'file';
    const uploading = !editingDoc && docMode === 'file';
    const noun = editingFile || uploading ? 'file' : 'link';
    const payload = {
      title: docForm.title.trim(),
      description: docForm.description.trim()
    };
    if (!editingFile && !uploading) payload.driveLink = docForm.driveLink.trim();
    if (!payload.title) {
      toast.error('Title is required');
      return;
    }
    if (!editingFile && !uploading && (!payload.driveLink || !isValidHttpUrl(payload.driveLink))) {
      toast.error('Please enter a valid link starting with http:// or https://');
      return;
    }
    if (payload.description.length > DOC_DESCRIPTION_MAX) {
      toast.error(`Description can be at most ${DOC_DESCRIPTION_MAX} characters`);
      return;
    }
    if (uploading) {
      const problem = pdfProblem(docFile, docUsage?.maxFileBytes);
      if (problem) {
        toast.error(problem);
        return;
      }
    }
    setSavingDoc(true);
    try {
      let response;
      if (uploading) {
        const formData = new FormData();
        formData.append('file', docFile);
        formData.append('title', payload.title);
        formData.append('description', payload.description);
        setUploadPct(0);
        response = await leadAPI.uploadDocumentationFile(id, formData, (ev) => {
          if (ev.total) setUploadPct(Math.round((ev.loaded / ev.total) * 100));
        });
      } else {
        response = editingDoc
          ? await leadAPI.updateDocumentation(id, editingDoc._id, payload)
          : await leadAPI.addDocumentation(id, payload);
      }
      setLead((prev) => ({ ...prev, documentation: response.data.data }));
      toast.success(uploading ? 'PDF uploaded' : editingDoc ? (noun === 'file' ? 'File updated' : 'Link updated') : 'Link added');
      setSavingDoc(false);
      setShowDocModal(false);
      setEditingDoc(null);
      setDocForm(emptyDocForm);
      setDocFile(null);
      if (uploading) documentsAPI.getUsage().then((r) => setDocUsage(r.data.data)).catch(() => {});
    } catch (error) {
      toast.error(error.response?.data?.message || `Failed to save ${noun}`);
      setSavingDoc(false);
    }
  };

  const handleDeleteDoc = async (doc) => {
    const note = doc.kind === 'file' ? ' It can be recovered by an admin for 30 days.' : '';
    if (!window.confirm(`Remove "${doc.title}"?${note}`)) return;
    try {
      const response = await leadAPI.deleteDocumentation(id, doc._id);
      setLead((prev) => ({ ...prev, documentation: response.data.data }));
      toast.success(doc.kind === 'file' ? 'File removed' : 'Link removed');
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to remove');
    }
  };

  const handleStageUpdate = async () => {
    try {
      const response = await leadAPI.updateStage(id, { stage: selectedStage, lostReason });
      setShowStageModal(false);

      if (response.data?.converted && response.data?.data?.client) {
        const client = response.data.data.client;
        const clientId = client._id;
        toast.success(
          (t) => (
            <span className="text-sm">
              Lead converted to client successfully.{' '}
              <button
                type="button"
                className="underline font-semibold ml-1"
                onClick={() => {
                  toast.dismiss(t.id);
                  navigate(`/clients/${clientId}`);
                }}
              >
                View Client
              </button>
            </span>
          ),
          { duration: 8000 }
        );
        navigate('/leads');
        return;
      }

      toast.success('Stage updated successfully');
      fetchLead();
    } catch (error) {
      const message = error.response?.data?.message;
      toast.error(
        selectedStage === 'won'
          ? (message || 'Could not convert lead to client. Please check the required client information and try again.')
          : (message || 'Failed to update stage')
      );
    }
  };

  const handleAssign = async () => {
    try {
      await leadAPI.update(id, { assignedTo: selectedAssignee || null });
      toast.success('Lead assigned successfully');
      setShowAssignModal(false);
      fetchLead();
    } catch (error) {
      toast.error('Failed to assign lead');
    }
  };

  const openEditModal = () => {
    setEditForm({
      category: lead.category || '',
      firstName: lead.firstName || '',
      lastName: lead.lastName || '',
      email: lead.email || '',
      phone: lead.phone || '',
      company: lead.company || '',
      jobTitle: lead.jobTitle || '',
      companySize: lead.companySize || '',
      industry: lead.industry || '',
      website: lead.website || '',
      requirements: lead.requirements || '',
      priority: lead.priority || 'medium',
      source: lead.source || 'website',
      servicesInterested: lead.servicesInterested?.map(s => s._id) || [],
      estimatedBudget: {
        min: lead.estimatedBudget?.min || 0,
        max: lead.estimatedBudget?.max || 0
      },
      expectedTimeline: lead.expectedTimeline || ''
    });
    setShowEditModal(true);
  };

  const handleEditSubmit = async () => {
    try {
      // A company lead has no person: don't send blank name fields (the API would reject them).
      const body = lead.entityType === 'company'
        ? (({ firstName, lastName, jobTitle, ...rest }) => rest)(editForm)
        : editForm;
      if (!body.category) { const { category, ...withoutCategory } = body; await leadAPI.update(id, withoutCategory); } else { await leadAPI.update(id, body); }
      toast.success('Lead updated successfully');
      setShowEditModal(false);
      fetchLead();
    } catch (error) {
      toast.error('Failed to update lead');
    }
  };

  const handleDelete = async () => {
    try {
      await leadAPI.delete(id);
      toast.success('Lead deleted successfully');
      navigate('/leads');
    } catch (error) {
      toast.error('Failed to delete lead');
    }
  };

  const handleServiceToggle = (serviceId) => {
    setEditForm(prev => ({
      ...prev,
      servicesInterested: prev.servicesInterested.includes(serviceId)
        ? prev.servicesInterested.filter(id => id !== serviceId)
        : [...prev.servicesInterested, serviceId]
    }));
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-primary-900"></div>
      </div>
    );
  }

  if (!lead) return null;

  // Main journey stages (Lost is separate as it's an exit, not part of the journey)
  const journeyStages = ['new', 'qualified', 'proposal', 'negotiation', 'won'];
  const allStages = ['new', 'qualified', 'proposal', 'negotiation', 'won', 'lost']; // For modal dropdown
  const currentStageIndex = journeyStages.indexOf(lead.stage);
  const isLost = lead.stage === 'lost';

  // 5 Elements - Premium Design Configuration
  const elementConfig = {
    new: {
      element: 'Earth',
      symbol: '◆',
      gradient: 'linear-gradient(135deg, #92400e 0%, #78350f 50%, #451a03 100%)',
      glowColor: 'rgba(180, 83, 9, 0.4)',
      textColor: '#92400e',
      accentLight: '#fbbf24',
      accentDark: '#78350f'
    },
    qualified: {
      element: 'Water',
      symbol: '◯',
      gradient: 'linear-gradient(135deg, #0369a1 0%, #0c4a6e 50%, #082f49 100%)',
      glowColor: 'rgba(14, 165, 233, 0.4)',
      textColor: '#0369a1',
      accentLight: '#38bdf8',
      accentDark: '#0c4a6e'
    },
    proposal: {
      element: 'Fire',
      symbol: '△',
      gradient: 'linear-gradient(135deg, #c2410c 0%, #9a3412 50%, #7c2d12 100%)',
      glowColor: 'rgba(234, 88, 12, 0.4)',
      textColor: '#c2410c',
      accentLight: '#fb923c',
      accentDark: '#9a3412'
    },
    negotiation: {
      element: 'Air',
      symbol: '☰',
      gradient: 'linear-gradient(135deg, #0891b2 0%, #0e7490 50%, #164e63 100%)',
      glowColor: 'rgba(6, 182, 212, 0.4)',
      textColor: '#0891b2',
      accentLight: '#22d3ee',
      accentDark: '#0e7490'
    },
    won: {
      element: 'Space',
      symbol: '✧',
      gradient: 'linear-gradient(135deg, #7c3aed 0%, #6d28d9 50%, #4c1d95 100%)',
      glowColor: 'rgba(139, 92, 246, 0.5)',
      textColor: '#7c3aed',
      accentLight: '#a78bfa',
      accentDark: '#5b21b6'
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center">
          <button onClick={() => navigate('/leads')} className="mr-4 text-gray-500 hover:text-gray-700">
            <ArrowLeftIcon className="h-6 w-6" />
          </button>
          <div>
            <h1 className="text-2xl font-bold text-gray-900 dark:text-white">
              {lead.fullName || `${lead.firstName || ''} ${lead.lastName || ''}`.trim() || lead.company}
            </h1>
            <p className="text-gray-500 dark:text-gray-400 flex items-center gap-2 flex-wrap">
              <span>{lead.entityType === 'company' ? 'Company' : lead.company}</span>
              <CategoryBadge value={lead.category} />
            </p>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <button
            onClick={openEditModal}
            className="inline-flex items-center px-4 py-2 bg-gray-600 hover:bg-gray-700 text-white text-sm font-medium rounded-lg shadow-sm hover:shadow-md transition-all duration-200"
          >
            <PencilIcon className="h-4 w-4 mr-2" />
            Edit
          </button>
          <button
            onClick={() => setShowDeleteModal(true)}
            className="inline-flex items-center px-4 py-2 bg-red-600 hover:bg-red-700 text-white text-sm font-medium rounded-lg shadow-sm hover:shadow-md transition-all duration-200"
          >
            <TrashIcon className="h-4 w-4 mr-2" />
            Delete
          </button>
          <button
            onClick={() => setShowStageModal(true)}
            className="inline-flex items-center px-4 py-2 bg-primary-600 hover:bg-primary-700 text-white text-sm font-medium rounded-lg shadow-sm hover:shadow-md transition-all duration-200"
          >
            Update Stage
          </button>
        </div>
      </div>

      {/* Pipeline Progress - Visual 5 Elements */}
      <div className="relative rounded-2xl overflow-hidden flex items-center justify-center" style={{ minHeight: '280px' }}>
        {/* Cinematic Canvas Background Animation */}
        <ElementBackground stage={lead.stage} />


        <div className="relative px-4 py-6 w-full">
          {isLost ? (
            /* Lost State */
            <div className="flex items-center justify-center py-6">
              <div className="flex items-center gap-4 px-6 py-4 rounded-xl bg-red-950/30 border border-red-900/30">
                <div className="w-12 h-12 rounded-full bg-gradient-to-br from-red-600 to-red-900 flex items-center justify-center">
                  <svg className="w-6 h-6 text-red-200" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                  </svg>
                </div>
                <div>
                  <p className="text-red-300 font-medium">Lead Lost</p>
                  <p className="text-red-400/60 text-sm">Did not convert</p>
                </div>
              </div>
            </div>
          ) : (
            /* Visual Elements Journey */
            <div className="relative">
              {/* Elements Row */}
              <div className="flex justify-between items-start px-[2%] relative">
                {/* Progress Track - centered with the circles */}
                <div className="absolute left-[11%] right-[11%] top-[40px] -translate-y-1/2 h-[3px] bg-slate-800/50 z-0 rounded-full">
                  <div
                    className="absolute top-0 left-0 h-full transition-all duration-1000 rounded-full"
                    style={{
                      width: `${(currentStageIndex / (journeyStages.length - 1)) * 100}%`,
                      background: 'linear-gradient(90deg, #b45309, #0284c7, #ea580c, #0891b2, #7c3aed)',
                      boxShadow: '0 0 10px rgba(180, 83, 9, 0.5)'
                    }}
                  />
                </div>
                {journeyStages.map((stage, index) => {
                  const config = elementConfig[stage];
                  const isCompleted = index < currentStageIndex;
                  const isCurrent = index === currentStageIndex;
                  const isActive = index <= currentStageIndex;

                  return (
                    <div key={stage} className="flex flex-col items-center relative z-10" style={{ width: '18%' }}>
                      {/* Element Visual */}
                      <div className={`relative transition-transform duration-500 ${isCurrent ? 'scale-110' : ''}`}>
                        {/* Glow Effect */}
                        {isActive && (
                          <div
                            className="absolute inset-0 rounded-full blur-xl opacity-60"
                            style={{ background: config.glowColor, transform: 'scale(1.5)' }}
                          />
                        )}

                        {/* Element Container */}
                        <div className="relative w-20 h-20">
                          {/* EARTH - Mountain/Rock Formation */}
                          {stage === 'new' && (
                            <svg viewBox="0 0 100 100" className="w-full h-full">
                              <defs>
                                <linearGradient id="earthGrad" x1="0%" y1="100%" x2="100%" y2="0%">
                                  <stop offset="0%" stopColor={isActive ? '#78350f' : '#1f2937'} />
                                  <stop offset="50%" stopColor={isActive ? '#92400e' : '#374151'} />
                                  <stop offset="100%" stopColor={isActive ? '#b45309' : '#4b5563'} />
                                </linearGradient>
                                <linearGradient id="earthHighlight" x1="0%" y1="0%" x2="0%" y2="100%">
                                  <stop offset="0%" stopColor="rgba(255,255,255,0.3)" />
                                  <stop offset="100%" stopColor="rgba(255,255,255,0)" />
                                </linearGradient>
                                <filter id="earthGlow">
                                  <feGaussianBlur stdDeviation="2" result="blur" />
                                  <feMerge><feMergeNode in="blur" /><feMergeNode in="SourceGraphic" /></feMerge>
                                </filter>
                              </defs>
                              {/* Background Circle */}
                              <circle cx="50" cy="50" r="45" fill="url(#earthGrad)" filter={isActive ? "url(#earthGlow)" : ""} />
                              {/* Mountain Peaks */}
                              <path d="M20 70 L35 40 L50 55 L65 30 L80 70 Z" fill={isActive ? '#451a03' : '#1f2937'} opacity="0.8" />
                              <path d="M25 70 L40 45 L50 52 L60 38 L75 70 Z" fill={isActive ? '#78350f' : '#374151'} />
                              {/* Snow caps */}
                              {isActive && <path d="M63 32 L65 30 L67 33 L65 35 Z" fill="rgba(255,255,255,0.8)" />}
                              {isActive && <path d="M33 42 L35 40 L37 43 Z" fill="rgba(255,255,255,0.6)" />}
                              {/* Highlight */}
                              <ellipse cx="35" cy="35" rx="15" ry="10" fill="url(#earthHighlight)" />
                              {isActive && (
                                <>
                                  <circle cx="30" cy="25" r="1" fill="#fbbf24" className="animate-pulse" />
                                  <circle cx="70" cy="30" r="0.8" fill="#f59e0b" style={{ animation: 'pulse 2s ease-in-out infinite 0.5s' }} />
                                </>
                              )}
                            </svg>
                          )}

                          {/* WATER - Ocean Wave/Droplet */}
                          {stage === 'qualified' && (
                            <svg viewBox="0 0 100 100" className="w-full h-full">
                              <defs>
                                <linearGradient id="waterGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                                  <stop offset="0%" stopColor={isActive ? '#0ea5e9' : '#1f2937'} />
                                  <stop offset="50%" stopColor={isActive ? '#0284c7' : '#374151'} />
                                  <stop offset="100%" stopColor={isActive ? '#0369a1' : '#4b5563'} />
                                </linearGradient>
                                <linearGradient id="waterShine" x1="0%" y1="0%" x2="100%" y2="100%">
                                  <stop offset="0%" stopColor="rgba(255,255,255,0.5)" />
                                  <stop offset="50%" stopColor="rgba(255,255,255,0.1)" />
                                  <stop offset="100%" stopColor="rgba(255,255,255,0)" />
                                </linearGradient>
                                <filter id="waterGlow">
                                  <feGaussianBlur stdDeviation="3" result="blur" />
                                  <feMerge><feMergeNode in="blur" /><feMergeNode in="SourceGraphic" /></feMerge>
                                </filter>
                                <clipPath id="waterClip">
                                  <circle cx="50" cy="50" r="45" />
                                </clipPath>
                              </defs>
                              {/* Background */}
                              <circle cx="50" cy="50" r="45" fill="url(#waterGrad)" filter={isActive ? "url(#waterGlow)" : ""} />
                              {/* Wave layers - clipped to circle */}
                              <g clipPath="url(#waterClip)">
                                <path d="M5 55 Q25 45 40 55 T70 55 T95 55 L95 95 L5 95 Z" fill={isActive ? '#0c4a6e' : '#1f2937'} opacity="0.6">
                                  {isActive && <animate attributeName="d" dur="3s" repeatCount="indefinite" values="M5 55 Q25 45 40 55 T70 55 T95 55 L95 95 L5 95 Z;M5 55 Q25 60 40 50 T70 55 T95 50 L95 95 L5 95 Z;M5 55 Q25 45 40 55 T70 55 T95 55 L95 95 L5 95 Z" />}
                                </path>
                                <path d="M5 62 Q30 52 50 62 T95 62 L95 95 L5 95 Z" fill={isActive ? '#0369a1' : '#374151'} opacity="0.7">
                                  {isActive && <animate attributeName="d" dur="2.5s" repeatCount="indefinite" values="M5 62 Q30 52 50 62 T95 62 L95 95 L5 95 Z;M5 62 Q30 67 50 57 T95 62 L95 95 L5 95 Z;M5 62 Q30 52 50 62 T95 62 L95 95 L5 95 Z" />}
                                </path>
                                {/* Bubbles */}
                                {isActive && (
                                  <>
                                    <circle cx="30" cy="70" r="3" fill="rgba(255,255,255,0.3)">
                                      <animate attributeName="cy" dur="3s" repeatCount="indefinite" values="70;30;70" />
                                      <animate attributeName="opacity" dur="3s" repeatCount="indefinite" values="0.3;0;0.3" />
                                    </circle>
                                    <circle cx="60" cy="75" r="2" fill="rgba(255,255,255,0.2)">
                                      <animate attributeName="cy" dur="4s" repeatCount="indefinite" values="75;25;75" />
                                      <animate attributeName="opacity" dur="4s" repeatCount="indefinite" values="0.2;0;0.2" />
                                    </circle>
                                  </>
                                )}
                              </g>
                              {/* Shine */}
                              <ellipse cx="35" cy="30" rx="12" ry="8" fill="url(#waterShine)" />
                            </svg>
                          )}

                          {/* FIRE - Flame */}
                          {stage === 'proposal' && (
                            <svg viewBox="0 0 100 100" className="w-full h-full">
                              <defs>
                                <linearGradient id="fireGrad" x1="50%" y1="100%" x2="50%" y2="0%">
                                  <stop offset="0%" stopColor={isActive ? '#7c2d12' : '#1f2937'} />
                                  <stop offset="40%" stopColor={isActive ? '#ea580c' : '#374151'} />
                                  <stop offset="70%" stopColor={isActive ? '#f97316' : '#4b5563'} />
                                  <stop offset="100%" stopColor={isActive ? '#fbbf24' : '#6b7280'} />
                                </linearGradient>
                                <filter id="fireGlow">
                                  <feGaussianBlur stdDeviation="4" result="blur" />
                                  <feMerge><feMergeNode in="blur" /><feMergeNode in="SourceGraphic" /></feMerge>
                                </filter>
                                <filter id="fireFlicker">
                                  <feTurbulence type="fractalNoise" baseFrequency="0.05" numOctaves="2" result="noise" />
                                  <feDisplacementMap in="SourceGraphic" in2="noise" scale="3" xChannelSelector="R" yChannelSelector="G" />
                                </filter>
                              </defs>
                              {/* Background glow */}
                              <circle cx="50" cy="50" r="45" fill={isActive ? '#451a03' : '#1f2937'} />
                              {/* Outer flame */}
                              <path d="M50 15 Q65 35 60 50 Q70 60 55 75 Q50 85 45 75 Q30 60 40 50 Q35 35 50 15" fill="url(#fireGrad)" filter={isActive ? "url(#fireGlow)" : ""}>
                                {isActive && <animate attributeName="d" dur="0.5s" repeatCount="indefinite" values="M50 15 Q65 35 60 50 Q70 60 55 75 Q50 85 45 75 Q30 60 40 50 Q35 35 50 15;M50 18 Q62 32 58 48 Q68 58 55 72 Q50 82 45 72 Q32 58 42 48 Q38 32 50 18;M50 15 Q65 35 60 50 Q70 60 55 75 Q50 85 45 75 Q30 60 40 50 Q35 35 50 15" />}
                              </path>
                              {/* Inner flame */}
                              <path d="M50 30 Q58 42 55 52 Q60 58 52 68 Q50 72 48 68 Q40 58 45 52 Q42 42 50 30" fill={isActive ? '#fde68a' : '#4b5563'}>
                                {isActive && <animate attributeName="d" dur="0.4s" repeatCount="indefinite" values="M50 30 Q58 42 55 52 Q60 58 52 68 Q50 72 48 68 Q40 58 45 52 Q42 42 50 30;M50 32 Q56 40 54 50 Q58 56 52 65 Q50 70 48 65 Q42 56 46 50 Q44 40 50 32;M50 30 Q58 42 55 52 Q60 58 52 68 Q50 72 48 68 Q40 58 45 52 Q42 42 50 30" />}
                              </path>
                              {/* Sparks */}
                              {isActive && (
                                <>
                                  <circle cx="35" cy="25" r="1.5" fill="#fbbf24">
                                    <animate attributeName="cy" dur="1s" repeatCount="indefinite" values="25;10;25" />
                                    <animate attributeName="opacity" dur="1s" repeatCount="indefinite" values="1;0;1" />
                                  </circle>
                                  <circle cx="65" cy="28" r="1" fill="#f97316">
                                    <animate attributeName="cy" dur="1.2s" repeatCount="indefinite" values="28;8;28" />
                                    <animate attributeName="opacity" dur="1.2s" repeatCount="indefinite" values="1;0;1" />
                                  </circle>
                                </>
                              )}
                            </svg>
                          )}

                          {/* AIR - Wind/Swirl */}
                          {stage === 'negotiation' && (
                            <svg viewBox="0 0 100 100" className="w-full h-full">
                              <defs>
                                <linearGradient id="airGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                                  <stop offset="0%" stopColor={isActive ? '#22d3ee' : '#1f2937'} />
                                  <stop offset="50%" stopColor={isActive ? '#0891b2' : '#374151'} />
                                  <stop offset="100%" stopColor={isActive ? '#0e7490' : '#4b5563'} />
                                </linearGradient>
                                <filter id="airGlow">
                                  <feGaussianBlur stdDeviation="2" result="blur" />
                                  <feMerge><feMergeNode in="blur" /><feMergeNode in="SourceGraphic" /></feMerge>
                                </filter>
                              </defs>
                              {/* Background */}
                              <circle cx="50" cy="50" r="45" fill={isActive ? '#164e63' : '#1f2937'} filter={isActive ? "url(#airGlow)" : ""} />
                              {/* Wind streams */}
                              <g stroke={isActive ? '#22d3ee' : '#4b5563'} strokeWidth="2" fill="none" strokeLinecap="round">
                                <path d="M15 35 Q35 30 45 35 Q55 40 50 45" opacity="0.8">
                                  {isActive && <animate attributeName="d" dur="3s" repeatCount="indefinite" values="M15 35 Q35 30 45 35 Q55 40 50 45;M20 33 Q38 28 48 33 Q58 38 52 43;M15 35 Q35 30 45 35 Q55 40 50 45" />}
                                </path>
                                <path d="M20 50 Q40 45 55 50 Q70 55 75 50" opacity="0.9">
                                  {isActive && <animate attributeName="d" dur="2.5s" repeatCount="indefinite" values="M20 50 Q40 45 55 50 Q70 55 75 50;M25 48 Q45 43 58 48 Q72 53 78 48;M20 50 Q40 45 55 50 Q70 55 75 50" />}
                                </path>
                                <path d="M25 65 Q45 60 60 65 Q75 70 80 65" opacity="0.7">
                                  {isActive && <animate attributeName="d" dur="3.5s" repeatCount="indefinite" values="M25 65 Q45 60 60 65 Q75 70 80 65;M30 63 Q50 58 63 63 Q78 68 83 63;M25 65 Q45 60 60 65 Q75 70 80 65" />}
                                </path>
                              </g>
                              {/* Swirl center */}
                              <circle cx="50" cy="50" r="8" fill="none" stroke={isActive ? '#67e8f9' : '#6b7280'} strokeWidth="1.5" opacity="0.6">
                                {isActive && <animateTransform attributeName="transform" type="rotate" from="0 50 50" to="360 50 50" dur="4s" repeatCount="indefinite" />}
                              </circle>
                              <circle cx="50" cy="50" r="12" fill="none" stroke={isActive ? '#22d3ee' : '#4b5563'} strokeWidth="1" opacity="0.4">
                                {isActive && <animateTransform attributeName="transform" type="rotate" from="360 50 50" to="0 50 50" dur="6s" repeatCount="indefinite" />}
                              </circle>
                              {/* Particles */}
                              {isActive && (
                                <>
                                  <circle cx="30" cy="40" r="2" fill="#67e8f9" opacity="0.5">
                                    <animate attributeName="cx" dur="2s" repeatCount="indefinite" values="30;70;30" />
                                  </circle>
                                  <circle cx="60" cy="60" r="1.5" fill="#22d3ee" opacity="0.4">
                                    <animate attributeName="cx" dur="2.5s" repeatCount="indefinite" values="60;25;60" />
                                  </circle>
                                </>
                              )}
                            </svg>
                          )}

                          {/* SPACE - Galaxy/Nebula */}
                          {stage === 'won' && (
                            <svg viewBox="0 0 100 100" className="w-full h-full">
                              <defs>
                                <radialGradient id="spaceGrad" cx="50%" cy="50%" r="50%">
                                  <stop offset="0%" stopColor={isActive ? '#7c3aed' : '#374151'} />
                                  <stop offset="50%" stopColor={isActive ? '#5b21b6' : '#1f2937'} />
                                  <stop offset="100%" stopColor={isActive ? '#2e1065' : '#111827'} />
                                </radialGradient>
                                <radialGradient id="nebulaGrad" cx="30%" cy="40%" r="60%">
                                  <stop offset="0%" stopColor="rgba(167,139,250,0.4)" />
                                  <stop offset="100%" stopColor="rgba(139,92,246,0)" />
                                </radialGradient>
                                <filter id="spaceGlow">
                                  <feGaussianBlur stdDeviation="3" result="blur" />
                                  <feMerge><feMergeNode in="blur" /><feMergeNode in="SourceGraphic" /></feMerge>
                                </filter>
                              </defs>
                              {/* Background */}
                              <circle cx="50" cy="50" r="45" fill="url(#spaceGrad)" />
                              {/* Nebula clouds */}
                              {isActive && (
                                <>
                                  <ellipse cx="35" cy="40" rx="20" ry="15" fill="url(#nebulaGrad)">
                                    <animate attributeName="rx" dur="4s" repeatCount="indefinite" values="20;25;20" />
                                    <animate attributeName="opacity" dur="4s" repeatCount="indefinite" values="0.6;0.8;0.6" />
                                  </ellipse>
                                  <ellipse cx="60" cy="60" rx="15" ry="12" fill="rgba(192,132,252,0.3)">
                                    <animate attributeName="ry" dur="5s" repeatCount="indefinite" values="12;16;12" />
                                  </ellipse>
                                </>
                              )}
                              {/* Galaxy spiral */}
                              {isActive && (
                                <g filter="url(#spaceGlow)">
                                  <ellipse cx="50" cy="50" rx="25" ry="8" fill="none" stroke="rgba(167,139,250,0.5)" strokeWidth="2" transform="rotate(-20 50 50)">
                                    <animateTransform attributeName="transform" type="rotate" from="-20 50 50" to="340 50 50" dur="20s" repeatCount="indefinite" />
                                  </ellipse>
                                  <ellipse cx="50" cy="50" rx="18" ry="6" fill="none" stroke="rgba(192,132,252,0.4)" strokeWidth="1.5" transform="rotate(10 50 50)">
                                    <animateTransform attributeName="transform" type="rotate" from="10 50 50" to="370 50 50" dur="15s" repeatCount="indefinite" />
                                  </ellipse>
                                </g>
                              )}
                              {/* Stars */}
                              <g fill="#fff">
                                <circle cx="25" cy="25" r={isActive ? "1.5" : "1"} opacity={isActive ? "1" : "0.3"}>
                                  {isActive && <animate attributeName="opacity" dur="2s" repeatCount="indefinite" values="0.5;1;0.5" />}
                                </circle>
                                <circle cx="75" cy="30" r={isActive ? "1" : "0.8"} opacity={isActive ? "0.8" : "0.3"}>
                                  {isActive && <animate attributeName="opacity" dur="1.5s" repeatCount="indefinite" values="0.4;0.9;0.4" />}
                                </circle>
                                <circle cx="70" cy="70" r={isActive ? "1.2" : "0.8"} opacity={isActive ? "0.9" : "0.3"}>
                                  {isActive && <animate attributeName="opacity" dur="2.5s" repeatCount="indefinite" values="0.6;1;0.6" />}
                                </circle>
                                <circle cx="30" cy="75" r={isActive ? "0.8" : "0.6"} opacity={isActive ? "0.7" : "0.3"}>
                                  {isActive && <animate attributeName="opacity" dur="1.8s" repeatCount="indefinite" values="0.3;0.8;0.3" />}
                                </circle>
                                <circle cx="50" cy="20" r={isActive ? "1" : "0.7"} opacity={isActive ? "0.8" : "0.3"}>
                                  {isActive && <animate attributeName="opacity" dur="2.2s" repeatCount="indefinite" values="0.5;1;0.5" />}
                                </circle>
                                {/* Center bright star */}
                                {isActive && (
                                  <circle cx="50" cy="50" r="3" fill="#e9d5ff" filter="url(#spaceGlow)">
                                    <animate attributeName="r" dur="2s" repeatCount="indefinite" values="2.5;3.5;2.5" />
                                  </circle>
                                )}
                              </g>
                            </svg>
                          )}
                        </div>

                        {/* Completion badge */}
                        {isCompleted && (
                          <div className="absolute -bottom-1 -right-1 w-6 h-6 rounded-full bg-emerald-500 flex items-center justify-center shadow-lg border-2 border-black">
                            <svg className="w-3.5 h-3.5 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
                            </svg>
                          </div>
                        )}
                      </div>

                      {/* Label */}
                      <div className="mt-3 text-center">
                        <p className={`text-xs font-semibold uppercase tracking-wider ${isActive ? 'text-white' : 'text-slate-600'}`}>
                          {config.element}
                        </p>
                        <p className={`text-[10px] mt-0.5 capitalize ${isActive ? 'text-slate-400' : 'text-slate-700'}`}>
                          {stage}
                        </p>
                      </div>
                    </div>
                  );
                })}
              </div>

            </div>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Lead Info */}
        <div className="lg:col-span-2 space-y-6">
          <Card>
            <CardHeader>
              <h3 className="text-lg font-semibold">Contact Information</h3>
            </CardHeader>
            <CardBody>
              <dl className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <dt className="text-sm text-gray-500 dark:text-gray-400">Email</dt>
                  <dd className="mt-1 text-gray-900 dark:text-white">{lead.email}</dd>
                </div>
                <div>
                  <dt className="text-sm text-gray-500 dark:text-gray-400">Lead Category</dt>
                  <dd className="mt-1"><CategoryBadge value={lead.category} /></dd>
                </div>
                <div>
                  <dt className="text-sm text-gray-500 dark:text-gray-400">Phone</dt>
                  <dd className="mt-1 text-gray-900 dark:text-white">{lead.phone || '-'}</dd>
                </div>
                <div>
                  <dt className="text-sm text-gray-500 dark:text-gray-400">Job Title</dt>
                  <dd className="mt-1 text-gray-900 dark:text-white">{lead.jobTitle || '-'}</dd>
                </div>
                <div>
                  <dt className="text-sm text-gray-500 dark:text-gray-400">Company Size</dt>
                  <dd className="mt-1 text-gray-900 dark:text-white">{lead.companySize || '-'}</dd>
                </div>
                <div>
                  <dt className="text-sm text-gray-500 dark:text-gray-400">Industry</dt>
                  <dd className="mt-1 text-gray-900 dark:text-white">{lead.industry || '-'}</dd>
                </div>
                <div>
                  <dt className="text-sm text-gray-500 dark:text-gray-400">Website</dt>
                  <dd className="mt-1 text-gray-900 dark:text-white">{lead.website || '-'}</dd>
                </div>
              </dl>
            </CardBody>
          </Card>

          <Card>
            <CardHeader>
              <h3 className="text-lg font-semibold">Requirements</h3>
            </CardHeader>
            <CardBody>
              <p className="text-gray-700 dark:text-gray-300 whitespace-pre-wrap">
                {lead.requirements || 'No requirements specified'}
              </p>
            </CardBody>
          </Card>

          {/* Documentation and Links: reference links (Drive, contracts, briefs...) */}
          <Card>
            <CardHeader
              action={
                canEditLead ? (
                  <button type="button" onClick={() => openDocModal()} className="btn btn-secondary text-sm">
                    <PlusIcon className="h-4 w-4 mr-1" /> Add
                  </button>
                ) : null
              }
            >
              <h3 className="text-lg font-semibold">Documentation and Links</h3>
            </CardHeader>
            <CardBody className="py-2">
              {lead.documentation?.length > 0 ? (
                <ul className="divide-y divide-gray-100 dark:divide-gray-700">
                  {lead.documentation.map((doc) => (
                    <li key={doc._id} className="py-2 flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-4">
                      <p className="font-medium text-sm text-gray-900 dark:text-white truncate sm:w-1/3" title={doc.title}>
                        {doc.title}
                      </p>
                      <div className="flex items-center gap-4 sm:flex-1 min-w-0">
                        {doc.kind === 'file' ? (
                          <DocumentFileActions doc={doc} fetchFile={(docId, inline) => leadAPI.downloadDocumentationFile(id, docId, { inline })} />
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
                        {canEditLead && (
                          <div className="flex items-center gap-1 flex-shrink-0">
                            <button type="button" onClick={() => openDocModal(doc)} className="p-1 text-gray-400 hover:text-blue-600 dark:hover:text-blue-400" title="Edit" aria-label={`Edit ${doc.title}`}>
                              <PencilIcon className="h-4 w-4" />
                            </button>
                            <button type="button" onClick={() => handleDeleteDoc(doc)} className="p-1 text-gray-400 hover:text-red-600 dark:hover:text-red-400" title="Delete" aria-label={`Delete ${doc.title}`}>
                              <TrashIcon className="h-4 w-4" />
                            </button>
                          </div>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-gray-500 text-center py-3">No links or files added yet</p>
              )}
            </CardBody>
          </Card>

          {/* Email activity: every email sent to this lead through the CRM */}
          <Card>
            <CardHeader>
              <h3 className="text-lg font-semibold">Email Activity</h3>
            </CardHeader>
            <CardBody>
              <EmailActivity kind="lead" id={id} />
            </CardBody>
          </Card>

          {/* Activity Timeline */}
          <Card>
            <CardHeader>
              <h3 className="text-lg font-semibold">Activity Timeline</h3>
            </CardHeader>
            <CardBody>
              <div className="space-y-4">
                {lead.activities?.map((activity, index) => (
                  <div key={index} className="flex items-start">
                    <div className="flex-shrink-0 w-2 h-2 mt-2 rounded-full bg-primary-500" />
                    <div className="ml-4">
                      <p className="text-sm text-gray-900 dark:text-white">{activity.description}</p>
                      <p className="text-xs text-gray-500 mt-1">
                        {activity.user?.firstName} {activity.user?.lastName} • {formatDate(activity.createdAt, 'MMM d, h:mm a')}
                      </p>
                    </div>
                  </div>
                ))}
                {(!lead.activities || lead.activities.length === 0) && (
                  <p className="text-gray-500 text-center">No activities yet</p>
                )}
              </div>
            </CardBody>
          </Card>
        </div>

        {/* Sidebar */}
        <div className="space-y-6">
          <Card>
            <CardHeader>
              <h3 className="text-lg font-semibold">Lead Details</h3>
            </CardHeader>
            <CardBody className="space-y-4">
              <div>
                <dt className="text-sm text-gray-500 dark:text-gray-400">Stage</dt>
                <dd className="mt-1"><StatusBadge status={lead.stage} /></dd>
              </div>
              <div>
                <dt className="text-sm text-gray-500 dark:text-gray-400">Priority</dt>
                <dd className="mt-1"><StatusBadge status={lead.priority} /></dd>
              </div>
              <div>
                <dt className="text-sm text-gray-500 dark:text-gray-400">Score</dt>
                <dd className="mt-1">
                  <div className="flex items-center">
                    <div className="w-full h-2 bg-gray-200 dark:bg-gray-700 rounded-full mr-2">
                      <div
                        className={`h-2 rounded-full ${
                          lead.score >= 70 ? 'bg-green-500' :
                          lead.score >= 40 ? 'bg-yellow-500' : 'bg-red-500'
                        }`}
                        style={{ width: `${lead.score}%` }}
                      />
                    </div>
                    <span className="font-medium">{lead.score}</span>
                  </div>
                </dd>
              </div>
              <div>
                <dt className="text-sm text-gray-500 dark:text-gray-400">Source</dt>
                <dd className="mt-1 capitalize">{lead.source?.replace('_', ' ')}</dd>
              </div>
              <div>
                <dt className="text-sm text-gray-500 dark:text-gray-400">Assigned To</dt>
                <dd className="mt-1 flex items-center justify-between">
                  <span>{lead.assignedTo ? `${lead.assignedTo.firstName} ${lead.assignedTo.lastName}` : 'Unassigned'}</span>
                  <button
                    onClick={() => {
                      setSelectedAssignee(lead.assignedTo?._id || '');
                      setShowAssignModal(true);
                    }}
                    className="px-3 py-1 text-xs font-medium text-white bg-primary-600 hover:bg-primary-700 rounded-md shadow-sm transition-colors"
                  >
                    {lead.assignedTo ? 'Reassign' : 'Assign'}
                  </button>
                </dd>
              </div>
              <div>
                <dt className="text-sm text-gray-500 dark:text-gray-400">Created</dt>
                <dd className="mt-1">{formatDate(lead.createdAt, 'MMM d, yyyy')}</dd>
              </div>
            </CardBody>
          </Card>

          <Card>
            <CardHeader>
              <h3 className="text-lg font-semibold">Services Interested</h3>
            </CardHeader>
            <CardBody>
              <div className="flex flex-wrap gap-2">
                {lead.servicesInterested?.map((service) => (
                  <span key={service._id} className="badge badge-primary">
                    {service.name}
                  </span>
                ))}
                {(!lead.servicesInterested || lead.servicesInterested.length === 0) && (
                  <p className="text-gray-500">No services selected</p>
                )}
              </div>
            </CardBody>
          </Card>

          {lead.estimatedBudget?.max && (
            <Card>
              <CardHeader>
                <h3 className="text-lg font-semibold">Budget</h3>
              </CardHeader>
              <CardBody>
                <p className="text-2xl font-bold text-primary-900 dark:text-white">
                  {formatCurrency(lead.estimatedBudget.min)} - {formatCurrency(lead.estimatedBudget.max)}
                </p>
                <p className="text-sm text-gray-500 mt-1">
                  Expected: {lead.expectedTimeline?.replace('_', ' ').replace('months', ' months')}
                </p>
              </CardBody>
            </Card>
          )}
        </div>
      </div>

      {/* Stage Update Modal */}
      <Modal isOpen={showDocModal} onClose={closeDocModal} title={editingDoc ? (editingDoc.kind === 'file' ? 'Edit File' : 'Edit Link') : 'Add to Documentation'} size="md">
        <form onSubmit={handleSaveDoc} className="space-y-4">
          {!editingDoc && (
            <div className="inline-flex rounded-lg border border-gray-200 dark:border-gray-600 p-0.5" role="tablist" aria-label="Add a link or upload a PDF">
              {[['link', 'Link'], ['file', 'Upload PDF']].map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  role="tab"
                  aria-selected={docMode === mode}
                  disabled={savingDoc}
                  onClick={() => chooseDocMode(mode)}
                  className={`px-3 py-1.5 text-sm rounded-md ${docMode === mode ? 'bg-blue-600 text-white' : 'text-gray-600 dark:text-gray-300'}`}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
          {!editingDoc && docMode === 'file' && (
            <div>
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                PDF file <span className="text-red-500">*</span>
              </label>
              <input
                type="file"
                accept="application/pdf"
                onChange={handlePickFile}
                disabled={savingDoc}
                className="input"
              />
              <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                {docFile ? `${docFile.name} (${formatFileSize(docFile.size)})` : `PDF only, up to ${formatFileSize(docUsage?.maxFileBytes || DEFAULT_MAX_PDF_BYTES)}.`}
                {docUsage && ` Storage: ${formatFileSize(docUsage.usedBytes)} of ${formatFileSize(docUsage.quotaBytes)} used.`}
              </p>
              {savingDoc && (
                <div className="mt-2" role="progressbar" aria-valuenow={uploadPct} aria-valuemin={0} aria-valuemax={100}>
                  <div className="h-2 rounded bg-gray-200 dark:bg-gray-700 overflow-hidden">
                    <div className="h-2 bg-blue-600 transition-all" style={{ width: `${uploadPct}%` }} />
                  </div>
                  <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">Uploading… {uploadPct}%</p>
                </div>
              )}
            </div>
          )}
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
              Title <span className="text-red-500">*</span>
            </label>
            <input
              type="text"
              value={docForm.title}
              onChange={(e) => setDocForm((p) => ({ ...p, title: e.target.value }))}
              maxLength={100}
              placeholder="e.g., Project brief"
              className="input"
              required
            />
          </div>
          {(editingDoc ? editingDoc.kind !== 'file' : docMode === 'link') && (
            <div>
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                Link <span className="text-red-500">*</span>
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
              placeholder="e.g., Signed NDA"
              className="input"
            />
            <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
              Maximum {DOC_DESCRIPTION_MAX} characters ({docForm.description.length}/{DOC_DESCRIPTION_MAX})
            </p>
          </div>
          <div className="flex justify-end gap-3 pt-4 border-t border-gray-200 dark:border-gray-700">
            <button type="button" onClick={closeDocModal} className="btn btn-secondary">Cancel</button>
            <button type="submit" disabled={savingDoc} className="btn btn-primary">
              {savingDoc ? (!editingDoc && docMode === 'file' ? 'Uploading...' : 'Saving...') : (!editingDoc && docMode === 'file' ? 'Upload' : 'Save')}
            </button>
          </div>
        </form>
      </Modal>

      <Modal isOpen={showStageModal} onClose={() => setShowStageModal(false)} title="Update Stage">
        <div className="space-y-4">
          <div>
            <label className="label">Select Stage</label>
            <select
              value={selectedStage}
              onChange={(e) => setSelectedStage(e.target.value)}
              className="input"
            >
              {allStages.map((stage) => (
                <option key={stage} value={stage} className="capitalize">
                  {stage.charAt(0).toUpperCase() + stage.slice(1)}
                </option>
              ))}
            </select>
          </div>

          {selectedStage === 'lost' && (
            <div>
              <label className="label">Lost Reason</label>
              <textarea
                value={lostReason}
                onChange={(e) => setLostReason(e.target.value)}
                className="input"
                rows={3}
                placeholder="Why was this lead lost?"
                required
              />
            </div>
          )}

          <div className="flex justify-end gap-3 pt-4">
            <button onClick={() => setShowStageModal(false)} className="btn btn-secondary">
              Cancel
            </button>
            <button onClick={handleStageUpdate} className="btn btn-primary">
              Update Stage
            </button>
          </div>
        </div>
      </Modal>

      {/* Assign Lead Modal */}
      <Modal isOpen={showAssignModal} onClose={() => setShowAssignModal(false)} title="Assign Lead">
        <div className="space-y-4">
          <div>
            <label className="label">Select Team Member</label>
            <select
              value={selectedAssignee}
              onChange={(e) => setSelectedAssignee(e.target.value)}
              className="input"
            >
              <option value="">Unassigned</option>
              {teamMembers.map((member) => (
                <option key={member._id} value={member._id}>
                  {member.firstName} {member.lastName} ({member.role})
                </option>
              ))}
            </select>
          </div>

          <div className="flex justify-end gap-3 pt-4">
            <button onClick={() => setShowAssignModal(false)} className="btn btn-secondary">
              Cancel
            </button>
            <button onClick={handleAssign} className="btn btn-primary">
              Assign Lead
            </button>
          </div>
        </div>
      </Modal>

      {/* Edit Lead Modal */}
      <Modal isOpen={showEditModal} onClose={() => setShowEditModal(false)} title="Edit Lead" size="lg">
        <div className="space-y-4 max-h-[70vh] overflow-y-auto pr-2">
          <div>
            <label className="label">Lead Category{!lead.category ? ' *' : ''}</label>
            <select
              value={editForm.category}
              onChange={(e) => setEditForm({ ...editForm, category: e.target.value })}
              className="input"
            >
              {!lead.category && <option value="">Needs categorization — choose one</option>}
              {LEAD_CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
            </select>
          </div>

          {lead.entityType !== 'company' && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="label">First Name *</label>
              <input
                type="text"
                value={editForm.firstName}
                onChange={(e) => setEditForm({ ...editForm, firstName: e.target.value })}
                className="input"
                required
              />
            </div>
            <div>
              <label className="label">Last Name *</label>
              <input
                type="text"
                value={editForm.lastName}
                onChange={(e) => setEditForm({ ...editForm, lastName: e.target.value })}
                className="input"
                required
              />
            </div>
          </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="label">Email *</label>
              <input
                type="email"
                value={editForm.email}
                onChange={(e) => setEditForm({ ...editForm, email: e.target.value })}
                className="input"
                required
              />
            </div>
            <div>
              <label className="label">Phone</label>
              <input
                type="tel"
                value={editForm.phone}
                onChange={(e) => setEditForm({ ...editForm, phone: e.target.value })}
                className="input"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="label">Company *</label>
              <input
                type="text"
                value={editForm.company}
                onChange={(e) => setEditForm({ ...editForm, company: e.target.value })}
                className="input"
                required
              />
            </div>
            <div>
              <label className="label">Job Title</label>
              <input
                type="text"
                value={editForm.jobTitle}
                onChange={(e) => setEditForm({ ...editForm, jobTitle: e.target.value })}
                className="input"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="label">Company Size</label>
              <select
                value={editForm.companySize}
                onChange={(e) => setEditForm({ ...editForm, companySize: e.target.value })}
                className="input"
              >
                <option value="">Select size</option>
                <option value="1-10">1-10 employees</option>
                <option value="11-50">11-50 employees</option>
                <option value="51-200">51-200 employees</option>
                <option value="201-500">201-500 employees</option>
                <option value="501-1000">501-1000 employees</option>
                <option value="1000+">1000+ employees</option>
              </select>
            </div>
            <div>
              <label className="label">Industry</label>
              <input
                type="text"
                value={editForm.industry}
                onChange={(e) => setEditForm({ ...editForm, industry: e.target.value })}
                className="input"
              />
            </div>
          </div>

          <div>
            <label className="label">Website</label>
            <input
              type="url"
              value={editForm.website}
              onChange={(e) => setEditForm({ ...editForm, website: e.target.value })}
              className="input"
              placeholder="https://"
            />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="label">Priority</label>
              <select
                value={editForm.priority}
                onChange={(e) => setEditForm({ ...editForm, priority: e.target.value })}
                className="input"
              >
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
              </select>
            </div>
            <div>
              <label className="label">Source</label>
              <select
                value={editForm.source}
                onChange={(e) => setEditForm({ ...editForm, source: e.target.value })}
                className="input"
              >
                <option value="website">Website</option>
                <option value="referral">Referral</option>
                <option value="linkedin">LinkedIn</option>
                <option value="cold_call">Cold Call</option>
                <option value="conference">Conference</option>
                <option value="advertisement">Advertisement</option>
                <option value="partner">Partner</option>
                <option value="other">Other</option>
              </select>
            </div>
          </div>

          <div>
            <label className="label">Services Interested</label>
            <div className="flex flex-wrap gap-2 p-3 border border-gray-300 dark:border-gray-600 rounded-lg bg-gray-50 dark:bg-gray-800">
              {services.map((service) => (
                <button
                  key={service._id}
                  type="button"
                  onClick={() => handleServiceToggle(service._id)}
                  className={`px-3 py-1 text-sm rounded-full transition-colors ${
                    editForm.servicesInterested.includes(service._id)
                      ? 'bg-primary-600 text-white'
                      : 'bg-gray-200 dark:bg-gray-700 text-gray-700 dark:text-gray-300 hover:bg-gray-300 dark:hover:bg-gray-600'
                  }`}
                >
                  {service.name}
                </button>
              ))}
              {services.length === 0 && (
                <span className="text-gray-500 text-sm">No services available</span>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="label">Budget Min ($)</label>
              <input
                type="number"
                value={editForm.estimatedBudget.min}
                onChange={(e) => setEditForm({
                  ...editForm,
                  estimatedBudget: { ...editForm.estimatedBudget, min: parseInt(e.target.value) || 0 }
                })}
                className="input"
                min="0"
              />
            </div>
            <div>
              <label className="label">Budget Max ($)</label>
              <input
                type="number"
                value={editForm.estimatedBudget.max}
                onChange={(e) => setEditForm({
                  ...editForm,
                  estimatedBudget: { ...editForm.estimatedBudget, max: parseInt(e.target.value) || 0 }
                })}
                className="input"
                min="0"
              />
            </div>
          </div>

          <div>
            <label className="label">Expected Timeline</label>
            <select
              value={editForm.expectedTimeline}
              onChange={(e) => setEditForm({ ...editForm, expectedTimeline: e.target.value })}
              className="input"
            >
              <option value="">Select timeline</option>
              <option value="immediate">Immediate</option>
              <option value="1_month">Within 1 month</option>
              <option value="1_3_months">1-3 months</option>
              <option value="3_6_months">3-6 months</option>
              <option value="6_12_months">6-12 months</option>
              <option value="not_sure">Not sure</option>
            </select>
          </div>

          <div>
            <label className="label">Requirements</label>
            <textarea
              value={editForm.requirements}
              onChange={(e) => setEditForm({ ...editForm, requirements: e.target.value })}
              className="input"
              rows={4}
              placeholder="Describe the lead's requirements..."
            />
          </div>

          <div className="flex justify-end gap-3 pt-4 border-t">
            <button onClick={() => setShowEditModal(false)} className="btn btn-secondary">
              Cancel
            </button>
            <button onClick={handleEditSubmit} className="btn btn-primary">
              Save Changes
            </button>
          </div>
        </div>
      </Modal>

      {/* Delete Confirmation Modal */}
      <Modal isOpen={showDeleteModal} onClose={() => setShowDeleteModal(false)} title="Delete Lead">
        <div className="space-y-4">
          <p className="text-gray-700 dark:text-gray-300">
            Are you sure you want to delete this lead? This action cannot be undone.
          </p>
          <div className="bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-lg p-4">
            <p className="text-red-800 dark:text-red-200 font-medium">
              {lead.entityType === 'company' ? lead.company : `${lead.firstName} ${lead.lastName} - ${lead.company}`}
            </p>
          </div>
          <div className="flex justify-end gap-3 pt-4">
            <button onClick={() => setShowDeleteModal(false)} className="btn btn-secondary">
              Cancel
            </button>
            <button onClick={handleDelete} className="btn bg-red-600 hover:bg-red-700 text-white">
              Delete Lead
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
};

export default LeadDetails;
