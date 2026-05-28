import { create } from 'zustand'
import { devtools, persist, subscribeWithSelector } from 'zustand/middleware'

export interface Task {
  id: string
  module: string
  provider_id: string
  api_key_id: string
  status: 'pending' | 'running' | 'success' | 'failed' | 'cancelled'
  input_params: string
  remote_job_id?: string
  error_message?: string
  cost_tokens?: number
  cost_usd?: number
  retry_count: number
  max_retries: number
  progress: number
  progress_message?: string
  started_at?: string
  completed_at?: string
  created_at: string
}

interface TaskFilters {
  module: string | null
  status: string | null
}

interface TaskStore {
  tasks: Task[]
  activeTaskId: string | null
  filters: TaskFilters
  addTask: (task: Task) => void
  updateTask: (id: string, updates: Partial<Task>) => void
  removeTask: (id: string) => void
  setActiveTask: (id: string | null) => void
  setFilters: (filters: Partial<TaskFilters>) => void
  clearCompleted: () => void
}

export const useTaskStore = create<TaskStore>()(
  devtools(
    persist(
      subscribeWithSelector((set) => ({
        tasks: [],
        activeTaskId: null,
        filters: { module: null, status: null },

        addTask: (task) => set((s) => ({ tasks: [task, ...s.tasks] })),

        updateTask: (id, updates) => set((s) => ({
          tasks: s.tasks.map((t) => t.id === id ? { ...t, ...updates } : t),
        })),

        removeTask: (id) => set((s) => ({
          tasks: s.tasks.filter((t) => t.id !== id),
        })),

        setActiveTask: (id) => set({ activeTaskId: id }),

        setFilters: (filters) => set((s) => ({
          filters: { ...s.filters, ...filters },
        })),

        clearCompleted: () => set((s) => ({
          tasks: s.tasks.filter((t) => t.status !== 'success' && t.status !== 'failed'),
        })),
      })),
      {
        name: 'ai-creator-tasks',
        partialize: (s) => ({ tasks: s.tasks.slice(0, 100) }),
      }
    ),
    { name: 'TaskStore' }
  )
)

export const useTasks = () => useTaskStore((s) => s.tasks)
export const useFilteredTasks = () => useTaskStore((s) => {
  const { tasks, filters } = s
  return tasks.filter((t) => {
    if (filters.module && t.module !== filters.module) return false
    if (filters.status && t.status !== filters.status) return false
    return true
  })
})
