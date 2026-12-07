import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './styles/web.css'
import { createWebScheduleApi } from './api/webScheduleApi'
import { WebApp } from './WebApp'

const webApi = createWebScheduleApi()
window.scheduleApi = webApi

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <WebApp onCapabilityUpdate={(canManage) => webApi.setCanManageCampusArchive(canManage)} />
  </StrictMode>,
)
