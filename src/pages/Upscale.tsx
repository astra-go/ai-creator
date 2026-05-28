import { useState, useEffect } from 'react'
import { ipc, listen } from '@/lib/tauri'
import { useTaskStore } from '@/stores/taskStore'
import type { Asset } from '@/lib/types'
import { convertFileSrc } from '@tauri-apps/api/core'
import { useProviderSelector, ProviderSelector } from '@/components/ProviderSelector'

interface TaskCompletedEvent { task_id: string; asset_ids: string[] }
interface TaskFailedEvent { task_id: string; error: string }
interface TaskUpdatedEvent { task_id: string; progress?: number; message?: string }

const SCALES = [2, 4] as const

export default function Upscale() {
  const ps = useProviderSelector()
  const [scale, setScale] = useState<typeof SCALES[number]>(2)
  const [imagePath, setImagePath] = useState('')
  const [generating, setGenerating] = useState(false)
  const [progress, setProgress] = useState(0)
  const [statusMsg, setStatusMsg] = useState('')
  const [error, setError] = useState('')
  const [activeTaskId, setActiveTaskId] = useState<string | null>(null)
  const [resultAsset, setResultAsset] = useState<Asset | null>(null)
  const { addTask, updateTask } = useTaskStore()

  useEffect(() => {
    const unlistenCompleted = listen<TaskCompletedEvent>('task:completed', async (e) => {
      if (e.payload.task_id !== activeTaskId) return
      setGenerating(false); setStatusMsg(''); setProgress(1)
      updateTask(e.payload.task_id, { status: 'success', progress: 1 })
      if (e.payload.asset_ids.length > 0) {
        const assets = await ipc<Asset[]>('list_assets', { taskId: activeTaskId })
        if (assets[0]) setResultAsset(assets[0])
      }
    })
    const unlistenFailed = listen<TaskFailedEvent>('task:failed', (e) => {
      if (e.payload.task_id !== activeTaskId) return
      setGenerating(false); setStatusMsg(''); setError(e.payload.error)
      updateTask(e.payload.task_id, { status: 'failed', error_message: e.payload.error })
    })
    const unlistenUpdated = listen<TaskUpdatedEvent>('task:updated', (e) => {
      if (e.payload.task_id !== activeTaskId) return
      if (e.payload.progress != null) setProgress(e.payload.progress)
      if (e.payload.message) setStatusMsg(e.payload.message)
    })
    return () => { unlistenCompleted.then(f => f()); unlistenFailed.then(f => f()); unlistenUpdated.then(f => f()) }
  }, [activeTaskId, updateTask])

  async function handlePickImage() {
    try {
      const { open } = await import('@tauri-apps/plugin-dialog')
      const path = await open({ filters: [{ name: 'Image', extensions: ['jpg', 'jpeg', 'png', 'webp'] }] })
      if (typeof path === 'string') { setImagePath(path); setResultAsset(null) }
    } catch (e) { console.error(e) }
  }

  async function handleUpscale() {
    const keyId = ps.resolvedKeyId
    if (!keyId) { setError('请先在设置中为该服务商添加 API Key'); return }
    if (!imagePath) { setError('请先选择图片'); return }

    setError(''); setResultAsset(null); setProgress(0); setGenerating(true); setStatusMsg('提交任务...')
    try {
      const task = await ipc<{ id: string; module: string; provider_id: string; api_key_id: string; status: string; input_params: string; retry_count: number; max_retries: number; progress: number; created_at: string }>(
        'submit_task',
        {
          module: 'upscale',
          providerId: ps.selectedProviderId,
          apiKeyId: keyId,
          params: { image_path: imagePath, scale, model: ps.modelInput.trim() || undefined },
        }
      )
      setActiveTaskId(task.id)
      addTask({ ...task, status: 'pending' } as Parameters<typeof addTask>[0])
    } catch (e) { setGenerating(false); setStatusMsg(''); setError(String(e)) }
  }

  return (
    <div className="flex flex-col h-full p-6 gap-4 max-w-3xl mx-auto w-full">
      <h1 className="text-xl font-semibold shrink-0">画质提升</h1>

      <div className="flex gap-3 shrink-0 flex-wrap items-end">
        <ProviderSelector
          providers={ps.providers} selectedProviderId={ps.selectedProviderId} onProviderChange={ps.handleProviderChange}
          currentKeys={ps.currentKeys} selectedKeyId={ps.selectedKeyId} onKeyChange={ps.setSelectedKeyId}
          modelSuggestions={ps.modelSuggestions} modelInput={ps.modelInput} onModelChange={ps.setModelInput}
        />
        <div className="flex flex-col gap-1">
          <label className="text-xs text-muted-foreground">放大倍数</label>
          <select value={scale} onChange={e => setScale(parseInt(e.target.value) as typeof SCALES[number])}
            className="text-sm border border-input rounded-md px-3 py-1.5 bg-background">
            {SCALES.map(s => <option key={s} value={s}>{s}x</option>)}
          </select>
        </div>
      </div>

      <div className="flex gap-2 items-center shrink-0">
        <input type="text" value={imagePath} readOnly placeholder="选择要提升画质的图片..."
          className="flex-1 text-sm border border-input rounded-md px-3 py-1.5 bg-background text-muted-foreground" />
        <button onClick={handlePickImage}
          className="text-sm px-3 py-1.5 rounded-md border border-border hover:bg-accent transition-colors shrink-0">
          选择图片
        </button>
        {imagePath && (
          <button onClick={() => { setImagePath(''); setResultAsset(null) }}
            className="text-xs px-2 py-1.5 text-muted-foreground hover:text-foreground transition-colors">
            ✕
          </button>
        )}
      </div>

      {imagePath && !resultAsset && (
        <div className="border border-border rounded-lg overflow-hidden bg-card shrink-0">
          <img src={convertFileSrc(imagePath)} alt="原图" className="w-full max-h-64 object-contain" />
          <p className="text-xs text-muted-foreground px-3 py-1.5">原图预览</p>
        </div>
      )}

      <div className="flex items-center gap-2 shrink-0">
        <button onClick={handleUpscale} disabled={generating || !imagePath || ps.currentKeys.length === 0}
          className="px-4 py-1.5 text-sm rounded-md bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50 transition-colors">
          {generating ? '处理中...' : `提升画质 (${scale}x)`}
        </button>
        {error && <p className="text-xs text-destructive">{error}</p>}
      </div>

      {generating && (
        <div className="space-y-2 shrink-0">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>{statusMsg || '处理中...'}</span>
            <span>{Math.round(progress * 100)}%</span>
          </div>
          <div className="w-full h-1.5 bg-muted rounded-full overflow-hidden">
            <div className="h-full bg-primary rounded-full transition-all duration-500" style={{ width: `${progress * 100}%` }} />
          </div>
        </div>
      )}

      {resultAsset && <ResultPanel original={imagePath} result={resultAsset} scale={scale} />}
    </div>
  )
}

function ResultPanel({ original, result, scale }: { original: string; result: Asset; scale: number }) {
  const src = convertFileSrc(result.local_path)

  function handleSave() {
    const a = document.createElement('a'); a.href = src
    a.download = result.local_path.split('/').pop() ?? 'upscaled.png'; a.click()
  }

  return (
    <div className="border border-border rounded-lg overflow-hidden bg-card flex-1 min-h-0">
      <div className="grid grid-cols-2 gap-0 divide-x divide-border">
        <div className="p-2 space-y-1">
          <p className="text-xs text-muted-foreground text-center">原图</p>
          <img src={convertFileSrc(original)} alt="原图" className="w-full object-contain max-h-72" />
        </div>
        <div className="p-2 space-y-1">
          <p className="text-xs text-muted-foreground text-center">提升后 ({scale}x)</p>
          <img src={src} alt="提升后" className="w-full object-contain max-h-72" />
        </div>
      </div>
      <div className="flex items-center justify-between px-4 py-2 border-t border-border">
        <span className="text-xs text-muted-foreground">{result.file_size ? `${(result.file_size / 1024).toFixed(0)} KB` : ''}</span>
        <button onClick={handleSave} className="text-xs px-3 py-1 rounded border border-border hover:bg-accent transition-colors">保存图片</button>
      </div>
    </div>
  )
}
