export interface Provider {
  id: string
  name: string
  base_url: string
  auth_type: string
  status: string
  config?: string
  created_at: string
  updated_at: string
  is_builtin: boolean
}

export interface ApiKey {
  id: string
  provider_id: string
  alias: string
  keyring_key: string
  balance_cache?: number
  last_checked_at?: string
  is_valid: boolean
  last_error?: string
  created_at: string
}

export interface Asset {
  id: string
  task_id: string
  asset_type: 'image' | 'video' | 'audio' | 'subtitle'
  local_path: string
  thumbnail_path?: string
  file_size?: number
  duration_ms?: number
  width?: number
  height?: number
  metadata?: string
  created_at: string
}

export interface PagedResult<T> {
  items: T[]
  total: number
  page: number
  page_size: number
}

export interface VerifyResult {
  valid: boolean
  balance?: number
  error?: string
}

export interface ImageGenParams {
  prompt: string
  negative_prompt?: string
  model: 'dall-e-3' | 'flux-pro' | 'stable-diffusion-xl'
  size: '1024x1024' | '1792x1024' | '1024x1792'
  quality?: 'standard' | 'hd'
  n?: number
  style?: 'vivid' | 'natural'
}

export interface TextGenParams {
  prompt: string
  model: 'gpt-4o' | 'claude-3-opus' | 'deepseek-v2'
  max_tokens?: number
  temperature?: number
  system_prompt?: string
}
