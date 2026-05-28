import { useState, useEffect, useRef } from 'react'
import { ipc, listen } from '@/lib/tauri'
import { useTaskStore } from '@/stores/taskStore'
import type { Asset } from '@/lib/types'
import { convertFileSrc } from '@tauri-apps/api/core'
import { useProviderSelector, ProviderSelector } from '@/components/ProviderSelector'

interface TaskCompletedEvent { task_id: string; asset_ids: string[] }
interface TaskFailedEvent { task_id: string; error: string }
interface TaskUpdatedEvent { task_id: string; progress?: number; message?: string }

const DURATIONS = [5, 10] as const
const RESOLUTIONS = ['1280:720', '1920:1080'] as const

export default function VideoGeneration() {
  const ps = useProviderSelector()
  const [prompt, setPrompt] = useState('')
  const [duration, setDuration] = useState<typeof DURATIONS[number]>(5)
  const [resolution, setResolution] = useState<typeof RESOLUTIONS[number]>('1280:720')
  const [imagePath, setImagePath] = useState('')
  const [generating, setGenerating] = useState(false)
  const [progress, setProgress] = useState(0)
  const [statusMsg, setStatusMsg] = useState('')
  const [error, setError] = useState('')
  const [activeTaskId, setActiveTaskId] = useState<string | null>(null)
  const [videoAsset, setVideoAsset] = useState<Asset | null>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const { addTask, updateTask } = useTaskStore()

  useEffect(() => {
    const unlistenCompleted = listen<TaskCompletedEvent>('task:completed', async (e) => {
      if (e.payload.task_id !== activeTaskId) return
      setGenerating(false); setStatusMsg(''); setProgress(1)
      updateTask(e.payload.task_id, { status: 'success', progress: 1 })
      if (e.payload.asset_ids.length > 0) {
        const assets = await ipc<Asset[]>('list_assets', { taskId: activeTaskId })
        if (assets[0]) setVideoAsset(assets[0])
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
      if (typeof path === 'string') setImagePath(path)
    } catch (e) { console.error(e) }
  }

  async function handleGenerate() {
    const keyId = ps.resolvedKeyId
    if (!keyId) { setError('请先在设置中为该服务商添加 API Key'); return }
    if (!prompt.trim()) return
    if (!confirm(`视频生成费用较高，确认继续？`)) return

    setError(''); setVideoAsset(null); setProgress(0); setGenerating(true); setStatusMsg('提交任务...')
    try {
      const task = await ipc<{ id: string; module: string; provider_id: string; api_key_id: string; status: string; input_params: string; retry_count: number; max_retries: number; progress: number; created_at: string }>(
        'submit_task',
        {
          module: 'video',
          providerId: ps.selectedProviderId,
          apiKeyId: keyId,
          params: { prompt: prompt.trim(), model: ps.modelInput.trim() || undefined, duration, resolution, image_path: imagePath || null },
        }
      )
      setActiveTaskId(task.id)
      addTask({ ...task, status: 'pending' } as Parameters<typeof addTask>[0])
    } catch (e) { setGenerating(false); setStatusMsg(''); setError(String(e)) }
  }

  return (
    <div className="flex flex-col h-full p-6 gap-4 max-w-3xl mx-auto w-full">
      <div className="flex items-center gap-2 shrink-0">
        <h1 className="text-xl font-semibold">视频生成</h1>
        <span className="text-xs px-2 py-0.5 rounded-full bg-orange-100 text-orange-700 dark:bg-orange-900/30 dark:text-orange-400">高费用</span>
      </div>

      <div className="flex gap-3 shrink-0 flex-wrap items-end">
        <ProviderSelector
          providers={ps.providers} selectedProviderId={ps.selectedProviderId} onProviderChange={ps.handleProviderChange}
          currentKeys={ps.currentKeys} selectedKeyId={ps.selectedKeyId} onKeyChange={ps.setSelectedKeyId}
          modelSuggestions={ps.modelSuggestions} modelInput={ps.modelInput} onModelChange={ps.setModelInput}
        />
        <div className="flex flex-col gap-1">
          <label className="text-xs text-muted-foreground">时长</label>
          <select value={duration} onChange={e => setDuration(parseInt(e.target.value) as typeof DURATIONS[number])}
            className="text-sm border border-input rounded-md px-3 py-1.5 bg-background">
            {DURATIONS.map(d => <option key={d} value={d}>{d}秒</option>)}
          </select>
        </div>
        <div className="flex flex-col gap-1">
          <label className="text-xs text-muted-foreground">分辨率</label>
          <select value={resolution} onChange={e => setResolution(e.target.value as typeof RESOLUTIONS[number])}
            className="text-sm border border-input rounded-md px-3 py-1.5 bg-background">
            <option value="1280:720">720p</option>
            <option value="1920:1080">1080p</option>
          </select>
        </div>
      </div>

      <div className="flex gap-2 items-center shrink-0">
        <input type="text" value={imagePath} readOnly placeholder="参考图片（可选，图生视频）"
          className="flex-1 text-sm border border-input rounded-md px-3 py-1.5 bg-background text-muted-foreground" />
        <button onClick={handlePickImage} className="text-sm px-3 py-1.5 rounded-md border border-border hover:bg-accent transition-colors shrink-0">选择图片</button>
        {imagePath && <button onClick={() => setImagePath('')} className="text-xs px-2 py-1.5 text-muted-foreground hover:text-foreground transition-colors">✕</button>}
      </div>

      <div className="flex flex-col gap-2 shrink-0">
        <textarea value={prompt} onChange={e => setPrompt(e.target.value)} placeholder="描述视频内容..." rows={3}
          className="w-full text-sm border border-input rounded-md px-3 py-2 bg-background resize-none" />
        <div className="flex items-center gap-2">
          <button onClick={handleGenerate} disabled={generating || !prompt.trim() || ps.currentKeys.length === 0}
            className="px-4 py-1.5 text-sm rounded-md bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50 transition-colors">
            {generating ? '生成中...' : '生成视频'}
          </button>
          {error && <p className="text-xs text-destructive">{error}</p>}
        </div>
      </div>

      {generating && (
        <div className="space-y-2 shrink-0">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>{statusMsg || '生成中...'}</span><span>{Math.round(progress * 100)}%</span>
          </div>
          <div className="w-full h-1.5 bg-muted rounded-full overflow-hidden">
            <div className="h-full bg-primary rounded-full transition-all duration-500" style={{ width: `${progress * 100}%` }} />
          </div>
          <p className="text-xs text-muted-foreground">视频生成通常需要 2-5 分钟，请耐心等待</p>
        </div>
      )}

      {videoAsset && <VideoPlayer asset={videoAsset} videoRef={videoRef} />}
    </div>
  )
}

function VideoPlayer({ asset, videoRef }: { asset: Asset; videoRef: React.RefObject<HTMLVideoElement | null> }) {
  const src = convertFileSrc(asset.local_path)
  function handleSave() {
    const a = document.createElement('a'); a.href = src
    a.download = asset.local_path.split('/').pop() ?? 'video.mp4'; a.click()
  }
  return (
    <div className="border border-border rounded-lg overflow-hidden bg-card flex-1 min-h-0">
      <video ref={videoRef} controls src={src} className="w-full max-h-[400px]" />
      <div className="flex items-center justify-between px-4 py-2 border-t border-border">
        <span className="text-xs text-muted-foreground">{asset.file_size ? `${(asset.file_size / 1024 / 1024).toFixed(1)} MB` : ''}</span>
        <button onClick={handleSave} className="text-xs px-3 py-1 rounded border border-border hover:bg-accent transition-colors">保存视频</button>
      </div>
    </div>
  )
}
