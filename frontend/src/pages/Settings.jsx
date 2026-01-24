import { useState, useEffect } from 'react'
import api from '../utils/api'

export default function Settings() {
  const [activeTab, setActiveTab] = useState('integrations')
  const [integrations, setIntegrations] = useState({
    salesforce: { connected: false, config: {} },
    hubspot: { connected: false, config: {} },
    clearbit: { connected: false, config: {} },
    gong: { connected: false, config: {} }
  })
  const [qualificationSettings, setQualificationSettings] = useState({
    autoQualifyThreshold: 0.8,
    slaHours: 4,
    maxLeadsPerRep: 50,
    enableAIConversations: true
  })
  const [saving, setSaving] = useState(false)
  
  useEffect(() => {
    loadSettings()
  }, [])
  
  async function loadSettings() {
    try {
      const response = await api.get('/settings')
      if (response.data.integrations) {
        setIntegrations(response.data.integrations)
      }
      if (response.data.qualification) {
        setQualificationSettings(response.data.qualification)
      }
    } catch (error) {
      console.error('Failed to load settings', error)
    }
  }
  
  async function saveSettings() {
    setSaving(true)
    try {
      await api.put('/settings', {
        integrations,
        qualification: qualificationSettings
      })
    } catch (error) {
      console.error('Failed to save settings', error)
    } finally {
      setSaving(false)
    }
  }
  
  async function connectIntegration(name) {
    try {
      const response = await api.post(`/integrations/${name}/connect`)
      if (response.data.authUrl) {
        window.open(response.data.authUrl, '_blank')
      }
    } catch (error) {
      console.error(`Failed to connect ${name}`, error)
    }
  }
  
  async function disconnectIntegration(name) {
    try {
      await api.post(`/integrations/${name}/disconnect`)
      setIntegrations(prev => ({
        ...prev,
        [name]: { connected: false, config: {} }
      }))
    } catch (error) {
      console.error(`Failed to disconnect ${name}`, error)
    }
  }
  
  const tabs = [
    { id: 'integrations', label: 'Integrations' },
    { id: 'qualification', label: 'Qualification' },
    { id: 'team', label: 'Team' },
    { id: 'notifications', label: 'Notifications' }
  ]
  
  return (
    <div className="max-w-4xl mx-auto">
      <h1 className="text-2xl font-bold text-gray-900 mb-6">Settings</h1>
      
      <div className="bg-white rounded-lg shadow">
        {/* Tabs */}
        <div className="border-b px-6">
          <nav className="flex space-x-8">
            {tabs.map((tab) => (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`py-4 px-1 border-b-2 text-sm font-medium ${
                  activeTab === tab.id
                    ? 'border-indigo-500 text-indigo-600'
                    : 'border-transparent text-gray-500 hover:text-gray-700'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </nav>
        </div>
        
        <div className="p-6">
          {/* Integrations Tab */}
          {activeTab === 'integrations' && (
            <div className="space-y-6">
              <p className="text-sm text-gray-600 mb-4">
                Connect your CRM, enrichment, and conversation tools to enable full lead qualification.
              </p>
              
              {/* CRM Integrations */}
              <div>
                <h3 className="text-sm font-semibold text-gray-900 mb-3">CRM</h3>
                <div className="space-y-3">
                  <IntegrationCard
                    name="Salesforce"
                    logo="🟦"
                    description="Sync leads, contacts, and opportunities"
                    connected={integrations.salesforce?.connected}
                    onConnect={() => connectIntegration('salesforce')}
                    onDisconnect={() => disconnectIntegration('salesforce')}
                  />
                  <IntegrationCard
                    name="HubSpot"
                    logo="🟧"
                    description="Sync contacts and deals"
                    connected={integrations.hubspot?.connected}
                    onConnect={() => connectIntegration('hubspot')}
                    onDisconnect={() => disconnectIntegration('hubspot')}
                  />
                </div>
              </div>
              
              {/* Enrichment */}
              <div>
                <h3 className="text-sm font-semibold text-gray-900 mb-3">Enrichment</h3>
                <div className="space-y-3">
                  <IntegrationCard
                    name="Clearbit"
                    logo="🔷"
                    description="Company and contact enrichment"
                    connected={integrations.clearbit?.connected}
                    onConnect={() => connectIntegration('clearbit')}
                    onDisconnect={() => disconnectIntegration('clearbit')}
                  />
                </div>
              </div>
              
              {/* Conversation Intelligence */}
              <div>
                <h3 className="text-sm font-semibold text-gray-900 mb-3">Conversation Intelligence</h3>
                <div className="space-y-3">
                  <IntegrationCard
                    name="Gong"
                    logo="🟣"
                    description="Import call recordings and transcripts"
                    connected={integrations.gong?.connected}
                    onConnect={() => connectIntegration('gong')}
                    onDisconnect={() => disconnectIntegration('gong')}
                  />
                </div>
              </div>
            </div>
          )}
          
          {/* Qualification Tab */}
          {activeTab === 'qualification' && (
            <div className="space-y-6">
              <p className="text-sm text-gray-600 mb-4">
                Configure how leads are automatically qualified and routed.
              </p>
              
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">
                  Auto-Qualify Threshold
                </label>
                <p className="text-xs text-gray-500 mb-2">
                  Leads with intent scores above this threshold are auto-qualified
                </p>
                <input
                  type="range"
                  min="0"
                  max="100"
                  value={qualificationSettings.autoQualifyThreshold * 100}
                  onChange={(e) => setQualificationSettings(prev => ({
                    ...prev,
                    autoQualifyThreshold: parseInt(e.target.value) / 100
                  }))}
                  className="w-full"
                />
                <div className="flex justify-between text-xs text-gray-500">
                  <span>0%</span>
                  <span className="font-medium text-indigo-600">
                    {(qualificationSettings.autoQualifyThreshold * 100).toFixed(0)}%
                  </span>
                  <span>100%</span>
                </div>
              </div>
              
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">
                  SLA Response Time (hours)
                </label>
                <input
                  type="number"
                  min="1"
                  max="48"
                  value={qualificationSettings.slaHours}
                  onChange={(e) => setQualificationSettings(prev => ({
                    ...prev,
                    slaHours: parseInt(e.target.value)
                  }))}
                  className="w-32 px-3 py-2 border rounded-lg"
                />
              </div>
              
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">
                  Max Active Leads Per Rep
                </label>
                <input
                  type="number"
                  min="10"
                  max="200"
                  value={qualificationSettings.maxLeadsPerRep}
                  onChange={(e) => setQualificationSettings(prev => ({
                    ...prev,
                    maxLeadsPerRep: parseInt(e.target.value)
                  }))}
                  className="w-32 px-3 py-2 border rounded-lg"
                />
              </div>
              
              <div className="flex items-center justify-between p-4 bg-gray-50 rounded-lg">
                <div>
                  <p className="text-sm font-medium text-gray-900">Enable AI Conversations</p>
                  <p className="text-xs text-gray-500">
                    Allow AI to conduct qualification conversations automatically
                  </p>
                </div>
                <label className="relative inline-flex items-center cursor-pointer">
                  <input
                    type="checkbox"
                    checked={qualificationSettings.enableAIConversations}
                    onChange={(e) => setQualificationSettings(prev => ({
                      ...prev,
                      enableAIConversations: e.target.checked
                    }))}
                    className="sr-only peer"
                  />
                  <div className="w-11 h-6 bg-gray-200 peer-focus:outline-none peer-focus:ring-4 peer-focus:ring-indigo-300 rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-indigo-600"></div>
                </label>
              </div>
              
              <button
                onClick={saveSettings}
                disabled={saving}
                className="px-4 py-2 bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 disabled:opacity-50"
              >
                {saving ? 'Saving...' : 'Save Changes'}
              </button>
            </div>
          )}
          
          {/* Team Tab */}
          {activeTab === 'team' && (
            <div className="space-y-6">
              <div className="flex items-center justify-between">
                <p className="text-sm text-gray-600">Manage your sales team members.</p>
                <button className="px-4 py-2 bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 text-sm">
                  Invite Member
                </button>
              </div>
              
              <table className="w-full">
                <thead>
                  <tr className="text-left text-xs text-gray-500 uppercase">
                    <th className="pb-3">Member</th>
                    <th className="pb-3">Role</th>
                    <th className="pb-3">Status</th>
                    <th className="pb-3">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  <tr>
                    <td className="py-3">
                      <div className="flex items-center">
                        <div className="h-8 w-8 rounded-full bg-indigo-100 flex items-center justify-center mr-3">
                          <span className="text-indigo-600 font-medium text-sm">JD</span>
                        </div>
                        <div>
                          <p className="font-medium text-gray-900 text-sm">John Doe</p>
                          <p className="text-xs text-gray-500">john@example.com</p>
                        </div>
                      </div>
                    </td>
                    <td className="py-3 text-sm text-gray-600">Admin</td>
                    <td className="py-3">
                      <span className="text-xs px-2 py-1 rounded-full bg-green-100 text-green-700">
                        Active
                      </span>
                    </td>
                    <td className="py-3">
                      <button className="text-sm text-indigo-600 hover:text-indigo-800">
                        Edit
                      </button>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          )}
          
          {/* Notifications Tab */}
          {activeTab === 'notifications' && (
            <div className="space-y-6">
              <p className="text-sm text-gray-600 mb-4">
                Configure when and how you receive notifications.
              </p>
              
              {[
                { id: 'newLeads', label: 'New high-priority leads', desc: 'Get notified when new urgent leads are assigned' },
                { id: 'slaWarnings', label: 'SLA warnings', desc: 'Alerts when leads are approaching SLA breach' },
                { id: 'qualificationComplete', label: 'Qualification complete', desc: 'When AI completes lead qualification' },
                { id: 'dailyDigest', label: 'Daily digest', desc: 'Summary of lead activity and performance' }
              ].map((notification) => (
                <div key={notification.id} className="flex items-center justify-between p-4 border rounded-lg">
                  <div>
                    <p className="text-sm font-medium text-gray-900">{notification.label}</p>
                    <p className="text-xs text-gray-500">{notification.desc}</p>
                  </div>
                  <label className="relative inline-flex items-center cursor-pointer">
                    <input type="checkbox" defaultChecked className="sr-only peer" />
                    <div className="w-11 h-6 bg-gray-200 peer-focus:outline-none peer-focus:ring-4 peer-focus:ring-indigo-300 rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-indigo-600"></div>
                  </label>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

function IntegrationCard({ name, logo, description, connected, onConnect, onDisconnect }) {
  return (
    <div className="flex items-center justify-between p-4 border rounded-lg">
      <div className="flex items-center">
        <span className="text-2xl mr-3">{logo}</span>
        <div>
          <p className="font-medium text-gray-900">{name}</p>
          <p className="text-xs text-gray-500">{description}</p>
        </div>
      </div>
      {connected ? (
        <div className="flex items-center space-x-2">
          <span className="text-xs text-green-600 bg-green-100 px-2 py-1 rounded-full">
            Connected
          </span>
          <button
            onClick={onDisconnect}
            className="text-sm text-red-600 hover:text-red-800"
          >
            Disconnect
          </button>
        </div>
      ) : (
        <button
          onClick={onConnect}
          className="px-4 py-2 bg-indigo-600 text-white text-sm rounded-lg hover:bg-indigo-700"
        >
          Connect
        </button>
      )}
    </div>
  )
}
