import { useState, useEffect } from 'react'
import { useSettingStore } from '@/stores/settingStore'
import { ipc } from '@/lib/tauri'
import type { Provider, ApiKey, VerifyResult } from '@/lib/types'

interface UsageStats {
  total_tasks: number
  success_tasks: number
  failed_tasks: number
  total_cost_usd: number
  total_tokens: number
  by_module: { module: string; count: number; cost_usd: number }[]
}

type ProviderForm = { name: string; base_url: string; auth_type: string; models: string }
const EMPTY_PROVIDER_FORM: ProviderForm = { name: '', base_url: '', auth_type: 'Bearer', models: '' }

const MODULE_LABELS: Record<string, string> = {
  text: '文本生成', image: '图片生成', audio: '声音克隆',
  video: '视频生成', upscale: '画质提升', lipsync: 'AI 对口型',
  translate: '视频翻译', music: '音乐创作', subtitle_remove: '字幕移除',
}

export default function Settings() {
  const { theme, setTheme } = useSettingStore()
  const [providers, setProviders] = useState<Provider[]>([])
  const [apiKeys, setApiKeys] = useState<ApiKey[]>([])
  const [loading, setLoading] = useState(false)
  const [addingKey, setAddingKey] = useState(false)
  const [form, setForm] = useState({ provider_id: '', alias: '', key: '' })
  const [formError, setFormError] = useState('')
  const [verifying, setVerifying] = useState<string | null>(null)
  const [verifyResult, setVerifyResult] = useState<{ id: string; valid: boolean; error?: string } | null>(null)
  const [editingKeyId, setEditingKeyId] = useState<string | null>(null)
  const [editKeyForm, setEditKeyForm] = useState({ alias: '', key: '' })
  const [editKeyLoading, setEditKeyLoading] = useState(false)
  const [editKeyError, setEditKeyError] = useState('')
  const [ffmpegPath, setFfmpegPath] = useState('')
  const [ffmpegSaved, setFfmpegSaved] = useState(false)
  const [assetsDir, setAssetsDir] = useState('')
  const [assetsDirSaved, setAssetsDirSaved] = useState(false)
  const [assetsDirError, setAssetsDirError] = useState('')
  const [stats, setStats] = useState<UsageStats | null>(null)

  // Custom provider state
  const [addingProvider, setAddingProvider] = useState(false)
  const [editingProvider, setEditingProvider] = useState<Provider | null>(null)
  const [providerForm, setProviderForm] = useState<ProviderForm>(EMPTY_PROVIDER_FORM)
  const [providerFormError, setProviderFormError] = useState('')
  const [providerLoading, setProviderLoading] = useState(false)

  useEffect(() => { loadData() }, [])

  async function loadData() {
    try {
      const [provs, keys, ffmpeg, usageStats, currentAssetsDir] = await Promise.all([
        ipc<Provider[]>('list_providers'),
        ipc<ApiKey[]>('list_api_keys', {}),
        ipc<string | null>('get_setting', { key: 'ffmpeg_path' }),
        ipc<UsageStats>('get_stats'),
        ipc<string>('get_assets_dir'),
      ])
      setProviders(provs)
      setApiKeys(keys)
      setFfmpegPath(ffmpeg ?? '')
      setAssetsDir(currentAssetsDir)
      setStats(usageStats)
      if (provs.length > 0 && !form.provider_id) {
        setForm((f) => ({ ...f, provider_id: provs[0]!.id }))
      }
    } catch (e) {
      console.error('Failed to load data:', e)
    }
  }

  // ── API Key handlers ────────────────────────────────────────────────────────

  async function handleAddKey(e: React.FormEvent) {
    e.preventDefault()
    setFormError('')
    if (!form.provider_id || !form.alias.trim() || !form.key.trim()) {
      setFormError('请填写所有字段')
      return
    }
    setLoading(true)
    try {
      const newKey = await ipc<ApiKey>('save_api_key', {
        providerId: form.provider_id,
        alias: form.alias.trim(),
        key: form.key.trim(),
      })
      setApiKeys((prev) => [newKey, ...prev])
      setForm((f) => ({ ...f, alias: '', key: '' }))
      setAddingKey(false)
      setTimeout(loadData, 2000)
    } catch (e) {
      setFormError(String(e))
    } finally {
      setLoading(false)
    }
  }

  async function handleVerify(id: string) {
    setVerifying(id)
    setVerifyResult(null)
    try {
      const result = await ipc<VerifyResult>('verify_api_key', { id })
      setApiKeys((prev) =>
        prev.map((k) =>
          k.id === id
            ? { ...k, is_valid: result.valid, last_error: result.error ?? undefined }
            : k
        )
      )
      setVerifyResult({ id, valid: result.valid, error: result.error })
      setTimeout(() => setVerifyResult(null), 4000)
    } catch (e) {
      setVerifyResult({ id, valid: false, error: String(e) })
      setTimeout(() => setVerifyResult(null), 4000)
    } finally {
      setVerifying(null)
    }
  }

  async function handleDeleteKey(id: string) {
    if (!confirm('确认删除此 API Key？')) return
    try {
      await ipc('delete_api_key', { id })
      setApiKeys((prev) => prev.filter((k) => k.id !== id))
    } catch (e) {
      console.error('Delete failed:', e)
    }
  }

  function openEditKey(key: ApiKey) {
    setEditingKeyId(key.id)
    setEditKeyForm({ alias: key.alias, key: '' })
    setEditKeyError('')
  }

  function cancelEditKey() {
    setEditingKeyId(null)
    setEditKeyForm({ alias: '', key: '' })
    setEditKeyError('')
  }

  async function handleUpdateKey(id: string) {
    setEditKeyLoading(true)
    setEditKeyError('')
    try {
      const updated = await ipc<ApiKey>('update_api_key', {
        id,
        alias: editKeyForm.alias,
        key: editKeyForm.key || undefined,
      })
      setApiKeys((prev) => prev.map((k) => k.id === id ? updated : k))
      cancelEditKey()
      if (!updated.is_valid) setTimeout(loadData, 2000)
    } catch (e) {
      setEditKeyError(String(e))
    } finally {
      setEditKeyLoading(false)
    }
  }

  // ── Custom provider handlers ────────────────────────────────────────────────

  function openAddProvider() {
    setProviderForm(EMPTY_PROVIDER_FORM)
    setProviderFormError('')
    setEditingProvider(null)
    setAddingProvider(true)
  }

  function openEditProvider(p: Provider) {
    let models = ''
    if (p.config) {
      try { models = (JSON.parse(p.config) as { models?: string[] }).models?.join(', ') ?? '' } catch {}
    }
    setProviderForm({ name: p.name, base_url: p.base_url, auth_type: p.auth_type, models })
    setProviderFormError('')
    setEditingProvider(p)
    setAddingProvider(true)
  }

  function cancelProviderForm() {
    setAddingProvider(false)
    setEditingProvider(null)
    setProviderForm(EMPTY_PROVIDER_FORM)
    setProviderFormError('')
  }

  async function handleSaveProvider(e: React.FormEvent) {
    e.preventDefault()
    setProviderFormError('')
    setProviderLoading(true)
    try {
      const modelList = providerForm.models.split(',').map((s) => s.trim()).filter(Boolean)
      const config = modelList.length > 0 ? JSON.stringify({ models: modelList }) : undefined
      if (editingProvider) {
        const updated = await ipc<Provider>('update_provider', {
          id: editingProvider.id,
          name: providerForm.name,
          baseUrl: providerForm.base_url,
          authType: providerForm.auth_type,
          config,
        })
        setProviders((prev) => prev.map((p) => p.id === updated.id ? updated : p))
      } else {
        const created = await ipc<Provider>('create_provider', {
          name: providerForm.name,
          baseUrl: providerForm.base_url,
          authType: providerForm.auth_type,
          config,
        })
        setProviders((prev) => [...prev, created])
        // Auto-select the new provider in the API key form
        setForm((f) => ({ ...f, provider_id: created.id }))
      }
      cancelProviderForm()
    } catch (e) {
      setProviderFormError(String(e))
    } finally {
      setProviderLoading(false)
    }
  }

  async function handleDeleteProvider(id: string) {
    if (!confirm('确认删除此服务商？删除前请先移除其下所有 API Key。')) return
    try {
      await ipc('delete_provider', { id })
      setProviders((prev) => prev.filter((p) => p.id !== id))
    } catch (e) {
      alert(String(e))
    }
  }

  // ── System tool handlers ────────────────────────────────────────────────────

  async function handleSaveFfmpeg() {
    await ipc('set_setting', { key: 'ffmpeg_path', value: ffmpegPath.trim() })
    setFfmpegSaved(true)
    setTimeout(() => setFfmpegSaved(false), 2000)
  }

  async function handlePickAssetsDir() {
    try {
      const { open } = await import('@tauri-apps/plugin-dialog')
      const selected = await open({ directory: true, multiple: false })
      if (typeof selected === 'string') setAssetsDir(selected)
    } catch (e) {
      console.error(e)
    }
  }

  async function handleSaveAssetsDir() {
    setAssetsDirError('')
    try {
      await ipc('set_assets_dir', { path: assetsDir.trim() })
      setAssetsDirSaved(true)
      setTimeout(() => setAssetsDirSaved(false), 2000)
    } catch (e) {
      setAssetsDirError(String(e))
    }
  }

  function providerName(id: string) {
    return providers.find((p) => p.id === id)?.name ?? id
  }

  const customProviders = providers.filter((p) => !p.is_builtin)

  return (
    <div className="p-8 max-w-2xl space-y-8">
      <h1 className="text-xl font-semibold">设置</h1>

      {/* 外观 */}
      <section className="space-y-3">
        <h2 className="text-xs font-medium text-muted-foreground uppercase tracking-wide">外观</h2>
        <div className="flex items-center justify-between">
          <span className="text-sm">主题</span>
          <select
            value={theme}
            onChange={(e) => setTheme(e.target.value as 'light' | 'dark' | 'system')}
            className="text-sm border border-input rounded-md px-3 py-1.5 bg-background"
          >
            <option value="system">跟随系统</option>
            <option value="light">浅色</option>
            <option value="dark">深色</option>
          </select>
        </div>
      </section>

      {/* 系统工具 */}
      <section className="space-y-3">
        <h2 className="text-xs font-medium text-muted-foreground uppercase tracking-wide">系统工具</h2>
        <div className="space-y-1">
          <label className="text-sm">FFmpeg 路径</label>
          <p className="text-xs text-muted-foreground">视频翻译功能需要 ffmpeg，留空则使用系统 PATH 中的版本</p>
          <div className="flex gap-2">
            <input
              type="text"
              value={ffmpegPath}
              onChange={(e) => setFfmpegPath(e.target.value)}
              placeholder="/usr/local/bin/ffmpeg"
              className="flex-1 text-sm border border-input rounded-md px-3 py-1.5 bg-background font-mono"
            />
            <button
              onClick={handleSaveFfmpeg}
              className="text-sm px-3 py-1.5 rounded-md bg-primary text-primary-foreground hover:bg-primary/90 transition-colors shrink-0"
            >
              {ffmpegSaved ? '已保存' : '保存'}
            </button>
          </div>
        </div>
        <div className="space-y-1">
          <label className="text-sm">生成文件存储位置</label>
          <p className="text-xs text-muted-foreground">所有生成的图片、音频、视频文件的保存目录，修改后立即对新任务生效</p>
          <div className="flex gap-2">
            <input
              type="text"
              value={assetsDir}
              onChange={(e) => setAssetsDir(e.target.value)}
              placeholder="选择或输入目录路径"
              className="flex-1 text-sm border border-input rounded-md px-3 py-1.5 bg-background font-mono"
            />
            <button
              onClick={handlePickAssetsDir}
              className="text-sm px-3 py-1.5 rounded-md border border-border hover:bg-accent transition-colors shrink-0"
            >
              浏览
            </button>
            <button
              onClick={handleSaveAssetsDir}
              className="text-sm px-3 py-1.5 rounded-md bg-primary text-primary-foreground hover:bg-primary/90 transition-colors shrink-0"
            >
              {assetsDirSaved ? '已保存' : '保存'}
            </button>
          </div>
          {assetsDirError && <p className="text-xs text-destructive">{assetsDirError}</p>}
        </div>
      </section>

      {/* 自定义服务商 */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-xs font-medium text-muted-foreground uppercase tracking-wide">自定义服务商</h2>
            <p className="text-xs text-muted-foreground mt-0.5">添加兼容 OpenAI API 格式的第三方服务，如本地 Ollama、中转站等</p>
          </div>
          <button
            onClick={addingProvider ? cancelProviderForm : openAddProvider}
            className="text-xs px-3 py-1.5 rounded-md bg-primary text-primary-foreground hover:bg-primary/90 transition-colors shrink-0"
          >
            {addingProvider ? '取消' : '+ 添加'}
          </button>
        </div>

        {addingProvider && (
          <form onSubmit={handleSaveProvider} className="border border-border rounded-lg p-4 space-y-3 bg-card">
            <div className="space-y-1">
              <label className="text-xs text-muted-foreground">服务商名称</label>
              <input
                type="text"
                placeholder="例如：Ollama 本地"
                value={providerForm.name}
                onChange={(e) => setProviderForm((f) => ({ ...f, name: e.target.value }))}
                className="w-full text-sm border border-input rounded-md px-3 py-1.5 bg-background"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs text-muted-foreground">Base URL</label>
              <input
                type="text"
                placeholder="例如：http://localhost:11434"
                value={providerForm.base_url}
                onChange={(e) => setProviderForm((f) => ({ ...f, base_url: e.target.value }))}
                className="w-full text-sm border border-input rounded-md px-3 py-1.5 bg-background font-mono"
              />
              <p className="text-xs text-muted-foreground">验证时会请求 {providerForm.base_url || '<Base URL>'}/v1/models</p>
            </div>
            <div className="space-y-1">
              <label className="text-xs text-muted-foreground">认证方式</label>
              <select
                value={providerForm.auth_type}
                onChange={(e) => setProviderForm((f) => ({ ...f, auth_type: e.target.value }))}
                className="w-full text-sm border border-input rounded-md px-3 py-1.5 bg-background"
              >
                <option value="Bearer">Bearer Token</option>
                <option value="ApiKey">API-Key Header</option>
                <option value="None">无需认证</option>
              </select>
            </div>
            <div className="space-y-1">
              <label className="text-xs text-muted-foreground">支持的模型（可选）</label>
              <input
                type="text"
                placeholder="例如：qwen-plus, qwen-turbo, llama3"
                value={providerForm.models}
                onChange={(e) => setProviderForm((f) => ({ ...f, models: e.target.value }))}
                className="w-full text-sm border border-input rounded-md px-3 py-1.5 bg-background"
              />
              <p className="text-xs text-muted-foreground">多个模型用逗号分隔，将在文本生成页面作为下拉建议</p>
            </div>
            {providerFormError && <p className="text-xs text-destructive">{providerFormError}</p>}
            <button
              type="submit"
              disabled={providerLoading}
              className="w-full text-sm py-1.5 rounded-md bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50 transition-colors"
            >
              {providerLoading ? '保存中...' : (editingProvider ? '更新服务商' : '添加服务商')}
            </button>
          </form>
        )}

        {customProviders.length === 0 && !addingProvider ? (
          <p className="text-sm text-muted-foreground">暂无自定义服务商</p>
        ) : (
          <div className="space-y-2">
            {customProviders.map((p) => (
              <div key={p.id} className="flex items-center gap-3 border border-border rounded-lg px-4 py-3 bg-card">
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium truncate">{p.name}</p>
                  <p className="text-xs text-muted-foreground font-mono truncate">{p.base_url}</p>
                </div>
                <span className="text-xs text-muted-foreground shrink-0">{p.auth_type}</span>
                <button
                  onClick={() => openEditProvider(p)}
                  className="text-xs px-2.5 py-1 rounded border border-border hover:bg-accent transition-colors shrink-0"
                >
                  编辑
                </button>
                <button
                  onClick={() => handleDeleteProvider(p.id)}
                  className="text-xs px-2.5 py-1 rounded border border-border text-destructive hover:bg-destructive/10 transition-colors shrink-0"
                >
                  删除
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* API Key 管理 */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-medium text-muted-foreground uppercase tracking-wide">API 密钥</h2>
          <button
            onClick={() => setAddingKey((v) => !v)}
            className="text-xs px-3 py-1.5 rounded-md bg-primary text-primary-foreground hover:bg-primary/90 transition-colors"
          >
            {addingKey ? '取消' : '+ 添加'}
          </button>
        </div>

        {addingKey && (
          <form onSubmit={handleAddKey} className="border border-border rounded-lg p-4 space-y-3 bg-card">
            <div className="space-y-1">
              <label className="text-xs text-muted-foreground">服务商</label>
              <select
                value={form.provider_id}
                onChange={(e) => setForm((f) => ({ ...f, provider_id: e.target.value }))}
                className="w-full text-sm border border-input rounded-md px-3 py-1.5 bg-background"
              >
                {providers.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}{!p.is_builtin ? ' (自定义)' : ''}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <label className="text-xs text-muted-foreground">别名</label>
              <input
                type="text"
                placeholder="例如：我的 OpenAI Key"
                value={form.alias}
                onChange={(e) => setForm((f) => ({ ...f, alias: e.target.value }))}
                className="w-full text-sm border border-input rounded-md px-3 py-1.5 bg-background"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs text-muted-foreground">API Key</label>
              <input
                type="password"
                placeholder="sk-..."
                value={form.key}
                onChange={(e) => setForm((f) => ({ ...f, key: e.target.value }))}
                className="w-full text-sm border border-input rounded-md px-3 py-1.5 bg-background font-mono"
              />
            </div>
            {formError && <p className="text-xs text-destructive">{formError}</p>}
            <button
              type="submit"
              disabled={loading}
              className="w-full text-sm py-1.5 rounded-md bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50 transition-colors"
            >
              {loading ? '保存中...' : '保存并验证'}
            </button>
          </form>
        )}

        {apiKeys.length === 0 ? (
          <p className="text-sm text-muted-foreground">暂无 API Key，点击「添加」开始配置。</p>
        ) : (
          <div className="space-y-2">
            {apiKeys.map((key) => (
              <div key={key.id} className="border border-border rounded-lg bg-card overflow-hidden">
                <div className="flex items-center gap-3 px-4 py-3">
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-medium truncate">{key.alias}</span>
                      <span className="text-xs text-muted-foreground shrink-0">{providerName(key.provider_id)}</span>
                    </div>
                    {key.last_error && (
                      <p className="text-xs text-destructive mt-0.5 truncate">{key.last_error}</p>
                    )}
                  </div>
                  <StatusBadge valid={key.is_valid} />
                  <button
                    onClick={() => handleVerify(key.id)}
                    disabled={verifying === key.id}
                    className="text-xs px-2.5 py-1 rounded border border-border hover:bg-accent transition-colors disabled:opacity-50 shrink-0"
                  >
                    {verifying === key.id ? '验证中...' : '验证'}
                  </button>
                  {verifyResult?.id === key.id && (
                    <span className={`text-xs shrink-0 ${verifyResult.valid ? 'text-green-600 dark:text-green-400' : 'text-destructive'}`}>
                      {verifyResult.valid ? '验证成功' : (verifyResult.error ?? '验证失败')}
                    </span>
                  )}
                  <button
                    onClick={() => editingKeyId === key.id ? cancelEditKey() : openEditKey(key)}
                    className="text-xs px-2.5 py-1 rounded border border-border hover:bg-accent transition-colors shrink-0"
                  >
                    {editingKeyId === key.id ? '取消' : '编辑'}
                  </button>
                  <button
                    onClick={() => handleDeleteKey(key.id)}
                    className="text-xs px-2.5 py-1 rounded border border-border text-destructive hover:bg-destructive/10 transition-colors shrink-0"
                  >
                    删除
                  </button>
                </div>
                {editingKeyId === key.id && (
                  <div className="border-t border-border px-4 py-3 space-y-2 bg-muted/20">
                    <div className="flex gap-2">
                      <div className="flex-1 space-y-1">
                        <label className="text-xs text-muted-foreground">别名</label>
                        <input
                          type="text"
                          value={editKeyForm.alias}
                          onChange={(e) => setEditKeyForm((f) => ({ ...f, alias: e.target.value }))}
                          className="w-full text-sm border border-input rounded-md px-3 py-1.5 bg-background"
                        />
                      </div>
                      <div className="flex-1 space-y-1">
                        <label className="text-xs text-muted-foreground">新密钥（留空则不修改）</label>
                        <input
                          type="password"
                          value={editKeyForm.key}
                          onChange={(e) => setEditKeyForm((f) => ({ ...f, key: e.target.value }))}
                          placeholder="sk-..."
                          className="w-full text-sm border border-input rounded-md px-3 py-1.5 bg-background font-mono"
                        />
                      </div>
                    </div>
                    {editKeyError && <p className="text-xs text-destructive">{editKeyError}</p>}
                    <button
                      onClick={() => handleUpdateKey(key.id)}
                      disabled={editKeyLoading}
                      className="text-sm px-4 py-1.5 rounded-md bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50 transition-colors"
                    >
                      {editKeyLoading ? '保存中...' : '保存'}
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      {/* 使用统计 */}
      {stats && (
        <section className="space-y-3">
          <h2 className="text-xs font-medium text-muted-foreground uppercase tracking-wide">使用统计</h2>
          <div className="grid grid-cols-3 gap-3">
            <StatCard label="总任务数" value={stats.total_tasks.toString()} />
            <StatCard label="成功" value={stats.success_tasks.toString()} />
            <StatCard label="失败" value={stats.failed_tasks.toString()} />
            <StatCard label="累计费用" value={`$${stats.total_cost_usd.toFixed(4)}`} />
            <StatCard label="Token 用量" value={stats.total_tokens > 0 ? stats.total_tokens.toLocaleString() : '—'} />
          </div>
          {stats.by_module.length > 0 && (
            <div className="border border-border rounded-lg overflow-hidden">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border bg-muted/40">
                    <th className="text-left px-4 py-2 text-xs font-medium text-muted-foreground">模块</th>
                    <th className="text-right px-4 py-2 text-xs font-medium text-muted-foreground">成功次数</th>
                    <th className="text-right px-4 py-2 text-xs font-medium text-muted-foreground">费用</th>
                  </tr>
                </thead>
                <tbody>
                  {stats.by_module.map((row) => (
                    <tr key={row.module} className="border-b border-border last:border-0">
                      <td className="px-4 py-2">{MODULE_LABELS[row.module] ?? row.module}</td>
                      <td className="px-4 py-2 text-right text-muted-foreground">{row.count}</td>
                      <td className="px-4 py-2 text-right text-muted-foreground">${row.cost_usd.toFixed(4)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </div>
  )
}

function StatusBadge({ valid }: { valid: boolean }) {
  return (
    <span
      className={`text-xs px-2 py-0.5 rounded-full shrink-0 ${
        valid
          ? 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400'
          : 'bg-yellow-100 text-yellow-700 dark:bg-yellow-900/30 dark:text-yellow-400'
      }`}
    >
      {valid ? '有效' : '未验证'}
    </span>
  )
}

function StatCard({ label, value }: { label: string; value: string }) {
  return (
    <div className="border border-border rounded-lg px-4 py-3 bg-card">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="text-lg font-semibold mt-0.5">{value}</p>
    </div>
  )
}
