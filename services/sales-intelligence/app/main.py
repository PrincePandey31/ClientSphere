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
