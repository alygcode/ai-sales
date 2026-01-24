import { useState, useEffect } from 'react'
import { Link } from 'react-router-dom'
import api from '../utils/api'
import clsx from 'clsx'

export default function Dashboard({ socket }) {
  const [loading, setLoading] = useState(true)
  const [dashboard, setDashboard] = useState(null)
  const [error, setError] = useState(null)
  
  useEffect(() => {
    loadDashboard()
  }, [])
  
  useEffect(() => {
    if (socket) {
      socket.on('lead:new', () => loadDashboard())
      socket.on('lead:assigned', () => loadDashboard())
    }
  }, [socket])
  
  async function loadDashboard() {
    try {
      const response = await api.get('/analytics/dashboard/rep')
      setDashboard(response.data.dashboard)
    } catch (err) {
      setError('Failed to load dashboard')
    } finally {
      setLoading(false)
    }
  }
  
  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-indigo-600"></div>
      </div>
    )
  }
  
  return (
    <div className="space-y-6">
      {/* Stats */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-6">
        <StatCard
          title="Total Assigned"
          value={dashboard?.metrics?.total_assigned || 0}
          icon={UsersIcon}
          color="blue"
        />
        <StatCard
          title="Contacted"
          value={dashboard?.metrics?.contacted || 0}
          icon={PhoneIcon}
          color="green"
        />
        <StatCard
          title="Within SLA"
          value={dashboard?.metrics?.within_sla || 0}
          icon={ClockIcon}
          color="yellow"
        />
        <StatCard
          title="Deals Won"
          value={dashboard?.metrics?.deals_won || 0}
          icon={TrophyIcon}
          color="purple"
          subtitle={dashboard?.metrics?.revenue ? `$${(dashboard.metrics.revenue / 1000).toFixed(0)}K` : null}
        />
      </div>
      
      {/* SLA Alerts */}
      {dashboard?.slaAlerts?.length > 0 && (
        <div className="bg-red-50 border border-red-200 rounded-lg p-4">
          <div className="flex items-center">
            <svg className="h-5 w-5 text-red-500 mr-2" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126zM12 15.75h.007v.008H12v-.008z" />
            </svg>
            <span className="text-red-800 font-medium">
              {dashboard.slaAlerts.length} lead{dashboard.slaAlerts.length > 1 ? 's' : ''} approaching SLA deadline
            </span>
          </div>
        </div>
      )}
      
      {/* Priority Leads */}
      <div className="bg-white rounded-lg shadow">
        <div className="px-6 py-4 border-b flex items-center justify-between">
          <h2 className="text-lg font-semibold text-gray-900">Your Priorities</h2>
          <Link to="/leads" className="text-sm text-indigo-600 hover:text-indigo-700">
            View all →
          </Link>
        </div>
        
        <div className="divide-y">
          {dashboard?.priorities?.slice(0, 5).map((lead) => (
            <Link
              key={lead.id}
              to={`/leads/${lead.id}`}
              className="block px-6 py-4 hover:bg-gray-50 transition-colors"
            >
              <div className="flex items-center justify-between">
                <div className="flex-1">
                  <div className="flex items-center">
                    <span className={clsx(
                      'inline-flex items-center px-2 py-0.5 rounded text-xs font-medium mr-2',
                      lead.priority === 'urgent' && 'bg-red-100 text-red-800',
                      lead.priority === 'high' && 'bg-orange-100 text-orange-800',
                      lead.priority === 'normal' && 'bg-blue-100 text-blue-800',
                      lead.priority === 'low' && 'bg-gray-100 text-gray-800'
                    )}>
                      {lead.priority || 'normal'}
                    </span>
                    <h3 className="text-sm font-medium text-gray-900">{lead.company}</h3>
                  </div>
                  <p className="text-sm text-gray-500 mt-1">{lead.name} • {lead.title}</p>
                  
                  {/* Why This Matters */}
                  {lead.whyThisMatters?.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-2">
                      {lead.whyThisMatters.map((reason, i) => (
                        <span key={i} className="text-xs text-indigo-600 bg-indigo-50 px-2 py-1 rounded">
                          {reason}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
                
                <div className="text-right ml-4">
                  {lead.expected_value && (
                    <p className="text-sm font-medium text-gray-900">
                      ${(lead.expected_value / 1000).toFixed(0)}K
                    </p>
                  )}
                  {lead.sla_deadline && (
                    <p className="text-xs text-gray-500">
                      SLA: {formatTimeRemaining(lead.sla_deadline)}
                    </p>
                  )}
                </div>
              </div>
            </Link>
          ))}
          
          {(!dashboard?.priorities || dashboard.priorities.length === 0) && (
            <div className="px-6 py-8 text-center text-gray-500">
              No leads assigned yet
            </div>
          )}
        </div>
      </div>
      
      {/* Tasks */}
      {dashboard?.tasks?.length > 0 && (
        <div className="bg-white rounded-lg shadow">
          <div className="px-6 py-4 border-b">
            <h2 className="text-lg font-semibold text-gray-900">Upcoming Tasks</h2>
          </div>
          <div className="divide-y">
            {dashboard.tasks.map((task) => (
              <div key={task.id} className="px-6 py-3 flex items-center justify-between">
                <div>
                  <p className="text-sm text-gray-900">{task.description}</p>
                  <p className="text-xs text-gray-500">{task.company} • {task.lead_name}</p>
                </div>
                <span className="text-xs text-gray-500">
                  {formatDate(task.due_date)}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

function StatCard({ title, value, icon: Icon, color, subtitle }) {
  const colorClasses = {
    blue: 'bg-blue-50 text-blue-600',
    green: 'bg-green-50 text-green-600',
    yellow: 'bg-yellow-50 text-yellow-600',
    purple: 'bg-purple-50 text-purple-600'
  }
  
  return (
    <div className="bg-white rounded-lg shadow p-6">
      <div className="flex items-center">
        <div className={clsx('p-3 rounded-lg', colorClasses[color])}>
          <Icon className="h-6 w-6" />
        </div>
        <div className="ml-4">
          <p className="text-sm text-gray-500">{title}</p>
          <p className="text-2xl font-semibold text-gray-900">{value}</p>
          {subtitle && <p className="text-sm text-gray-500">{subtitle}</p>}
        </div>
      </div>
    </div>
  )
}

function UsersIcon(props) {
  return (
    <svg fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" {...props}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M15 19.128a9.38 9.38 0 002.625.372 9.337 9.337 0 004.121-.952 4.125 4.125 0 00-7.533-2.493M15 19.128v-.003c0-1.113-.285-2.16-.786-3.07M15 19.128v.106A12.318 12.318 0 018.624 21c-2.331 0-4.512-.645-6.374-1.766l-.001-.109a6.375 6.375 0 0111.964-3.07M12 6.375a3.375 3.375 0 11-6.75 0 3.375 3.375 0 016.75 0zm8.25 2.25a2.625 2.625 0 11-5.25 0 2.625 2.625 0 015.25 0z" />
    </svg>
  )
}

function PhoneIcon(props) {
  return (
    <svg fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" {...props}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M2.25 6.75c0 8.284 6.716 15 15 15h2.25a2.25 2.25 0 002.25-2.25v-1.372c0-.516-.351-.966-.852-1.091l-4.423-1.106c-.44-.11-.902.055-1.173.417l-.97 1.293c-.282.376-.769.542-1.21.38a12.035 12.035 0 01-7.143-7.143c-.162-.441.004-.928.38-1.21l1.293-.97c.363-.271.527-.734.417-1.173L6.963 3.102a1.125 1.125 0 00-1.091-.852H4.5A2.25 2.25 0 002.25 4.5v2.25z" />
    </svg>
  )
}

function ClockIcon(props) {
  return (
    <svg fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" {...props}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M12 6v6h4.5m4.5 0a9 9 0 11-18 0 9 9 0 0118 0z" />
    </svg>
  )
}

function TrophyIcon(props) {
  return (
    <svg fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" {...props}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M16.5 18.75h-9m9 0a3 3 0 013 3h-15a3 3 0 013-3m9 0v-3.375c0-.621-.503-1.125-1.125-1.125h-.871M7.5 18.75v-3.375c0-.621.504-1.125 1.125-1.125h.872m5.007 0H9.497m5.007 0a7.454 7.454 0 01-.982-3.172M9.497 14.25a7.454 7.454 0 00.981-3.172M5.25 4.236c-.982.143-1.954.317-2.916.52A6.003 6.003 0 007.73 9.728M5.25 4.236V4.5c0 2.108.966 3.99 2.48 5.228M5.25 4.236V2.721C7.456 2.41 9.71 2.25 12 2.25c2.291 0 4.545.16 6.75.47v1.516M7.73 9.728a6.726 6.726 0 002.748 1.35m8.272-6.842V4.5c0 2.108-.966 3.99-2.48 5.228m2.48-5.492a46.32 46.32 0 012.916.52 6.003 6.003 0 01-5.395 4.972m0 0a6.726 6.726 0 01-2.749 1.35m0 0a6.772 6.772 0 01-3.044 0" />
    </svg>
  )
}

function formatTimeRemaining(deadline) {
  const now = new Date()
  const target = new Date(deadline)
  const diff = target - now
  
  if (diff < 0) return 'Overdue'
  
  const minutes = Math.floor(diff / 60000)
  const hours = Math.floor(minutes / 60)
  
  if (hours > 0) return `${hours}h ${minutes % 60}m`
  return `${minutes}m`
}

function formatDate(date) {
  return new Date(date).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit'
  })
}
