import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'

export { invoke, listen }

export async function ipc<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  return invoke<T>(cmd, args)
}
