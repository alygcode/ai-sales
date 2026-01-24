import { useState, useEffect, useRef } from 'react'
import { useParams } from 'react-router-dom'
import api from '../utils/api'
import clsx from 'clsx'

export default function Conversations({ socket }) {
  const { leadId } = useParams()
  const [conversations, setConversations] = useState([])
  const [activeConversation, setActiveConversation] = useState(null)
  const [messages, setMessages] = useState([])
  const [newMessage, setNewMessage] = useState('')
  const [loading, setLoading] = useState(true)
  const [sending, setSending] = useState(false)
  const messagesEndRef = useRef(null)
  
  useEffect(() => {
    loadConversations()
  }, [leadId])
  
  useEffect(() => {
    if (activeConversation) {
      loadMessages(activeConversation.id)
    }
  }, [activeConversation])
  
  useEffect(() => {
    if (socket && activeConversation) {
      socket.emit('subscribe:conversation', activeConversation.id)
      
      socket.on('conversation:message', (data) => {
        if (data.conversationId === activeConversation.id) {
          setMessages(prev => [...prev, data.message])
        }
      })
      
      return () => {
        socket.off('conversation:message')
      }
    }
  }, [socket, activeConversation])
  
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages])
  
  async function loadConversations() {
    try {
      const params = leadId ? { leadId } : {}
      const response = await api.get('/conversations', { params })
      setConversations(response.data.conversations || [])
      
      if (response.data.conversations?.length > 0) {
        setActiveConversation(response.data.conversations[0])
      }
    } catch (error) {
      console.error('Failed to load conversations', error)
    } finally {
      setLoading(false)
    }
  }
  
  async function loadMessages(conversationId) {
    try {
      const response = await api.get(`/conversations/${conversationId}/messages`)
      setMessages(response.data.messages || [])
    } catch (error) {
      console.error('Failed to load messages', error)
    }
  }
  
  async function sendMessage(e) {
    e.preventDefault()
    if (!newMessage.trim() || !activeConversation) return
    
    setSending(true)
    try {
      const response = await api.post(`/conversations/${activeConversation.id}/messages`, {
        content: newMessage,
        sender: 'rep'
      })
      
      setMessages(prev => [...prev, response.data.message])
      setNewMessage('')
    } catch (error) {
      console.error('Failed to send message', error)
    } finally {
      setSending(false)
    }
  }
  
  async function startNewConversation() {
    if (!leadId) {
      alert('Please select a lead first')
      return
    }
    
    try {
      const response = await api.post('/conversations', {
        leadId,
        channel: 'chat'
      })
      
      setConversations(prev => [response.data.conversation, ...prev])
      setActiveConversation(response.data.conversation)
      setMessages([])
    } catch (error) {
      console.error('Failed to start conversation', error)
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
    <div className="flex h-[calc(100vh-200px)] bg-white rounded-lg shadow overflow-hidden">
      {/* Conversation List */}
      <div className="w-80 border-r flex flex-col">
        <div className="p-4 border-b">
          <div className="flex items-center justify-between mb-2">
            <h2 className="text-lg font-semibold text-gray-900">Conversations</h2>
            <button
              onClick={startNewConversation}
              className="p-2 text-indigo-600 hover:bg-indigo-50 rounded-lg"
              title="New Conversation"
            >
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
              </svg>
            </button>
          </div>
          <input
            type="text"
            placeholder="Search conversations..."
            className="w-full px-3 py-2 border rounded-lg text-sm"
          />
        </div>
        
        <div className="flex-1 overflow-y-auto">
          {conversations.map((conversation) => (
            <button
              key={conversation.id}
              onClick={() => setActiveConversation(conversation)}
              className={clsx(
                'w-full p-4 text-left border-b hover:bg-gray-50',
                activeConversation?.id === conversation.id && 'bg-indigo-50'
              )}
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center">
                  <div className="h-10 w-10 rounded-full bg-indigo-100 flex items-center justify-center">
                    <span className="text-indigo-600 font-medium">
                      {conversation.lead?.name?.[0] || '?'}
                    </span>
                  </div>
                  <div className="ml-3">
                    <p className="font-medium text-gray-900 text-sm">
                      {conversation.lead?.name || 'Unknown Lead'}
                    </p>
                    <p className="text-xs text-gray-500">
                      {conversation.lead?.company || 'No company'}
                    </p>
                  </div>
                </div>
                <span className={clsx(
                  'text-xs px-2 py-1 rounded-full',
                  conversation.channel === 'chat' && 'bg-blue-100 text-blue-700',
                  conversation.channel === 'email' && 'bg-green-100 text-green-700',
                  conversation.channel === 'voice' && 'bg-purple-100 text-purple-700'
                )}>
                  {conversation.channel}
                </span>
              </div>
              {conversation.lastMessage && (
                <p className="text-xs text-gray-500 mt-2 truncate">
                  {conversation.lastMessage}
                </p>
              )}
            </button>
          ))}
          
          {conversations.length === 0 && (
            <div className="p-4 text-center text-gray-500 text-sm">
              No conversations yet
            </div>
          )}
        </div>
      </div>
      
      {/* Chat Area */}
      <div className="flex-1 flex flex-col">
        {activeConversation ? (
          <>
            {/* Chat Header */}
            <div className="p-4 border-b flex items-center justify-between">
              <div className="flex items-center">
                <div className="h-10 w-10 rounded-full bg-indigo-100 flex items-center justify-center">
                  <span className="text-indigo-600 font-medium">
                    {activeConversation.lead?.name?.[0] || '?'}
                  </span>
                </div>
                <div className="ml-3">
                  <p className="font-medium text-gray-900">
                    {activeConversation.lead?.name || 'Unknown Lead'}
                  </p>
                  <p className="text-xs text-gray-500">
                    {activeConversation.lead?.email}
                  </p>
                </div>
              </div>
              
              <div className="flex items-center space-x-2">
                {activeConversation.qualificationStatus && (
                  <span className={clsx(
                    'text-xs px-2 py-1 rounded-full',
                    activeConversation.qualificationStatus === 'qualified' && 'bg-green-100 text-green-700',
                    activeConversation.qualificationStatus === 'nurture' && 'bg-yellow-100 text-yellow-700',
                    activeConversation.qualificationStatus === 'in_progress' && 'bg-blue-100 text-blue-700'
                  )}>
                    {activeConversation.qualificationStatus}
                  </span>
                )}
                <button className="p-2 text-gray-400 hover:text-gray-600">
                  <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 5v.01M12 12v.01M12 19v.01M12 6a1 1 0 110-2 1 1 0 010 2zm0 7a1 1 0 110-2 1 1 0 010 2zm0 7a1 1 0 110-2 1 1 0 010 2z" />
                  </svg>
                </button>
              </div>
            </div>
            
            {/* Messages */}
            <div className="flex-1 overflow-y-auto p-4 space-y-4">
              {messages.map((message, index) => (
                <div
                  key={message.id || index}
                  className={clsx(
                    'flex',
                    message.sender === 'rep' || message.sender === 'system' ? 'justify-end' : 'justify-start'
                  )}
                >
                  <div className={clsx(
                    'max-w-md px-4 py-2 rounded-lg',
                    message.sender === 'rep' && 'bg-indigo-600 text-white',
                    message.sender === 'system' && 'bg-gray-600 text-white',
                    message.sender === 'ai' && 'bg-purple-100 text-purple-900',
                    message.sender === 'lead' && 'bg-gray-100 text-gray-900'
                  )}>
                    {message.sender === 'ai' && (
                      <p className="text-xs text-purple-600 mb-1">AI Assistant</p>
                    )}
                    <p className="text-sm">{message.content}</p>
                    <p className={clsx(
                      'text-xs mt-1',
                      message.sender === 'rep' || message.sender === 'system' ? 'text-indigo-200' : 'text-gray-400'
                    )}>
                      {new Date(message.created_at || Date.now()).toLocaleTimeString()}
                    </p>
                  </div>
                </div>
              ))}
              
              {/* AI Extracted Signals */}
              {activeConversation.extractedSignals && activeConversation.extractedSignals.length > 0 && (
                <div className="bg-purple-50 p-3 rounded-lg">
                  <p className="text-xs font-medium text-purple-700 mb-2">
                    AI Extracted Signals
                  </p>
                  <div className="flex flex-wrap gap-1">
                    {activeConversation.extractedSignals.map((signal, i) => (
                      <span key={i} className="text-xs bg-purple-200 text-purple-800 px-2 py-1 rounded">
                        {signal}
                      </span>
                    ))}
                  </div>
                </div>
              )}
              
              <div ref={messagesEndRef} />
            </div>
            
            {/* Message Input */}
            <form onSubmit={sendMessage} className="p-4 border-t">
              <div className="flex items-center space-x-2">
                <button
                  type="button"
                  className="p-2 text-gray-400 hover:text-gray-600"
                  title="AI Assist"
                >
                  <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9.663 17h4.673M12 3v1m6.364 1.636l-.707.707M21 12h-1M4 12H3m3.343-5.657l-.707-.707m2.828 9.9a5 5 0 117.072 0l-.548.547A3.374 3.374 0 0014 18.469V19a2 2 0 11-4 0v-.531c0-.895-.356-1.754-.988-2.386l-.548-.547z" />
                  </svg>
                </button>
                
                <input
                  type="text"
                  value={newMessage}
                  onChange={(e) => setNewMessage(e.target.value)}
                  placeholder="Type a message..."
                  className="flex-1 px-4 py-2 border rounded-full focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  disabled={sending}
                />
                
                <button
                  type="submit"
                  disabled={sending || !newMessage.trim()}
                  className="p-2 bg-indigo-600 text-white rounded-full hover:bg-indigo-700 disabled:opacity-50"
                >
                  <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 19l9 2-9-18-9 18 9-2zm0 0v-8" />
                  </svg>
                </button>
              </div>
            </form>
          </>
        ) : (
          <div className="flex-1 flex items-center justify-center text-gray-500">
            Select a conversation to start chatting
          </div>
        )}
      </div>
      
      {/* Right Sidebar - Lead Context */}
      {activeConversation && (
        <div className="w-72 border-l p-4 overflow-y-auto">
          <h3 className="text-sm font-semibold text-gray-900 mb-4">Lead Context</h3>
          
          <div className="space-y-4">
            <div>
              <p className="text-xs text-gray-500">Company</p>
              <p className="text-sm font-medium">{activeConversation.lead?.company || '-'}</p>
            </div>
            
            <div>
              <p className="text-xs text-gray-500">Title</p>
              <p className="text-sm font-medium">{activeConversation.lead?.title || '-'}</p>
            </div>
            
            <div>
              <p className="text-xs text-gray-500">Industry</p>
              <p className="text-sm font-medium">{activeConversation.lead?.industry || '-'}</p>
            </div>
            
            <hr />
            
            <div>
              <p className="text-xs text-gray-500 mb-2">BANT Progress</p>
              <div className="space-y-2">
                {['Budget', 'Authority', 'Need', 'Timeline'].map((item) => {
                  const progress = activeConversation.bantProgress?.[item.toLowerCase()] || 0
                  return (
                    <div key={item} className="flex items-center justify-between">
                      <span className="text-xs text-gray-600">{item}</span>
                      <div className="w-24 h-2 bg-gray-200 rounded-full">
                        <div
                          className={clsx(
                            'h-full rounded-full',
                            progress >= 0.8 ? 'bg-green-500' :
                            progress >= 0.5 ? 'bg-yellow-500' :
                            'bg-gray-300'
                          )}
                          style={{ width: `${progress * 100}%` }}
                        />
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>
            
            <hr />
            
            <div>
              <p className="text-xs text-gray-500 mb-2">Suggested Questions</p>
              <div className="space-y-2">
                <button className="w-full text-left text-xs p-2 bg-indigo-50 text-indigo-700 rounded hover:bg-indigo-100">
                  What's your timeline for implementation?
                </button>
                <button className="w-full text-left text-xs p-2 bg-indigo-50 text-indigo-700 rounded hover:bg-indigo-100">
                  Who else is involved in this decision?
                </button>
                <button className="w-full text-left text-xs p-2 bg-indigo-50 text-indigo-700 rounded hover:bg-indigo-100">
                  Have you allocated budget for this?
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
