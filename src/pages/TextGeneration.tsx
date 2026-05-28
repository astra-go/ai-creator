import { useState, useEffect, useRef } from 'react'
import { ipc, listen } from '@/lib/tauri'
import { useTaskStore } from '@/stores/taskStore'
import type { ApiKey, Provider } from '@/lib/types'

interface StreamEvent {
  task_id: string
  delta: string
  content: string
}

interface TaskFailedEvent {
  task_id: string
  error: string
}

// Built-in model suggestions per provider — user can always type a custom model name
const BUILTIN_MODELS: Record<string, string[]> = {
  openai: ['gpt-4o', 'gpt-4o-mini', 'gpt-3.5-turbo'],
  deepseek: ['deepseek-chat', 'deepseek-reasoner'],
  anthropic: ['claude-opus-4-7', 'claude-sonnet-4-6', 'claude-haiku-4-5-20251001'],
}

function providerModels(provider: Provider): string[] {
  if (provider.config) {
    try {
      const cfg = JSON.parse(provider.config) as { models?: string[] }
      if (cfg.models?.length) return cfg.models
    } catch {}
  }
  return BUILTIN_MODELS[provider.id] ?? []
}

export default function TextGeneration() {
  const [providers, setProviders] = useState<Provider[]>([])
  const [apiKeys, setApiKeys] = useState<ApiKey[]>([])
  const [selectedProviderId, setSelectedProviderId] = useState('')
  const [selectedKeyId, setSelectedKeyId] = useState('')
  const [modelInput, setModelInput] = useState('')
  const [prompt, setPrompt] = useState('')
  const [systemPrompt, setSystemPrompt] = useState('')
  const [showSystem, setShowSystem] = useState(false)
  const [temperature, setTemperature] = useState(0.7)
  const [maxTokens, setMaxTokens] = useState(2048)
  const [generating, setGenerating] = useState(false)
  const [output, setOutput] = useState('')
  const [error, setError] = useState('')
  const [activeTaskId, setActiveTaskId] = useState<string | null>(null)
  const outputRef = useRef<HTMLDivElement>(null)
  const { addTask, updateTask } = useTaskStore()

  useEffect(() => {
    loadData()
  }, [])

  useEffect(() => {
    if (outputRef.current) {
      outputRef.current.scrollTop = outputRef.current.scrollHeight
    }
  }, [output])

  useEffect(() => {
    const unlistenStream = listen<StreamEvent>('task:stream', (event) => {
      if (event.payload.task_id === activeTaskId) {
        setOutput(event.payload.content)
      }
    })

    const unlistenCompleted = listen<{ task_id: string }>('task:completed', (event) => {
      if (event.payload.task_id === activeTaskId) {
        setGenerating(false)
        updateTask(event.payload.task_id, { status: 'success', progress: 1 })
      }
    })

    const unlistenFailed = listen<TaskFailedEvent>('task:failed', (event) => {
      if (event.payload.task_id === activeTaskId) {
        setGenerating(false)
        setError(event.payload.error)
        updateTask(event.payload.task_id, { status: 'failed', error_message: event.payload.error })
      }
    })

    return () => {
      unlistenStream.then((f) => f())
      unlistenCompleted.then((f) => f())
      unlistenFailed.then((f) => f())
    }
  }, [activeTaskId, updateTask])

  async function loadData() {
    try {
      const [provs, keys] = await Promise.all([
        ipc<Provider[]>('list_providers'),
        ipc<ApiKey[]>('list_api_keys', {}),
      ])
      setProviders(provs)
      setApiKeys(keys)

      // Auto-select first provider that has a valid key
      const firstValidKey = keys.find((k) => k.is_valid)
      if (firstValidKey) {
        const prov = provs.find((p) => p.id === firstValidKey.provider_id)
        setSelectedProviderId(firstValidKey.provider_id)
        setSelectedKeyId(firstValidKey.id)
        if (prov) setModelInput(providerModels(prov)[0] ?? '')
      } else if (provs.length > 0) {
        setSelectedProviderId(provs[0]!.id)
        setModelInput(providerModels(provs[0]!)[0] ?? '')
      }
    } catch (e) {
      console.error(e)
    }
  }

  function keysForProvider(providerId: string): ApiKey[] {
    return apiKeys.filter((k) => k.provider_id === providerId)
  }

  function handleProviderChange(providerId: string) {
    setSelectedProviderId(providerId)
    setSelectedKeyId('')
    const prov = providers.find((p) => p.id === providerId)
    setModelInput(prov ? (providerModels(prov)[0] ?? '') : '')
  }

  async function handleGenerate() {
    if (!prompt.trim() || !modelInput.trim()) return
    const keys = keysForProvider(selectedProviderId)
    const keyId = selectedKeyId || keys[0]?.id
    if (!keyId) {
      setError('请先在设置中为该服务商添加 API Key')
      return
    }

    setError('')
    setOutput('')
    setGenerating(true)

    try {
      const task = await ipc<{ id: string; module: string; provider_id: string; api_key_id: string; status: string; input_params: string; retry_count: number; max_retries: number; progress: number; created_at: string }>(
        'submit_task',
        {
          module: 'text',
          providerId: selectedProviderId,
          apiKeyId: keyId,
          params: {
            model: modelInput.trim(),
            prompt: prompt.trim(),
            system_prompt: showSystem && systemPrompt.trim() ? systemPrompt.trim() : null,
            max_tokens: maxTokens,
            temperature,
          },
        }
      )
      setActiveTaskId(task.id)
      addTask({ ...task, status: 'pending' } as Parameters<typeof addTask>[0])
    } catch (e) {
      setGenerating(false)
      setError(String(e))
    }
  }

  const [copied, setCopied] = useState(false)

  function handleCopy() {
    navigator.clipboard.writeText(output).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    }).catch(() => {})
  }

  const currentKeys = keysForProvider(selectedProviderId)
  const currentProvider = providers.find((p) => p.id === selectedProviderId)
  const modelSuggestions = currentProvider ? providerModels(currentProvider) : []

  return (
    <div className="flex flex-col h-full p-6 gap-4 max-w-4xl mx-auto w-full">
      <h1 className="text-xl font-semibold shrink-0">文本生成</h1>

      <div className="flex gap-3 shrink-0 flex-wrap">
        <div className="flex flex-col gap-1">
          <label className="text-xs text-muted-foreground">服务商</label>
          <select
            value={selectedProviderId}
            onChange={(e) => handleProviderChange(e.target.value)}
            className="text-sm border border-input rounded-md px-3 py-1.5 bg-background"
          >
            {providers.map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </select>
        </div>

        <div className="flex flex-col gap-1">
          <label className="text-xs text-muted-foreground">模型</label>
          {modelSuggestions.length > 0 ? (
            <select
              value={modelInput}
              onChange={(e) => setModelInput(e.target.value)}
              className="text-sm border border-input rounded-md px-3 py-1.5 bg-background"
            >
              {modelSuggestions.map((m) => (
                <option key={m} value={m}>{m}</option>
              ))}
            </select>
          ) : (
            <input
              value={modelInput}
              onChange={(e) => setModelInput(e.target.value)}
              placeholder="输入模型名称"
              className="text-sm border border-input rounded-md px-3 py-1.5 bg-background w-48"
            />
          )}
        </div>

        <div className="flex flex-col gap-1">
          <label className="text-xs text-muted-foreground">API Key</label>
          {currentKeys.length === 0 ? (
            <span className="text-xs text-destructive py-1.5">无可用 Key，请先在设置中添加</span>
          ) : (
            <select
              value={selectedKeyId}
              onChange={(e) => setSelectedKeyId(e.target.value)}
              className="text-sm border border-input rounded-md px-3 py-1.5 bg-background"
            >
              {currentKeys.map((k) => (
                <option key={k.id} value={k.id}>{k.alias}{k.is_valid ? '' : ' (未验证)'}</option>
              ))}
            </select>
          )}
        </div>

        <div className="flex flex-col gap-1">
          <label className="text-xs text-muted-foreground">温度 {temperature}</label>
          <input
            type="range"
            min={0} max={2} step={0.1}
            value={temperature}
            onChange={(e) => setTemperature(parseFloat(e.target.value))}
            className="w-28 mt-1"
          />
        </div>

        <div className="flex flex-col gap-1">
          <label className="text-xs text-muted-foreground">最大 Token</label>
          <select
            value={maxTokens}
            onChange={(e) => setMaxTokens(parseInt(e.target.value))}
            className="text-sm border border-input rounded-md px-3 py-1.5 bg-background"
          >
            {[512, 1024, 2048, 4096, 8192].map((v) => (
              <option key={v} value={v}>{v}</option>
            ))}
          </select>
        </div>
      </div>

      <div className="shrink-0">
        <button
          onClick={() => setShowSystem((v) => !v)}
          className="text-xs text-muted-foreground hover:text-foreground transition-colors"
        >
          {showSystem ? '▾ 隐藏系统提示词' : '▸ 添加系统提示词'}
        </button>
        {showSystem && (
          <textarea
            value={systemPrompt}
            onChange={(e) => setSystemPrompt(e.target.value)}
            placeholder="系统提示词（可选）"
            rows={2}
            className="mt-2 w-full text-sm border border-input rounded-md px-3 py-2 bg-background resize-none"
          />
        )}
      </div>

      <div className="flex flex-col gap-2 shrink-0">
        <textarea
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder="输入提示词..."
          rows={4}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !generating) {
              handleGenerate()
            }
          }}
          className="w-full text-sm border border-input rounded-md px-3 py-2 bg-background resize-none"
        />
        <div className="flex items-center gap-2">
          <button
            onClick={handleGenerate}
            disabled={generating || !prompt.trim() || !modelInput.trim() || currentKeys.length === 0}
            className="px-4 py-1.5 text-sm rounded-md bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50 transition-colors"
          >
            {generating ? '生成中...' : '生成 (⌘↵)'}
          </button>
          {error && <p className="text-xs text-destructive">{error}</p>}
        </div>
      </div>

      {(output || generating) && (
        <div className="flex-1 flex flex-col gap-2 min-h-0">
          <div className="flex items-center justify-between">
            <span className="text-xs text-muted-foreground">
              {generating ? '生成中...' : `共 ${output.length} 字符`}
            </span>
            {output && (
              <button
                onClick={handleCopy}
                className={`text-xs px-2.5 py-1 rounded border transition-colors ${copied ? 'border-green-500 text-green-600 dark:text-green-400' : 'border-border hover:bg-accent'}`}
              >
                {copied ? '已复制 ✓' : '复制'}
              </button>
            )}
          </div>
          <div
            ref={outputRef}
            className="flex-1 overflow-y-auto border border-border rounded-md p-4 bg-muted/30 text-sm whitespace-pre-wrap font-mono leading-relaxed min-h-[200px]"
          >
            {output}
            {generating && <span className="animate-pulse">▋</span>}
          </div>
        </div>
      )}
    </div>
  )
}
