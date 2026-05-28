import { useState, useEffect } from 'react'
import { ipc } from '@/lib/tauri'
import type { ApiKey, Provider } from '@/lib/types'

function providerModels(provider: Provider): string[] {
  if (provider.config) {
    try {
      const cfg = JSON.parse(provider.config) as { models?: string[] }
      if (cfg.models?.length) return cfg.models
    } catch {}
  }
  return []
}

export function useProviderSelector() {
  const [providers, setProviders] = useState<Provider[]>([])
  const [apiKeys, setApiKeys] = useState<ApiKey[]>([])
  const [selectedProviderId, setSelectedProviderId] = useState('')
  const [selectedKeyId, setSelectedKeyId] = useState('')
  const [modelInput, setModelInput] = useState('')

  useEffect(() => {
    Promise.all([
      ipc<Provider[]>('list_providers'),
      ipc<ApiKey[]>('list_api_keys', {}),
    ]).then(([provs, keys]) => {
      setProviders(provs)
      setApiKeys(keys)
      const first = keys.find((k) => k.is_valid)
      if (first) {
        setSelectedProviderId(first.provider_id)
        setSelectedKeyId(first.id)
        const prov = provs.find((p) => p.id === first.provider_id)
        const models = prov ? providerModels(prov) : []
        setModelInput(models[0] ?? '')
      }
    }).catch(console.error)
  }, [])

  // When provider changes, reset key and model
  function handleProviderChange(providerId: string) {
    setSelectedProviderId(providerId)
    setSelectedKeyId('')
    const prov = providers.find((p) => p.id === providerId)
    const models = prov ? providerModels(prov) : []
    setModelInput(models[0] ?? '')
  }

  const currentKeys = apiKeys.filter((k) => k.provider_id === selectedProviderId)
  const currentProvider = providers.find((p) => p.id === selectedProviderId)
  const modelSuggestions = currentProvider ? providerModels(currentProvider) : []
  const resolvedKeyId = selectedKeyId || (currentKeys[0]?.id ?? '')

  return {
    providers,
    apiKeys,
    selectedProviderId,
    selectedKeyId,
    setSelectedKeyId,
    modelInput,
    setModelInput,
    handleProviderChange,
    currentKeys,
    modelSuggestions,
    resolvedKeyId,
  }
}

interface ProviderSelectorProps {
  providers: ReturnType<typeof useProviderSelector>['providers']
  selectedProviderId: string
  onProviderChange: (id: string) => void
  currentKeys: ApiKey[]
  selectedKeyId: string
  onKeyChange: (id: string) => void
  modelSuggestions: string[]
  modelInput: string
  onModelChange: (v: string) => void
  showModel?: boolean
}

export function ProviderSelector({
  providers,
  selectedProviderId,
  onProviderChange,
  currentKeys,
  selectedKeyId,
  onKeyChange,
  modelSuggestions,
  modelInput,
  onModelChange,
  showModel = true,
}: ProviderSelectorProps) {
  return (
    <>
      <div className="flex flex-col gap-1">
        <label className="text-xs text-muted-foreground">服务商</label>
        <select
          value={selectedProviderId}
          onChange={(e) => onProviderChange(e.target.value)}
          className="text-sm border border-input rounded-md px-3 py-1.5 bg-background"
        >
          {providers.map((p) => (
            <option key={p.id} value={p.id}>{p.name}</option>
          ))}
        </select>
      </div>

      {showModel && (
        <div className="flex flex-col gap-1">
          <label className="text-xs text-muted-foreground">模型</label>
          {modelSuggestions.length > 0 ? (
            <select
              value={modelInput}
              onChange={(e) => onModelChange(e.target.value)}
              className="text-sm border border-input rounded-md px-3 py-1.5 bg-background"
            >
              {modelSuggestions.map((m) => (
                <option key={m} value={m}>{m}</option>
              ))}
            </select>
          ) : (
            <input
              value={modelInput}
              onChange={(e) => onModelChange(e.target.value)}
              placeholder="输入模型名称"
              className="text-sm border border-input rounded-md px-3 py-1.5 bg-background w-44"
            />
          )}
        </div>
      )}

      <div className="flex flex-col gap-1">
        <label className="text-xs text-muted-foreground">API Key</label>
        {currentKeys.length === 0 ? (
          <span className="text-xs text-destructive py-1.5">无可用 Key，请先在设置中添加</span>
        ) : (
          <select
            value={selectedKeyId}
            onChange={(e) => onKeyChange(e.target.value)}
            className="text-sm border border-input rounded-md px-3 py-1.5 bg-background"
          >
            {currentKeys.map((k) => (
              <option key={k.id} value={k.id}>{k.alias}{k.is_valid ? '' : ' (未验证)'}</option>
            ))}
          </select>
        )}
      </div>
    </>
  )
}
