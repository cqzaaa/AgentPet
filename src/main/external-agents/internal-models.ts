import { IMAGE_MODEL_REGEX } from '../../preload/image-generation-types'
import type { RuntimeLlmConfig, RuntimeLlmProfile } from '../security/llm-config-store'
import type { ExternalAgentModel } from './types'

const NON_TEXT_MODEL_REGEX =
  /(?:^|[-_/:.])(embed|embedding|text-embedding|bge-|rerank|whisper|tts|speech|audio|transcribe|moderation|realtime|live|sora|veo|lyria|imagen)(?:$|[-_/:.])/i

const PROFILE_MODEL_PREFIX = 'profile:'
const PROFILE_MODEL_SEPARATOR = '::'

export function isInternalTextModelId(modelId: string): boolean {
  const normalized = modelId.trim()
  if (!normalized) return false
  if (IMAGE_MODEL_REGEX.test(normalized)) return false
  if (NON_TEXT_MODEL_REGEX.test(normalized)) return false
  return true
}

function getAllProfiles(config: RuntimeLlmConfig): RuntimeLlmProfile[] {
  if (Array.isArray(config.profiles) && config.profiles.length > 0) {
    return config.profiles
  }
  return [
    {
      id: config.id || 'default',
      name: config.name || config.model || '当前配置',
      provider: config.provider,
      apiKey: config.apiKey,
      baseUrl: config.baseUrl,
      model: config.model,
      temperature: config.temperature,
      ...(typeof config.maxTokens === 'number' ? { maxTokens: config.maxTokens } : {}),
      contextWindow: config.contextWindow,
      hasApiKey: Boolean(config.apiKey || config.hasApiKey)
    }
  ]
}

function providerDisplayLabel(provider: string): string {
  const normalized = String(provider || '').trim().toLowerCase()
  const labels: Record<string, string> = {
    gemini: 'Gemini',
    openai: 'OpenAI',
    deepseek: 'DeepSeek',
    ollama: 'Ollama',
    custom: '自定义接口'
  }
  return labels[normalized] || provider || '内置配置'
}

export function encodeProfileScopedModelId(profileId: string, model: string): string {
  return `${PROFILE_MODEL_PREFIX}${profileId}${PROFILE_MODEL_SEPARATOR}${model}`
}

export function parseProfileScopedModelId(
  value: string
): { profileId: string; model: string } | null {
  if (!value.startsWith(PROFILE_MODEL_PREFIX)) return null
  const rest = value.slice(PROFILE_MODEL_PREFIX.length)
  const sepIndex = rest.indexOf(PROFILE_MODEL_SEPARATOR)
  if (sepIndex <= 0) return null
  const profileId = rest.slice(0, sepIndex).trim()
  const model = rest.slice(sepIndex + PROFILE_MODEL_SEPARATOR.length).trim()
  if (!profileId || !model) return null
  return { profileId, model }
}

export function buildInternalAgentModels(
  systemConfig: RuntimeLlmConfig,
  options?: { configuredModel?: string; providerModels?: string[] }
): ExternalAgentModel[] {
  const profiles = getAllProfiles(systemConfig)
  const activeProfileId = systemConfig.activeProfileId || systemConfig.id || profiles[0]?.id
  const orderedProfiles = [...profiles].sort((a, b) => {
    if (a.id === activeProfileId) return -1
    if (b.id === activeProfileId) return 1
    return 0
  })

  const models: ExternalAgentModel[] = []
  const seenIds = new Set<string>()
  const seenPlainModels = new Set<string>()

  const pushUnique = (entry: ExternalAgentModel): void => {
    if (!entry.id || seenIds.has(entry.id)) return
    seenIds.add(entry.id)
    models.push(entry)
  }

  for (const profile of orderedProfiles) {
    const model = String(profile.model || '').trim()
    if (!model) continue
    const isActive = profile.id === activeProfileId
    const providerTag = providerDisplayLabel(profile.provider)
    const profileLabel = profile.name && profile.name !== model ? profile.name : ''
    const needsScopedId = seenPlainModels.has(model)
    const id = needsScopedId ? encodeProfileScopedModelId(profile.id, model) : model
    seenPlainModels.add(model)

    const descParts = [
      isActive ? '当前对话模型' : '已保存配置',
      profileLabel,
      providerTag
    ].filter(Boolean)

    pushUnique({
      id,
      name: model,
      description: descParts.join(' · '),
      source: 'configured'
    })
  }

  const configuredModel = options?.configuredModel?.trim()
  if (configuredModel && !seenPlainModels.has(configuredModel)) {
    seenPlainModels.add(configuredModel)
    models.unshift({
      id: configuredModel,
      name: configuredModel,
      description: `当前对话模型 · ${providerDisplayLabel(systemConfig.provider)}`,
      source: 'configured'
    })
    seenIds.add(configuredModel)
  }

  const activeProviderTag = providerDisplayLabel(systemConfig.provider)
  for (const rawModelId of options?.providerModels || []) {
    const modelId = String(rawModelId || '').trim()
    if (!modelId || seenPlainModels.has(modelId)) continue
    if (!isInternalTextModelId(modelId)) continue
    seenPlainModels.add(modelId)
    pushUnique({
      id: modelId,
      name: modelId,
      description: `${activeProviderTag} 可用模型`,
      source: 'configured'
    })
  }

  return models
}

export function resolveInternalSubagentLlmConfig(
  systemConfig: RuntimeLlmConfig,
  requestedModel?: string
): RuntimeLlmConfig {
  const normalized = String(requestedModel || '').trim()
  if (!normalized || normalized === 'default') {
    return { ...systemConfig }
  }

  const profiles = getAllProfiles(systemConfig)
  const scoped = parseProfileScopedModelId(normalized)
  if (scoped) {
    const matchedProfile = profiles.find((profile) => profile.id === scoped.profileId)
    if (matchedProfile) {
      return {
        ...systemConfig,
        ...matchedProfile,
        model: scoped.model,
        apiKey: matchedProfile.apiKey,
        activeProfileId: matchedProfile.id,
        profiles: systemConfig.profiles
      }
    }
    return {
      ...systemConfig,
      model: scoped.model
    }
  }

  if (systemConfig.model.trim() === normalized) {
    return { ...systemConfig }
  }

  const matchedProfile = profiles.find((profile) => profile.model.trim() === normalized)
  if (matchedProfile) {
    return {
      ...systemConfig,
      ...matchedProfile,
      model: matchedProfile.model.trim(),
      apiKey: matchedProfile.apiKey,
      activeProfileId: matchedProfile.id,
      profiles: systemConfig.profiles
    }
  }

  return {
    ...systemConfig,
    model: normalized
  }
}
