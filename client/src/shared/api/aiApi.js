import { createApiClient } from './apiClient.js'
import { loadStoredSession, requestBlob } from '../../features/auth/authClient.js'

const request = createApiClient('/api/ai')

export function getAiStatus(options = {}) {
  return request('/status', { ...options, method: 'GET' })
}

export function postAiBriefing(payload = {}, options = {}) {
  return request('/briefing', {
    ...options,
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function postAiForecast(payload = {}, options = {}) {
  return request('/forecast', {
    ...options,
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function postAiQna(payload = {}, options = {}) {
  return request('/qna', {
    ...options,
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function postAiPlanning(payload = {}, options = {}) {
  return request('/planning', { ...options, method: 'POST', body: JSON.stringify(payload) })
}

export function acknowledgePlanningRecommendation(key, note = '') {
  return request(`/planning/recommendations/${encodeURIComponent(key)}/acknowledgements`, {
    method: 'POST', body: JSON.stringify({ note }),
  })
}

/** Download the prep or purchase CSV through the shared token-refresh path. */
export function exportPlanningCsv({ type, date, horizonDays = 30 }) {
  const token = loadStoredSession()?.accessToken
  const query = new URLSearchParams({ type, date, horizonDays: String(horizonDays) })
  return requestBlob(`/ai/planning/export?${query}`, {
    method: 'GET',
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  })
}

export function getPlanningAcknowledgements() {
  return request('/planning/acknowledgements', { method: 'GET' })
}
