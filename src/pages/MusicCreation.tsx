import { useState, useEffect, useRef } from 'react'
import { ipc, listen } from '@/lib/tauri'
import { useTaskStore } from '@/stores/taskStore'
import type { Asset } from '@/lib/types'
import { convertFileSrc } from '@tauri-apps/api/core'
import { useProviderSelector, ProviderSelector } from '@/components/ProviderSelector'

interface TaskCompletedEvent { task_id: string; asset_ids: string[] }
interface TaskFailedEvent { task_id: string; error: string }
interface TaskUpdatedEvent { task_id: string; progress?: number; message?: string }

type Mode = 'description' | 'custom'

export default function MusicCreation() {
  const ps = useProviderSelector()
  const [mode, setMode] = useState<Mode>('description')
  const [prompt, setPrompt] = useState('')
  const [lyrics, setLyrics] = useState('')
  const [style, setStyle] = useState('')
  const [title, setTitle] = useState('')
  const [instrumental, setInstrumental] = useState(false)
  const [generating, setGenerating] = useState(false)
  const [progress, setProgress] = useState(0)
  const [statusMsg, setStatusMsg] = useState('')
  const [error, setError] = useState('')
  const [activeTaskId, setActiveTaskId] = useState<string | null>(null)
  const [audioAssets, setAudioAssets] = useState<Asset[]>([])
  const { addTask, updateTask } = useTaskStore()

  useEffect(() => {
    const unlistenCompleted = listen<TaskCompletedEvent>('task:completed', async (e) => {
      if (e.payload.task_id !== activeTaskId) return
      setGenerating(false); setStatusMsg(''); setProgress(1)
      updateTask(e.payload.task_id, { status: 'success', progress: 1 })
      if (e.payload.asset_ids.length > 0) {
        const assets = await ipc<Asset[]>('list_assets', { taskId: activeTaskId })
        setAudioAssets(assets.filter(a => a.asset_type === 'audio'))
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

  async function handleGenerate() {
    const keyId = ps.resolvedKeyId
    if (!keyId) { setError('请先在设置中为该服务商添加 API Key'); return }
    if (mode === 'description' && !prompt.trim()) { setError('请输入音乐描述'); return }
    if (mode === 'custom' && !lyrics.trim()) { setError('请输入歌词'); return }

    setError(''); setAudioAssets([]); setProgress(0); setGenerating(true); setStatusMsg('提交任务...')
    try {
      const task = await ipc<{ id: string; module: string; provider_id: string; api_key_id: string; status: string; input_params: string; retry_count: number; max_retries: number; progress: number; created_at: string }>(
        'submit_task',
        {
          module: 'music',
          providerId: ps.selectedProviderId,
          apiKeyId: keyId,
          params: {
            prompt: prompt.trim(),
            model: ps.modelInput.trim() || undefined,
            lyrics: mode === 'custom' ? lyrics.trim() : null,
            style: style.trim() || null,
            title: title.trim() || null,
            instrumental,
          },
        }
      )
      setActiveTaskId(task.id)
      addTask({ ...task, status: 'pending' } as Parameters<typeof addTask>[0])
    } catch (e) { setGenerating(false); setStatusMsg(''); setError(String(e)) }
  }

  const canGenerate = mode === 'description' ? prompt.trim().length > 0 : lyrics.trim().length > 0

  return (
    <div className="flex flex-col h-full p-6 gap-4 max-w-2xl mx-auto w-full">
      <h1 className="text-xl font-semibold shrink-0">AI 音乐创作</h1>

      <div className="flex gap-3 items-end shrink-0 flex-wrap">
        <ProviderSelector
          providers={ps.providers} selectedProviderId={ps.selectedProviderId} onProviderChange={ps.handleProviderChange}
          currentKeys={ps.currentKeys} selectedKeyId={ps.selectedKeyId} onKeyChange={ps.setSelectedKeyId}
          modelSuggestions={ps.modelSuggestions} modelInput={ps.modelInput} onModelChange={ps.setModelInput}
        />
        <div className="flex rounded-md border border-border overflow-hidden text-sm">
          {(['description', 'custom'] as const).map(m => (
            <button key={m} onClick={() => setMode(m)}
              className={`px-3 py-1.5 transition-colors ${mode === m ? 'bg-primary text-primary-foreground' : 'hover:bg-accent'}`}>
              {m === 'description' ? '描述模式' : '自定义歌词'}
            </button>
          ))}
        </div>
      </div>

      <div className="space-y-3 shrink-0">
        {mode === 'description' ? (
          <div className="flex flex-col gap-1">
            <label className="text-xs text-muted-foreground">音乐描述</label>
            <textarea value={prompt} onChange={e => setPrompt(e.target.value)}
              placeholder="描述你想要的音乐风格和氛围，例如：轻快的爵士乐，适合咖啡馆的背景音乐..."
              rows={4} className="w-full text-sm border border-input rounded-md px-3 py-2 bg-background resize-none" />
          </div>
        ) : (
          <>
            <div className="flex flex-col gap-1">
              <label className="text-xs text-muted-foreground">歌词</label>
              <textarea value={lyrics} onChange={e => setLyrics(e.target.value)}
                placeholder="输入歌词内容..." rows={6}
                className="w-full text-sm border border-input rounded-md px-3 py-2 bg-background resize-none" />
            </div>
            <div className="flex gap-3">
              <div className="flex flex-col gap-1 flex-1">
                <label className="text-xs text-muted-foreground">风格标签</label>
                <input type="text" value={style} onChange={e => setStyle(e.target.value)}
                  placeholder="例如：pop, upbeat, female vocal"
                  className="text-sm border border-input rounded-md px-3 py-1.5 bg-background" />
              </div>
              <div className="flex flex-col gap-1 flex-1">
                <label className="text-xs text-muted-foreground">歌曲标题</label>
                <input type="text" value={title} onChange={e => setTitle(e.target.value)}
                  placeholder="可选" className="text-sm border border-input rounded-md px-3 py-1.5 bg-background" />
              </div>
            </div>
          </>
        )}
        <label className="flex items-center gap-2 text-sm cursor-pointer w-fit">
          <input type="checkbox" checked={instrumental} onChange={e => setInstrumental(e.target.checked)} className="rounded" />
          纯音乐（无人声）
        </label>
      </div>

      <div className="flex items-center gap-2 shrink-0">
        <button onClick={handleGenerate} disabled={generating || !canGenerate || ps.currentKeys.length === 0}
          className="px-4 py-1.5 text-sm rounded-md bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50 transition-colors">
          {generating ? '生成中...' : '生成音乐'}
        </button>
        {error && <p className="text-xs text-destructive">{error}</p>}
      </div>

      {generating && (
        <div className="space-y-2 shrink-0">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>{statusMsg || '生成中...'}</span>
            <span>{Math.round(progress * 100)}%</span>
          </div>
          <div className="w-full h-1.5 bg-muted rounded-full overflow-hidden">
            <div className="h-full bg-primary rounded-full transition-all duration-500" style={{ width: `${progress * 100}%` }} />
          </div>
          <p className="text-xs text-muted-foreground">音乐生成通常需要 1-3 分钟，每次生成 2 首供选择</p>
        </div>
      )}

      {audioAssets.length > 0 && (
        <div className="space-y-3 flex-1 min-h-0 overflow-y-auto">
          <p className="text-sm font-medium shrink-0">生成完成，共 {audioAssets.length} 首</p>
          {audioAssets.map((asset, i) => <TrackPlayer key={asset.id} asset={asset} index={i} />)}
        </div>
      )}
    </div>
  )
}

function TrackPlayer({ asset, index }: { asset: Asset; index: number }) {
  const src = convertFileSrc(asset.local_path)
  const audioRef = useRef<HTMLAudioElement>(null)

  function handleSave() {
    const a = document.createElement('a'); a.href = src
    a.download = asset.local_path.split('/').pop() ?? `track_${index + 1}.mp3`; a.click()
  }

  return (
    <div className="border border-border rounded-lg p-4 bg-card space-y-2">
      <div className="flex items-center justify-between">
        <span className="text-sm font-medium">Track {index + 1}</span>
        <span className="text-xs text-muted-foreground">{asset.file_size ? `${(asset.file_size / 1024).toFixed(0)} KB` : ''}</span>
      </div>
      <audio ref={audioRef} controls src={src} className="w-full" />
      <button onClick={handleSave} className="text-xs px-3 py-1 rounded border border-border hover:bg-accent transition-colors">保存音频</button>
    </div>
  )
}
