import { useState, useEffect } from 'react'
import { ipc, listen } from '@/lib/tauri'
import { useTaskStore } from '@/stores/taskStore'
import type { Asset } from '@/lib/types'
import { convertFileSrc } from '@tauri-apps/api/core'
import { useProviderSelector, ProviderSelector } from '@/components/ProviderSelector'

interface TaskCompletedEvent { task_id: string; asset_ids: string[] }
interface TaskFailedEvent { task_id: string; error: string }

const SIZES = ['1024x1024', '1792x1024', '1024x1792'] as const
const QUALITIES = ['standard', 'hd'] as const
const STYLES = ['vivid', 'natural'] as const

export default function ImageGeneration() {
  const ps = useProviderSelector()
  const [prompt, setPrompt] = useState('')
  const [size, setSize] = useState<typeof SIZES[number]>('1024x1024')
  const [quality, setQuality] = useState<typeof QUALITIES[number]>('standard')
  const [style, setStyle] = useState<typeof STYLES[number]>('vivid')
  const [generating, setGenerating] = useState(false)
  const [error, setError] = useState('')
  const [activeTaskId, setActiveTaskId] = useState<string | null>(null)
  const [generatedAssets, setGeneratedAssets] = useState<Asset[]>([])
  const [statusMsg, setStatusMsg] = useState('')
  const { addTask, updateTask } = useTaskStore()

  useEffect(() => {
    const unlistenCompleted = listen<TaskCompletedEvent>('task:completed', async (event) => {
      if (event.payload.task_id !== activeTaskId) return
      setGenerating(false)
      setStatusMsg('')
      updateTask(event.payload.task_id, { status: 'success', progress: 1 })
      if (event.payload.asset_ids.length > 0) {
        try {
          const assets = await ipc<Asset[]>('list_assets', { taskId: activeTaskId })
          setGeneratedAssets(assets)
        } catch (e) { console.error(e) }
      }
    })
    const unlistenFailed = listen<TaskFailedEvent>('task:failed', (event) => {
      if (event.payload.task_id !== activeTaskId) return
      setGenerating(false)
      setStatusMsg('')
      setError(event.payload.error)
      updateTask(event.payload.task_id, { status: 'failed', error_message: event.payload.error })
    })
    const unlistenUpdated = listen<{ task_id: string; message?: string }>('task:updated', (event) => {
      if (event.payload.task_id !== activeTaskId) return
      if (event.payload.message) setStatusMsg(event.payload.message)
    })
    return () => {
      unlistenCompleted.then((f) => f())
      unlistenFailed.then((f) => f())
      unlistenUpdated.then((f) => f())
    }
  }, [activeTaskId, updateTask])

  async function handleGenerate() {
    if (!prompt.trim()) return
    const keyId = ps.resolvedKeyId
    if (!keyId) { setError('请先在设置中为该服务商添加 API Key'); return }

    setError('')
    setGeneratedAssets([])
    setGenerating(true)
    setStatusMsg('提交任务...')

    try {
      const task = await ipc<{ id: string; module: string; provider_id: string; api_key_id: string; status: string; input_params: string; retry_count: number; max_retries: number; progress: number; created_at: string }>(
        'submit_task',
        {
          module: 'image',
          providerId: ps.selectedProviderId,
          apiKeyId: keyId,
          params: {
            model: ps.modelInput.trim() || 'dall-e-3',
            prompt: prompt.trim(),
            size, quality, style, n: 1,
          },
        }
      )
      setActiveTaskId(task.id)
      addTask({ ...task, status: 'pending' } as Parameters<typeof addTask>[0])
    } catch (e) {
      setGenerating(false)
      setStatusMsg('')
      setError(String(e))
    }
  }

  return (
    <div className="flex flex-col h-full p-6 gap-4 max-w-3xl mx-auto w-full">
      <h1 className="text-xl font-semibold shrink-0">图片生成</h1>

      <div className="flex gap-3 shrink-0 flex-wrap items-end">
        <ProviderSelector
          providers={ps.providers}
          selectedProviderId={ps.selectedProviderId}
          onProviderChange={ps.handleProviderChange}
          currentKeys={ps.currentKeys}
          selectedKeyId={ps.selectedKeyId}
          onKeyChange={ps.setSelectedKeyId}
          modelSuggestions={ps.modelSuggestions}
          modelInput={ps.modelInput}
          onModelChange={ps.setModelInput}
        />

        <div className="flex flex-col gap-1">
          <label className="text-xs text-muted-foreground">尺寸</label>
          <select value={size} onChange={(e) => setSize(e.target.value as typeof SIZES[number])}
            className="text-sm border border-input rounded-md px-3 py-1.5 bg-background">
            {SIZES.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </div>

        <div className="flex flex-col gap-1">
          <label className="text-xs text-muted-foreground">质量</label>
          <select value={quality} onChange={(e) => setQuality(e.target.value as typeof QUALITIES[number])}
            className="text-sm border border-input rounded-md px-3 py-1.5 bg-background">
            <option value="standard">标准</option>
            <option value="hd">高清 (HD)</option>
          </select>
        </div>

        <div className="flex flex-col gap-1">
          <label className="text-xs text-muted-foreground">风格</label>
          <select value={style} onChange={(e) => setStyle(e.target.value as typeof STYLES[number])}
            className="text-sm border border-input rounded-md px-3 py-1.5 bg-background">
            <option value="vivid">生动</option>
            <option value="natural">自然</option>
          </select>
        </div>
      </div>

      <div className="flex flex-col gap-2 shrink-0">
        <textarea
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder="描述你想生成的图片..."
          rows={3}
          className="w-full text-sm border border-input rounded-md px-3 py-2 bg-background resize-none"
        />
        <div className="flex items-center gap-2">
          <button
            onClick={handleGenerate}
            disabled={generating || !prompt.trim() || ps.currentKeys.length === 0}
            className="px-4 py-1.5 text-sm rounded-md bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50 transition-colors"
          >
            {generating ? '生成中...' : '生成图片'}
          </button>
          {statusMsg && <span className="text-xs text-muted-foreground">{statusMsg}</span>}
          {error && <p className="text-xs text-destructive">{error}</p>}
        </div>
      </div>

      {generatedAssets.length > 0 && (
        <div className="flex-1 min-h-0 overflow-y-auto">
          <div className="grid grid-cols-1 gap-4">
            {generatedAssets.map((asset) => <ImageCard key={asset.id} asset={asset} />)}
          </div>
        </div>
      )}

      {generating && generatedAssets.length === 0 && (
        <div className="flex-1 flex items-center justify-center">
          <div className="text-center space-y-2">
            <div className="w-12 h-12 border-2 border-primary border-t-transparent rounded-full animate-spin mx-auto" />
            <p className="text-sm text-muted-foreground">{statusMsg || '正在生成图片...'}</p>
          </div>
        </div>
      )}
    </div>
  )
}

function ImageCard({ asset }: { asset: Asset }) {
  const [src, setSrc] = useState('')
  useEffect(() => { setSrc(convertFileSrc(asset.local_path)) }, [asset.local_path])

  function handleSave() {
    const a = document.createElement('a')
    a.href = src
    a.download = asset.local_path.split('/').pop() ?? 'image.png'
    a.click()
  }

  return (
    <div className="border border-border rounded-lg overflow-hidden bg-card">
      {src && <img src={src} alt="Generated" className="w-full object-contain max-h-[600px]" />}
      <div className="flex items-center justify-between px-4 py-2 border-t border-border">
        <span className="text-xs text-muted-foreground">
          {asset.file_size ? `${(asset.file_size / 1024).toFixed(0)} KB` : ''}
        </span>
        <button onClick={handleSave}
          className="text-xs px-3 py-1 rounded border border-border hover:bg-accent transition-colors">
          保存图片
        </button>
      </div>
    </div>
  )
}
