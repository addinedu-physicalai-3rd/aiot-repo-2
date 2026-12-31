"""DB 없이 엘리베이터 서버만 따로 켠다. backend 폴더에서: python -m app.modules.elevator"""
import os

import uvicorn
from fastapi import FastAPI

from .router import router

app = FastAPI(title="스마트 빌딩 엘리베이터")
app.include_router(router)

if __name__ == "__main__":
    uvicorn.run(app, host=os.getenv("HOST", "127.0.0.1"), port=int(os.getenv("PORT", "8000")))
