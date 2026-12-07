import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { SchedulingNotificationCard } from './scheduling/SchedulingNotificationCard'
import './scheduling/scheduling-notification.css'

const root = document.getElementById('root')

if (!root) {
  throw new Error('Notification root element was not found.')
}

createRoot(root).render(
  <StrictMode>
    <SchedulingNotificationCard />
  </StrictMode>
)
