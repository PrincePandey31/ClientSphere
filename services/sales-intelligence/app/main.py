from fastapi import FastAPI

app = FastAPI(
    title="ClientSphere Sales Intelligence",
    version="0.1.0"
)


@app.get("/")
def index():
    return {
        "service": "ClientSphere Sales Intelligence",
        "version": "0.1.0"
    }


@app.get("/health")
def health():
    return {
        "status": "healthy",
        "service": "sales-intelligence"
    }


from app.lead_processing import router as lead_router

app.include_router(lead_router)


from app.sales_analytics import router as analytics_router

app.include_router(analytics_router)

from app.assistant import router as assistant_router
app.include_router(assistant_router)
