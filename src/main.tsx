import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
// Font tự host (hỗ trợ tiếng Việt), không gọi Google Fonts
import '@fontsource-variable/nunito'
import '@fontsource/baloo-2/500.css'
import '@fontsource/baloo-2/600.css'
import '@fontsource/baloo-2/700.css'
import '@fontsource/baloo-2/800.css'
import '@fontsource/josefin-sans/400.css'
import '@fontsource/josefin-sans/500.css'
import '@fontsource/josefin-sans/600.css'
import '@fontsource/josefin-sans/700.css'
import './index.css'
import App from './App.tsx'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
