from fastapi import FastAPI
from contextlib import asynccontextmanager
from . import booking,trips,vision,review,finance,core

@asynccontextmanager
async def lifespan(app):
    core.init()
    yield

app=FastAPI(title='ENScape Drive · local demo',version='0.1.0',lifespan=lifespan)
for module in (booking,trips,vision,review,finance):
    app.include_router(module.router,prefix='/api',tags=[module.__name__.split('.')[-1]])

@app.get('/health')
def health():
    return {'status':'ok'}
