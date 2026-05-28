import { useState, useEffect } from 'react'
import { ipc, listen } from '@/lib/tauri'
import { useTaskStore } from '@/stores/taskStore'
import type { ApiKey, Asset } from '@/lib/types'
import { convertFileSrc } from '@tauri-apps/api/core'

interface TaskCompletedEvent { task_id: string; asset_ids: string[] }
interface TaskFailedEvent { task_id: string; error: string }
interface TaskUpdatedEvent { task_id: string; progress?: number; message?: string }

interface ElevenLabsVoice { voice_id: string; name: string }

const LANGUAGES = [
  { code: 'auto', label: '自动检测' },
  { code: 'zh', label: '中文' },
  { code: 'en', label: '英语' },
  { code: 'ja', label: '日语' },
  { code: 'ko', label: '韩语' },
  { code: 'fr', label: '法语' },
  { code: 'de', label: '德语' },
  { code: 'es', label: '西班牙语' },
  { code: 'ru', label: '俄语' },
  { code: 'ar', label: '阿拉伯语' },
] as const

export default function VideoTranslate() {
  const [openaiKeys, setOpenaiKeys] = useState<ApiKey[]>([])
  const [deeplKeys, setDeeplKeys] = useState<ApiKey[]>([])
  const [elKeys, setElKeys] = useState<ApiKey[]>([])
  const [selectedOpenaiKeyId, setSelectedOpenaiKeyId] = useState('')
  const [selectedDeeplKeyId, setSelectedDeeplKeyId] = useState('')
  const [selectedElKeyId, setSelectedElKeyId] = useState('')
  const [voices, setVoices] = useState<ElevenLabsVoice[]>([])
  const [selectedVoiceId, setSelectedVoiceId] = useState('')

  const [videoPath, setVideoPath] = useState('')
  const [sourceLang, setSourceLang] = useState('auto')
  const [targetLang, setTargetLang] = useState('zh')
  const [voiceClone, setVoiceClone] = useState(false)
  const [burnSubtitles, setBurnSubtitles] = useState(true)

  const [generating, setGenerating] = useState(false)
  const [progress, setProgress] = useState(0)
  const [statusMsg, setStatusMsg] = useState('')
  const [error, setError] = useState('')
  const [activeTaskId, setActiveTaskId] = useState<string | null>(null)
  const [resultAssets, setResultAssets] = useState<Asset[]>([])
  const { addTask, updateTask } = useTaskStore()

  useEffect(() => { loadKeys() }, [])

  useEffect(() => {
    if (!selectedElKeyId) return
    ipc<ElevenLabsVoice[]>('list_voices', { apiKeyId: selectedElKeyId })
      .then(list => {
        setVoices(list)
        if (list[0] && !selectedVoiceId) setSelectedVoiceId(list[0].voice_id)
      })
      .catch(console.error)
  }, [selectedElKeyId])

  useEffect(() => {
    const unlistenCompleted = listen<TaskCompletedEvent>('task:completed', async (e) => {
      if (e.payload.task_id !== activeTaskId) return
      setGenerating(false)
      setStatusMsg('')
      setProgress(1)
      updateTask(e.payload.task_id, { status: 'success', progress: 1 })
      if (e.payload.asset_ids.length > 0) {
        const assets = await ipc<Asset[]>('list_assets', { taskId: activeTaskId })
        setResultAssets(assets)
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
    const oa = keys.filter(k => k.provider_id === 'openai')
    const dl = keys.filter(k => k.provider_id === 'deepl')
    const el = keys.filter(k => k.provider_id === 'elevenlabs')
    setOpenaiKeys(oa)
    setDeeplKeys(dl)
    setElKeys(el)
    const validOa = oa.find(k => k.is_valid)
    const validDl = dl.find(k => k.is_valid)
    const validEl = el.find(k => k.is_valid)
    if (validOa) setSelectedOpenaiKeyId(validOa.id)
    if (validDl) setSelectedDeeplKeyId(validDl.id)
    if (validEl) setSelectedElKeyId(validEl.id)
  }

  async function pickVideo() {
    try {
      const { open } = await import('@tauri-apps/plugin-dialog')
      const path = await open({ filters: [{ name: 'Video', extensions: ['mp4', 'mov', 'avi', 'mkv', 'webm'] }] })
      if (typeof path === 'string') { setVideoPath(path); setResultAssets([]) }
    } catch (e) { console.error(e) }
  }

  async function handleTranslate() {
    if (!selectedOpenaiKeyId) { setError('请先添加 OpenAI API Key（用于 Whisper 转录）'); return }
    if (!selectedDeeplKeyId) { setError('请先添加 DeepL API Key（用于翻译）'); return }
    if (!videoPath) { setError('请选择视频文件'); return }
    if (sourceLang === targetLang && sourceLang !== 'auto') { setError('源语言和目标语言不能相同'); return }

    setError('')
    setResultAssets([])
    setProgress(0)
    setGenerating(true)
    setStatusMsg('提交任务...')

    try {
      const task = await ipc<{ id: string; module: string; provider_id: string; api_key_id: string; status: string; input_params: string; retry_count: number; max_retries: number; progress: number; created_at: string }>(
        'submit_task',
        {
          module: 'translate',
          providerId: 'openai',
          apiKeyId: selectedOpenaiKeyId,
          params: {
            video_path: videoPath,
            source_language: sourceLang,
            target_language: targetLang,
            voice_clone: voiceClone,
            burn_subtitles: burnSubtitles,
            speaker_voice_id: voiceClone ? selectedVoiceId : null,
            openai_key_id: selectedOpenaiKeyId,
            deepl_key_id: selectedDeeplKeyId,
            elevenlabs_key_id: voiceClone ? selectedElKeyId : null,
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

  const videoAsset = resultAssets.find(a => a.asset_type === 'video')
  const subtitleAsset = resultAssets.find(a => a.asset_type === 'subtitle')

  return (
    <div className="flex flex-col h-full p-6 gap-4 max-w-2xl mx-auto w-full">
      <h1 className="text-xl font-semibold shrink-0">视频翻译</h1>

      {/* API Keys */}
      <div className="grid grid-cols-2 gap-3 shrink-0">
        <KeySelector label="OpenAI Key（Whisper）" keys={openaiKeys} value={selectedOpenaiKeyId} onChange={setSelectedOpenaiKeyId} />
        <KeySelector label="DeepL Key（翻译）" keys={deeplKeys} value={selectedDeeplKeyId} onChange={setSelectedDeeplKeyId} />
      </div>

      {/* Video picker */}
      <div className="flex gap-2 items-center shrink-0">
        <input type="text" value={videoPath} readOnly placeholder="选择要翻译的视频..."
          className="flex-1 text-sm border border-input rounded-md px-3 py-1.5 bg-background text-muted-foreground" />
        <button onClick={pickVideo}
          className="text-sm px-3 py-1.5 rounded-md border border-border hover:bg-accent transition-colors shrink-0">
          选择视频
        </button>
        {videoPath && (
          <button onClick={() => { setVideoPath(''); setResultAssets([]) }}
            className="text-xs px-2 py-1.5 text-muted-foreground hover:text-foreground transition-colors">
            ✕
          </button>
        )}
      </div>

      {/* Language settings */}
      <div className="flex gap-3 flex-wrap items-end shrink-0">
        <div className="flex flex-col gap-1">
          <label className="text-xs text-muted-foreground">源语言</label>
          <select value={sourceLang} onChange={e => setSourceLang(e.target.value)}
            className="text-sm border border-input rounded-md px-3 py-1.5 bg-background">
            {LANGUAGES.map(l => <option key={l.code} value={l.code}>{l.label}</option>)}
          </select>
        </div>
        <span className="text-muted-foreground pb-1.5">→</span>
        <div className="flex flex-col gap-1">
          <label className="text-xs text-muted-foreground">目标语言</label>
          <select value={targetLang} onChange={e => setTargetLang(e.target.value)}
            className="text-sm border border-input rounded-md px-3 py-1.5 bg-background">
            {LANGUAGES.filter(l => l.code !== 'auto').map(l => <option key={l.code} value={l.code}>{l.label}</option>)}
          </select>
        </div>
      </div>

      {/* Options */}
      <div className="flex gap-4 shrink-0">
        <label className="flex items-center gap-2 text-sm cursor-pointer">
          <input type="checkbox" checked={burnSubtitles} onChange={e => setBurnSubtitles(e.target.checked)}
            className="rounded" />
          烧录字幕
        </label>
        <label className="flex items-center gap-2 text-sm cursor-pointer">
          <input type="checkbox" checked={voiceClone} onChange={e => setVoiceClone(e.target.checked)}
            className="rounded" />
          AI 配音（ElevenLabs）
        </label>
      </div>

      {/* Voice clone options */}
      {voiceClone && (
        <div className="flex gap-3 flex-wrap items-end shrink-0 pl-4 border-l-2 border-border">
          <KeySelector label="ElevenLabs Key" keys={elKeys} value={selectedElKeyId} onChange={setSelectedElKeyId} />
          <div className="flex flex-col gap-1">
            <label className="text-xs text-muted-foreground">配音声音</label>
            {voices.length === 0 ? (
              <span className="text-xs text-muted-foreground py-1.5">加载声音列表...</span>
            ) : (
              <select value={selectedVoiceId} onChange={e => setSelectedVoiceId(e.target.value)}
                className="text-sm border border-input rounded-md px-3 py-1.5 bg-background">
                {voices.map(v => <option key={v.voice_id} value={v.voice_id}>{v.name}</option>)}
              </select>
            )}
          </div>
        </div>
      )}

      {/* Action */}
      <div className="flex items-center gap-2 shrink-0">
        <button onClick={handleTranslate}
          disabled={generating || !videoPath || !selectedOpenaiKeyId || !selectedDeeplKeyId}
          className="px-4 py-1.5 text-sm rounded-md bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50 transition-colors">
          {generating ? '翻译中...' : '开始翻译'}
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
          <p className="text-xs text-muted-foreground">视频翻译需要 1-5 分钟，取决于视频时长</p>
        </div>
      )}

      {/* Results */}
      {videoAsset && (
        <div className="border border-border rounded-lg overflow-hidden bg-card flex-1 min-h-0">
          <video controls src={convertFileSrc(videoAsset.local_path)} className="w-full max-h-[360px]" />
          <div className="flex items-center justify-between px-4 py-2 border-t border-border">
            <div className="flex items-center gap-3">
              <span className="text-xs text-muted-foreground">
                {videoAsset.file_size ? `${(videoAsset.file_size / 1024 / 1024).toFixed(1)} MB` : ''}
              </span>
              {subtitleAsset && (
                <button onClick={() => {
                  const a = document.createElement('a')
                  a.href = convertFileSrc(subtitleAsset.local_path)
                  a.download = subtitleAsset.local_path.split('/').pop() ?? 'subtitles.srt'
                  a.click()
                }} className="text-xs text-primary hover:underline">
                  下载字幕 (.srt)
                </button>
              )}
            </div>
            <button onClick={() => {
              const a = document.createElement('a')
              a.href = convertFileSrc(videoAsset.local_path)
              a.download = videoAsset.local_path.split('/').pop() ?? 'translated.mp4'
              a.click()
            }} className="text-xs px-3 py-1 rounded border border-border hover:bg-accent transition-colors">
              保存视频
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

function KeySelector({ label, keys, value, onChange }: {
  label: string; keys: ApiKey[]; value: string; onChange: (v: string) => void
}) {
  return (
    <div className="flex flex-col gap-1">
      <label className="text-xs text-muted-foreground">{label}</label>
      {keys.length === 0 ? (
        <span className="text-xs text-destructive py-1.5">未配置</span>
      ) : (
        <select value={value} onChange={e => onChange(e.target.value)}
          className="text-sm border border-input rounded-md px-3 py-1.5 bg-background">
          {keys.map(k => <option key={k.id} value={k.id}>{k.alias}</option>)}
        </select>
      )}
    </div>
  )
}
