import { createRoot } from 'react-dom/client'
import SpotlightApp from './SpotlightApp'

const root = document.getElementById('root')

if (!root) {
  throw new Error('Spotlight root element was not found.')
}

createRoot(root).render(<SpotlightApp />)
