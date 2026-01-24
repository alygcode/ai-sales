import { useState, useEffect } from 'react'
import { Routes, Route, Navigate } from 'react-router-dom'
import { io } from 'socket.io-client'
import Layout from './components/Layout'
import Dashboard from './pages/Dashboard'
import Leads from './pages/Leads'
import LeadDetail from './pages/LeadDetail'
import Analytics from './pages/Analytics'
import Conversations from './pages/Conversations'
import Settings from './pages/Settings'
import Login from './pages/Login'
import { AuthProvider, useAuth } from './contexts/AuthContext'

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:3001'

function ProtectedRoute({ children }) {
  const { user, loading } = useAuth()
  
  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-indigo-600"></div>
      </div>
    )
  }
  
  if (!user) {
    return <Navigate to="/login" replace />
  }
  
  return children
}

function AppRoutes() {
  const [socket, setSocket] = useState(null)
  const { user } = useAuth()
  
  useEffect(() => {
    if (user) {
      const newSocket = io(API_URL)
      setSocket(newSocket)
      
      newSocket.on('connect', () => {
        console.log('WebSocket connected')
        newSocket.emit('subscribe:dashboard', 'sales')
      })
      
      return () => newSocket.close()
    }
  }, [user])
  
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      
      <Route path="/" element={
        <ProtectedRoute>
          <Layout socket={socket} />
        </ProtectedRoute>
      }>
        <Route index element={<Dashboard socket={socket} />} />
        <Route path="leads" element={<Leads socket={socket} />} />
        <Route path="leads/:id" element={<LeadDetail socket={socket} />} />
        <Route path="analytics" element={<Analytics />} />
        <Route path="conversations" element={<Conversations socket={socket} />} />
        <Route path="settings" element={<Settings />} />
      </Route>
    </Routes>
  )
}

export default function App() {
  return (
    <AuthProvider>
      <AppRoutes />
    </AuthProvider>
  )
}
