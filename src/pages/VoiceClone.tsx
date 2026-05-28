import { useState, useEffect, useRef } from 'react'
import { ipc, listen } from '@/lib/tauri'
import { useTaskStore } from '@/stores/taskStore'
import type { Asset } from '@/lib/types'
import { convertFileSrc } from '@tauri-apps/api/core'
import { useProviderSelector, ProviderSelector } from '@/components/ProviderSelector'

interface ElevenLabsVoice {
  voice_id: string
  name: string
  category?: string
}

interface TaskCompletedEvent { task_id: string; asset_ids: string[] }
interface TaskFailedEvent { task_id: string; error: string }
interface TaskUpdatedEvent { task_id: string; message?: string }

export default function VoiceClone() {
  const ps = useProviderSelector()
  const [voices, setVoices] = useState<ElevenLabsVoice[]>([])
  const [loadingVoices, setLoadingVoices] = useState(false)
  const [mode, setMode] = useState<'tts' | 'clone'>('tts')

  const [text, setText] = useState('')
  const [selectedVoiceId, setSelectedVoiceId] = useState('')
  const [stability, setStability] = useState(0.5)
  const [similarityBoost, setSimilarityBoost] = useState(0.75)

  const [samplePath, setSamplePath] = useState('')
  const [voiceName, setVoiceName] = useState('')
  const [cloneText, setCloneText] = useState('')

  const [generating, setGenerating] = useState(false)
  const [statusMsg, setStatusMsg] = useState('')
  const [error, setError] = useState('')
  const [activeTaskId, setActiveTaskId] = useState<string | null>(null)
  const [audioAsset, setAudioAsset] = useState<Asset | null>(null)
  const audioRef = useRef<HTMLAudioElement>(null)
  const { addTask, updateTask } = useTaskStore()

  const resolvedKeyId = ps.resolvedKeyId

  useEffect(() => {
    if (!resolvedKeyId) return
    setVoices([])
    setSelectedVoiceId('')
    loadVoices(resolvedKeyId)
  }, [resolvedKeyId])

  useEffect(() => {
    const unlistenCompleted = listen<TaskCompletedEvent>('task:completed', async (e) => {
      if (e.payload.task_id !== activeTaskId) return
      setGenerating(false); setStatusMsg('')
      updateTask(e.payload.task_id, { status: 'success', progress: 1 })
      if (e.payload.asset_ids.length > 0) {
        const assets = await ipc<Asset[]>('list_assets', { taskId: activeTaskId })
        if (assets[0]) setAudioAsset(assets[0])
      }
    })
    const unlistenFailed = listen<TaskFailedEvent>('task:failed', (e) => {
      if (e.payload.task_id !== activeTaskId) return
      setGenerating(false); setStatusMsg(''); setError(e.payload.error)
      updateTask(e.payload.task_id, { status: 'failed', error_message: e.payload.error })
    })
    const unlistenUpdated = listen<TaskUpdatedEvent>('task:updated', (e) => {
      if (e.payload.task_id !== activeTaskId) return
      if (e.payload.message) setStatusMsg(e.payload.message)
    })
    return () => { unlistenCompleted.then(f => f()); unlistenFailed.then(f => f()); unlistenUpdated.then(f => f()) }
  }, [activeTaskId, updateTask])

  async function loadVoices(keyId: string) {
    setLoadingVoices(true)
    try {
      const list = await ipc<ElevenLabsVoice[]>('list_voices', { apiKeyId: keyId })
      setVoices(list)
      if (list[0] && !selectedVoiceId) setSelectedVoiceId(list[0].voice_id)
    } catch {
      // provider may not support list_voices
    } finally {
      setLoadingVoices(false)
    }
  }

  async function handlePickFile() {
    try {
      const { open } = await import('@tauri-apps/plugin-dialog')
      const path = await open({ filters: [{ name: 'Audio', extensions: ['mp3', 'wav', 'm4a', 'ogg'] }] })
      if (typeof path === 'string') setSamplePath(path)
    } catch (e) { console.error(e) }
  }

  async function handleGenerate() {
    const keyId = ps.resolvedKeyId
    if (!keyId) { setError('请先在设置中为该服务商添加 API Key'); return }

    setError(''); setAudioAsset(null); setGenerating(true); setStatusMsg('提交任务...')

    const params = mode === 'tts'
      ? { mode: 'tts', text, voice_id: selectedVoiceId, stability, similarity_boost: similarityBoost }
      : { mode: 'clone', sample_audio_path: samplePath, voice_name: voiceName, clone_text: cloneText }

    try {
      const task = await ipc<{ id: string; module: string; provider_id: string; api_key_id: string; status: string; input_params: string; retry_count: number; max_retries: number; progress: number; created_at: string }>(
        'submit_task',
        { module: 'audio', providerId: ps.selectedProviderId, apiKeyId: keyId, params }
      )
      setActiveTaskId(task.id)
      addTask({ ...task, status: 'pending' } as Parameters<typeof addTask>[0])
    } catch (e) { setGenerating(false); setStatusMsg(''); setError(String(e)) }
  }

  const canGenerate = mode === 'tts'
    ? text.trim().length > 0 && selectedVoiceId.length > 0
    : samplePath.length > 0 && voiceName.trim().length > 0 && cloneText.trim().length > 0

  return (
    <div className="flex flex-col h-full p-6 gap-4 max-w-2xl mx-auto w-full">
      <h1 className="text-xl font-semibold shrink-0">声音克隆 / TTS</h1>

      <div className="flex gap-3 items-end shrink-0 flex-wrap">
        <ProviderSelector
          providers={ps.providers} selectedProviderId={ps.selectedProviderId} onProviderChange={ps.handleProviderChange}
          currentKeys={ps.currentKeys} selectedKeyId={ps.selectedKeyId} onKeyChange={ps.setSelectedKeyId}
          modelSuggestions={ps.modelSuggestions} modelInput={ps.modelInput} onModelChange={ps.setModelInput}
        />
        <div className="flex rounded-md border border-border overflow-hidden text-sm">
          {(['tts', 'clone'] as const).map(m => (
            <button key={m} onClick={() => setMode(m)}
              className={`px-3 py-1.5 transition-colors ${mode === m ? 'bg-primary text-primary-foreground' : 'hover:bg-accent'}`}>
              {m === 'tts' ? '文字转语音' : '声音克隆'}
            </button>
          ))}
        </div>
      </div>

      {mode === 'tts' ? (
        <div className="space-y-3 shrink-0">
          <div className="flex gap-3 flex-wrap items-end">
            {voices.length > 0 && (
              <div className="flex flex-col gap-1">
                <label className="text-xs text-muted-foreground">声音</label>
                {loadingVoices ? (
                  <span className="text-xs text-muted-foreground py-1.5">加载中...</span>
                ) : (
                  <select value={selectedVoiceId} onChange={e => setSelectedVoiceId(e.target.value)}
                    className="text-sm border border-input rounded-md px-3 py-1.5 bg-background">
                    {voices.map(v => <option key={v.voice_id} value={v.voice_id}>{v.name}</option>)}
                  </select>
                )}
              </div>
            )}
            {voices.length === 0 && !loadingVoices && (
              <div className="flex flex-col gap-1">
                <label className="text-xs text-muted-foreground">Voice ID</label>
                <input value={selectedVoiceId} onChange={e => setSelectedVoiceId(e.target.value)}
                  placeholder="输入 voice_id"
                  className="text-sm border border-input rounded-md px-3 py-1.5 bg-background w-44" />
              </div>
            )}
            <div className="flex flex-col gap-1">
              <label className="text-xs text-muted-foreground">稳定性 {stability.toFixed(2)}</label>
              <input type="range" min={0} max={1} step={0.05} value={stability}
                onChange={e => setStability(parseFloat(e.target.value))} className="w-24 mt-1" />
            </div>
            <div className="flex flex-col gap-1">
              <label className="text-xs text-muted-foreground">相似度 {similarityBoost.toFixed(2)}</label>
              <input type="range" min={0} max={1} step={0.05} value={similarityBoost}
                onChange={e => setSimilarityBoost(parseFloat(e.target.value))} className="w-24 mt-1" />
            </div>
          </div>
          <textarea value={text} onChange={e => setText(e.target.value)}
            placeholder="输入要转换为语音的文字..." rows={5}
            className="w-full text-sm border border-input rounded-md px-3 py-2 bg-background resize-none" />
        </div>
      ) : (
        <div className="space-y-3 shrink-0">
          <div className="flex gap-2 items-center">
            <input type="text" value={samplePath} readOnly placeholder="选择参考音频文件..."
              className="flex-1 text-sm border border-input rounded-md px-3 py-1.5 bg-background" />
            <button onClick={handlePickFile}
              className="text-sm px-3 py-1.5 rounded-md border border-border hover:bg-accent transition-colors shrink-0">
              选择文件
            </button>
          </div>
          <input type="text" value={voiceName} onChange={e => setVoiceName(e.target.value)}
            placeholder="声音名称（如：我的声音）"
            className="w-full text-sm border border-input rounded-md px-3 py-1.5 bg-background" />
          <textarea value={cloneText} onChange={e => setCloneText(e.target.value)}
            placeholder="用克隆的声音朗读的文字..." rows={4}
            className="w-full text-sm border border-input rounded-md px-3 py-2 bg-background resize-none" />
        </div>
      )}

      <div className="flex items-center gap-2 shrink-0">
        <button onClick={handleGenerate} disabled={generating || !canGenerate || ps.currentKeys.length === 0}
          className="px-4 py-1.5 text-sm rounded-md bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50 transition-colors">
          {generating ? '生成中...' : '生成音频'}
        </button>
        {statusMsg && <span className="text-xs text-muted-foreground">{statusMsg}</span>}
        {error && <p className="text-xs text-destructive">{error}</p>}
      </div>

      {audioAsset && <AudioPlayer asset={audioAsset} audioRef={audioRef} />}

      {generating && !audioAsset && (
        <div className="flex items-center gap-3 text-sm text-muted-foreground">
          <div className="w-4 h-4 border-2 border-primary border-t-transparent rounded-full animate-spin shrink-0" />
          {statusMsg || '正在合成音频...'}
        </div>
      )}
    </div>
  )
}

function AudioPlayer({ asset, audioRef }: { asset: Asset; audioRef: React.RefObject<HTMLAudioElement | null> }) {
  const src = convertFileSrc(asset.local_path)

  function handleSave() {
    const a = document.createElement('a'); a.href = src
    a.download = asset.local_path.split('/').pop() ?? 'audio.mp3'; a.click()
  }

  return (
    <div className="border border-border rounded-lg p-4 bg-card space-y-3">
      <div className="flex items-center justify-between">
        <span className="text-sm font-medium">生成完成</span>
        <span className="text-xs text-muted-foreground">{asset.file_size ? `${(asset.file_size / 1024).toFixed(0)} KB` : ''}</span>
      </div>
      <audio ref={audioRef} controls src={src} className="w-full" />
      <button onClick={handleSave} className="text-xs px-3 py-1 rounded border border-border hover:bg-accent transition-colors">保存音频</button>
    </div>
  )
}
