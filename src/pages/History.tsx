import { useState, useEffect } from 'react'
import { ipc } from '@/lib/tauri'
import type { Asset, PagedResult } from '@/lib/types'
import { convertFileSrc } from '@tauri-apps/api/core'
import { useTaskStore } from '@/stores/taskStore'
import type { Task } from '@/stores/taskStore'

const MODULE_LABELS: Record<string, string> = {
  text: '文本生成',
  image: '图片生成',
  video: '视频生成',
  audio: '音频生成',
}

const STATUS_LABELS: Record<string, string> = {
  pending: '等待中',
  running: '生成中',
  success: '已完成',
  failed: '失败',
  cancelled: '已取消',
}

const STATUS_COLORS: Record<string, string> = {
  pending: 'text-yellow-600 dark:text-yellow-400',
  running: 'text-blue-600 dark:text-blue-400',
  success: 'text-green-600 dark:text-green-400',
  failed: 'text-red-600 dark:text-red-400',
  cancelled: 'text-muted-foreground',
}

export default function History() {
  const [tasks, setTasks] = useState<Task[]>([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(0)
  const [moduleFilter, setModuleFilter] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [loading, setLoading] = useState(false)
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [taskAssets, setTaskAssets] = useState<Record<string, Asset[]>>({})
  const { updateTask } = useTaskStore()

  const PAGE_SIZE = 20

  useEffect(() => {
    loadTasks()
  }, [page, moduleFilter, statusFilter])

  async function loadTasks() {
    setLoading(true)
    try {
      const result = await ipc<PagedResult<Task>>('list_tasks', {
        module: moduleFilter || null,
        status: statusFilter || null,
        page,
        pageSize: PAGE_SIZE,
      })
      setTasks(result.items)
      setTotal(result.total)
    } catch (e) {
      console.error(e)
    } finally {
      setLoading(false)
    }
  }

  async function loadAssets(taskId: string) {
    if (taskAssets[taskId]) return
    try {
      const assets = await ipc<Asset[]>('list_assets', { taskId: taskId })
      setTaskAssets((prev) => ({ ...prev, [taskId]: assets }))
    } catch (e) {
      console.error(e)
    }
  }

  async function handleRetry(id: string) {
    try {
      const task = await ipc<Task>('retry_task', { id })
      setTasks((prev) => prev.map((t) => t.id === id ? task : t))
      updateTask(id, { status: 'pending', retry_count: task.retry_count })
    } catch (e) {
      console.error(e)
    }
  }

  async function handleCancel(id: string) {
    try {
      await ipc('cancel_task', { id })
      setTasks((prev) => prev.map((t) => t.id === id ? { ...t, status: 'cancelled' as const } : t))
    } catch (e) {
      console.error(e)
    }
  }

  function toggleExpand(id: string) {
    if (expandedId === id) {
      setExpandedId(null)
    } else {
      setExpandedId(id)
      loadAssets(id)
    }
  }

  function formatDate(s: string) {
    return new Date(s).toLocaleString('zh-CN', {
      month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit',
    })
  }

  const totalPages = Math.ceil(total / PAGE_SIZE)

  return (
    <div className="flex flex-col h-full p-6 gap-4">
      <div className="flex items-center justify-between shrink-0">
        <h1 className="text-xl font-semibold">历史记录</h1>
        <span className="text-sm text-muted-foreground">共 {total} 条</span>
      </div>

      <div className="flex gap-3 shrink-0">
        <select
          value={moduleFilter}
          onChange={(e) => { setModuleFilter(e.target.value); setPage(0) }}
          className="text-sm border border-input rounded-md px-3 py-1.5 bg-background"
        >
          <option value="">全部模块</option>
          {Object.entries(MODULE_LABELS).map(([k, v]) => (
            <option key={k} value={k}>{v}</option>
          ))}
        </select>
        <select
          value={statusFilter}
          onChange={(e) => { setStatusFilter(e.target.value); setPage(0) }}
          className="text-sm border border-input rounded-md px-3 py-1.5 bg-background"
        >
          <option value="">全部状态</option>
          {Object.entries(STATUS_LABELS).map(([k, v]) => (
            <option key={k} value={k}>{v}</option>
          ))}
        </select>
        <button
          onClick={loadTasks}
          className="text-sm px-3 py-1.5 rounded-md border border-border hover:bg-accent transition-colors"
        >
          刷新
        </button>
      </div>

      <div className="flex-1 overflow-y-auto space-y-2 min-h-0">
        {loading && <p className="text-sm text-muted-foreground">加载中...</p>}
        {!loading && tasks.length === 0 && (
          <p className="text-sm text-muted-foreground">暂无记录</p>
        )}
        {tasks.map((task) => (
          <div key={task.id} className="border border-border rounded-lg bg-card overflow-hidden">
            <div
              className="flex items-center gap-3 px-4 py-3 cursor-pointer hover:bg-accent/30 transition-colors"
              onClick={() => toggleExpand(task.id)}
            >
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-medium">{MODULE_LABELS[task.module] ?? task.module}</span>
                  <span className={`text-xs ${STATUS_COLORS[task.status] ?? ''}`}>
                    {STATUS_LABELS[task.status] ?? task.status}
                  </span>
                  {task.retry_count > 0 && (
                    <span className="text-xs text-muted-foreground">重试 {task.retry_count}x</span>
                  )}
                </div>
                {task.error_message && (
                  <p className="text-xs text-destructive mt-0.5 truncate">{task.error_message}</p>
                )}
                {task.progress_message && task.status === 'success' && (
                  <p className="text-xs text-muted-foreground mt-0.5">{task.progress_message}</p>
                )}
              </div>
              <div className="text-right shrink-0">
                <p className="text-xs text-muted-foreground">{formatDate(task.created_at)}</p>
                {task.cost_usd != null && (
                  <p className="text-xs text-muted-foreground">${task.cost_usd.toFixed(4)}</p>
                )}
              </div>
              {task.status === 'running' && (
                <div className="w-4 h-4 border-2 border-primary border-t-transparent rounded-full animate-spin shrink-0" />
              )}
              {(task.status === 'pending' || task.status === 'running') && (
                <button
                  onClick={(e) => { e.stopPropagation(); handleCancel(task.id) }}
                  className="text-xs px-2 py-0.5 rounded border border-border hover:bg-accent transition-colors shrink-0"
                >
                  取消
                </button>
              )}
              {task.status === 'failed' && task.retry_count < task.max_retries && (
                <button
                  onClick={(e) => { e.stopPropagation(); handleRetry(task.id) }}
                  className="text-xs px-2 py-0.5 rounded border border-border hover:bg-accent transition-colors shrink-0"
                >
                  重试
                </button>
              )}
              <span className="text-xs text-muted-foreground shrink-0">
                {expandedId === task.id ? '▾' : '▸'}
              </span>
            </div>

            {expandedId === task.id && (
              <div className="border-t border-border px-4 py-3 space-y-3">
                <div>
                  <p className="text-xs text-muted-foreground mb-1">输入参数</p>
                  <pre className="text-xs bg-muted/30 rounded p-2 overflow-x-auto">
                    {JSON.stringify(JSON.parse(task.input_params), null, 2)}
                  </pre>
                </div>
                {(taskAssets[task.id]?.length ?? 0) > 0 && (
                  <div>
                    <p className="text-xs text-muted-foreground mb-2">生成资产</p>
                    <div className="grid grid-cols-3 gap-2">
                      {(taskAssets[task.id] ?? []).map((asset) => (
                        <AssetThumb key={asset.id} asset={asset} />
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        ))}
      </div>

      {totalPages > 1 && (
        <div className="flex items-center gap-2 justify-center shrink-0">
          <button
            onClick={() => setPage((p) => Math.max(0, p - 1))}
            disabled={page === 0}
            className="text-sm px-3 py-1 rounded border border-border disabled:opacity-50 hover:bg-accent transition-colors"
          >
            上一页
          </button>
          <span className="text-sm text-muted-foreground">{page + 1} / {totalPages}</span>
          <button
            onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
            disabled={page >= totalPages - 1}
            className="text-sm px-3 py-1 rounded border border-border disabled:opacity-50 hover:bg-accent transition-colors"
          >
            下一页
          </button>
        </div>
      )}
    </div>
  )
}

function AssetThumb({ asset }: { asset: Asset }) {
  const [src, setSrc] = useState('')

  useEffect(() => {
    // Use thumbnail if available, otherwise fall back to original for images
    const previewPath = asset.thumbnail_path ?? (asset.asset_type === 'image' ? asset.local_path : null)
    if (previewPath) {
      setSrc(convertFileSrc(previewPath))
    }
  }, [asset])

  const fullSrc = convertFileSrc(asset.local_path)

  if (src) {
    return (
      <img
        src={src}
        alt="asset"
        className="w-full aspect-square object-cover rounded border border-border cursor-pointer hover:opacity-80"
        onClick={() => window.open(fullSrc)}
      />
    )
  }

  return (
    <div className="w-full aspect-square rounded border border-border bg-muted/30 flex items-center justify-center">
      <span className="text-xs text-muted-foreground">{asset.asset_type}</span>
    </div>
  )
}
