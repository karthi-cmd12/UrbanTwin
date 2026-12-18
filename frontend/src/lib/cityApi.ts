import { buildGeographicFeaturesPath } from '../features/city/geographicViewerModel'

const API_BASE = import.meta.env.VITE_API_BASE_URL ?? 'http://localhost:8000/api/v1'

export type CapabilityStatus = {
  available: boolean
  mode: 'synthetic_simulation' | 'inventory_only' | 'unavailable'
  status: 'available' | 'unavailable' | 'partially_available' | 'simulated' | 'live_connected' | 'not_configured'
  reason: string
  live_feed_connected: boolean
}
export type CityCapabilities = {
  geographic_2d: CapabilityStatus
  geographic_3d: CapabilityStatus
  traffic_simulation: CapabilityStatus
  energy_simulation: CapabilityStatus
  water_simulation: CapabilityStatus
  disaster_simulation: CapabilityStatus
  live_data: CapabilityStatus
  traffic: CapabilityStatus
  energy: CapabilityStatus
  water: CapabilityStatus
  disasters: CapabilityStatus
  analytics: CapabilityStatus
  scenarios: CapabilityStatus
}
export type CitySummary = {
  id: string; slug: string; name: string; description: string; administrative_region?: string | null
  is_simulated: boolean; geographic_center_latitude?: number | null; geographic_center_longitude?: number | null
  geographic_crs_srid?: number | null; capabilities?: CityCapabilities
}
export type City = CitySummary & {
  coordinate_system: string
  center_x: number
  center_y: number
  created_at: string
  geographic_center_latitude?: number | null
  geographic_center_longitude?: number | null
  geographic_crs_srid?: number | null
}
export type GeoJSONPosition = [longitude: number, latitude: number]
export type GeoJSONGeometry =
  | { type: 'Point'; coordinates: GeoJSONPosition }
  | { type: 'MultiPoint'; coordinates: GeoJSONPosition[] }
  | { type: 'LineString'; coordinates: GeoJSONPosition[] }
  | { type: 'MultiLineString'; coordinates: GeoJSONPosition[][] }
  | { type: 'Polygon'; coordinates: GeoJSONPosition[][] }
  | { type: 'MultiPolygon'; coordinates: GeoJSONPosition[][][] }
export type GeographicFeatureType = 'building' | 'road' | 'green_space' | 'waterway' | 'water_body' | 'boundary' | 'public_facility' | 'other'
export type GeographicMapFeature = {
  type: 'Feature'
  id: string
  geometry: GeoJSONGeometry
  properties: {
    import_job_id: string
    source_version: string | null
    imported_at: string | null
    snapshot_timestamp: string | null
    source_url: string | null
    license_name: string
    attribution: string
    feature_type: GeographicFeatureType
    osm_element_type: 'node' | 'way' | 'relation' | null
    osm_element_id: number | null
    source_dataset: string
    tags: Record<string, unknown>
    attributes: Record<string, unknown>
    source_height_m: number | null
    source_height_raw: string | null
    estimated_height_m: number | null
    height_estimation_method: string | null
    height_uncertainty_m: number | null
  }
}
export type GeographicBoundary = {
  type: 'Feature'
  id: string
  geometry: GeoJSONGeometry
  bbox: [west: number, south: number, east: number, north: number]
  properties: {
    source_dataset: string
    tags: Record<string, unknown>
    attributes: Record<string, unknown>
    license_name: string
    attribution: string
    import_status: GeospatialImportJob['status']
    validation_status: GeospatialImportJob['validation_status']
  }
}
export type GeographicViewport = {
  type: 'FeatureCollection'
  city_id: string
  features: GeographicMapFeature[]
  returned_count: number
  limit: number
  truncated: boolean
  display_simplification_degrees: number
}
export type GeographicStatus = {
  city_id: string
  boundary_available: boolean
  feature_count: number
  category_counts: Record<string, number>
  data_status: 'unavailable' | 'boundary_only' | 'partial' | 'available'
  latest_import_status: GeospatialImportJob['status'] | 'unavailable'
  coverage_completeness: 'unknown'
  import_jobs: (GeospatialImportJob & {
    attribution: string
    category_counts: Record<string, number>
    created_at: string | null
    finished_at: string | null
  })[]
}
export type GeographicFeature = {
  id: string
  city_id: string
  import_job_id: string
  feature_type: GeographicFeatureType
  source_dataset: string
  osm_element_type: 'node' | 'way' | 'relation' | null
  osm_element_id: number | null
  source_version: string | null
  imported_at: string
  original_tags: Record<string, unknown>
  source_attributes: Record<string, unknown>
  geometry: GeoJSONGeometry
  source_height_m: number | null
  source_height_raw: string | null
  estimated_height_m: number | null
  height_estimation_method: string | null
  height_uncertainty_m: number | null
  height_confidence: number | null
  height_is_estimated: boolean
}
export type GeospatialImportJob = {
  id: string
  city_id: string
  source_dataset: string
  source_url: string | null
  source_version: string | null
  snapshot_timestamp: string | null
  source_crs_srid: number | null
  target_crs_srid: number | null
  license_name: string
  attribution: string
  status: 'pending' | 'running' | 'succeeded' | 'partial' | 'failed'
  validation_status: 'pending' | 'valid' | 'invalid' | 'partial'
  validation_errors: { code?: string; message: string; feature_id?: string }[]
  records_read: number
  records_imported: number
  records_rejected: number
}
export type Intersection = { id: string; code: string; name: string; x: number; y: number; has_traffic_signal: boolean }
export type Road = {
  id: string; code: string; name: string; start_intersection_id: string; end_intersection_id: string
  length_m: number; speed_limit_kph: number; lanes: number; coordinates: [number, number][]
}
export type Building = {
  id: string; code: string; name: string; category: 'residential' | 'commercial' | 'industrial' | 'hospital' | 'educational'
  x: number; y: number; floors: number; footprint_width_m: number; footprint_depth_m: number
}
export type UtilityAsset = {
  id: string; code: string; name: string
  asset_type: 'substation' | 'transformer' | 'water_treatment' | 'reservoir' | 'pump_station'
  x: number; y: number; status: string
}
export type Sensor = { id: string; code: string; name: string; sensor_type: string; x: number; y: number; status: string; asset_id: string | null }
export type CityMap = {
  city: City; intersections: Intersection[]; roads: Road[]; buildings: Building[]
  signals: Intersection[]; utility_assets: UtilityAsset[]; sensors: Sensor[]
}
export type Dashboard = {
  city: City
  metrics: {
    total_intersections: number; total_road_segments: number; total_buildings: number
    average_posted_speed_limit_kph: number | null; energy_infrastructure_assets: number
    water_infrastructure_assets: number; total_sensors: number; total_utility_assets: number
    building_categories: Record<Building['category'], number>
  }
  unavailable_metrics: ('vehicle_count' | 'congestion_level' | 'active_alerts')[]
  system_status: { data_source: string; traffic_model: string; live_sensor_feed: string; alerts: string }
}
export type Health = { status: 'ok' | 'degraded'; database: 'ok' | 'unavailable' }
export type TrafficRoad = { road_id: string; code: string; vehicle_count: number; density_vehicles_per_km_lane: number; average_speed_kph: number | null; congestion_pct: number; congestion_level: 'low' | 'moderate' | 'high'; closed: boolean }
export type TrafficVehicle = { id: string; current_road_id: string; destination_intersection_id: string; route_road_ids: string[]; speed_kph: number; vehicle_type: 'private' | 'transit' | 'service'; x: number; y: number }
export type TrafficSnapshot = { city_id: string; status: 'stopped' | 'running' | 'paused'; simulation_speed: number; density: number; seed: number; tick: number; total_vehicles: number; average_speed_kph: number | null; congestion_pct: number; closed_road_ids: string[]; roads: TrafficRoad[]; vehicles: TrafficVehicle[]; signals: { intersection_id: string; state: 'green' | 'amber' | 'red'; seconds_to_change: number | null }[]; last_optimized_route: { road_ids: string[]; intersection_ids: string[] } | null; reroutes: { vehicle_id: string; status: string; road_ids: string[] }[] }
export type EnergyAssetState = { id: string; code: string; name: string; asset_type: 'substation' | 'transformer'; x: number; y: number; recorded_status: string; operational_status: 'operational' | 'failed' | 'interrupted'; health: 'nominal' | 'overloaded' | 'failed' | 'interrupted'; capacity_kw: number; current_load_kw: number; utilization_pct: number; voltage_kv: number; sensor_ids: string[]; overloaded: boolean; districts: string[] }
export type EnergyDistrict = { name: string; demand_kw: number; supply_kw: number; unserved_kw: number; consumption_kwh: number; transformer_id: string | null }
export type EnergyHistory = { elapsed_seconds: number; demand_kw: number; generation_kw: number; districts: Record<string, number> }
export type EnergyOptimization = { recommendation_only: true; demand_kw: number; recommended_total_load_kw: number; accounted_demand_kw: number; before_utilization_pct: Record<string, number>; after_utilization_pct: Record<string, number>; imbalance_before_pct: number; imbalance_after_pct: number; before_load_kw: Record<string, number>; recommended_load_kw: Record<string, number>; transfers: { from_asset_id: string; to_asset_id: string; amount_kw: number }[]; transfer_kw: number; overload_before_kw: number; overload_after_kw: number; overload_reduction_kw: number; remaining_unserved_kw: number; explanation: string }
export type EnergySnapshot = { city_id: string; status: 'stopped' | 'running' | 'paused'; simulation_speed: number; demand_intensity: number; seed: number; tick: number; elapsed_seconds: number; demand_kw: number; generation_kw: number; available_capacity_kw: number; consumption_kwh: number; utilization_pct: number; active_substations: number; overloaded_asset_ids: string[]; distribution_status: 'normal' | 'constrained' | 'outage'; grid_interrupted: boolean; districts: EnergyDistrict[]; assets: EnergyAssetState[]; history: EnergyHistory[]; optimization: EnergyOptimization | null; affected_districts: string[]; model_note: string }
export type WaterAssetState = { id: string; code: string; name: string; asset_type: 'water_treatment' | 'reservoir' | 'pump_station'; x: number; y: number; recorded_status: string; operational_status: string; capacity: number; current_load: number; utilization_pct: number; sensor_codes: string[]; reservoir_level_m3: number | null }
export type WaterPipeline = { id: string; code: string; name: string; start_node: string; end_node: string; length_m: number; capacity_m3h: number; flow_m3h: number; pressure_bar: number; operational_status: 'normal' | 'low_pressure' | 'leaking' | 'failed' | 'isolated'; leakage_pct: number; leakage_m3h: number; coordinates: [number, number][]; flow_direction: 'start_to_end' | 'end_to_start' | 'both' | 'none'; affected_districts: string[]; detected: boolean }
export type WaterDistrict = { name: string; demand_m3h: number; distributed_m3h: number; unserved_m3h: number; consumption_m3: number }
export type WaterHistory = { elapsed_seconds: number; demand_m3h: number; distributed_m3h: number; reservoir_level_m3: number; leakage_m3h: number; districts: Record<string, number> }
export type WaterAlert = { pipeline_id: string; pipeline_code: string; severity: 'low' | 'medium' | 'high'; leakage_m3h: number; pressure_bar: number; affected_districts: string[]; message: string }
export type WaterOptimization = { recommendation_only: true; demand_m3h: number; current_distribution_m3h: Record<string, number>; recommended_distribution_m3h: Record<string, number>; distributed_before_m3h: number; distributed_after_m3h: number; reallocated_m3h: number; water_loss_reduction_m3h: number; availability_improvement_m3h: number; remaining_unserved_m3h: number; accounted_demand_m3h: number; explanation: string }
export type WaterSnapshot = { city_id: string; status: 'stopped' | 'running' | 'paused'; simulation_speed: number; demand_intensity: number; supply_factor: number; seed: number; tick: number; elapsed_seconds: number; demand_m3h: number; treated_supply_m3h: number; distributed_m3h: number; pump_flow_m3h: number; available_supply_m3h: number; unserved_m3h: number; reservoir_level_m3: number; reservoir_capacity_m3: number; reservoir_pct: number; treatment_capacity_m3h: number; treatment_utilization_pct: number; pump_capacity_m3h: number; pump_utilization_pct: number; water_loss_m3h: number; water_loss_pct: number; leakage_volume_m3: number; pipeline_network_health: 'normal' | 'degraded' | 'critical'; distribution_status: 'normal' | 'constrained' | 'outage'; grid_interrupted: boolean; assets: WaterAssetState[]; pipelines: WaterPipeline[]; districts: WaterDistrict[]; alerts: WaterAlert[]; history: WaterHistory[]; optimization: WaterOptimization | null; affected_districts: string[]; mass_balance: { treated_m3h: number; reservoir_inflow_m3h: number; reservoir_withdrawal_m3h: number; reservoir_change_m3h: number; distributed_plus_loss_m3h: number; demand_accounted_m3h: number }; model_note: string }
export type DisasterSeverity = 'LOW' | 'MODERATE' | 'HIGH' | 'CRITICAL'
export type DisasterStatus = 'DETECTED' | 'ACTIVE' | 'RESPONDING' | 'CONTAINED' | 'RESOLVED'
export type DisasterIncident = { id: string; incident_type: 'flood' | 'fire' | 'infrastructure' | 'power' | 'water'; title: string; description: string; x: number; y: number; related_building_id: string | null; related_road_id: string | null; related_utility_id: string | null; severity: DisasterSeverity; status: DisasterStatus; elapsed_seconds: number; duration_seconds: number | null; affected_districts: string[]; affected_building_ids: string[]; affected_road_ids: string[]; affected_intersection_ids: string[]; affected_utility_ids: string[]; affected_safe_zone_ids: string[]; assigned_unit_ids: string[]; impact_level: DisasterSeverity; response_priorities: string[]; hazard_radius_m: number | null; contained: boolean; resolved: boolean }
export type FloodZone = { id: string; x: number; y: number; radius_m: number; elevation_m: number; depth_m: number; severity: DisasterSeverity; susceptibility: number }
export type SafeZone = { id: string; code: string; name: string; x: number; y: number; intersection_id: string; capacity: number; occupancy: number; safety_status: 'available' | 'unsafe' | 'full' }
export type EmergencyUnit = { id: string; code: string; vehicle_type: 'ambulance' | 'fire_engine' | 'rescue_vehicle'; home_location: { x: number; y: number; intersection_id: string }; x: number; y: number; status: 'AVAILABLE' | 'DISPATCHED' | 'EN_ROUTE' | 'ARRIVED' | 'BUSY' | 'RETURNING'; assigned_incident_id: string | null; assigned_route_road_ids: string[]; route_intersection_ids: string[]; estimated_arrival_seconds: number | null; available: boolean }
export type EvacuationRoute = { id: string; rank: number; road_ids: string[]; intersection_ids: string[]; distance_m: number; estimated_travel_time_s: number; simulated_recommendation: boolean; origin_intersection_id?: string | null; safe_zone_id?: string | null; status?: 'PLANNED' | null }
export type DisasterHistory = { elapsed_seconds: number; active_incidents: number; resolved_incidents: number; flooded_roads: number; affected_buildings: number; severity_counts: Record<string, number> }
export type DisasterSnapshot = { city_id: string; status: 'running' | 'paused' | 'stopped'; simulation_speed: number; scenario: 'light' | 'moderate' | 'heavy' | 'extreme'; rainfall_intensity_mm_h: number; rainfall_duration_h: number; rainfall_elapsed_h: number; rainfall_active: boolean; tick: number; elapsed_seconds: number; incidents: DisasterIncident[]; active_incidents: number; total_incidents: number; incidents_by_type: Record<string, number>; incidents_by_severity: Record<string, number>; flood_alerts: number; fire_alerts: number; affected_building_count: number; affected_road_count: number; affected_intersection_count: number; affected_utility_count: number; affected_districts: string[]; affected_utilities: { id: string; code: string; name: string; asset_type: string; recorded_status: string; flood_depth_m: number; fire_exposed: boolean; hazard_types: string[] }[]; closed_road_ids: string[]; hazard_road_ids: string[]; flood_zones: FloodZone[]; safe_zones: SafeZone[]; emergency_units: EmergencyUnit[]; dispatched_units: number; available_units: number; active_evacuation_routes: EvacuationRoute[]; history: DisasterHistory[]; impact_level: DisasterSeverity; model_note: string }
export type EvacuationResult = { status: 'routes_available' | 'no_safe_route'; algorithm: 'dijkstra' | 'astar'; origin_intersection_id: string; safe_zone_id: string; routes: EvacuationRoute[]; message: string }

async function mutate<T>(path: string, method: string, body?: unknown): Promise<T> {
  let response: Response
  try { response = await fetch(`${API_BASE}${path}`, { method, headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined }) }
  catch { throw new Error('UrbanTwin API is unreachable. Confirm that the backend is running and try again.') }
  if (!response.ok) {
    const payload = await response.json().catch(() => null)
    throw new Error(payload?.detail ?? payload?.error?.message ?? `The API request failed (${response.status}).`)
  }
  return response.json() as Promise<T>
}

async function request<T>(path: string, signal?: AbortSignal): Promise<T> {
  let response: Response
  try {
    response = await fetch(`${API_BASE}${path}`, { signal })
  } catch (reason) {
    if (signal?.aborted) throw reason
    throw new Error('UrbanTwin API is unreachable. Confirm that the backend is running and try again.')
  }
  if (!response.ok) {
    const payload = await response.json().catch(() => null)
    throw new Error(payload?.detail ?? payload?.error?.message ?? `The API request failed (${response.status}).`)
  }
  return response.json() as Promise<T>
}

export const cityApi = {
  list: () => request<CitySummary[]>('/cities'),
  dashboard: (id: string, signal?: AbortSignal) => request<Dashboard>(`/cities/${id}/dashboard`, signal),
  map: (id: string, signal?: AbortSignal) => request<CityMap>(`/cities/${id}/map`, signal),
  geospatialStatus: (id: string, signal?: AbortSignal) => request<GeographicStatus>(`/cities/${id}/geospatial/status`, signal),
  geographicBoundary: (id: string, signal?: AbortSignal) => request<GeographicBoundary>(`/cities/${id}/geospatial/boundary`, signal),
  geographicFeatures: (id: string, query: { bbox: [number, number, number, number]; types: GeographicFeatureType[]; limit: number; simplify: number }, signal?: AbortSignal) => {
    return request<GeographicViewport>(buildGeographicFeaturesPath(id, query), signal)
  },
  health: () => request<Health>('/health'),
  traffic: (id: string) => request<TrafficSnapshot>(`/cities/${id}/traffic`),
  startTraffic: (id: string, density: number, simulation_speed: number) => mutate<TrafficSnapshot>(`/cities/${id}/traffic/simulation/start`, 'POST', { density, simulation_speed, seed: 42 }),
  trafficAction: (id: string, action: 'pause' | 'resume' | 'stop') => mutate<TrafficSnapshot>(`/cities/${id}/traffic/simulation/${action}`, 'POST'),
  configureTraffic: (id: string, body: { density?: number; simulation_speed?: number }) => mutate<TrafficSnapshot>(`/cities/${id}/traffic/simulation/config`, 'PATCH', body),
  closeRoad: (id: string, roadId: string) => mutate<{ snapshot: TrafficSnapshot; reroutes: TrafficSnapshot['reroutes'] }>(`/cities/${id}/traffic/roads/${roadId}/close`, 'POST'),
  reopenRoad: (id: string, roadId: string) => mutate<TrafficSnapshot>(`/cities/${id}/traffic/roads/${roadId}/reopen`, 'POST'),
  optimizeRoute: (id: string, body: { origin_intersection_id: string; destination_intersection_id: string; algorithm: 'dijkstra' | 'astar' }) => mutate<{ algorithm: string; baseline: { road_ids: string[]; distance_m: number; travel_time_s: number } | null; optimized: { road_ids: string[]; distance_m: number; travel_time_s: number }; travel_time_saved_s: number | null }>(`/cities/${id}/traffic/routes`, 'POST', body),
  energy: (id: string) => request<EnergySnapshot>(`/cities/${id}/energy`),
  energyAssets: (id: string) => request<EnergyAssetState[]>(`/cities/${id}/energy/assets`),
  startEnergy: (id: string, demand_intensity: number, simulation_speed: number) => mutate<EnergySnapshot>(`/cities/${id}/energy/simulation/start`, 'POST', { demand_intensity, simulation_speed, seed: 42 }),
  energyAction: (id: string, action: 'pause' | 'resume' | 'stop') => mutate<EnergySnapshot>(`/cities/${id}/energy/simulation/${action}`, 'POST'),
  configureEnergy: (id: string, body: { demand_intensity?: number; simulation_speed?: number }) => mutate<EnergySnapshot>(`/cities/${id}/energy/simulation/config`, 'PATCH', body),
  optimizeEnergy: (id: string) => mutate<EnergyOptimization>(`/cities/${id}/energy/optimization`, 'POST'),
  failEnergyAsset: (id: string, assetId: string) => mutate<{ snapshot: EnergySnapshot; impact: { affected_districts: string[]; affected_assets: string[]; unserved_demand_kw: number; recovery_status: string } }>(`/cities/${id}/energy/assets/${assetId}/failure`, 'POST'),
  restoreEnergyAsset: (id: string, assetId: string) => mutate<EnergySnapshot>(`/cities/${id}/energy/assets/${assetId}/restore`, 'POST'),
  interruptGrid: (id: string) => mutate<EnergySnapshot>(`/cities/${id}/energy/grid/interruption`, 'POST'),
  restoreGrid: (id: string) => mutate<EnergySnapshot>(`/cities/${id}/energy/grid/restore`, 'POST'),
  water: (id: string) => request<WaterSnapshot>(`/cities/${id}/water`),
  startWater: (id: string, demand_intensity: number, simulation_speed: number) => mutate<WaterSnapshot>(`/cities/${id}/water/simulation/start`, 'POST', { demand_intensity, simulation_speed, seed: 42 }),
  waterAction: (id: string, action: 'pause' | 'resume' | 'stop') => mutate<WaterSnapshot>(`/cities/${id}/water/simulation/${action}`, 'POST'),
  configureWater: (id: string, body: { demand_intensity?: number; simulation_speed?: number; supply_factor?: number }) => mutate<WaterSnapshot>(`/cities/${id}/water/simulation/config`, 'PATCH', body),
  optimizeWater: (id: string) => mutate<WaterOptimization>(`/cities/${id}/water/optimization`, 'POST'),
  waterLeak: (id: string, pipelineId: string, severity: 'low' | 'medium' | 'high') => mutate<{ snapshot: WaterSnapshot; alert: WaterAlert | null }>(`/cities/${id}/water/pipelines/${pipelineId}/leak`, 'POST', { severity }),
  isolateWaterPipeline: (id: string, pipelineId: string) => mutate<{ snapshot: WaterSnapshot; impact: { affected_districts: string[]; distributed_before_m3h: number; distributed_after_m3h: number; unserved_after_m3h: number } }>(`/cities/${id}/water/pipelines/${pipelineId}/isolate`, 'POST'),
  repairWaterPipeline: (id: string, pipelineId: string) => mutate<{ snapshot: WaterSnapshot; recovery_status: string }>(`/cities/${id}/water/pipelines/${pipelineId}/repair`, 'POST'),
  failWaterPipeline: (id: string, pipelineId: string) => mutate<WaterSnapshot>(`/cities/${id}/water/pipelines/${pipelineId}/failure`, 'POST'),
  failWaterAsset: (id: string, assetId: string) => mutate<{ snapshot: WaterSnapshot; impact: { affected_districts: string[]; affected_assets: string[]; unserved_demand_m3h: number; recovery_status: string } }>(`/cities/${id}/water/assets/${assetId}/failure`, 'POST'),
  restoreWaterAsset: (id: string, assetId: string) => mutate<WaterSnapshot>(`/cities/${id}/water/assets/${assetId}/restore`, 'POST'),
  interruptWaterGrid: (id: string) => mutate<WaterSnapshot>(`/cities/${id}/water/grid/interruption`, 'POST'),
  restoreWaterGrid: (id: string) => mutate<WaterSnapshot>(`/cities/${id}/water/grid/restore`, 'POST'),
  disasters: (id: string) => request<DisasterSnapshot>(`/cities/${id}/disasters`),
  disasterStatistics: (id: string) => request<Pick<DisasterSnapshot, 'city_id' | 'status' | 'scenario' | 'active_incidents' | 'total_incidents' | 'incidents_by_type' | 'incidents_by_severity' | 'flood_alerts' | 'fire_alerts' | 'affected_building_count' | 'affected_road_count' | 'affected_intersection_count' | 'affected_utility_count' | 'affected_districts' | 'available_units' | 'dispatched_units' | 'active_evacuation_routes' | 'impact_level' | 'history'>>(`/cities/${id}/disasters/statistics`),
  disasterIncidents: (id: string, filters?: { incident_type?: string; severity?: string; status?: string }) => request<DisasterIncident[]>(`/cities/${id}/disasters/incidents${filters ? `?${new URLSearchParams(Object.entries(filters).filter((entry): entry is [string, string] => Boolean(entry[1])))}` : ''}`),
  startDisasters: (id: string, body: { scenario: string; simulation_speed?: number; rainfall_intensity_mm_h?: number; rainfall_duration_h?: number }) => mutate<DisasterSnapshot>(`/cities/${id}/disasters/simulation/start`, 'POST', body),
  disasterAction: (id: string, action: 'pause' | 'resume' | 'stop') => mutate<DisasterSnapshot>(`/cities/${id}/disasters/simulation/${action}`, 'POST'),
  configureDisasters: (id: string, body: { simulation_speed?: number; scenario?: string; rainfall_intensity_mm_h?: number; rainfall_duration_h?: number }) => mutate<DisasterSnapshot>(`/cities/${id}/disasters/simulation/config`, 'PATCH', body),
  createFlood: (id: string, body: { scenario: string; rainfall_intensity_mm_h?: number; rainfall_duration_h?: number }) => mutate<{ snapshot: DisasterSnapshot; incident: DisasterIncident }>(`/cities/${id}/disasters/flood`, 'POST', body),
  createFire: (id: string, body: { building_id: string; severity: DisasterSeverity; duration_minutes: number }) => mutate<{ snapshot: DisasterSnapshot; incident: DisasterIncident }>(`/cities/${id}/disasters/fire`, 'POST', body),
  createIncident: (id: string, body: { incident_type: 'infrastructure' | 'power' | 'water'; title: string; description: string; x: number; y: number; severity: DisasterSeverity; related_building_id?: string; related_road_id?: string; related_utility_id?: string }) => mutate<{ snapshot: DisasterSnapshot; incident: DisasterIncident }>(`/cities/${id}/disasters/incidents`, 'POST', body),
  updateIncident: (id: string, incidentId: string, status: DisasterStatus) => mutate<{ snapshot: DisasterSnapshot; incident: DisasterIncident }>(`/cities/${id}/disasters/incidents/${incidentId}/status`, 'POST', { status }),
  planEvacuation: (id: string, body: { origin_intersection_id: string; safe_zone_id: string; algorithm: 'dijkstra' | 'astar' }) => mutate<EvacuationResult>(`/cities/${id}/disasters/evacuation/routes`, 'POST', body),
  emergencyUnits: (id: string) => request<EmergencyUnit[]>(`/cities/${id}/disasters/emergency-units`),
  dispatchUnits: (id: string, incident_id: string, unit_ids: string[] = []) => mutate<{ snapshot: DisasterSnapshot; dispatched: EmergencyUnit[]; message: string }>(`/cities/${id}/disasters/emergency-units/dispatch`, 'POST', { incident_id, unit_ids }),
  completeUnit: (id: string, unitId: string) => mutate<{ snapshot: DisasterSnapshot; unit: EmergencyUnit }>(`/cities/${id}/disasters/emergency-units/${unitId}/complete`, 'POST'),
}
