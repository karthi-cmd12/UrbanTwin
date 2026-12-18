export type GeographicViewMode = '2d' | '3d'
export type GeographicWorkspaceState = { cityId: string; mode: GeographicViewMode }
export type GeographicWorkspaceAction =
  | { type: 'switch_view' }
  | { type: 'select_city'; cityId: string }
  | { type: 'set_view'; mode: GeographicViewMode }

export function createGeographicWorkspaceState(cityId: string): GeographicWorkspaceState {
  return { cityId, mode: '2d' }
}

export function geographicWorkspaceReducer(state: GeographicWorkspaceState, action: GeographicWorkspaceAction): GeographicWorkspaceState {
  if (action.type === 'select_city') return action.cityId === state.cityId ? state : { cityId: action.cityId, mode: '2d' }
  if (action.type === 'set_view') return { ...state, mode: action.mode }
  return { ...state, mode: state.mode === '2d' ? '3d' : '2d' }
}
