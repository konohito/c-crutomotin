import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App.jsx'
import { AppErrorBoundary } from './ui/errorboundary.jsx'
import './styles/app.css'

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    {/* アプリ全体の受け皿。メニューや小窓で落ちても真っ白にしない */}
    <AppErrorBoundary>
      <App />
    </AppErrorBoundary>
  </React.StrictMode>,
)
