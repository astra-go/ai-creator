import { create } from 'zustand'
import { persist } from 'zustand/middleware'

interface SettingStore {
  theme: 'light' | 'dark' | 'system'
  language: string
  setTheme: (theme: 'light' | 'dark' | 'system') => void
  setLanguage: (lang: string) => void
}

export const useSettingStore = create<SettingStore>()(
  persist(
    (set) => ({
      theme: 'system',
      language: 'zh-CN',
      setTheme: (theme) => set({ theme }),
      setLanguage: (language) => set({ language }),
    }),
    { name: 'ai-creator-settings' }
  )
)
