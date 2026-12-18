import { useEffect, useReducer } from 'react'
import { GeographicCityViewer } from './GeographicCityViewer'
import { GeographicCity3DViewer } from './GeographicCity3DViewer'
import { createGeographicWorkspaceState, geographicWorkspaceReducer } from './geographicWorkspaceModel'

export function GeographicCityWorkspace({ cityId, cityName }: { cityId: string; cityName: string }) {
  const [workspace, dispatch] = useReducer(geographicWorkspaceReducer, cityId, createGeographicWorkspaceState)
  useEffect(() => { dispatch({ type: 'select_city', cityId }) }, [cityId])
  const mode = workspace.cityId === cityId ? workspace.mode : '2d'
  return mode === '2d'
    ? <GeographicCityViewer key={cityId} cityId={cityId} cityName={cityName} onSwitch3D={() => dispatch({ type: 'set_view', mode: '3d' })} />
    : <GeographicCity3DViewer key={cityId} cityId={cityId} cityName={cityName} onSwitch2D={() => dispatch({ type: 'set_view', mode: '2d' })} />
}
