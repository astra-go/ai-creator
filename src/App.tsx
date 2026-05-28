import { lazy, Suspense, useEffect, useState } from 'react'
import { RouterProvider, createMemoryRouter } from 'react-router-dom'
import { useSettingStore } from '@/stores/settingStore'
import Layout from '@/components/layout/Layout'

const Home           = lazy(() => import('@/pages/Home'))
const Settings       = lazy(() => import('@/pages/Settings'))
const History        = lazy(() => import('@/pages/History'))
const TextGeneration = lazy(() => import('@/pages/TextGeneration'))
const ImageGeneration = lazy(() => import('@/pages/ImageGeneration'))
const VoiceClone     = lazy(() => import('@/pages/VoiceClone'))
const VideoGeneration = lazy(() => import('@/pages/VideoGeneration'))
const Upscale        = lazy(() => import('@/pages/Upscale'))
const LipSync        = lazy(() => import('@/pages/LipSync'))
const VideoTranslate = lazy(() => import('@/pages/VideoTranslate'))
const MusicCreation  = lazy(() => import('@/pages/MusicCreation'))
const SubtitleRemove = lazy(() => import('@/pages/SubtitleRemove'))

function PageLoader() {
  return (
    <div className="flex items-center justify-center h-full text-muted-foreground text-sm">
      <div className="w-4 h-4 border-2 border-primary border-t-transparent rounded-full animate-spin mr-2" />
      加载中...
    </div>
  )
}

function wrap(el: React.ReactNode) {
  return <Suspense fallback={<PageLoader />}>{el}</Suspense>
}

const router = createMemoryRouter([
  {
    path: '/',
    element: <Layout />,
    children: [
      { index: true, element: wrap(<Home />) },
      { path: 'text', element: wrap(<TextGeneration />) },
      { path: 'image', element: wrap(<ImageGeneration />) },
      { path: 'voice', element: wrap(<VoiceClone />) },
      { path: 'video', element: wrap(<VideoGeneration />) },
      { path: 'upscale', element: wrap(<Upscale />) },
      { path: 'lipsync', element: wrap(<LipSync />) },
      { path: 'translate', element: wrap(<VideoTranslate />) },
      { path: 'music', element: wrap(<MusicCreation />) },
      { path: 'subtitle-remove', element: wrap(<SubtitleRemove />) },
      { path: 'history', element: wrap(<History />) },
      { path: 'settings', element: wrap(<Settings />) },
    ],
  },
])

function App() {
  const { theme } = useSettingStore()
  const [mounted, setMounted] = useState(false)

  useEffect(() => { setMounted(true) }, [])

  useEffect(() => {
    if (!mounted) return
    const root = document.documentElement
    if (theme === 'dark') {
      root.classList.add('dark')
    } else if (theme === 'light') {
      root.classList.remove('dark')
    } else {
      root.classList.toggle('dark', window.matchMedia('(prefers-color-scheme: dark)').matches)
    }
  }, [theme, mounted])

  if (!mounted) return null

  return <RouterProvider router={router} />
}

export default App
