import { useState, useEffect } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import api from '../utils/api'
import clsx from 'clsx'

export default function LeadDetail({ socket }) {
  const { id } = useParams()
  const navigate = useNavigate()
  const [lead, setLead] = useState(null)
  const [loading, setLoading] = useState(true)
  const [activeTab, setActiveTab] = useState('overview')
  const [feedbackModal, setFeedbackModal] = useState(false)
  
  useEffect(() => {
    loadLead()
  }, [id])
  
  useEffect(() => {
    if (socket) {
      socket.emit('subscribe:lead', id)
      socket.on('qualification:complete', (data) => {
        if (data.leadId === id) loadLead()
      })
    }
  }, [socket, id])
  
  async function loadLead() {
    try {
      const response = await api.get(`/leads/${id}`)
      setLead(response.data.lead)
    } catch (error) {
      console.error('Failed to load lead', error)
    } finally {
      setLoading(false)
    }
  }
  
  async function requalify() {
    try {
      await api.post('/qualification/qualify', { leadId: id, forceRequalify: true })
      loadLead()
    } catch (error) {
      console.error('Requalification failed', error)
    }
  }
  
  async function submitFeedback(type, reason) {
    try {
      await api.post('/feedback/lead', {
        leadId: id,
        feedbackType: type,
        reason,
        qualificationId: lead.qualification?.id
      })
      setFeedbackModal(false)
    } catch (error) {
      console.error('Failed to submit feedback', error)
    }
  }
  
  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-indigo-600"></div>
      </div>
    )
  }
  
  if (!lead) {
    return (
      <div className="text-center py-12">
        <p className="text-gray-500">Lead not found</p>
        <button onClick={() => navigate('/leads')} className="mt-4 text-indigo-600">
          Back to leads
        </button>
      </div>
    )
  }
  
  const qualification = lead.qualification
  
  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="bg-white rounded-lg shadow p-6">
        <div className="flex items-start justify-between">
          <div className="flex items-center">
            <div className="h-16 w-16 rounded-full bg-indigo-100 flex items-center justify-center">
              <span className="text-indigo-600 font-bold text-xl">
                {lead.name?.[0] || lead.email?.[0] || '?'}
              </span>
            </div>
            <div className="ml-4">
              <h1 className="text-2xl font-bold text-gray-900">{lead.name || 'Unknown'}</h1>
              <p className="text-gray-500">{lead.title} at {lead.company}</p>
              <div className="flex items-center mt-2 space-x-2">
                <span className={clsx(
                  'inline-flex px-2 py-1 text-xs font-medium rounded-full',
                  lead.status === 'new' && 'bg-blue-100 text-blue-800',
                  lead.status === 'contacted' && 'bg-yellow-100 text-yellow-800',
                  lead.status === 'qualified' && 'bg-green-100 text-green-800'
                )}>
                  {lead.status || 'new'}
                </span>
                {qualification?.priority && (
                  <span className={clsx(
                    'inline-flex px-2 py-1 text-xs font-medium rounded-full',
                    qualification.priority === 'urgent' && 'bg-red-100 text-red-800',
                    qualification.priority === 'high' && 'bg-orange-100 text-orange-800',
                    qualification.priority === 'normal' && 'bg-blue-100 text-blue-800'
                  )}>
                    {qualification.priority}
                  </span>
                )}
              </div>
            </div>
          </div>
          
          <div className="flex space-x-2">
            <button
              onClick={() => setFeedbackModal(true)}
              className="px-4 py-2 border rounded-lg text-gray-700 hover:bg-gray-50"
            >
              Give Feedback
            </button>
            <button
              onClick={requalify}
              className="px-4 py-2 bg-indigo-600 text-white rounded-lg hover:bg-indigo-700"
            >
              Re-qualify
            </button>
          </div>
        </div>
      </div>
      
      {/* Qualification Decision */}
      {qualification && (
        <div className="bg-white rounded-lg shadow p-6">
          <h2 className="text-lg font-semibold text-gray-900 mb-4">Qualification Decision</h2>
          
          <div className="grid grid-cols-3 gap-6">
            <div>
              <p className="text-sm text-gray-500">Decision</p>
              <p className="text-lg font-medium text-gray-900">
                {qualification.decision?.replace(/_/g, ' ') || 'Pending'}
              </p>
            </div>
            <div>
              <p className="text-sm text-gray-500">Intent Score</p>
              <p className="text-lg font-medium text-gray-900">
                {qualification.intent_score ? `${(qualification.intent_score * 100).toFixed(0)}%` : '-'}
              </p>
            </div>
            <div>
              <p className="text-sm text-gray-500">Expected Value</p>
              <p className="text-lg font-medium text-gray-900">
                {qualification.expected_value ? `$${(qualification.expected_value / 1000).toFixed(0)}K` : '-'}
              </p>
            </div>
          </div>
          
          {qualification.explanation && (
            <div className="mt-6 p-4 bg-gray-50 rounded-lg">
              <h3 className="text-sm font-medium text-gray-900 mb-2">Why This Decision</h3>
              <p className="text-sm text-gray-600">
                {typeof qualification.explanation === 'string' 
                  ? qualification.explanation 
                  : qualification.explanation.summary}
              </p>
              
              {qualification.explanation.keyFactors && (
                <div className="mt-3">
                  <p className="text-xs text-gray-500 mb-1">Key Factors:</p>
                  <div className="flex flex-wrap gap-2">
                    {qualification.explanation.keyFactors.map((factor, i) => (
                      <span key={i} className="text-xs bg-indigo-100 text-indigo-700 px-2 py-1 rounded">
                        {factor}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}
      
      {/* Tabs */}
      <div className="bg-white rounded-lg shadow">
        <div className="border-b px-6">
          <nav className="flex space-x-8">
            {['overview', 'activity', 'conversations'].map((tab) => (
              <button
                key={tab}
                onClick={() => setActiveTab(tab)}
                className={clsx(
                  'py-4 px-1 border-b-2 text-sm font-medium capitalize',
                  activeTab === tab
                    ? 'border-indigo-500 text-indigo-600'
                    : 'border-transparent text-gray-500 hover:text-gray-700'
                )}
              >
                {tab}
              </button>
            ))}
          </nav>
        </div>
        
        <div className="p-6">
          {activeTab === 'overview' && (
            <div className="grid grid-cols-2 gap-6">
              <div>
                <h3 className="text-sm font-medium text-gray-900 mb-3">Contact Information</h3>
                <dl className="space-y-2">
                  <div>
                    <dt className="text-xs text-gray-500">Email</dt>
                    <dd className="text-sm text-gray-900">{lead.email}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-gray-500">Phone</dt>
                    <dd className="text-sm text-gray-900">{lead.phone || '-'}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-gray-500">Website</dt>
                    <dd className="text-sm text-gray-900">{lead.website || '-'}</dd>
                  </div>
                </dl>
              </div>
              
              <div>
                <h3 className="text-sm font-medium text-gray-900 mb-3">Company Information</h3>
                <dl className="space-y-2">
                  <div>
                    <dt className="text-xs text-gray-500">Company</dt>
                    <dd className="text-sm text-gray-900">{lead.company || '-'}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-gray-500">Industry</dt>
                    <dd className="text-sm text-gray-900">{lead.industry || '-'}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-gray-500">Company Size</dt>
                    <dd className="text-sm text-gray-900">
                      {lead.company_size ? `${lead.company_size} employees` : '-'}
                    </dd>
                  </div>
                </dl>
              </div>
            </div>
          )}
          
          {activeTab === 'activity' && (
            <div className="space-y-4">
              {lead.activities?.map((activity) => (
                <div key={activity.id} className="flex items-start space-x-3">
                  <div className="h-8 w-8 rounded-full bg-gray-100 flex items-center justify-center">
                    <span className="text-gray-500 text-xs">{activity.type[0]}</span>
                  </div>
                  <div>
                    <p className="text-sm text-gray-900">{activity.description}</p>
                    <p className="text-xs text-gray-500">
                      {new Date(activity.created_at).toLocaleString()}
                    </p>
                  </div>
                </div>
              )) || (
                <p className="text-gray-500 text-sm">No activity yet</p>
              )}
            </div>
          )}
          
          {activeTab === 'conversations' && (
            <p className="text-gray-500 text-sm">No conversations yet</p>
          )}
        </div>
      </div>
      
      {/* Feedback Modal */}
      {feedbackModal && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
          <div className="bg-white rounded-lg p-6 w-full max-w-md">
            <h3 className="text-lg font-semibold mb-4">Provide Feedback</h3>
            
            <div className="space-y-2">
              <button
                onClick={() => submitFeedback('great_fit', 'Excellent lead quality')}
                className="w-full p-3 text-left border rounded-lg hover:bg-green-50 hover:border-green-500"
              >
                <span className="font-medium text-green-700">Great Fit</span>
                <p className="text-sm text-gray-500">This is an excellent lead</p>
              </button>
              
              <button
                onClick={() => submitFeedback('bad_lead', 'Poor fit')}
                className="w-full p-3 text-left border rounded-lg hover:bg-red-50 hover:border-red-500"
              >
                <span className="font-medium text-red-700">Bad Lead</span>
                <p className="text-sm text-gray-500">This lead doesn't fit our ICP</p>
              </button>
              
              <button
                onClick={() => submitFeedback('wrong_timing', 'Not ready to buy')}
                className="w-full p-3 text-left border rounded-lg hover:bg-yellow-50 hover:border-yellow-500"
              >
                <span className="font-medium text-yellow-700">Wrong Timing</span>
                <p className="text-sm text-gray-500">Lead is not ready right now</p>
              </button>
            </div>
            
            <button
              onClick={() => setFeedbackModal(false)}
              className="mt-4 w-full py-2 border rounded-lg text-gray-700"
            >
              Cancel
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
