import { useState, useEffect, useRef } from 'react'
import { ipc, listen } from '@/lib/tauri'
import { useTaskStore } from '@/stores/taskStore'
import type { ApiKey, Asset } from '@/lib/types'
import { convertFileSrc } from '@tauri-apps/api/core'

interface TaskCompletedEvent { task_id: string; asset_ids: string[] }
interface TaskFailedEvent { task_id: string; error: string }
interface TaskUpdatedEvent { task_id: string; progress?: number; message?: string }

// Region drawn on the preview canvas
interface Region { x: number; y: number; w: number; h: number }

type Method = 'ffmpeg' | 'replicate'

export default function SubtitleRemove() {
  const [replicateKeys, setReplicateKeys] = useState<ApiKey[]>([])
  const [selectedKeyId, setSelectedKeyId] = useState('')
  const [method, setMethod] = useState<Method>('ffmpeg')

  const [videoPath, setVideoPath] = useState('')
  const [previewSrc, setPreviewSrc] = useState('')
  const [region, setRegion] = useState<Region | null>(null)
  const [drawing, setDrawing] = useState(false)
  const [dragStart, setDragStart] = useState<{ x: number; y: number } | null>(null)

  const [generating, setGenerating] = useState(false)
  const [progress, setProgress] = useState(0)
  const [statusMsg, setStatusMsg] = useState('')
  const [error, setError] = useState('')
  const [activeTaskId, setActiveTaskId] = useState<string | null>(null)
  const [resultAsset, setResultAsset] = useState<Asset | null>(null)

  const canvasRef = useRef<HTMLCanvasElement>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const { addTask, updateTask } = useTaskStore()

  useEffect(() => { loadKeys() }, [])

  // Draw region overlay on canvas whenever region changes
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    if (!region) return
    ctx.strokeStyle = '#ef4444'
    ctx.lineWidth = 2
    ctx.setLineDash([6, 3])
    ctx.strokeRect(region.x, region.y, region.w, region.h)
    ctx.fillStyle = 'rgba(239,68,68,0.15)'
    ctx.fillRect(region.x, region.y, region.w, region.h)
    // Label
    ctx.setLineDash([])
    ctx.fillStyle = '#ef4444'
    ctx.font = '12px sans-serif'
    ctx.fillText(`${region.w}×${region.h} @ (${region.x},${region.y})`, region.x + 4, region.y - 4)
  }, [region])

  useEffect(() => {
    const unlistenCompleted = listen<TaskCompletedEvent>('task:completed', async (e) => {
      if (e.payload.task_id !== activeTaskId) return
      setGenerating(false)
      setStatusMsg('')
      updateTask(e.payload.task_id, { status: 'success', progress: 1 })
      if (e.payload.asset_ids.length > 0) {
        const assets = await ipc<Asset[]>('list_assets', { taskId: activeTaskId })
        const video = assets.find(a => a.asset_type === 'video')
        if (video) setResultAsset(video)
      }
    })
    const unlistenFailed = listen<TaskFailedEvent>('task:failed', (e) => {
      if (e.payload.task_id !== activeTaskId) return
      setGenerating(false)
      setStatusMsg('')
      setError(e.payload.error)
      updateTask(e.payload.task_id, { status: 'failed', error_message: e.payload.error })
    })
    const unlistenUpdated = listen<TaskUpdatedEvent>('task:updated', (e) => {
      if (e.payload.task_id !== activeTaskId) return
      if (e.payload.progress != null) setProgress(e.payload.progress)
      if (e.payload.message) setStatusMsg(e.payload.message)
    })
    return () => {
      unlistenCompleted.then(f => f())
      unlistenFailed.then(f => f())
      unlistenUpdated.then(f => f())
    }
  }, [activeTaskId, updateTask])

  async function loadKeys() {
    const keys = await ipc<ApiKey[]>('list_api_keys', {})
    const rKeys = keys.filter(k => k.provider_id === 'replicate')
    setReplicateKeys(rKeys)
    const valid = rKeys.find(k => k.is_valid)
    if (valid) setSelectedKeyId(valid.id)
  }

  async function handlePickVideo() {
    try {
      const { open } = await import('@tauri-apps/plugin-dialog')
      const path = await open({ filters: [{ name: 'Video', extensions: ['mp4', 'mov', 'mkv', 'avi'] }] })
      if (typeof path !== 'string') return
      setVideoPath(path)
      setRegion(null)
      setResultAsset(null)
      setError('')
      // Show first frame as preview
      setPreviewSrc(convertFileSrc(path))
    } catch (e) {
      console.error(e)
    }
  }

  // Canvas mouse handlers for drawing the subtitle region
  function getCanvasPos(e: React.MouseEvent<HTMLCanvasElement>): { x: number; y: number } {
    const rect = canvasRef.current!.getBoundingClientRect()
    return {
      x: Math.round(e.clientX - rect.left),
      y: Math.round(e.clientY - rect.top),
    }
  }

  function onMouseDown(e: React.MouseEvent<HTMLCanvasElement>) {
    setDrawing(true)
    setDragStart(getCanvasPos(e))
    setRegion(null)
  }

  function onMouseMove(e: React.MouseEvent<HTMLCanvasElement>) {
    if (!drawing || !dragStart) return
    const pos = getCanvasPos(e)
    setRegion({
      x: Math.min(dragStart.x, pos.x),
      y: Math.min(dragStart.y, pos.y),
      w: Math.abs(pos.x - dragStart.x),
      h: Math.abs(pos.y - dragStart.y),
    })
  }

  function onMouseUp() {
    setDrawing(false)
    setDragStart(null)
  }

  // Scale canvas region back to actual video pixel coordinates
  function scaleRegion(r: Region): Region {
    const canvas = canvasRef.current!
    const video = videoRef.current
    const naturalW = video?.videoWidth || canvas.width
    const naturalH = video?.videoHeight || canvas.height
    const scaleX = naturalW / canvas.width
    const scaleY = naturalH / canvas.height
    return {
      x: Math.round(r.x * scaleX),
      y: Math.round(r.y * scaleY),
      w: Math.round(r.w * scaleX),
      h: Math.round(r.h * scaleY),
    }
  }

  async function handleProcess() {
    if (!videoPath) return
    if (method === 'ffmpeg' && !region) { setError('请先在预览图上框选字幕区域'); return }
    if (method === 'replicate' && !selectedKeyId) { setError('请先在设置中添加 Replicate API Key'); return }

    setError('')
    setResultAsset(null)
    setProgress(0)
    setGenerating(true)
    setStatusMsg('提交任务...')

    const scaledRegion = region ? scaleRegion(region) : null

    const params =
      method === 'ffmpeg'
        ? {
            video_path: videoPath,
            method: 'ffmpeg',
            region_x: scaledRegion!.x,
            region_y: scaledRegion!.y,
            region_w: scaledRegion!.w,
            region_h: scaledRegion!.h,
          }
        : {
            video_path: videoPath,
            method: 'replicate',
            region_x: scaledRegion?.x,
            region_y: scaledRegion?.y,
            region_w: scaledRegion?.w,
            region_h: scaledRegion?.h,
          }

    try {
      const task = await ipc<{ id: string; module: string; provider_id: string; api_key_id: string; status: string; input_params: string; retry_count: number; max_retries: number; progress: number; created_at: string }>(
        'submit_task',
        {
          module: 'subtitle_remove',
          providerId: method === 'replicate' ? 'replicate' : 'local',
          apiKeyId: method === 'replicate' ? selectedKeyId : (replicateKeys[0]?.id ?? ''),
          params,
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

  const canProcess = videoPath.length > 0 &&
    (method === 'ffmpeg' ? region !== null && region.w > 0 && region.h > 0 : selectedKeyId.length > 0)

  return (
    <div className="flex flex-col h-full p-6 gap-4 max-w-3xl mx-auto w-full">
      <h1 className="text-xl font-semibold shrink-0">字幕移除</h1>

      {/* Method toggle */}
      <div className="flex gap-3 items-end shrink-0 flex-wrap">
        <div className="flex flex-col gap-1">
          <label className="text-xs text-muted-foreground">处理方式</label>
          <div className="flex rounded-md border border-border overflow-hidden text-sm">
            {(['ffmpeg', 'replicate'] as const).map(m => (
              <button key={m} onClick={() => setMethod(m)}
                className={`px-3 py-1.5 transition-colors ${method === m ? 'bg-primary text-primary-foreground' : 'hover:bg-accent'}`}>
                {m === 'ffmpeg' ? '快速（ffmpeg）' : '高质量（Replicate）'}
              </button>
            ))}
          </div>
        </div>

        {method === 'replicate' && (
          <div className="flex flex-col gap-1">
            <label className="text-xs text-muted-foreground">Replicate API Key</label>
            {replicateKeys.length === 0 ? (
              <span className="text-xs text-destructive py-1.5">请先在设置中添加 Replicate Key</span>
            ) : (
              <select value={selectedKeyId} onChange={e => setSelectedKeyId(e.target.value)}
                className="text-sm border border-input rounded-md px-3 py-1.5 bg-background">
                {replicateKeys.map(k => <option key={k.id} value={k.id}>{k.alias}</option>)}
              </select>
            )}
          </div>
        )}
      </div>

      {/* Method description */}
      <p className="text-xs text-muted-foreground shrink-0">
        {method === 'ffmpeg'
          ? '使用 ffmpeg delogo 滤镜遮盖字幕区域，速度快、无需联网，效果为模糊填充。需要在设置中配置 ffmpeg 路径。'
          : '使用 Replicate 视频修复模型逐帧还原字幕区域，效果更自然，约需 5–15 分钟，费用约 $0.05。'}
      </p>

      {/* Video picker */}
      <div className="flex gap-2 items-center shrink-0">
        <input type="text" value={videoPath} readOnly placeholder="选择视频文件..."
          className="flex-1 text-sm border border-input rounded-md px-3 py-1.5 bg-background text-muted-foreground" />
        <button onClick={handlePickVideo}
          className="text-sm px-3 py-1.5 rounded-md border border-border hover:bg-accent transition-colors shrink-0">
          选择视频
        </button>
      </div>

      {/* Preview + region selector */}
      {previewSrc && (
        <div className="shrink-0 space-y-1">
          <p className="text-xs text-muted-foreground">
            {method === 'ffmpeg'
              ? '在预览图上拖拽框选字幕区域（红框）'
              : '可选：拖拽框选字幕区域以生成遮罩（不框选则自动检测）'}
          </p>
          <div className="relative inline-block border border-border rounded-lg overflow-hidden">
            <video
              ref={videoRef}
              src={previewSrc}
              className="block max-w-full max-h-64 pointer-events-none"
              muted
              onLoadedMetadata={e => {
                const v = e.currentTarget
                v.currentTime = 0.5
              }}
            />
            <canvas
              ref={canvasRef}
              width={canvasRef.current?.parentElement?.querySelector('video')?.clientWidth ?? 480}
              height={canvasRef.current?.parentElement?.querySelector('video')?.clientHeight ?? 270}
              className="absolute inset-0 w-full h-full cursor-crosshair"
              onMouseDown={onMouseDown}
              onMouseMove={onMouseMove}
              onMouseUp={onMouseUp}
              onMouseLeave={onMouseUp}
            />
          </div>
          {region && region.w > 0 && (
            <p className="text-xs text-muted-foreground">
              已选区域：{region.w}×{region.h} px，起点 ({region.x}, {region.y})
              <button onClick={() => setRegion(null)} className="ml-2 text-destructive hover:underline">清除</button>
            </p>
          )}
        </div>
      )}

      {/* Submit */}
      <div className="flex items-center gap-2 shrink-0">
        <button onClick={handleProcess} disabled={generating || !canProcess}
          className="px-4 py-1.5 text-sm rounded-md bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50 transition-colors">
          {generating ? '处理中...' : '开始处理'}
        </button>
        {error && <p className="text-xs text-destructive">{error}</p>}
      </div>

      {/* Progress */}
      {generating && (
        <div className="space-y-2 shrink-0">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>{statusMsg || '处理中...'}</span>
            <span>{Math.round(progress * 100)}%</span>
          </div>
          <div className="w-full h-1.5 bg-muted rounded-full overflow-hidden">
            <div className="h-full bg-primary rounded-full transition-all duration-500"
              style={{ width: `${progress * 100}%` }} />
          </div>
          {method === 'replicate' && (
            <p className="text-xs text-muted-foreground">Replicate 视频修复通常需要 5–15 分钟，请耐心等待</p>
          )}
        </div>
      )}

      {/* Result */}
      {resultAsset && <VideoResult asset={resultAsset} />}
    </div>
  )
}

function VideoResult({ asset }: { asset: Asset }) {
  const src = convertFileSrc(asset.local_path)

  function handleSave() {
    const a = document.createElement('a')
    a.href = src
    a.download = asset.local_path.split('/').pop() ?? 'video_no_sub.mp4'
    a.click()
  }

  return (
    <div className="border border-border rounded-lg overflow-hidden bg-card flex-1 min-h-0">
      <video controls src={src} className="w-full max-h-[360px]" />
      <div className="flex items-center justify-between px-4 py-2 border-t border-border">
        <span className="text-xs text-muted-foreground">
          {asset.file_size ? `${(asset.file_size / 1024 / 1024).toFixed(1)} MB` : '处理完成'}
        </span>
        <button onClick={handleSave}
          className="text-xs px-3 py-1 rounded border border-border hover:bg-accent transition-colors">
          保存视频
        </button>
      </div>
    </div>
  )
}
