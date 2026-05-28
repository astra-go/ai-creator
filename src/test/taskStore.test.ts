import { describe, it, expect, beforeEach } from 'vitest'
import { useTaskStore, type Task } from '@/stores/taskStore'

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: 'task-1',
    module: 'image',
    provider_id: 'openai',
    api_key_id: 'key-1',
    status: 'pending',
    input_params: '{}',
    retry_count: 0,
    max_retries: 3,
    progress: 0,
    created_at: '2026-01-01T00:00:00Z',
    ...overrides,
  }
}

describe('taskStore', () => {
  beforeEach(() => {
    useTaskStore.setState({ tasks: [], activeTaskId: null, filters: { module: null, status: null } })
  })

  it('adds a task', () => {
    const task = makeTask()
    useTaskStore.getState().addTask(task)
    expect(useTaskStore.getState().tasks).toHaveLength(1)
    expect(useTaskStore.getState().tasks[0]!.id).toBe('task-1')
  })

  it('prepends new tasks', () => {
    useTaskStore.getState().addTask(makeTask({ id: 'task-1' }))
    useTaskStore.getState().addTask(makeTask({ id: 'task-2' }))
    expect(useTaskStore.getState().tasks[0]!.id).toBe('task-2')
  })

  it('updates a task', () => {
    useTaskStore.getState().addTask(makeTask())
    useTaskStore.getState().updateTask('task-1', { status: 'success', progress: 1 })
    const t = useTaskStore.getState().tasks[0]!
    expect(t.status).toBe('success')
    expect(t.progress).toBe(1)
  })

  it('removes a task', () => {
    useTaskStore.getState().addTask(makeTask())
    useTaskStore.getState().removeTask('task-1')
    expect(useTaskStore.getState().tasks).toHaveLength(0)
  })

  it('clears completed tasks', () => {
    useTaskStore.getState().addTask(makeTask({ id: 't1', status: 'success' }))
    useTaskStore.getState().addTask(makeTask({ id: 't2', status: 'failed' }))
    useTaskStore.getState().addTask(makeTask({ id: 't3', status: 'running' }))
    useTaskStore.getState().clearCompleted()
    const tasks = useTaskStore.getState().tasks
    expect(tasks).toHaveLength(1)
    expect(tasks[0]!.id).toBe('t3')
  })

  it('filters by module', () => {
    useTaskStore.getState().addTask(makeTask({ id: 't1', module: 'image' }))
    useTaskStore.getState().addTask(makeTask({ id: 't2', module: 'video' }))
    useTaskStore.getState().setFilters({ module: 'image' })
    const { tasks, filters } = useTaskStore.getState()
    const filtered = tasks.filter((t) => !filters.module || t.module === filters.module)
    expect(filtered).toHaveLength(1)
    expect(filtered[0]!.module).toBe('image')
  })
})
