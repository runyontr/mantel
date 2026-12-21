# syntax=docker/dockerfile:1

# ---------- Stage 1: build the React frontend ----------
# Pinned --platform=$BUILDPLATFORM so this stage always runs natively. Its output is
# plain JS/CSS with no architecture, and emulating a Node build under QEMU for the
# arm64 leg would take many minutes for an identical result.
FROM --platform=$BUILDPLATFORM node:22-alpine@sha256:c610fcdfb1d5b4740dd70c284ed3cb16bb857e0f7166196e36a5501df7a3aa32 AS frontend
ARG APP_VERSION=dev
WORKDIR /build
COPY frontend/package*.json ./
RUN npm ci
COPY frontend/ ./
ENV VITE_APP_VERSION=$APP_VERSION
RUN npm run build

# ---------- Stage 2: Python API serving the built frontend ----------
# Digest-pinned so an amd64 and an arm64 build of the same tag can never drift onto
# different upstream images.
FROM python:3.12-slim@sha256:57cd7c3a7a273101a6485ba99423ee568157882804b1124b4dd04266317710de AS runtime
ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    DATABASE_URL=sqlite:////data/family.db

WORKDIR /app

# Dependencies first, from exact pins, so they are cached across code changes and a
# rebuild never upgrades a library on its own. See backend/requirements.lock.
COPY backend/requirements.lock /app/requirements.lock
RUN pip install --no-cache-dir -r requirements.lock

COPY backend/pyproject.toml /app/pyproject.toml
COPY backend/app /app/app
RUN pip install --no-cache-dir --no-deps . && mkdir -p /data

# Declared after the installs: BUILD_TIME changes every deploy and would otherwise
# invalidate the cached pip layers.
ARG APP_VERSION=dev
ARG BUILD_TIME=""
ENV APP_VERSION=$APP_VERSION \
    BUILD_TIME=$BUILD_TIME

COPY --from=frontend /build/dist /app/static
COPY docs /app/docs
COPY VERSION /app/VERSION

EXPOSE 8080
VOLUME ["/data"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD python -c "import urllib.request,sys; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:8080/api/health').status==200 else 1)"

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8080"]
