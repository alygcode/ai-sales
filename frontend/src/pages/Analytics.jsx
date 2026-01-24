import { useState, useEffect } from 'react'
import api from '../utils/api'

export default function Analytics() {
  const [timeRange, setTimeRange] = useState('7d')
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  
  useEffect(() => {
    loadAnalytics()
  }, [timeRange])
  
  async function loadAnalytics() {
    setLoading(true)
    try {
      const [pipeline, rep, sla, marketing] = await Promise.all([
        api.get('/analytics/pipeline', { params: { timeRange } }),
        api.get('/analytics/rep-performance'),
        api.get('/analytics/sla'),
        api.get('/analytics/marketing-attribution')
      ])
      setData({
        pipeline: pipeline.data,
        rep: rep.data,
        sla: sla.data,
        marketing: marketing.data
      })
    } catch (error) {
      console.error('Failed to load analytics', error)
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
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold text-gray-900">Analytics</h1>
        <select
          value={timeRange}
          onChange={(e) => setTimeRange(e.target.value)}
          className="px-3 py-2 border rounded-lg text-sm"
        >
          <option value="7d">Last 7 days</option>
          <option value="30d">Last 30 days</option>
          <option value="90d">Last 90 days</option>
        </select>
      </div>
      
      {/* Pipeline Quality */}
      <div className="bg-white rounded-lg shadow p-6">
        <h2 className="text-lg font-semibold text-gray-900 mb-4">Pipeline Quality</h2>
        <div className="grid grid-cols-4 gap-6">
          <div className="text-center">
            <p className="text-3xl font-bold text-indigo-600">
              {data?.pipeline?.totalLeads || 0}
            </p>
            <p className="text-sm text-gray-500">Total Leads</p>
          </div>
          <div className="text-center">
            <p className="text-3xl font-bold text-green-600">
              {data?.pipeline?.qualifiedLeads || 0}
            </p>
            <p className="text-sm text-gray-500">Qualified</p>
          </div>
          <div className="text-center">
            <p className="text-3xl font-bold text-blue-600">
              ${((data?.pipeline?.pipelineValue || 0) / 1000).toFixed(0)}K
            </p>
            <p className="text-sm text-gray-500">Pipeline Value</p>
          </div>
          <div className="text-center">
            <p className="text-3xl font-bold text-purple-600">
              {((data?.pipeline?.conversionRate || 0) * 100).toFixed(1)}%
            </p>
            <p className="text-sm text-gray-500">Conversion Rate</p>
          </div>
        </div>
        
        {/* Simple Bar Chart */}
        <div className="mt-6">
          <h3 className="text-sm font-medium text-gray-700 mb-2">Lead Status Distribution</h3>
          <div className="flex h-8 rounded-full overflow-hidden bg-gray-100">
            {data?.pipeline?.statusBreakdown && Object.entries(data.pipeline.statusBreakdown).map(([status, count], i) => {
              const total = Object.values(data.pipeline.statusBreakdown).reduce((a, b) => a + b, 0)
              const percent = (count / total) * 100
              const colors = ['bg-blue-500', 'bg-yellow-500', 'bg-green-500', 'bg-purple-500', 'bg-red-500']
              return (
                <div
                  key={status}
                  className={`${colors[i % colors.length]} h-full`}
                  style={{ width: `${percent}%` }}
                  title={`${status}: ${count} (${percent.toFixed(1)}%)`}
                />
              )
            })}
          </div>
          <div className="flex justify-between mt-2 text-xs text-gray-500">
            {data?.pipeline?.statusBreakdown && Object.entries(data.pipeline.statusBreakdown).map(([status, count]) => (
              <span key={status}>{status}: {count}</span>
            ))}
          </div>
        </div>
      </div>
      
      {/* Rep Performance */}
      <div className="bg-white rounded-lg shadow p-6">
        <h2 className="text-lg font-semibold text-gray-900 mb-4">Rep Performance</h2>
        <table className="w-full">
          <thead>
            <tr className="text-left text-xs text-gray-500 uppercase tracking-wider">
              <th className="pb-3">Rep</th>
              <th className="pb-3">Active Leads</th>
              <th className="pb-3">Conversions</th>
              <th className="pb-3">Avg Response Time</th>
              <th className="pb-3">Efficiency Score</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {(data?.rep?.reps || []).map((rep) => (
              <tr key={rep.id}>
                <td className="py-3">
                  <div className="flex items-center">
                    <div className="h-8 w-8 rounded-full bg-indigo-100 flex items-center justify-center mr-3">
                      <span className="text-indigo-600 font-medium text-sm">
                        {rep.name?.[0] || '?'}
                      </span>
                    </div>
                    <span className="font-medium text-gray-900">{rep.name}</span>
                  </div>
                </td>
                <td className="py-3 text-gray-600">{rep.activeLeads || 0}</td>
                <td className="py-3 text-gray-600">{rep.conversions || 0}</td>
                <td className="py-3 text-gray-600">{rep.avgResponseTime || '-'}</td>
                <td className="py-3">
                  <div className="flex items-center">
                    <div className="w-16 h-2 bg-gray-200 rounded-full mr-2">
                      <div
                        className="h-full bg-green-500 rounded-full"
                        style={{ width: `${(rep.efficiencyScore || 0) * 100}%` }}
                      />
                    </div>
                    <span className="text-sm text-gray-600">
                      {((rep.efficiencyScore || 0) * 100).toFixed(0)}%
                    </span>
                  </div>
                </td>
              </tr>
            ))}
            {(!data?.rep?.reps || data.rep.reps.length === 0) && (
              <tr>
                <td colSpan={5} className="py-4 text-center text-gray-500">
                  No rep data available
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      
      {/* SLA Performance */}
      <div className="bg-white rounded-lg shadow p-6">
        <h2 className="text-lg font-semibold text-gray-900 mb-4">SLA Performance</h2>
        <div className="grid grid-cols-3 gap-6">
          <div className="p-4 bg-gray-50 rounded-lg">
            <p className="text-sm text-gray-500">Response Time SLA</p>
            <p className="text-2xl font-bold text-gray-900">
              {((data?.sla?.responseTimeSLA || 0) * 100).toFixed(1)}%
            </p>
            <p className="text-xs text-gray-500">Target: 95%</p>
            <div className="w-full h-2 bg-gray-200 rounded-full mt-2">
              <div
                className={`h-full rounded-full ${
                  (data?.sla?.responseTimeSLA || 0) >= 0.95 ? 'bg-green-500' : 'bg-yellow-500'
                }`}
                style={{ width: `${(data?.sla?.responseTimeSLA || 0) * 100}%` }}
              />
            </div>
          </div>
          
          <div className="p-4 bg-gray-50 rounded-lg">
            <p className="text-sm text-gray-500">Qualification Time SLA</p>
            <p className="text-2xl font-bold text-gray-900">
              {((data?.sla?.qualificationTimeSLA || 0) * 100).toFixed(1)}%
            </p>
            <p className="text-xs text-gray-500">Target: 90%</p>
            <div className="w-full h-2 bg-gray-200 rounded-full mt-2">
              <div
                className={`h-full rounded-full ${
                  (data?.sla?.qualificationTimeSLA || 0) >= 0.90 ? 'bg-green-500' : 'bg-yellow-500'
                }`}
                style={{ width: `${(data?.sla?.qualificationTimeSLA || 0) * 100}%` }}
              />
            </div>
          </div>
          
          <div className="p-4 bg-gray-50 rounded-lg">
            <p className="text-sm text-gray-500">At-Risk Leads</p>
            <p className="text-2xl font-bold text-red-600">
              {data?.sla?.atRiskLeads || 0}
            </p>
            <p className="text-xs text-gray-500">Approaching SLA breach</p>
          </div>
        </div>
      </div>
      
      {/* Marketing Attribution */}
      <div className="bg-white rounded-lg shadow p-6">
        <h2 className="text-lg font-semibold text-gray-900 mb-4">Marketing Attribution</h2>
        <table className="w-full">
          <thead>
            <tr className="text-left text-xs text-gray-500 uppercase tracking-wider">
              <th className="pb-3">Source</th>
              <th className="pb-3">Leads</th>
              <th className="pb-3">Qualified</th>
              <th className="pb-3">Conversion %</th>
              <th className="pb-3">Avg Intent Score</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {(data?.marketing?.sources || []).map((source) => (
              <tr key={source.name}>
                <td className="py-3 font-medium text-gray-900">{source.name}</td>
                <td className="py-3 text-gray-600">{source.leads}</td>
                <td className="py-3 text-gray-600">{source.qualified}</td>
                <td className="py-3 text-gray-600">
                  {((source.qualified / source.leads) * 100).toFixed(1)}%
                </td>
                <td className="py-3">
                  <span className={`inline-flex px-2 py-1 text-xs font-medium rounded-full ${
                    source.avgIntent > 0.7 ? 'bg-green-100 text-green-800' :
                    source.avgIntent > 0.4 ? 'bg-yellow-100 text-yellow-800' :
                    'bg-red-100 text-red-800'
                  }`}>
                    {(source.avgIntent * 100).toFixed(0)}%
                  </span>
                </td>
              </tr>
            ))}
            {(!data?.marketing?.sources || data.marketing.sources.length === 0) && (
              <tr>
                <td colSpan={5} className="py-4 text-center text-gray-500">
                  No marketing data available
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      
      {/* Learning Loop Insights */}
      <div className="bg-white rounded-lg shadow p-6">
        <h2 className="text-lg font-semibold text-gray-900 mb-4">Learning Loop Insights</h2>
        <div className="grid grid-cols-2 gap-6">
          <div>
            <h3 className="text-sm font-medium text-gray-700 mb-3">Signal Weights (Updated)</h3>
            <div className="space-y-2">
              {[
                { name: 'Pricing page visits', weight: 0.85 },
                { name: 'Demo requests', weight: 0.92 },
                { name: 'Email opens', weight: 0.45 },
                { name: 'Company size fit', weight: 0.78 },
                { name: 'Industry match', weight: 0.71 }
              ].map((signal) => (
                <div key={signal.name} className="flex items-center justify-between">
                  <span className="text-sm text-gray-600">{signal.name}</span>
                  <div className="flex items-center">
                    <div className="w-24 h-2 bg-gray-200 rounded-full mr-2">
                      <div
                        className="h-full bg-indigo-500 rounded-full"
                        style={{ width: `${signal.weight * 100}%` }}
                      />
                    </div>
                    <span className="text-xs text-gray-500 w-8">
                      {(signal.weight * 100).toFixed(0)}%
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>
          
          <div>
            <h3 className="text-sm font-medium text-gray-700 mb-3">Recent ICP Changes</h3>
            <div className="space-y-2 text-sm">
              <div className="p-2 bg-green-50 rounded text-green-700">
                ↑ SaaS companies converting 15% higher
              </div>
              <div className="p-2 bg-yellow-50 rounded text-yellow-700">
                → 100-500 employee range stable
              </div>
              <div className="p-2 bg-red-50 rounded text-red-700">
                ↓ Retail sector conversion dropped 8%
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
