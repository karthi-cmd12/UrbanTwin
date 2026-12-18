from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.routes.cities import router as cities_router
from app.api.routes.disasters import router as disasters_router
from app.api.routes.energy import router as energy_router
from app.api.routes.geospatial import router as geospatial_router
from app.api.routes.health import router as health_router
from app.api.routes.traffic import router as traffic_router
from app.api.routes.water import router as water_router
from app.core.config import get_settings
from app.core.errors import register_error_handlers

settings = get_settings()
app = FastAPI(title=settings.app_name, version="0.1.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.frontend_origins,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type"],
)
register_error_handlers(app)
app.include_router(health_router, prefix="/api/v1")
app.include_router(cities_router, prefix="/api/v1")
app.include_router(geospatial_router, prefix="/api/v1")
app.include_router(traffic_router, prefix="/api/v1")
app.include_router(energy_router, prefix="/api/v1")
app.include_router(water_router, prefix="/api/v1")
app.include_router(disasters_router, prefix="/api/v1")
